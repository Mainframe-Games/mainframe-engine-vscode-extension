// Finds font files so the preview can load the same faces the engine registers in code.
const fs = require('fs');
const path = require('path');

// Family/style from a TTF/OTF 'name' table, so @font-face matches the family RCSS asks for.
function fontInfo(buf) {
  const numTables = buf.readUInt16BE(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (buf.toString('latin1', rec, rec + 4) !== 'name') continue;
    const off = buf.readUInt32BE(rec + 8);
    const count = buf.readUInt16BE(off + 2);
    const strings = off + buf.readUInt16BE(off + 4);
    const names = {};
    for (let j = 0; j < count; j++) {
      const r = off + 6 + j * 12;
      const platform = buf.readUInt16BE(r);
      const id = buf.readUInt16BE(r + 6);
      const raw = Buffer.from(buf.subarray(strings + buf.readUInt16BE(r + 10), strings + buf.readUInt16BE(r + 10) + buf.readUInt16BE(r + 8)));
      const text = platform === 1 ? raw.toString('latin1') : raw.swap16().toString('utf16le');
      if (!names[id] || platform === 3) names[id] = text;
    }
    const family = names[16] || names[1];
    const sub = names[17] || names[2] || '';
    if (!family) return null;
    return { family, weight: /bold|black|heavy/i.test(sub) ? 700 : 400, style: /italic|oblique/i.test(sub) ? 'italic' : 'normal' };
  }
  return null;
}

const SKIP = new Set(['node_modules', '.git', 'bin', 'obj', 'build', 'out', 'Library', 'Temp']);

// shortcut: depth 6 / 100 fonts cap keeps huge workspaces fast; raise if fonts live deeper.
function findFonts(root, depth = 6, found = []) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (found.length >= 100) break;
    const p = path.join(root, e.name);
    if (e.isDirectory()) {
      if (depth > 0 && !SKIP.has(e.name) && !e.name.startsWith('.')) findFonts(p, depth - 1, found);
    } else if (/\.(ttf|otf)$/i.test(e.name)) {
      try {
        const info = fontInfo(fs.readFileSync(p));
        if (info) found.push({ ...info, file: p });
      } catch { /* not a readable font: skip */ }
    }
  }
  return found;
}

module.exports = { fontInfo, findFonts };
