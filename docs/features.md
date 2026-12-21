# Features

mdlite works with one or more active root folders. You can keep several folders in the root list and choose which ones appear in the sidebar; every active root gets a normal root row in the tree, and a single root hides that row. There is no server, no import step and no copy of your notes: every read and write goes to the root that owns the file.

`⌃` means Control on every platform. `⌘` means Command on macOS and Ctrl on Windows or Linux. The default app shortcuts use Control; tree navigation also accepts Command on macOS. The full shortcut list is in the root [README](../README.md#keyboard).

## Browsing

- **Folder view.** The main area lists the current folder in a table with Name, Kind, Size and Modified columns. Name, Size and Modified sort when you click their headers; click again to reverse. Name starts A–Z, Size starts smallest first and Modified starts newest first, the same order as the tree. Kind is a label only. Breadcrumbs above the table move back up the folder path. Click a folder to enter it; `j` and `k` move the cursor and Enter opens the row. The cursor starts on the first row when a folder opens.
- **Tabs.** With tabs on (the default), each file opens in a tab in the top bar and stays open. Middle-click a tab to close it. Switching tabs keeps that file's draft and edit or view state and never asks to save. The save prompt belongs to closing a tab and to closing the app; with several dirty tabs, each gets its own prompt. Tabs share one width, shrink to fit rather than scroll, and keep their place because the header actions keep a fixed width. Settings → Editor can turn tabs off, which restores the one-file behaviour and its save prompts, and can limit tabs to five. With the limit on, the newest tab is on the left, the oldest on the right, and opening a sixth file closes the oldest, with a save prompt if it has changes.
- **Sidebar tree.** Each active root is loaded once and filtered in the app, so typing in the filter is instant. Root folders are normal tree rows at the top; their contents are indented underneath. With one root the root row is hidden, so the tree looks exactly like a single-folder tree. Folders with matches open automatically, so the tree keeps its shape instead of turning into a flat result list. `Ctrl+←` folds every folder and root row, even while a filter is active. Rows show the same per-kind icon as the folder table. Clicking a row focuses the sidebar and leaves it focused after the file opens; opening a file from the finder, a link or the keyboard still focuses the main area. `Ctrl+B` hides and shows the sidebar without changing its width; change it in Settings → Shortcuts.
- **Open with mdlite.** Opening a file from the OS brings the mdlite window to the front: the second launch hands the path over instead of starting another app. A file inside an active root opens normally and is selected in the tree; a file outside every root opens as a temporary document when the editor can read it or a viewer can show it (text files, PDFs and images), even when no root is configured, and otherwise reports the unsupported type. With tabs on, up to five files from one "Open with" open as tabs. File associations are not registered by the app; choose mdlite in the OS "Open with" list.
- **Tree filters.** Filter by path text in `contains`, `glob` or `regex` mode. Add a modified-date range, kind chips (`md`, `code`, `data`, `image`, `draw`, `other`) and size buckets. Sort by name or modified time; folders stay first and the folder table uses the same order.
- **Selection.** Shift-click selects a range of tree rows, `⌘`-click or `Ctrl`-click toggles one row, and a plain click clears the selection and opens the row. `⌘A`/`Ctrl+A` selects every visible row and `Esc` clears it. With several rows selected, `d` moves all of them to the trash. The tree, folder table and command palette share one selection model: the tree cursor follows the open file, and a rename or move carries the cursor and selection to the new path. The folder picker in Move keeps its own active row because it lists folders, not notes.
- **Hidden and ignored items.** Dot files and dot folders are shown, including `.env`, `.github` and `.vscode`. Files named `.DS_Store` are hidden by default; Settings → Editor → **Hide .DS_Store** turns them back on. Settings → Editor → **Use .gitignore in the file tree** (off by default) hides files and folders named in `.gitignore` inside a git repository; **Use .gitignore in search** (on by default) hides them from the fuzzy file finder and content search. The build and trash folders are still hidden: `.git`, `node_modules`, `.obsidian`, `.trash`, `.cache`, `dist` and `.mdlite-trash`. Symlinks are not followed.

## Viewing and editing

| File kind | Opens as |
|---|---|
| Markdown (`.md`, `.markdown`, `.mdx`) | Rendered view with Mermaid, syntax highlighting and links between notes |
| Text and code | CodeMirror editor with syntax highlighting |
| Images | Image view |
| SVG | Image view; switch to the editor to change the markup |
| HTML (`.html`, `.htm`) | Sandboxed browser preview; switch to the editor to change the markup |
| PDF (`.pdf`) | Page viewer with selectable text and its own zoom |
| Excalidraw | Full Excalidraw canvas, always editable |
| No extension | Text when the content is valid UTF-8 without NUL bytes; otherwise the binary card |
| Anything else | A card with an **Open with default app** button |

SVG, HTML and Excalidraw files are read as text for the editor, so they share the 8 MiB text-read limit. Raster images are not read into the editor and do not hit that limit.

HTML opens in a sandboxed iframe with an opaque origin. It fills the main area regardless of the width setting. Relative CSS and classic scripts load; ES modules, `fetch` and storage do not. Links to files in the root open in mdlite, and `http(s)` links open in the system browser. Opening a file from the finder, a link or the keyboard focuses the preview so the page's own keyboard actions work; a sidebar click leaves focus in the sidebar, and `Ctrl+L` focuses the preview. The app's shortcuts are forwarded from the iframe. `Ctrl`/`Cmd` + `F` opens the find bar, which searches the rendered text inside the preview, highlights every match and scrolls to the active one. `j`, `k`, `gg` and `G` scroll the page. The preview renders the saved source, so switching from a dirty draft to view saves or discards first.

PDF opens in a page viewer built on pdf.js. Pages stack vertically; the page area scrolls with the app, so `j`, `k`, `gg` and `G` work and the presentation pen follows the scroll. The PDF area has its own context menu: right-click anywhere that is not text, a link or a thumbnail. It toggles the thumbnail rail (on by default), two-page spreads (1|2, 3|4), a cover page alone (1, then 2|3, 4|5), reversed pairs (2|1, 4|3, or 1, 3|2, 5|4 with the cover), and Fit page. `Left` and `Right` move to the previous or next page or spread; the other reading keys keep their action. The PDF keys work whenever focus is not in a text field, so you do not have to click into the viewer first. All PDF view switches reset per open file; the rail starts from the **PDF thumbnails** setting. A thumbnail rail on the left shows one page per row: the row for the page in view is marked as you scroll, a click jumps to that page, and thumbnails are drawn only as they come near the visible part, so a long PDF does not render every page at once. Text is selectable and copied with the normal selection keys. `Ctrl`/`Cmd` + wheel and `Ctrl`/`Cmd` with `+`, `-` or `0` zoom the PDF itself. A wheel zoom scales the drawn pages right away and re-renders them sharp just after the gesture stops, so a touchpad pinch stays continuous. `0` fits the page or spread to the pane, edge to edge when the height is the tight edge and without overflow otherwise. The app's main-area zoom leaves PDFs alone. PDFs are read-only, have no editor, and are not searched by content search. `Ctrl`/`Cmd` + `F` searches the text of every page; the active match is highlighted on its page. A match split across PDF text items may be missed, and a scanned PDF with no text layer has nothing to search. Password-protected PDFs and PDFs larger than 200 MB show a message. The pen follows the PDF's scroll but not its zoom.

One extension table drives the tree icon, the kind filter, the editor language and the drop check, so a file the tree opens as text, such as `.rs`, `.tf` or `.vue`, can also be dropped on the window.

Markdown rendering includes:

- Mermaid diagrams from fenced blocks tagged `mermaid`. Each diagram has a control pill in its top-right corner: zoom out, the current percentage, zoom in, and maximize. The percentage button resets it to 100%. Scrolling the mouse wheel over a diagram zooms the diagram itself around the pointer, in the note and maximized. 100% is the diagram's own size, with labels at Mermaid's default font size, so a wide diagram can be wider than its box. The box is always the full content width; it grows with the diagram up to the Diagram max height setting and then scrolls. Maximize makes the box cover the main area below the header and keeps the graph at its current zoom and pan; the pen layer stays above it, so you can draw over the diagram. While maximized, `Ctrl`/`Cmd` + wheel and `Ctrl`/`Cmd` `+`, `-` and `0` zoom or reset the diagram. Escape or the minimize button puts the diagram back in the note exactly where it was. Dragging inside the box pans it in both directions, and the cursor becomes a text cursor over a label so a drag there selects text instead.
- Code blocks highlighted by Shiki for the supported languages, including `hcl` for Terraform.
- Relative links between notes: clicking one opens the target inside the app.
- External `http(s)` links open in the system browser.
- Relative images and videos resolved through the Tauri asset protocol, so a note can show media stored beside it.
- A drag handle on images. Dragging writes `{width=N}` after the image in the Markdown source.
- Tables fill the text column. Columns start at the width their content needs, keep their share when the app zooms or the window resizes, and can be dragged by their header edges; dragging trades width with the neighbouring column. Widths are remembered per file on that machine and follow a rename or move; they are removed when the note is deleted or loses the table. The handles also work with the arrow keys when focused.
- Video files embedded in Markdown render with playback controls.
- Task list items: `- [ ]`, `- [x]` and `- [X]` show a checkbox before the text, ticked when the marker is `x` or `X`. Clicking a box flips that marker in the note between `[ ]` and `[x]`, and the note counts as unsaved until you save it.
- Search-term highlighting that clears a moment after you jump into a file from content search.

Editing uses CodeMirror 6 with:

- Vim keybindings off by default, with a switch to turn them on in Settings → Vim.
- Word wrap and the main area width, both set in Settings → Editor.
- Syntax modes for about 30 languages, loaded on demand.
- Paste or drop of images and videos directly into the editor, or use the attach button in the header.
- A header copy button: styled rich text in Markdown view, and raw text in edit mode, text files and SVG. HTML has no copy button in the preview.
- **Export as PDF** from the right-click menu of a Markdown file in the tree or folder table. Pick A4 (the default), Letter or Legal and portrait or landscape, then choose Save as PDF in the system print dialog. The printout is the reading view without the app chrome, tree, pen strokes or Excalidraw drawings; unsaved edits are prompted first.

Save and conflicts:

- There is no auto-save on blur and no save timer. Saves happen from the save shortcut, Vim `:w` (also `:update`, `:wq` and `:wa`), the **Save** choice in the save prompt, and **Overwrite** in the conflict banner. Text is compared and edited with LF line endings and each save writes the file's own ending back, so a CRLF note stays CRLF and opening it never counts as a change.
- The app asks **Save** / **Don't save** / **Cancel** when the draft differs from the document and you close its tab, close the window, or (with tabs off) switch file or folder, open Settings or the trash, toggle or remove a root, open a temporary file or toggle from edit to view. With tabs on, switching tabs, opening a folder, Settings or the trash keeps the draft and asks nothing. **Cancel** or a failed save keeps the current view. The save prompt answers to `y` (**Save**) and `n` (**Don't save**), and on every dialog the arrow keys move between the buttons.
- Each save sends the modification time, size and content hash it loaded. For an existing file, an explicit **Overwrite** is the only way to skip that check.
- If the file changed on disk while you had unsaved edits, a conflict banner offers **Reload** or **Overwrite**. **Reload** discards the draft and takes the disk version.

