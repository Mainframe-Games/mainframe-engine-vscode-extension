# Mainframe VS Code Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn RML Preview into a "Mainframe" extension: engine-rendered previews for `.rml` and `.mfscene`, icons and JSON highlighting for Mainframe files.

**Architecture:** Plain-JS VS Code extension, no build step. Pure logic in small modules (`project.js`, `engine.js`) tested by `node test.js`; `extension.js` wires VS Code. Engine frames come from `dotnet run --project <game> -- --scene <s> --screenshot <png> --hidden --max-frames 30`.

**Tech Stack:** Node (VS Code extension host), VS Code API ^1.80, `@vscode/vsce` for packaging, vscode-icons custom icons.

**Spec:** `docs/superpowers/specs/2026-12-02-mainframe-extension-design.md`

## Global Constraints

- Extension name `mainframe-vscode`, display name "Mainframe", commands prefixed `mainframe.`.
- No npm runtime dependencies; Node built-ins only.
- Webview CSP: scripts only with the per-render nonce.
- Folder is not a git repo: "commit" steps are skipped.
- Engine command: `dotnet run --project <runProject> -- --scene <scene relative to project dir> --screenshot <out.png> --hidden --max-frames 30`, cwd = project dir (folder holding `project.mfproj`).

## Review Focus

1. `.rml` outside any Mainframe project (no `project.mfproj` above it): Draft works, Engine tab says "No project.mfproj found".
2. Engine run fails (build error, `dotnet` missing): panel shows the last ~40 lines of output, no endless spinner.
3. Several saves in a row: earlier run is killed; only the newest frame is shown.
4. Engine run hangs: killed after 60 s, reported as a timeout.
5. Remembered scene was deleted: fall back to the guessed scene.

---

### Task 1: Project discovery, rename, JSON highlighting

**Files:**
- Create: `project.js`
- Modify: `package.json` (name, displayName, command ids `rmlPreview.*` → `mainframe.*`, viewType `mainframe.rmlPreview`, setting `mainframe.resolution`, `languages` entry adding `.mfscene .mfres .mfproj` to `json`)
- Modify: `extension.js` (new ids; resolution from project)
- Test: `test.js`

**Interfaces:**
- Produces: `findProject(fromPath: string, exists = fs.existsSync) -> string | null` (dir holding `project.mfproj`, walking up); `readProject(dir) -> { mainScene?: string, resolution?: {width, height} }` (from `mainScene`, `ui.referenceResolution`).

- [ ] **Step 1: Tests** — `findProject('/ws/game/Assets/UI/hud1.rml', f => f === '/ws/game/project.mfproj') === '/ws/game'`; returns `null` when none exists; `readProject` on a temp dir with `{"mainScene":"Assets/Scenes/reel.mfscene","ui":{"referenceResolution":[1920,1080]}}` returns those values.
- [ ] **Step 2:** `node test.js` → fails (module missing).
- [ ] **Step 3:** Implement `project.js`; in `extension.js` viewport = `readProject(...).resolution` ?? `mainframe.resolution` setting. Update user `settings.json` association to `"*.rml": "mainframe.rmlPreview"`.
- [ ] **Step 4:** `node test.js` → `ok`.

### Task 2: Mainframe file icons

**Files:**
- Create: `icons/file_type_mfscene.svg`, `icons/file_type_mfres.svg`, `icons/file_type_mfproj.svg` (32×32, same window-tile shape as `file_type_rml.svg`, one colour + glyph each)
- Modify: README icon section; user `settings.json` `vsicons.associations.files` (+3 entries); copy to `~/Library/Application Support/Code/User/vsicons-custom-icons/`

- [ ] **Step 1:** Draw icons; check at 16 px and 96 px in the browser pane on a dark background.
- [ ] **Step 2:** Copy + settings; check Explorer shows them.

### Task 3: Engine runner + scene guess

**Files:**
- Create: `engine.js`
- Test: `test.js`

**Interfaces:**
- Consumes: `findProject`, `readProject`.
- Produces:
  - `findRunProject(projectDir) -> string | null`: `.csproj` under projectDir (skip `bin obj .mainframe`) whose folder has a `.cs` file containing `GameHost.Run`; setting `mainframe.runProject` overrides (in extension.js).
  - `listScenes(projectDir) -> string[]`: `.mfscene` paths relative to projectDir, sorted.
  - `guessScene(docPath, scenes, mainScene) -> string | undefined`: `.mfscene` doc → itself; else scene whose basename's trailing number equals the doc's (`hud1` → `shot1`); else `mainScene`; else `scenes[0]`.
  - `renderFrame({ projectDir, runProject, scene, out, timeoutMs = 60000 }) -> { promise: Promise<{ ok: boolean, log: string }>, cancel(): void }` via `child_process.spawn('dotnet', ...)`; `ok` = exit 0 and `out` exists; log keeps the last 40 lines.

- [ ] **Step 1: Tests** — `guessScene('/p/Assets/UI/hud3.rml', ['Assets/Scenes/reel.mfscene','Assets/Scenes/shot3.mfscene'], 'Assets/Scenes/reel.mfscene') === 'Assets/Scenes/shot3.mfscene'`; no number match → `mainScene`; `findRunProject` on a temp tree (`A/A.csproj` without, `B/B.csproj` + `B/Program.cs` with `GameHost.Run`) → `B/B.csproj`; `renderFrame` with a fake `dotnet` (PATH prepended to a temp script that sleeps 5 s) and `timeoutMs: 200` → `ok:false`, log mentions timeout; `cancel()` resolves `ok:false`.
- [ ] **Step 2:** `node test.js` → fails.
- [ ] **Step 3:** Implement `engine.js`.
- [ ] **Step 4:** `node test.js` → `ok`; real run: `renderFrame` on a sample game's `shot1` writes a 1920×1080 PNG.

### Task 4: Draft / Engine panel modes

**Files:**
- Modify: `extension.js`, `convert.js` (only if a shared toolbar needs injecting), `package.json` (`mainframe.showPreviewToSide` also for `resourceExtname == .mfscene`; `.mfscene` opens Engine mode directly)

**Interfaces:**
- Consumes: Task 1 + Task 3 functions.
- Webview → extension messages: `{ type: 'mode', mode: 'draft' | 'engine' }`, `{ type: 'scene', scene }`. Scene choice stored in `context.workspaceState` under `mainframe.scene:<docPath>`.

- [ ] **Step 1:** Toolbar (fixed, top of webview, outside the scaled game area): Draft | Engine toggle, scene `<select>` (Engine only), status text ("Rendering…", "Rendered 02:01:13", error). Draft = current HTML. Engine = `<img>` of the frame (URI + `?t=<mtime>` to bust cache), scaled to fit.
- [ ] **Step 2:** Render triggers: switching to Engine, changing scene, `onDidSaveTextDocument` for any file inside the project dir. Cancel the in-flight run first. Frames saved under `context.globalStorageUri/frames/<hash of doc+scene>.png`.
- [ ] **Step 3:** Review Focus 1, 2, 5 handled in this wiring (no project → message; failed run → `<pre>` log; stale scene → guess).
- [ ] **Step 4:** Package, install, check in VS Code on a sample game: hud1 Engine shows the shot1 frame; edit `hud.rcss` + save → new frame; `shot2.mfscene` preview button → frame.
