# mdlite

A desktop app for browsing, searching and editing a folder of Markdown notes. Built with Tauri: the UI is React, the filesystem work is native Rust. No server, no browser tab.

## Docs

The [documentation index](docs/README.md) is the canonical list. It gives the reading order and says which page owns each topic. Start with [Features](docs/features.md) to use the app, [Architecture](docs/architecture.md) to see how it works, and [Development](docs/development.md) to build it.

## Run

Requires [mise](https://mise.jdx.dev). Run `mise install` to get the Node.js 26 and Rust 1.99 pinned in `mise.toml`; the machine needs no separate Node or rustup install. macOS needs the Xcode command line tools, Windows the MSVC build tools.

```bash
mise install
npm install
npm run dev          # dev window with hot reload
```

Build a release bundle with one command:

```bash
npm run build:app   # .app on macOS, NSIS installer on Windows
```

The command installs the npm dependencies first when `node_modules` is missing or out of date, then builds the bundle.

The macOS bundle lands in `src-tauri/target/release/bundle/macos/mdlite.app` (~23 MB). Open it with `open src-tauri/target/release/bundle/macos/mdlite.app`, or drag it to `/Applications`.

Other targets: `bundle:win`, `bundle:win:msi`, `bundle:dmg`. They check dependencies the same way. `bundle:dmg` needs a signed-in desktop session because it drives Finder through AppleScript.

Windows builds must run on Windows; Tauri does not cross-compile. The NSIS installer lands in `src-tauri/target/release/bundle/nsis/`, and CI builds both bundles on a tag. See [Development](docs/development.md) for the Windows prerequisites and bundle commands.

## How it is put together

The Rust process owns the filesystem; the webview only renders the UI.

```
src-tauri/            Rust backend
  src/paths.rs        path jail and ignore rules
  src/gitignore.rs    enclosing-repo .gitignore rules for the tree walk
  src/tree.rs         directory walk with sizes and mtimes
  src/files.rs        read, write with mtime conflict, trash, uploads
  src/search.rs       ripgrep wrapper plus a pure-Rust fallback
  src/watch.rs        recursive watcher, debounced, emits fs-change
  src/settings.rs     editor settings and shortcut overrides
  src/state.rs        root list, active roots and settings persisted to the config file
  src/bundle.rs       .mdlite export and import (zip)
  src/lib.rs          27 Tauri commands
src/                  React app
  api.ts              the only seam: invoke() calls into Rust
  components/         FileTree, FolderView, MarkdownView, MediaView,
                      ExcalidrawView, Editor, Palette, SettingsView, TrashView,
                      DialogHost, BundleExportDialog, ContextMenu, PdfView
  lib/                markdown pipeline, path helpers, shortcuts, keyboard,
                      editor keys, settings, Vim settings
```

Images and video are served through the Tauri asset protocol, because a webview cannot load `file://`.

## Behaviour

One or more root folders can be active at a time. The sidebar shows a root row for each active root, and every root supports the same file operations. With one root the root row is hidden, so its contents look like a normal single-folder tree. Markdown opens in a reading view or in CodeMirror with Vim keybindings, and search covers file names and file contents across the active roots that have search turned on. With tabs on, files stay open in the top bar, middle-click closes a tab, and each tab keeps its draft and edit or view state when you switch; the save prompt appears when a tab or the app closes. The root list can be empty; Settings can add folders and toggle which ones appear in the tree. Files can be created, renamed, moved, copied, trashed and restored. Drag a tree row onto a folder row, or onto the empty space below a row, to move it into the folder at that position. The sidebar history button opens the recent-files list. Images, SVG and Excalidraw drawings open in place; videos embedded in Markdown play in the reading view. Dropped text files open as temporary files and are not copied into the folder. A pen button next to the edit toggle turns the main area into a drawing surface for presentations, with freehand strokes and text labels; a Select tool picks strokes and labels by click or box and drags the selection. The overlay is anchored to the note, follows its scroll and the app's zoom, and is kept per file across switches. PDFs open full-width in a page viewer with a thumbnail rail, selectable text and their own zoom. Right-click a file or folder to export it as a `.mdlite` bundle — a zip with the chosen files, their dot files, the pen drawings and the table widths — or to import one; a `.mdlite` file can also be dropped on a tree row to import it into the folder at that position. `Ctrl+F` searches the reading view, the HTML preview and PDFs. See [Features](docs/features.md) for each area and its limits.

## Settings

The gear button opens Settings for the interface language and font, the interface text size, the reading and editor fonts, root folders, editor options, shortcuts, and importing or exporting your settings as JSON. [Features](docs/features.md#settings) covers each option and its default.

## Keyboard

Shortcuts can be changed in Settings → Shortcuts. The table shows the defaults.

| Keys | Action |
|---|---|
| `⌃E` | Fuzzy find a file |
| `⌃G` | Search file contents (grep) |
| `⌃N` / `⌃P` | Move down / up in the tree, folder table, finder and recent-file menu |
| `⌃Tab` | Cycle through the last 5 opened files; `⌃N`/`⌃P` or the arrow keys move the highlight, Enter opens it and Esc cancels (customizable) |
| `j` `k` `h` `l` `g` `G` | Tree navigation: down, up, collapse, expand, top, bottom |
| `Space` | Tree: expand or collapse the highlighted folder |
| `⌃←` | Tree: collapse every folder, including while a filter is active |
| `a` `r` `d` `Del` | Tree: new file (end with `/` for a folder), rename, move to trash (all selected rows when several are selected) |
| `m` | Tree: move the row, or every marked row, to a folder picked from a list |
| `Shift`-click / `⌘`-click | Tree: select a range / toggle one row |
| `⌘A` / `⌃A` / `Esc` | Tree: select all visible rows / clear the selection |
| `x` `y` / `⌃C` `p` / `⌃V` `u` | Tree: cut, copy (`y` or `Ctrl+C`), paste (`p` or `Ctrl+V`), undo the last file operation |
| `⌃C` / `⌃V` | Text: copy the selected text in the reading view, a PDF or a text field / paste into a focused text field (the tree keeps its own file copy and paste) |
| `j` / `k` | Scroll smoothly in view mode; move the cursor in the folder table |
| `←` / `→` | PDF: previous / next page, or spread in two-page view |
| `gg` / `G` | View mode: glide to the top / bottom of the open view |
| `⌃D` / `⌃U` | Scroll half a screen in the reading view and editor; `⌃U` clears a focused text input |
| `⌥↓` / `⌥↑` | Move a full page in the editor |
| `⌥⇧↓` / `⌥⇧↑` | Move the cursor to the last / first visible line without scrolling |
| `⌃H` / `⌃L` | Focus the file tree / the main area |
| `⌃B` | Show or hide the sidebar without changing its width (customizable) |
| `⌃⇧V` | Toggle edit / view (also `⌃⇧E`) |
| `⌃⇧W` | Open or close the presentation pen in the reading view |
| `⌃S` | Save |
| `⌃F` | Find in the open file: the find bar in the reading view, HTML preview or PDF, and the search panel in the editor |
| `⌃W` | Close the open file and show its folder, or close Settings or Trash |
| `⌃` + scroll | Zoom the main area (or the open PDF) in or out |
| `⌃+` / `⌃-` / `⌃0` | Zoom the main area (or the open PDF) in, out, or back to 100%; in a PDF, `⌃0` fits the whole page |
| Middle-drag | Pan the main area; useful when zoomed in |
| `Enter` | Open the highlighted row, confirm a dialog, or activate the focused button |
| `y` / `n` | Save prompt: save / don't save |
| `←` `→` `↑` `↓` | Move between the buttons of a dialog |
| `Esc` | Cancel a dialog, close the finder, or close Settings |

`⌘` means Command on macOS and Ctrl on Windows or Linux. `⌃` means Control on every platform. The default app shortcuts use Control; tree navigation also accepts Command on macOS. Every command takes a primary and a secondary key. Change any binding in Settings → Shortcuts.

Some keys stay fixed: `Enter`, `Esc`, the arrow keys, `Space` (and their Shift variants), `Ctrl`/`Cmd` with `N`, `P`, `A` or `←`, `Ctrl`/`Cmd` with `Q`, `Cmd` with `W`, and the main-area zoom keys (`Ctrl`/`Cmd` with `+`, `-`, `0` or the scroll wheel). `Cmd`+`Tab` stays with the system; `Ctrl`+`Tab` is the default recent-file shortcut and can be changed in Settings. `⌃D`/`⌃U` are half-page scroll commands outside inputs, `⌥↓`/`⌥↑` move a full page, and `⌥⇧↓`/`⌥⇧↑` move the cursor to the visible edge without scrolling. They work with Vim on or off. The app also keeps `⌃S`, `⌃W`, `⌃E`, `⌃H`, `⌃L` and `⌃F` as defaults.

## Icons

`src-tauri/icon_base.png` is the source artwork. Run `npm run icons` to rebuild the app icon, the platform icon set and the transparent sidebar logo.

## Notes

The macOS bundle is ad-hoc signed, so a copy taken from the internet opens with right-click → Open once. A Developer ID signature plus notarization is needed for a plain double-click on someone else's Mac.
