// Installs this working tree (committed or not) into your own VS Code as "Mainframe Engine Extension (Dev)",
// version <next patch>-dev.<timestamp>, replacing the Marketplace build. A VSIX install is pinned, so the
// Marketplace never auto-updates over it. Run `npm run install-dev` again after changes, then reload windows.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainframe-ext-dev-'));
try {
  fs.cpSync(root, tmp, { recursive: true, filter: (src) => !/[\\/](\.git|node_modules)$/.test(src) && !src.endsWith('.vsix') });
  const pkgPath = path.join(tmp, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 12); // YYYYMMDDHHmm
  pkg.version = `${major}.${minor}.${patch + 1}-dev.${stamp}`;
  pkg.displayName += ' (Dev)';
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));

  const vsix = path.join(tmp, 'dev.vsix');
  const opts = { cwd: tmp, stdio: 'inherit', shell: process.platform === 'win32' };
  execFileSync('npx', ['--yes', '@vscode/vsce', 'package', '-o', vsix], opts);
  execFileSync('code', ['--install-extension', vsix, '--force'], opts);
  console.log(`\nInstalled ${pkg.publisher}.${pkg.name} ${pkg.version}. Run "Developer: Reload Window" in open VS Code windows.`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