Switching between view and edit keeps your place, measured as a fraction of the document height. In view mode, `j` and `k` scroll smoothly by a few lines, `gg` glides to the top and `G` to the bottom. `Ctrl+D` and `Ctrl+U` scroll half a screen in the reading view and in the editor; in the editor the cursor keeps its screen row. With Vim on and a visual selection active, the same keys extend the selection and keep visual mode. In any text input outside the editor, `Ctrl+U` clears the field. Scrolling respects the system reduced-motion setting.

The main area zooms from 50% to 300% with `Ctrl` (or `Cmd`) plus the scroll wheel, and with `Ctrl`/`Cmd` `+`, `-` and `0` (reset). The zoom covers the whole main area, both the reading view and the editor, and keeps the point at the centre of the main area in place. As it grows, the column first widens until it fills the pane, then the main area scrolls sideways. Zoom starts at 100% after a restart and returns to 100% when you switch to another file. Excalidraw drawings use the full main area width and keep their own zoom; the main zoom leaves them alone. HTML view uses the full main width and handles its own zoom inside the preview: `Ctrl` + wheel or `Ctrl` + `+`/`-`/`0` in the page scales the preview, while the app's main zoom leaves it alone. The painting follows the preview's scroll but not that internal zoom. A maximized Mermaid diagram takes those zoom keys and wheel gestures on its own zoom until it is minimized. Drag with the middle mouse button to pan the main area, which is handy once it is zoomed in.

