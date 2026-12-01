// Play / Debug: build the game's launcher project, then start it under the C# debugger (coreclr from the
// C# extension), which handles breakpoints in the game's and the engine's .cs files.
const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');
const { findProject } = require('./project');
const { findRunProject, findDotnet } = require('./engine');

const PROJECTS_EXCLUDE = '**/{bin,obj,builds,node_modules,.git}/**';
const sessions = new Set(); // running Play/Debug sessions

const listProjects = async () =>
  (await vscode.workspace.findFiles('**/project.mfproj', PROJECTS_EXCLUDE)).map((u) => path.dirname(u.fsPath)).sort();

// The project of the focused tab's file (text or preview), else the only one in the workspace, else ask.
async function pickProject() {
  const uri = vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
  const own = uri && uri.scheme === 'file' && findProject(uri.fsPath);
  if (own) return own;
  const all = await listProjects();
  if (all.length <= 1) return all[0];
  const pick = await vscode.window.showQuickPick(
    all.map((dir) => ({ label: path.basename(dir), description: vscode.workspace.asRelativePath(dir), dir })),
    { placeHolder: 'Mainframe project to run' },
  );
  return pick && pick.dir;
}

// `dotnet build` as a task: output in a terminal, compile errors in the Problems panel.
function build(projectDir, runProject) {
  const task = new vscode.Task({ type: 'mainframe' }, vscode.TaskScope.Workspace, 'Build Game', 'mainframe',
    new vscode.ProcessExecution(findDotnet(), ['build', runProject], { cwd: projectDir }), '$msCompile');
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Silent, clear: true };
  return new Promise((resolve) => {
    const sub = vscode.tasks.onDidEndTaskProcess((e) => {
      if (e.execution.task.source !== 'mainframe') return;
      sub.dispose();
      resolve(e.exitCode === 0);
    });
    vscode.tasks.executeTask(task).then(undefined, (err) => { sub.dispose(); resolve(false); vscode.window.showErrorMessage(String(err)); });
  });
}

const targetPath = (projectDir, runProject) => new Promise((resolve) => {
  execFile(findDotnet(), ['msbuild', runProject, '-getProperty:TargetPath'], { cwd: projectDir },
    (err, out) => resolve(err ? null : out.trim()));
});

// scene: a .mfscene Uri to start in (passed as --scene), else the project's main scene.
async function play({ debug, scene }) {
  if (!vscode.extensions.getExtension('ms-dotnettools.csharp')) {
    const choice = await vscode.window.showErrorMessage('Play and Debug need the C# extension (ms-dotnettools.csharp).', 'Show Extension');
    if (choice) vscode.commands.executeCommand('workbench.extensions.search', 'ms-dotnettools.csharp');
    return;
  }
  const projectDir = scene ? findProject(scene.fsPath) : await pickProject();
  if (!projectDir) return void vscode.window.showInformationMessage(`No project.mfproj found ${scene ? 'above this scene' : 'in this workspace'}.`);
  const runProject = vscode.workspace.getConfiguration('mainframe').get('runProject') || findRunProject(projectDir);
  if (!runProject) return void vscode.window.showErrorMessage('No .csproj that calls GameHost.Run was found. Set "mainframe.runProject" to the game\'s launcher project.');

  // Pressing Play again restarts the game instead of opening a second window.
  await Promise.all([...sessions].map((s) => vscode.debug.stopDebugging(s)));

  const built = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: `Building ${path.basename(runProject, '.csproj')}…` },
    () => build(projectDir, runProject),
  );
  if (!built) return void vscode.window.showErrorMessage('Game build failed. See the Problems panel and the "Build Game" terminal.');
  const program = await targetPath(projectDir, runProject);
  if (!program) return void vscode.window.showErrorMessage(`Could not find the built program of ${runProject}.`);

  await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(vscode.Uri.file(projectDir)), {
    type: 'coreclr',
    request: 'launch',
    name: `${debug ? 'Debug' : 'Play'} ${scene ? path.basename(scene.fsPath) : path.basename(projectDir)}`,
    program,
    args: scene ? ['--scene', path.relative(projectDir, scene.fsPath).split(path.sep).join('/')] : [],
    cwd: projectDir, // same working folder as the Engine preview's `dotnet run`
    console: 'internalConsole',
    mainframe: true,
  }, { noDebug: !debug });
}

function registerPlay(context) {
  const refresh = async () => vscode.commands.executeCommand('setContext', 'mainframe.hasProject', (await listProjects()).length > 0);
  const watcher = vscode.workspace.createFileSystemWatcher('**/project.mfproj', false, true, false);
  refresh();
  context.subscriptions.push(
    watcher, watcher.onDidCreate(refresh), watcher.onDidDelete(refresh),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    vscode.debug.onDidStartDebugSession((s) => s.configuration.mainframe && sessions.add(s)),
    vscode.debug.onDidTerminateDebugSession((s) => sessions.delete(s)),
    vscode.commands.registerCommand('mainframe.play', () => play({ debug: false })),
    vscode.commands.registerCommand('mainframe.debug', () => play({ debug: true })),
    // From the editor title (uri given) or the palette (the active .mfscene editor).
    vscode.commands.registerCommand('mainframe.playScene', (uri) => {
      const scene = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
      if (scene && scene.fsPath.toLowerCase().endsWith('.mfscene')) play({ debug: false, scene });
    }),
  );
}

module.exports = { registerPlay };
