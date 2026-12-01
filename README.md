# Mainframe for VS Code

Tools for Mainframe engine projects: see UI and scenes as the engine draws them, without leaving the editor.

## Previews

- **`.rml` files** open straight into a preview (with `"*.rml": "mainframe.rmlPreview"` in `workbench.editorAssociations`), or use the preview button / `Cmd+K V`. `Open Source` (top right) goes back to the text.
- **`.mfscene` files** open as JSON; the preview button / `Cmd+K V` shows the engine render of that scene.
- Title-bar buttons on a preview:
  - **Show Engine Render / Show Draft Preview**: switch between the two views (scenes only have Engine).
  - **Choose Scene…**: which scene renders behind this `.rml`. Default: same number (`hud1.rml` → `shot1.mfscene`), else the project's `mainScene`. Remembered per file.
  - **Render Again**.

### Engine view

Runs the game and saves one frame:

```bash
dotnet run --project <launcher.csproj> -- --scene <scene> --screenshot <png> --hidden --max-frames 30 --no-log-file
```

- Pixel-exact: the real RmlUi, real scene, real fonts. ~3–6 s per frame.
- Re-renders when any file in the project changes (saves here, or edits by other tools). Build output (`bin/`, `obj/`, `.mainframe/`) is ignored. A newer change cancels the render in progress.
- The project is the nearest folder above the file with `project.mfproj`. The launcher is the `.csproj` whose code calls `GameHost.Run`; override with `mainframe.runProject`.
- Frames are written to the system temp folder (`mainframe-vscode-frames`).

### Draft view

Instant HTML approximation of the RML/RCSS, updated as you type:

- Laid out at `ui.referenceResolution` from `project.mfproj` (or `mainframe.resolution`), scaled to fit the pane.
- Handled: `dp` units, `decorator: image(...)`, `horizontal-/vertical-gradient` decorators, 0-255 `rgba()` alpha, RCSS border shorthands, RmlUi tween names in animations, RmlUi's "no default styles" behaviour, relative paths and `/Assets/...` paths.
- Fonts: every `.ttf`/`.otf` in the project is loaded under its real family name.
- Not handled: `<template>`, `@spritesheet`, `tiled-box` and other decorators, data bindings, custom engine elements, the scene behind the HUD (use Engine for that).

## Files

- `.mfscene`, `.mfres`, `.mfproj` are highlighted, folded and formatted as JSON.
- Icons (vscode-icons theme): copy `icons/*.svg` to `~/Library/Application Support/Code/User/vsicons-custom-icons/` and add to settings:

```json
"vsicons.associations.files": [
  { "icon": "rml", "extensions": ["rml"], "format": "svg" },
  { "icon": "rcss", "extensions": ["rcss"], "format": "svg" },
  { "icon": "mfscene", "extensions": ["mfscene"], "format": "svg" },
  { "icon": "mfres", "extensions": ["mfres"], "format": "svg" },
  { "icon": "mfproj", "extensions": ["mfproj"], "format": "svg" }
]
```

## Build / install

```bash
node test.js
npm run package
code --install-extension mainframe-vscode-*.vsix
```