`Ctrl+F` finds inside the open note. The reading view shows a find bar in the top-right corner with the match count, previous and next buttons, `Enter` / `Shift+Enter` to step and `Esc` to close; every match is highlighted and the active one scrolls into view. In the editor, the same key opens CodeMirror's search panel, styled as the same floating card. Next and Previous move the cursor to the match instead of selecting the whole match, so a later mouse click does not extend a selection.

The pen button next to the Edit toggle turns the main area into a drawing surface for presentations. It is offered for every file in view mode except Excalidraw. `Ctrl+Shift+W` toggles the pen (change it in Settings → Shortcuts), and Settings → Editor can hide the floating pen and View/Edit buttons; their shortcuts still work. Draw freehand in the picked colour; the 3px stroke suits handwriting. The **Text** tool places a label where you click; click a label again to edit it, `Ctrl`/`Cmd` + `Enter` or clicking away saves, and `Esc` cancels. The **Select** tool selects by click or by a dragged box. A box includes every stroke and label it touches, even partially. Click a selected item and drag to move the whole selection; click an unselected item to select only it and drag it. `Esc` clears the selection first and closes the pen on the next press. The eraser removes whole strokes and whole labels instead of pixels, and `Ctrl+Z` / `Ctrl+Shift+Z` (or the Undo and Redo buttons) walk one shared history. The drawing is anchored to the page, so it scrolls and zooms with the note and follows the editor's internal scroll. In an HTML preview it follows the preview's scroll but not the preview's own zoom. The pen toolbar stays fixed. Closing the pen keeps the drawing; reopen it with the button or `Ctrl+Shift+W`. Each file keeps its own drawing and labels, so switching files and coming back restores them. The newest 30 files, or 1.5 MB of drawings, are kept on this machine, and the oldest are dropped first; one file is capped at 200 KB. **Clear** erases the drawing and is undoable. The wheel still scrolls the note, `Ctrl` + wheel still zooms the main area, and the middle mouse button still pans the main area.

