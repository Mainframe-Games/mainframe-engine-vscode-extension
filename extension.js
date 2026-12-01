const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { convertRml } = require('./convert');
const { findFonts } = require('./fonts');
const { findProject, readProject, previewRoot } = require('./project');
const { findRunProject, listScenes, guessScene, renderQueued, isBuildOutput } = require('./engine');
const { registerPlay } = require('./play');

const ICON = vscode.Uri.file(path.join(__dirname, 'icons', 'file_type_rml.svg'));
const SCENE_ICON = vscode.Uri.file(path.join(__dirname, 'icons', 'file_type_mfscene.svg'));
const kindOf = (uri) => ({ '.rml': 'rml', '.mfscene': 'scene' })[path.extname(uri.fsPath).toLowerCase()];
const isInside = (dir, file) => !path.relative(dir, file).startsWith('..');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fontCache = new Map(); // scan root -> fonts found there
// Frames live in the temp folder: webviews refused files under ~/Library/Application Support (space in path).
const FRAMES = path.join(require('os').tmpdir(), 'mainframe-vscode-frames');

let ctx;
let active; // the Preview that has focus, for the editor-title buttons

function setActive(p) {
  active = p;
  vscode.commands.executeCommand('setContext', 'mainframe.previewActive', !!p);
  vscode.commands.executeCommand('setContext', 'mainframe.previewMode', p && p.mode);
  vscode.commands.executeCommand('setContext', 'mainframe.previewKind', p && p.kind);
}

