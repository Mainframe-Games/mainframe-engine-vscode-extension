// Locates the Mainframe project (the folder holding project.mfproj) a file belongs to.
const fs = require('fs');
const path = require('path');

function findProject(fromPath, exists = fs.existsSync) {
  for (let d = path.dirname(fromPath); ; d = path.dirname(d)) {
    if (exists(path.join(d, 'project.mfproj'))) return d;
    if (d === path.dirname(d)) return null;
  }
}

function readProject(dir) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(dir, 'project.mfproj'), 'utf8'));
    const r = p.ui && p.ui.referenceResolution;
    return {
      mainScene: p.mainScene,
      resolution: Array.isArray(r) && r[0] > 0 && r[1] > 0 ? { width: r[0], height: r[1] } : undefined,
    };
  } catch {
    return {};
  }
}

// Folder the preview may load files from (and scans for fonts): the project, else the workspace folder,
// else the document's own folder. Never "/", which would expose and scan the whole disk.
function previewRoot(docPath, project, workspaceDir) {
  return project || workspaceDir || path.dirname(docPath);
}

module.exports = { findProject, readProject, previewRoot };