Vim keybindings are configured in Settings → Vim. The app does not read `~/.vimrc`. The settings are:

- **Leader key.** One key, default `Space`. Used by `<leader>` in remaps and editor shortcut bindings.
- **Clipboard.** Two switches decide where an unnamed yank or delete goes. **Use system clipboard** (on by default) sends unnamed yanks, the text replaced by a visual `p`, and unnamed deletes and changes while the black hole is off to the system clipboard, and makes `p` and `P` paste the clipboard; that is how text copied in another app reaches the note. **Delete to black hole** (on by default) discards unnamed deletes and changes, and discards the text a visual `p` replaces, so they reach neither a register nor the clipboard. With both on (the default), deletes, changes and the text a visual `p` replaces go to the black hole, and yanks go to the clipboard, so `dd`, `dw` and `cw` leave the clipboard alone. With both off, the editor uses plain Vim registers and `p` reads the unnamed register. Each switch also works alone: the black hole on with the clipboard off drops deletes and keeps yanks in the editor; the clipboard on with the black hole off sends deletes to the clipboard too, so `dd`, `dw` and `cw` behave like Cut. Named registers such as `"a` stay inside the editor, `+` and `*` always mean the system clipboard, an explicit `"+dd` or `"*dd` copies even with both switches off, and `"_dd` always discards. `:y` and `"0yy` copy while **Use system clipboard** is on. The app refreshes its view of the clipboard when the window regains focus, when the editor regains focus or is clicked, when the page's visibility changes, when an input method finishes a composition, on an in-app copy or cut, after its own writes, and when Vim is enabled or **Use system clipboard** is turned on, so right after you switch back from another app, `p`, `P` and `"+p` can be up to one read behind. `p` and `P` paste synchronously, so a slow clipboard read or an IME cannot insert the text twice. Keep-selection is off by default. Each Vim command is one undo step, and a paste never joins the previous edit.
- **Line numbers.** Off, absolute or relative.
- **Scroll offset.** Keep this many lines visible above and below the cursor, like VS Code's `editor.cursorSurroundingLines`. Default 10; 0 turns it off.
- **Indentation.** Tab size, indent width, and spaces versus tabs.
- **Search.** Ignore case and smart case for the reading-view find bar. Vim's `/` search and the editor's search panel keep their own case toggles.
- **Remaps.** A table of mode, left-hand side and right-hand side. `<leader>` is accepted on both sides. Multi-key left-hand sides such as `<leader>ss` work: after a prefix the editor waits up to 600 ms for the next key. A register prefix on the right side works: `"+dd` and `"*dd` copy the delete, and `"_dd` discards it. A register prefix on the left side is rejected. Without a prefix, the two clipboard switches choose the register.
- **Save.** `:w`, `:update`, `:wq` and `:wa` call the same save command as `Ctrl+S`.
- **Unsupported.** Vimrc commands, autocommands, functions, `<expr>` mappings, persistent undo, `scrolloff`, `:set` at the ex prompt, and confirm-each replace. Word wrap comes from the Settings toggle.