// One preview webview: Draft (instant HTML approximation) or Engine (frame rendered by the real engine).
class Preview {
  constructor(panel, doc, { customEditor = false } = {}) {
    this.panel = panel;
    this.customEditor = customEditor;
    this.mode = 'draft';
    this.engine = { ok: true, log: '', status: '', frame: null, job: null, scene: null };
    let draftTimer;
    let engineTimer;
    const draftSoon = () => { clearTimeout(draftTimer); draftTimer = setTimeout(() => this.mode === 'draft' && this.render(), 150); };
    // Engine frames come from files on disk, so they follow file changes in the project: saves here
    // (every typing pause with autosave) and edits made by other tools. Build output is ignored so a
    // render's own build cannot trigger the next render.
    const onDisk = (uri) => {
      if (/\.rcss$/i.test(uri.fsPath)) draftSoon();
      if (this.mode !== 'engine' || !this.project || !isInside(this.project, uri.fsPath)) return;
      if (isBuildOutput(uri.fsPath)) return;
      clearTimeout(engineTimer);
      engineTimer = setTimeout(() => this.runEngine(), 300);
    };
    const files = vscode.workspace.createFileSystemWatcher('**/*');
    this.subs = [
      files, files.onDidChange(onDisk), files.onDidCreate(onDisk), files.onDidDelete(onDisk),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === this.doc || /\.rcss$/i.test(e.document.uri.fsPath)) draftSoon();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('mainframe') && this.render()),
      panel.onDidChangeViewState(() => (panel.active ? setActive(this) : active === this && setActive(undefined))),
    ];
    panel.onDidDispose(() => {
      clearTimeout(draftTimer);
      clearTimeout(engineTimer);
      this.reset();
      this.subs.forEach((s) => s.dispose());
      if (active === this) setActive(undefined);
    });
    this.setDoc(doc);
  }

  reset() {
    if (this.engine.job) this.engine.job.cancel();
    if (this.engine.frame) fs.rmSync(this.engine.frame, { force: true });
    this.engine = { ok: true, log: '', status: '', frame: null, job: null, scene: null };
  }

  setDoc(doc) {
    const same = this.doc && this.doc.uri.fsPath === doc.uri.fsPath;
    this.doc = doc;
    this.kind = kindOf(doc.uri);
    this.project = findProject(doc.uri.fsPath);
    if (this.kind === 'scene') this.mode = 'engine'; // a scene has no Draft view
    if (!this.customEditor) {
      this.panel.title = `${this.mode === 'engine' ? 'Engine' : 'Preview'} ${path.basename(doc.uri.fsPath)}`;
      this.panel.iconPath = this.kind === 'scene' ? SCENE_ICON : ICON;
    }
    if (!same) this.reset();
    this.render();
    if (this.mode === 'engine' && !same) this.runEngine();
    if (this.panel.active) setActive(this);
  }

  setMode(mode) {
    if (this.kind === 'scene' || mode === this.mode) return;
    this.mode = mode;
    if (!this.customEditor) this.panel.title = `${mode === 'engine' ? 'Engine' : 'Preview'} ${path.basename(this.doc.uri.fsPath)}`;
    this.render();
    if (mode === 'engine') this.runEngine(); // files may have changed while in Draft
    setActive(this);
  }

  sceneKey() { return `mainframe.scene:${this.doc.uri.fsPath}`; }

  scene(list) {
    const saved = ctx.workspaceState.get(this.sceneKey());
    return list.includes(saved) ? saved : guessScene(this.doc.uri.fsPath, list, readProject(this.project).mainScene);
  }

  async pickScene() {
    if (!this.project) return;
    const list = listScenes(this.project);
    if (!list.length) return void vscode.window.showInformationMessage('No .mfscene files in this project.');
    const current = this.scene(list);
    const pick = await vscode.window.showQuickPick(
      list.map((s) => ({ label: path.basename(s, '.mfscene'), description: s === current ? `${s}  (current)` : s, scene: s })),
      { placeHolder: `Scene to render behind ${path.basename(this.doc.uri.fsPath)}` },
    );
    if (!pick) return;
    await ctx.workspaceState.update(this.sceneKey(), pick.scene);
    this.runEngine();
  }

  runEngine() {
    if (!this.project) return this.render();
    const fail = (log) => { Object.assign(this.engine, { ok: false, log, status: '' }); this.render(); };
    const configured = vscode.workspace.getConfiguration('mainframe').get('runProject');
    const runProject = configured || findRunProject(this.project);
    if (!runProject) return fail('No .csproj that calls GameHost.Run was found under the project.\nSet "mainframe.runProject" to the game\'s launcher project.');
    const list = listScenes(this.project);
    const scene = this.kind === 'scene' ? guessScene(this.doc.uri.fsPath, list) : this.scene(list);
    if (!scene) return fail('No .mfscene files in this project.');

    if (this.engine.job) this.engine.job.cancel();
    const hash = crypto.createHash('sha1').update(`${this.doc.uri.fsPath}|${scene}`).digest('hex').slice(0, 12);
    const out = path.join(FRAMES, `${hash}-${Date.now()}.png`);
    const job = renderQueued({ projectDir: this.project, runProject, scene, out });
    Object.assign(this.engine, { job, scene, status: 'Rendering…' });
    this.render();
    job.promise.then((r) => {
      if (this.engine.job !== job) return void fs.rmSync(out, { force: true }); // superseded
      if (r.ok && this.engine.frame) fs.rmSync(this.engine.frame, { force: true });
      Object.assign(this.engine, {
        job: null,
        ok: r.ok,
        log: r.log,
        frame: r.ok ? out : this.engine.frame,
        status: r.ok ? `Rendered ${new Date().toLocaleTimeString()}` : 'Render failed',
      });
      this.render();
    });
  }

  render() {
    const docPath = this.doc.uri.fsPath;
    this.rootDir = previewRoot(docPath, this.project, vscode.workspace.getWorkspaceFolder(this.doc.uri)?.uri.fsPath);
    this.panel.webview.options = {
      enableScripts: this.mode === 'draft', // only the Draft page's own nonce'd scaling script can run (CSP)
      localResourceRoots: [
        ...(vscode.workspace.workspaceFolders || []).map((f) => f.uri),
        vscode.Uri.file(this.rootDir),
        vscode.Uri.file(FRAMES),
      ],
    };
    this.panel.webview.html = this.mode === 'draft' ? this.draftHtml() : this.engineHtml();
  }

  draftHtml() {
    const w = this.panel.webview;
    if (!fontCache.has(this.rootDir)) fontCache.set(this.rootDir, findFonts(this.rootDir));
    const [sw, sh] = String(vscode.workspace.getConfiguration('mainframe').get('resolution', '1920x1080')).split('x').map(Number);
    const viewport = (this.project && readProject(this.project).resolution) || (sw > 0 && sh > 0 ? { width: sw, height: sh } : undefined);
    return convertRml(this.doc.getText(), {
      docPath: this.doc.uri.fsPath,
      rootDir: this.rootDir,
      fonts: fontCache.get(this.rootDir),
      viewport,
      nonce: crypto.randomBytes(16).toString('base64'),
      // Prefer the open (possibly unsaved) editor text so RCSS edits show live.
      readFile: (f) => vscode.workspace.textDocuments.find((d) => d.uri.fsPath === f)?.getText() ?? fs.readFileSync(f, 'utf8'),
      toUri: (f) => w.asWebviewUri(vscode.Uri.file(f)).toString(),
      cspSource: w.cspSource,
    });
  }

  engineHtml() {
    const w = this.panel.webview;
    const e = this.engine;
    let body;
    if (!this.project) {
      body = '<p class="msg">No <code>project.mfproj</code> found above this file, so there is no engine project to run. The Draft view still works.</p>';
    } else {
      const src = e.frame && w.asWebviewUri(vscode.Uri.file(e.frame)).toString();
      body = (e.frame ? `<img src="${esc(src)}" alt="Frame failed to load: ${esc(src)}">` : '')
        + (!e.ok && e.log ? `<pre>${esc(e.log)}</pre>` : '')
        + (!e.frame && !e.job && e.ok ? '<p class="msg">No frame yet.</p>' : '');
    }
    const status = [e.scene && path.basename(e.scene, '.mfscene'), e.status].filter(Boolean).join(' · ');
    return `<!DOCTYPE html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${w.cspSource}; style-src 'unsafe-inline';">
<style>
html,body{margin:0;height:100%;overflow:hidden;background:#1e1e1e;color:#ccc;font:13px system-ui,sans-serif}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
pre{position:absolute;inset:0;margin:0;padding:16px 16px 40px;overflow:auto;background:#1e1e1ee8;color:#f48771;white-space:pre-wrap;font:12px ui-monospace,monospace}
.msg{padding:16px}
.status{position:fixed;right:8px;bottom:8px;background:#000c;color:#fff;padding:4px 10px;border-radius:4px}
</style></head><body>${body}${status ? `<div class="status">${esc(status)}</div>` : ''}</body></html>`;
  }
}

