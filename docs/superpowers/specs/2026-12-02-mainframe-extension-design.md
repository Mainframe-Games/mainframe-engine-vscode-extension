# Mainframe VS Code extension — design

## Intent
Turn the RML Preview extension into a Mainframe engine extension: see what UI and scenes look like *in the engine*
without leaving VS Code, and make Mainframe files recognisable (icons) and readable (highlighting).

## Goals
- `.rml` preview gets an **Engine** view: the real engine renders the scene with the current HUD, shown in the preview.
- `.mfscene` files get an engine preview too (button / `Cmd+K V`), since it is the same machinery.
- Icons for `.mfscene`, `.mfres`, `.mfproj` (plus the existing `.rml`, `.rcss`).
- JSON highlighting, folding and formatting for `.mfscene`, `.mfres`, `.mfproj`.

## Non-goals
- Re-implementing the engine renderer in the browser.
- JSON schemas / autocomplete for Mainframe files (possible later).
- Editing scenes visually.

## Approaches considered
- **A. Engine render on save (chosen by user).** `dotnet run -- --scene S --screenshot out.png --hidden --max-frames 30`
  (~3 s measured on a sample game, incl. no-op build). Pixel-exact: real RmlUi, real scene. Updates on save.
- B. Live HTML HUD over a HUD-less engine frame. Live typing, but HUD stays approximate and needs a new engine/game
  "hide UI" flag. Rejected.

## Design
- **Preview panel modes**: a toggle at the top — **Draft** (current instant HTML preview) and **Engine**.
  Engine shows the last engine frame, a "rendering…" state while a run is in flight, and the engine's error output if
  the run fails.
- **When it renders**: on opening Engine mode, and on save of any file under the Mainframe project folder
  (`.rml`, `.rcss`, `.cs`, `.mfscene`, art…). A new save cancels the in-flight run.
- **Which scene goes with a `.rml`**: a scene dropdown in the panel listing the project's `.mfscene` files.
  Default guess: the scene whose name has the same number as the `.rml` (`hud1.rml` → `shot1.mfscene`), else
  `mainScene` from `project.mfproj`. The choice is remembered per `.rml` file.
- **Finding the project**: nearest ancestor folder with `project.mfproj`. Runnable project: the `.csproj` in that
  folder tree whose code calls `GameHost.Run` (e.g. `MyGame.Desktop`); override with setting
  `mainframe.runProject`.
- **Resolution**: Draft mode reads `ui.referenceResolution` from `project.mfproj` (falls back to the existing setting).
- **Icons**: same window-tile family as the RML/RCSS icons, one colour + glyph per type; installed through the
  vscode-icons custom-icon folder like today.
- **Highlighting**: the extension adds `.mfscene`, `.mfres`, `.mfproj` to VS Code's built-in `json` language.
- **Name**: extension renamed to "Mainframe" (`mainframe-vscode`); commands move to a `mainframe.` prefix.
  The repo folder stays `~/dev/rmlui-viewer` (my call; easy to move later).

## Left to the builder
- Exact icon glyphs and colours.
- Temp file location for frames (extension storage folder).