Turning Vim off disables the Vim-only controls (the leader, the two clipboard switches, remaps, scroll offset and case search). Line numbers and indentation stay active because they belong to the editor, and the reading view falls back to its own defaults.

## Files and folders

- **Create.** `a` creates a file in the tree. The name accepts a relative path, so `notes/today.md` creates nested folders. End the name with `/` to create a folder.
- **Rename.** `r` renames the current row. It rejects an empty name, a name with a slash or backslash, `.`, `..` and a name longer than 200 bytes. Dot names are allowed.
- **Move.** `m` opens a folder list and moves the current row, or every marked row, into the chosen folder. The list starts at the item's current parent, filters as you type, and accepts Enter to move or Esc to cancel. You can also drag a tree row onto a folder row or onto the empty space below a row; the target folder is marked while you drag and the item moves into it. Dragging always moves; it never copies. The row is saved first, and the move can be undone with `u`.
- **Trash.** `d` or `Del` moves the current row, or every selected row, to `.mdlite-trash` inside the root. The trash is flat: an entry keeps its name, and a `-<timestamp>` suffix is added only when that name already exists. A hidden `.mdlite-meta-<hash>.json` beside the entry stores the original path and deletion time.
- **Restore.** The Trash button in the sidebar opens the trash browser. Restore uses the stored original path; if the original path is unknown, the browser asks for a relative path. Entries can also be deleted permanently.
- **Existing targets.** Restore, rename and move refuse a target that already exists with "target already exists".
- **Cut, copy, paste.** `x`, `y` and `p` work on the current row (`Ctrl+C` and `Ctrl+V` also copy and paste there), and the tree footer shows the pending clipboard item as a compact chip with its icon, Copy or Cut label and file name. Paste a copied item into another folder to duplicate it.
- **Context menu.** Right-click a tree row or a folder-table row for New file, Copy, Paste, Rename, Export as `.mdlite`, Import `.mdlite`, Move to trash, Move, Reveal (Finder on macOS, File Explorer on Windows, the file manager on Linux) and Copy path. New file creates the entry inside a folder, or beside a file; a name ending in `/` creates a folder. Paste puts the copied item beside a file or inside a folder. Copy path writes the absolute path to the system clipboard in the form the OS uses, with backslashes on Windows. Right-clicking the empty space below the rows offers New file, Paste, Export as `.mdlite` and Import `.mdlite` in the folder you are viewing.
- **Export a bundle.** Export as `.mdlite` opens a checkbox list of every file under the row, all ticked. Untick what should not travel, then pick the save location in the native dialog. The zip keeps the files, their folder structure, dot files, pen drawings and stored table widths. `.DS_Store` follows the Hide `.DS_Store` setting. The trash and the ignored build folders are left out. The open note is saved first, and an existing file is replaced only when you choose it in the save dialog.
- **Import a bundle.** Import `.mdlite` asks for one or more bundles in the native picker and unpacks them into the chosen row: a folder bundle becomes a folder named after the bundle, a file bundle becomes that file. Pen drawings and table widths are restored to the imported files. An existing name is refused with "target already exists"; nothing is merged. You can also drop a `.mdlite` file on the tree: the folder row under the pointer is marked while you drag and the contents are unpacked into it. A file row or the empty space below a row means the folder that holds that row. Dropping on the main area imports into the folder you are viewing.
- **Selection delete.** With several rows selected, one confirm moves all of them to the trash. Nested selections are collapsed: selecting a folder and a file inside it deletes the folder once.
- **Undo.** `u` covers create, rename, move, paste and trash through the same pipeline. It lasts for the current session and is kept per root. Every file operation checks its root after its dialog; if that root was removed, the operation is cancelled and nothing is written.
- **Close.** The close button in the header, `Ctrl+W` or a tab's close button closes the active tab after the save prompt if it has unsaved changes. If it was the last tab, the folder view for that file's folder is shown. A temporary file closed this way saves back to the file it was opened from; a clean one closes without a prompt. The same shortcut closes Settings and Trash.
- **Missing or unreadable files.** If a file cannot be opened, the main area shows a card with an icon, the reason, the path, **Try again** and **Close**. A file that is gone reads "File not found". The close button in the header and `Ctrl+W` work here too, so a failed open never traps the view.