// "Open Preview" / "Open Preview to the Side": one shared panel that follows the focused .rml/.mfscene file.
let side;

async function showPreview(uri, column) {
  const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
  if (!target || !kindOf(target)) return;
  const doc = await vscode.workspace.openTextDocument(target);
  if (side) {
    side.panel.reveal(column, true);
    side.setDoc(doc);
    return;
  }
  const panel = vscode.window.createWebviewPanel('mainframe.preview', 'Preview', { viewColumn: column, preserveFocus: true });
  side = new Preview(panel, doc);
  panel.onDidDispose(() => { side = undefined; });
}

function activate(context) {
  ctx = context;
  registerPlay(context);
  const onActive = (fn) => () => active && fn(active);
  context.subscriptions.push(
    vscode.commands.registerCommand('mainframe.showPreview', (uri) => showPreview(uri, vscode.ViewColumn.Active)),
    vscode.commands.registerCommand('mainframe.showPreviewToSide', (uri) => showPreview(uri, vscode.ViewColumn.Beside)),
    vscode.commands.registerCommand('mainframe.showEngine', onActive((p) => p.setMode('engine'))),
    vscode.commands.registerCommand('mainframe.showDraft', onActive((p) => p.setMode('draft'))),
    vscode.commands.registerCommand('mainframe.pickScene', onActive((p) => p.pickScene())),
    vscode.commands.registerCommand('mainframe.rerender', onActive((p) => p.runEngine())),
    vscode.window.onDidChangeActiveTextEditor((ed) => {
      if (side && ed && kindOf(ed.document.uri) && ed.document !== side.doc) side.setDoc(ed.document);
    }),
    // One-click mode: "*.rml": "mainframe.rmlPreview" in workbench.editorAssociations opens straight into the preview.
    vscode.window.registerCustomEditorProvider('mainframe.rmlPreview', {
      resolveCustomTextEditor(doc, panel) {
        panel.iconPath = ICON;
        new Preview(panel, doc, { customEditor: true }); // eslint-disable-line no-new
      },
    }),
    vscode.commands.registerCommand('mainframe.openSource', (uri) => {
      const target = uri instanceof vscode.Uri ? uri : active?.doc.uri;
      if (target) vscode.commands.executeCommand('vscode.openWith', target, 'default');
    }),
  );
}

module.exports = { activate, deactivate() {} };
