// Runs the game through the engine to capture one frame of a scene (`--screenshot`).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SKIP = new Set(['bin', 'obj', '.mainframe', 'node_modules', '.git', '.superpowers']);

function walk(dir, visit, depth = 6) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0 && !SKIP.has(e.name)) walk(p, visit, depth - 1); } else visit(p);
  }
}

// The .csproj (relative to projectDir) whose code starts the game, i.e. calls GameHost.Run.
function findRunProject(projectDir) {
  const csprojs = [];
  walk(projectDir, (p) => p.endsWith('.csproj') && csprojs.push(p));
  for (const proj of csprojs.sort()) {
    let found = false;
    walk(path.dirname(proj), (p) => {
      if (!found && p.endsWith('.cs') && fs.readFileSync(p, 'utf8').includes('GameHost.Run')) found = true;
    });
    if (found) return path.relative(projectDir, proj);
  }
  return null;
}

function listScenes(projectDir) {
  const scenes = [];
  walk(projectDir, (p) => p.endsWith('.mfscene') && scenes.push(path.relative(projectDir, p).split(path.sep).join('/')));
  return scenes.sort();
}

const trailingNumber = (p) => (path.basename(p).replace(/\.[^.]+$/, '').match(/(\d+)$/) || [])[1];

// Scene to render behind a document: the scene itself, else the one with the same number (hud1 -> shot1),
// else the project's main scene, else the first one.
function guessScene(docPath, scenes, mainScene) {
  const norm = docPath.split(path.sep).join('/');
  if (norm.endsWith('.mfscene')) {
    const self = scenes.find((s) => norm.endsWith('/' + s) || norm === s);
    if (self) return self;
  }
  const n = trailingNumber(docPath);
  const same = n && scenes.find((s) => trailingNumber(s) === n);
  return same || mainScene || scenes[0];
}

// VS Code started from the Dock may not have dotnet on PATH: check PATH, then the usual install folders.
function findDotnet() {
  const dirs = [...(process.env.PATH || '').split(path.delimiter), '/usr/local/share/dotnet', '/opt/homebrew/bin',
    path.join(process.env.HOME || '', '.dotnet')];
  for (const d of dirs) if (d && fs.existsSync(path.join(d, 'dotnet'))) return path.join(d, 'dotnet');
  return 'dotnet';
}

function renderFrame({ projectDir, runProject, scene, out, timeoutMs = 60000 }) {
  let child;
  let finish;
  let markExited;
  const exited = new Promise((r) => { markExited = r; }); // resolves once the process is really gone
  const lines = [];
  const promise = new Promise((resolve) => {
    let done = false;
    let timer;
    // `dotnet run` starts the game as its own child: kill the whole process group, not just dotnet.
    // SIGTERM first; a game that ignores it (hung main loop) gets SIGKILL after a grace period.
    const signal = (sig) => {
      if (process.platform === 'win32') return void spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)]);
      try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } }
    };
    const kill = () => {
      signal('SIGTERM');
      const force = setTimeout(() => signal('SIGKILL'), 2000);
      exited.then(() => clearTimeout(force));
    };
    finish = (ok, note) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (note) lines.push(note);
      if (!ok && child && child.exitCode === null) kill();
      resolve({ ok, log: lines.filter((l) => l.trim()).slice(-40).join('\n') });
    };
    try {
      fs.rmSync(out, { force: true });
      fs.mkdirSync(path.dirname(out), { recursive: true });
    } catch (e) {
      markExited(); // nothing started, so the per-project queue must not wait on it
      return finish(false, `cannot write the frame: ${e.message}`);
    }
    child = spawn(findDotnet(), ['run', '--project', runProject, '--', '--scene', scene, '--screenshot', out, '--hidden', '--max-frames', '30', '--no-log-file'],
      { cwd: projectDir, detached: process.platform !== 'win32' });
    const take = (d) => { lines.push(...String(d).split('\n')); if (lines.length > 400) lines.splice(0, lines.length - 400); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', () => markExited());
    child.on('error', (e) => markExited() || finish(false, e.code === 'ENOENT' ? 'dotnet not found (install the .NET SDK or add it to PATH)' : String(e)));
    child.on('close', (code) => finish(code === 0 && fs.existsSync(out), code === 0 ? (fs.existsSync(out) ? undefined : 'the game exited without saving a frame') : `exit code ${code}`));
    timer = setTimeout(() => finish(false, `timed out after ${timeoutMs / 1000}s`), timeoutMs);
  });
  return { promise, exited, cancel: () => finish(false, 'cancelled') };
}

// One engine run per project at a time: a second build of the same project races the first on obj/bin,
// and so does a build started while a cancelled one is still writing. Each run waits for the previous
// run in that project to exit.
const busy = new Map();
function renderQueued(opts) {
  const prev = busy.get(opts.projectDir) || Promise.resolve();
  let job;
  let cancelled = false;
  const promise = prev.then(() => {
    if (cancelled) return { ok: false, log: 'cancelled' };
    job = renderFrame(opts);
    return job.promise;
  });
  const exited = promise.then(() => job && job.exited);
  busy.set(opts.projectDir, exited);
  exited.then(() => busy.get(opts.projectDir) === exited && busy.delete(opts.projectDir));
  return { promise, exited, cancel: () => { cancelled = true; if (job) job.cancel(); } };
}

// Folders the game's own build writes (and the folders themselves): changes there must not trigger a render.
const isBuildOutput = (p) => /[\\/](bin|obj|\.mainframe|\.git|\.vs)([\\/]|$)|\.log$/i.test(p);

module.exports = { findRunProject, listScenes, guessScene, renderFrame, renderQueued, isBuildOutput, findDotnet };