## Search

- `⌃E` opens the fuzzy file finder. It matches the root name, folder names and the file name in order, ranks a contiguous run in the file name above scattered letters earlier in the path and a file name hit above the same hit in a folder, and highlights the matched characters. It uses the `fzf` ranking algorithm. With **Use .gitignore in search** on (the default), gitignored paths are hidden from the finder even while the sidebar shows them. With an empty query it lists files from every searchable root in turn. When a root hits the 20,000-entry tree cap, the finder says so.
- `⌃G` searches file contents, with an optional regex toggle.
- `⌃F` opens the find bar in the reading view, the HTML preview and PDFs. The reading view marks every match in the rendered note and highlights the active one. The HTML preview searches inside its sandbox through the bridge. PDFs search the text of every page and select the active match. `Enter` moves to the next match, `Shift`+`Enter` to the previous one, and `Esc` closes the bar.
- Search is case-insensitive by default. `⌃E` and `⌃G` cover every root shown in the tree with its Search switch on. Dot files are searched; the ignored build and trash folders are skipped, and `.DS_Store` is skipped while it is hidden.
- Search prefers the `rg` binary when it is installed. `rg` respects `.gitignore` and `.ignore` files in the root and its subfolders; **Use .gitignore in search** (on by default) turns the git ignore files off when cleared. If `rg` is missing, a built-in scanner applies the same rules and reads text files up to 2 MB.
- Results are capped at 120 files, 6 matches per file and 400 matches total. Long lines are shortened to 240 characters.
- Choosing a match opens the file at the matched line. In the editor the cursor lands on that line and the view scrolls it into view; rendered Markdown highlights the term and clears the highlight a couple of seconds after the jump.

