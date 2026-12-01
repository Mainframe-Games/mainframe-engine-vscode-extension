// Self-check for the converter: node test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { convertRml, convertRcss } = require('./convert');

const id = (p) => p;
assert.strictEqual(convertRcss('width: 10dp; height:1.5dp;', id), 'width: 10px; height:1.5px;');
assert.match(convertRcss('decorator: image(a.png flip-horizontal);', id), /background-image:url\("a\.png"\);background-size:100% 100%/);
assert.match(convertRcss('decorator: horizontal-gradient( #f00 #00f );', id), /linear-gradient\(to right,#f00,#00f\)/);
assert.strictEqual(convertRcss('border: 2dp #fff; border-left: 1px red solid; border-radius: 3dp;', id),
  'border: 2px #fff solid; border-left: 1px red solid; border-radius: 3px;');
assert.strictEqual(convertRcss('color: rgba(255, 0, 0, 255);', id), 'color: rgba(255,0,0,1.000);');
assert.strictEqual(convertRcss('color: rgba(255, 0, 0, 0.5);', id), 'color: rgba(255, 0, 0, 0.5);');

const files = { '/proj/ui/hud.rcss': 'body { width: 200dp; background: url(img/bg.png); }' };
const out = convertRml(
  `<rml><head><link type="text/rcss" href="hud.rcss"/><link type="text/template" href="t.rml"/></head>
   <body><div id="a"/><img src="icon.png"/><p style="margin: 4dp">hi</p></body></rml>`,
  {
    docPath: '/proj/ui/hud1.rml',
    rootDir: '/proj',
    readFile: (f) => { if (!(f in files)) throw new Error('missing'); return files[f]; },
    toUri: (f) => 'URI:' + f.split(path.sep).join('/'),
    cspSource: 'CSP',
  },
);
assert.ok(!/<\/?rml/.test(out), 'rml tags stripped');
assert.ok(out.includes('<div id="a"></div>'), 'self-closing div expanded');
assert.ok(out.includes('<img src="URI:/proj/ui/icon.png">'), 'img resolved, stays void');
assert.ok(out.includes('width: 200px') && out.includes('url("URI:/proj/ui/img/bg.png")'), 'rcss inlined + resolved');
assert.ok(!out.includes('t.rml'), 'template link dropped');
assert.ok(out.includes('margin: 4px'), 'inline style converted');
assert.ok(out.indexOf('Content-Security-Policy') < out.indexOf('width: 200px'), 'reset prelude before document styles');
assert.strictEqual(convertRcss('animation: 0.7s cubic-in-out infinite alternate pulse;', id), 'animation: 0.7s ease-in-out infinite alternate pulse;');

// "/Assets/..." resolves from the nearest ancestor of the document that has it (Mainframe's game/ folder).
const game = { '/ws/game/Assets/UI/hud.rcss': '.p { color: red; }', '/ws/game/Assets/Art/a.png': '' };
const abs = convertRml('<head><link type="text/rcss" href="/Assets/UI/hud.rcss"/></head><body><img src="/Assets/Art/a.png"/></body>', {
  docPath: '/ws/game/Assets/UI/hud1.rml',
  rootDir: '/ws',
  exists: (f) => f in game,
  readFile: (f) => game[f],
  toUri: (f) => 'URI:' + f,
  cspSource: 'CSP',
  fonts: [{ family: 'Poetsen One', weight: 400, style: 'normal', file: '/ws/game/f.ttf' }],
  viewport: { width: 1920, height: 1080 },
  nonce: 'N',
});
assert.ok(abs.includes('.p { color: red; }'), 'absolute rcss found under game/');
assert.ok(abs.includes('src="URI:/ws/game/Assets/Art/a.png"'), 'absolute img found under game/');
assert.ok(abs.includes('@font-face{font-family:"Poetsen One"') && abs.includes('URI:/ws/game/f.ttf'), 'font face emitted');
assert.ok(abs.includes("script-src 'nonce-N'") && abs.includes('innerWidth/1920'), 'viewport scaling script');
console.log('ok');

// --- project.js
const os = require('os');
const { findProject, readProject } = require('./project');
assert.strictEqual(findProject('/ws/game/Assets/UI/hud1.rml', (f) => f === '/ws/game/project.mfproj'), '/ws/game');
assert.strictEqual(findProject('/ws/game/Assets/UI/hud1.rml', () => false), null);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-'));
fs.writeFileSync(path.join(tmp, 'project.mfproj'), JSON.stringify({ mainScene: 'Assets/Scenes/reel.mfscene', ui: { referenceResolution: [1920, 1080] } }));
assert.deepStrictEqual(readProject(tmp), { mainScene: 'Assets/Scenes/reel.mfscene', resolution: { width: 1920, height: 1080 } });
assert.deepStrictEqual(readProject(path.join(tmp, 'nope')), {});
console.log('ok project');

// --- engine.js
(async () => {
  const { guessScene, findRunProject, listScenes, renderFrame } = require('./engine');
  const scenes = ['Assets/Scenes/reel.mfscene', 'Assets/Scenes/shot3.mfscene'];
  assert.strictEqual(guessScene('/p/Assets/UI/hud3.rml', scenes, 'Assets/Scenes/reel.mfscene'), 'Assets/Scenes/shot3.mfscene');
  assert.strictEqual(guessScene('/p/Assets/UI/menu.rml', scenes, 'Assets/Scenes/reel.mfscene'), 'Assets/Scenes/reel.mfscene');
  assert.strictEqual(guessScene('/p/Assets/UI/menu.rml', scenes, undefined), 'Assets/Scenes/reel.mfscene');
  assert.strictEqual(guessScene('/p/Assets/Scenes/shot3.mfscene', scenes, 'Assets/Scenes/reel.mfscene'), 'Assets/Scenes/shot3.mfscene');

  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'mfp-'));
  const put = (rel, text = '') => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), text); };
  put('A/A.csproj'); put('A/Lib.cs', 'class Lib {}');
  put('B/B.csproj'); put('B/Program.cs', 'return GameHost.Run(args, typeof(X).Assembly);');
  put('B/bin/Debug/C.csproj'); put('Assets/Scenes/z.mfscene', '{}'); put('Assets/Scenes/a.mfscene', '{}');
  assert.strictEqual(findRunProject(proj), path.join('B', 'B.csproj'));
  assert.deepStrictEqual(listScenes(proj), ['Assets/Scenes/a.mfscene', 'Assets/Scenes/z.mfscene']);

  // Fake dotnet on PATH: writes the --screenshot file, or hangs when FAKE_HANG is set.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'mfbin-'));
  fs.writeFileSync(path.join(bin, 'dotnet'), '#!/bin/sh\n[ -n "$FAKE_HANG" ] && sleep 5\nwhile [ $# -gt 0 ]; do [ "$1" = --screenshot ] && touch "$2"; shift; done\necho rendered\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const out = path.join(proj, 'frames', 'f.png');
  const okRun = await renderFrame({ projectDir: proj, runProject: 'B/B.csproj', scene: 'Assets/Scenes/a.mfscene', out }).promise;
  assert.ok(okRun.ok && fs.existsSync(out) && okRun.log.includes('rendered'), 'success writes the frame');
  process.env.FAKE_HANG = '1';
  const slow = await renderFrame({ projectDir: proj, runProject: 'B/B.csproj', scene: 's', out, timeoutMs: 200 }).promise;
  assert.ok(!slow.ok && /timed out/.test(slow.log), 'timeout reported');
  const job = renderFrame({ projectDir: proj, runProject: 'B/B.csproj', scene: 's', out });
  job.cancel();
  const cancelled = await job.promise;
  assert.ok(!cancelled.ok && /cancelled/.test(cancelled.log), 'cancel reported');
  delete process.env.FAKE_HANG;
  console.log('ok engine');
})().catch((e) => { console.error(e); process.exit(1); });