## Settings

The gear button opens Settings, with a side menu of six pages:

- **General:** the interface language (English, 中文 or 日本語), the text font and size for the reading view and the editor, the code font for code blocks in both, and **Export…** / **Import…** for the settings file. The text font list is built from the fonts installed on this machine and the code font list from its monospace families, with **Default** keeping the built-in stacks. Import reads a JSON file exported here, asks first, and replaces every setting but not the roots, tabs or recent files.

- **Root folders:** add and remove roots, and toggle which roots are active. Every active root appears as a normal root row in the file tree; all of them are editable and can be searched. Each root has two switches: **Tree** shows it in the sidebar, and **Search** includes its files in `⌃E` and its contents in `⌃G`. A root hidden from the tree is never searched, so the Search switch is disabled while Tree is off; its setting is kept for when the root is shown again. With one root the root row is hidden. **Browse…** uses the native folder picker. The last root can be removed, and an empty root list is valid. When no root is configured and no temporary file is open, the app shows the Open a folder screen; choose a folder there or open Settings.
- **Editor:** turn word wrap on or off, set the main area width, the sidebar width and the Mermaid diagram max height, choose whether the floating View/Edit and pen buttons appear, show PDF thumbnails, hide `.DS_Store`, use `.gitignore` in the file tree and in search, set the tab behaviour, and show line numbers with an absolute or relative style. Line numbers work with Vim on or off. The main width is clamped to 50–100% of the main pane and applied as horizontal padding on the whole main body, so it affects the folder view, editor, Markdown view and trash; the view's readability cap still applies, and a hidden sidebar adds its reclaimed width to that cap. Excalidraw drawings, PDFs and HTML view mode ignore the setting and use the full main area width. The sidebar width is in pixels (0 hides it; drag the left edge or click the resize handle to bring it back). Dragging the sidebar edge updates and saves the same setting. The diagram max height is a percentage of the window height (20–100): a taller diagram, or a zoomed one, scrolls inside its box. The View/Edit and pen shortcuts keep working when their buttons are hidden. **Tabs** keeps files open in the top bar; **Limit to 5 tabs** orders them newest first and closes the oldest when a sixth file opens.
- **Vim:** turn Vim keybindings on or off and configure the leader key, the two clipboard switches, scroll offset, indentation, search and remaps. The controls below the switch are disabled while Vim is off. Indentation still applies, because it belongs to the editor; the line-number switch lives on the Editor page.
- **Shortcuts:** click a key and press a new combination. Every command has a primary and a secondary key. Shortcuts are grouped as Global, Editor and File tree. Backspace clears a key, Esc cancels, and each row can be reset to its default. A binding that is already used is rejected; a duplicate that comes from a hand-edited config is flagged.
- **About:** the app version, config file path, current root, Vim state, the fixed keys, and a button that opens the Shortcuts page.

Defaults are Vim off, leader `Space`, **Use system clipboard** on, **Delete to black hole** on, keep-selection off, absolute line numbers shown, the language English, the built-in text and code fonts and size, scroll offset 10, 2-space indentation, ignore case with smart case, word wrap on, main width 80, sidebar width 296, diagram max height 80, both floating view buttons shown, PDF thumbnails shown, `.DS_Store` hidden, **Use .gitignore in the file tree** off, **Use .gitignore in search** on, tabs on, the five-tab limit off and no shortcut overrides. Changes save automatically after 450 ms.