// --- review fixes
(async () => {
  await new Promise((r) => setTimeout(r, 1500)); // let the engine block above finish with PATH/FAKE_HANG
  const { renderFrame, renderQueued, isBuildOutput } = require('./engine');
  const { previewRoot } = require('./project');
  assert.ok(isBuildOutput('/p/B/obj') && isBuildOutput('/p/B/bin/Debug/x.dll') && isBuildOutput('/p/.mainframe'), 'build folders and their contents');
  assert.ok(!isBuildOutput('/p/Assets/UI/hud.rcss') && !isBuildOutput('/p/objects/a.png'), 'normal files');
  assert.strictEqual(previewRoot('/tmp/x/hud.rml', null, undefined), '/tmp/x', 'loose file: its own folder, not /');
  assert.strictEqual(previewRoot('/ws/game/UI/hud.rml', '/ws/game', '/ws'), '/ws/game');
  assert.strictEqual(previewRoot('/ws/ui/hud.rml', null, '/ws'), '/ws');

  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'mfq-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'mfqbin-'));
  const log = path.join(proj, 'runs.log');
  // Ignores SIGTERM (like a game that hangs on shutdown) when FAKE_TRAP is set; logs start/end otherwise.
  fs.writeFileSync(path.join(bin, 'dotnet'), `#!/bin/sh\n[ -n "$FAKE_TRAP" ] && trap '' TERM && sleep 30\necho start >> ${log}\nsleep 0.3\necho end >> ${log}\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;

  process.env.FAKE_TRAP = '1';
  const stuck = renderFrame({ projectDir: proj, runProject: 'x.csproj', scene: 's', out: path.join(proj, 'a.png'), timeoutMs: 200 });
  await stuck.promise;
  const exitedInTime = await Promise.race([stuck.exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 5000))]);
  assert.ok(exitedInTime, 'a process ignoring SIGTERM is SIGKILLed after the grace period');
  delete process.env.FAKE_TRAP;

  const a = renderQueued({ projectDir: proj, runProject: 'x.csproj', scene: 's', out: path.join(proj, 'a.png') });
  const b = renderQueued({ projectDir: proj, runProject: 'x.csproj', scene: 's', out: path.join(proj, 'b.png') });
  await Promise.all([a.promise, b.promise]);
  assert.strictEqual(fs.readFileSync(log, 'utf8'), 'start\nend\nstart\nend\n', 'one run per project at a time');
  console.log('ok review fixes');
})().catch((e) => { console.error(e); process.exit(1); });