These keys stay fixed: `Enter`, `Esc`, the arrow keys, `Space` (and their Shift variants), `Ctrl`/`Cmd` with `N`, `P`, `A` or `←`, and `Ctrl`/`Cmd` with `Q`. `Cmd` with `W` stays reserved for the window, and `Cmd`+`Tab` stays with the system. `Ctrl`+`Tab` is the default recent-file shortcut and can be changed in Settings. `⌃D`/`⌃U` are half-page scroll commands outside inputs, `⌥↓`/`⌥↑` move a full page, and `⌥⇧↓`/`⌥⇧↑` move the cursor to the visible edge without scrolling. They work with Vim on or off. The app also keeps `⌃S`, `⌃W`, `⌃E`, `⌃H`, `⌃L` and `⌃F` as defaults.

Roots, editor settings and shortcut overrides live in one config file. [Architecture → Storage](architecture.md#storage) covers the path, the one-time import of older configs, the environment variables and what stays in memory.

## Temporary files

Drop a file the tree opens as text from outside the app onto the window to open it without copying it into the root. The header marks it as `temporary`. `⌃S` writes it back to the file it was opened from instead of writing into a folder; a temporary file with no known origin asks for a save path. Files above 4,000,000 bytes are rejected with "File is too large to open"; the normal text read cap is 8 MiB. A PDF or image from outside every root opens in its viewer instead: it is read from disk through the asset protocol, so the 4 MB text cap does not apply, and a PDF also uses the 200 MB PDF display cap. PDFs and images are read-only, so `⌃S` does nothing while one is open.

While editing a note, dropping or pasting an image or video saves it to an `images/` folder beside the note and inserts the Markdown or `<video>` tag. While editing a temporary file, the media goes to the focused root's `images/` folder, because the temporary file has no folder inside a root.

## Live updates

A filesystem watcher reports changes on a 250 ms debounce. The tree refreshes without a manual reload. If the open file changes while you are not editing, the view reloads. If you have unsaved edits, the app shows the conflict banner instead of discarding your work.

## Recent files

The last five opened files are remembered across restarts in a single small file next to the config; an entry is dropped when its root folder is removed. Hold `⌃` and press `Tab` (the default; change it in Settings → Shortcuts) to cycle through them, then press `Enter` to open the highlighted file; `⌃⇧Tab` walks the list backwards and `Esc` cancels. Releasing `⌃` leaves the menu open. While the menu is open, the arrow keys or `⌃N` and `⌃P` move the highlight down and up; `⌃N`/`⌃P` also move through the tree, the folder table and the finder. The history button in the sidebar opens the same list; click a row to open it. Opening the recent-file menu closes the finder, and opening the finder or any other dialog closes the surface already open, so only one dialog is shown at a time. Each file keeps the scroll position it had when you left it.

## Limits

| Limit | Value |
|---|---|
| Text read | 8 MiB |
| Conflict preview | 1 MiB |
| Media upload | 60 MB |
| Tree entries | 20,000, with a notice in the sidebar and finder |
| Content search | 120 files, 6 matches per file, 400 total |
| PDF search | 500 matches |
| PDF display | 200 MB |
| Fallback search file | 2 MB |
| Vim remaps | 200 |
| Shortcut keys per command | 2 |
| Bundle files | 20,000 per export or import |
| Bundle import size | 512 MB uncompressed |
| Scroll offset | 0–50 lines |
| Name after rename | 200 bytes |
| Temporary text file drop | 4,000,000 bytes |

## Known limitations

- Light theme only.
- One window at a time.
- There is no sync, no database and no conflict history. Undo lasts only for the current session.
- Find inside HTML and PDF works per text run: a phrase split across HTML elements or PDF text items may not match. Scanned PDFs have no text to search.
- Only the commands listed in Settings → Shortcuts can be rebound. The fixed keys listed under Settings stay fixed.
- Markdown raw HTML is sanitized with DOMPurify, but notes can still load remote images. Treat notes from other people as content you chose to open.
