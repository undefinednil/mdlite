# Architecture

mdlite has two halves in one process:

- A React UI inside the operating system webview.
- A Rust core that owns the filesystem, search, watching and configuration.

They talk over Tauri commands. The UI never touches the filesystem API directly. There is no server and no HTTP API. Media reaches the webview through the Tauri asset protocol. Notes can still reference remote content: raw HTML and plain URLs turned into links can load remote images, so the app is not offline-only.

```
┌────────────────────────────── mdlite window ──────────────────────────────┐
│ React UI                                                                  │
│   App.tsx                                                                 │
│     ├── session.ts    open document, draft, dirty, save and conflict      │
│     ├── fileOperations create, rename, move, trash, paste, undo          │
│     ├── FileTree       sidebar, filters and selection                    │
│     ├── FolderView     table for the current folder                       │
│     ├── MarkdownView   rendered Markdown                                  │
│     ├── HtmlView       sandboxed HTML preview                             │
│     ├── Editor         CodeMirror + Vim                                   │
│     ├── ExcalidrawView lazy-loaded drawing canvas                         │
│     ├── MediaView      images and binary cards                            │
│     ├── Palette        fuzzy file finder and content search               │
│     ├── TrashView      trash browser, restore and purge                   │
│     ├── SettingsView   roots, fonts, editor, vim, shortcuts, about        │
│     └── DialogHost     confirm, prompt, save and folder dialogs           │
│                                                                           │
│   src/api.ts  ── invoke(command, args) ──►  Rust core                     │
│        ▲                                        │                         │
│        └───────── fs-change event ◄─────────────┘                         │
│   media: Tauri asset URL ────────────────────────► file on disk           │
└───────────────────────────────────────────────────────────────────────────┘
```

## Process split

**The webview renders.** The session module owns the active document, draft, mode, status, conflict, scratch file, load error and dirty value. The view keeps a tab list of captured session snapshots, so each tab keeps its own draft, mode and conflict; switching tabs restores a snapshot instead of re-reading the file. The selection module owns the cursor, anchor and marked rows for each list, seeded from the open file. It remaps paths through a function the caller supplies, so it never builds a branded path itself. The row module owns row class names, leading and trailing text, activation and keyboard moves; each view still renders its own element. The view holds the tree, expanded folders, recents, open tabs, scroll position, overlay flags and keyboard handling. It calls the `Api` interface in `src/api.ts` for every filesystem action. `api.rawUrl` returns an asset URL and `api.subscribeChanges` subscribes to the `fs-change` event.

**Rust owns the disk.** `src-tauri/src` contains the command handlers and the supporting modules. It validates every path inside a root, caps work, serializes payloads with serde and emits change events.

The seam is `src/api.ts`. It exports one `Api` interface of named, typed functions. `createDesktopApi(client)` is the Tauri adapter: the injected client supplies `invoke`, `listen` and `assetUrl`, so a recording client can check command names and argument keys without a Tauri window. `api` is the production instance. `src/lib/fakeApi.ts` implements the same `Api` interface over an in-memory vault for higher-level tests.

Paths cross the seam as one of two branded types: `RelPath` is root-relative and `AbsPath` is absolute. A plain string is assignable to neither. `src/lib/paths.ts` is the only module that creates them through `relPath`, `absPath` and `absolutePathFrom`, and the adapter brands every path it receives from Rust. The three absolute-path exceptions stay outside the jail: `addRoot` takes an `AbsPath` from the folder picker, `saveText` takes an `AbsPath` export target, and `open` builds its absolute path inside the adapter.

If a new operation is needed, add the command in Rust, register it in `generate_handler!`, add one function to `Api` and the Tauri adapter, add it to the fake adapter, and call it from the UI.

`src/lib/session.ts` is the document seam. `createSession({ api, dialogs, lookup })` owns the active document and its editing state. It exposes asynchronous `open`, `openScratch`, `openScratchAsset`, `close`, `save`, `discard`, `settle` (the dirty guard), `reload`, `overwrite`, `rename`, `remove`, `reset` and `reconcileDisk`, plus `setDraft`, `setMode` and `restore`. `restore(snapshot)` puts a captured tab back into the session without reading disk, which is how tab switching keeps unsaved drafts, mode and conflicts. `rename` remaps the open document when it is at or under the renamed path. `remove` clears the document when it is at or under the removed path. `reset` clears the document, draft, conflict and pending reads after a root change. `reconcileDisk` re-reads one changed path and reloads, adopts or reports a conflict. The `lookup` port returns the size and mtime that image and binary documents need; the `dialogs` port supplies the save prompt and the save-path picker for a scratch file with no origin. The session snapshot carries the document, draft, mode, status, conflict, scratch file, load error, dirty value, a saved timestamp and a change tick. `src/lib/useSession.ts` subscribes React to that snapshot, so the view does not mirror the document or draft in refs. It and the selection and file-operations hooks share the single `useSyncExternalStore` adapter in `src/lib/useSnapshot.ts`. Session tests create a session with the fake API, fake dialogs and a lookup stub.

## Commands

There are 32 commands:

| Group | Commands |
|---|---|
| Root folders | `info`, `root_add`, `root_set_active`, `root_set_search`, `root_remove` |
| Tree and reading | `tree`, `read_file` |
| Writing | `write_file`, `save_text_file` |
| File operations | `create_entry`, `rename_entry`, `transfer_entry`, `trash_entry`, `trash_list`, `trash_purge`, `restore_entry` |
| Bundles | `bundle_files`, `bundle_export`, `bundle_import` |
| Search | `search_grep` |
| Media | `upload` |
| Settings | `settings_get`, `settings_set`, `settings_import_file` |
| Fonts | `list_fonts` |
| Recents | `recent_set` |
| System | `open_path`, `reveal_path`, `open_url`, `print_window`, `open_paths_take` |
| Self-test | `selftest_gate` |

`tree` returns nested nodes plus a `truncated` flag. It skips `.DS_Store` files when the saved `hideDsStore` setting is on, and it reads `.gitignore` rules like `rg` does inside a git repository (`gitignore.rs` loads the repository's `.git/info/exclude` and each `.gitignore` from the repository root down; the global excludes file is not read, so the `.DS_Store` setting stays in control). When both `treeUseGitignore` (default off) and `searchUseGitignore` (default on) are on, the walk skips ignored entries and does not descend into them, so they do not spend the entry budget. Otherwise ignored entries stay in the tree with an `ignored` flag that every descendant of an ignored folder inherits; the UI then drops them from the sidebar when `treeUseGitignore` is on and from the file finder when `searchUseGitignore` is on. The UI filters and sorts this snapshot in memory, which is why typing in the tree filter does not touch the disk. The 20,000-entry budget is spent level by level with each folder sorted by name, so shallow notes always survive the cap and the cut point stays stable when a deep folder changes on disk, such as a git checkout inside a large `temp/` folder. When an eligible entry does not fit, `truncated` is true and the sidebar footer and file finder say "Showing the first 20,000 entries".

`tree`, `read_file`, `write_file`, `open_path`, `reveal_path`, `open_url`, `search_grep`, `upload`, the seven file operations, the three bundle commands, `settings_import_file` and `list_fonts` are `#[tauri::command(async)]`. `save_text_file` is synchronous. The config-only commands (`info`, `selftest_gate`, `root_add`, `root_set_active`, `root_set_search`, `root_remove`, `recent_set`, `settings_get`, `settings_set`) are also synchronous, as are `open_paths_take` (drains the OS-provided files) and `print_window` (opens the native print dialog).

`selftest_gate` reports whether the packaged self-test may run. It allows the run only when `MDLITE_SELFTEST=1`, `MDLITE_CONFIG` names a throwaway config, `MDLITE_ROOT` names a folder, and that folder is the active root. The self-test suite renames, moves and trashes files in the active root, so without all four the suite returns before it touches anything.

Only six places accept an absolute path: `root_add` (folder from the native picker), `save_text_file` (a text export target or the origin of a temporary file), `open_path` (hand a file to the operating system), `bundle_export` (the `.mdlite` file from the save dialog), `bundle_import` (the `.mdlite` file from the open dialog or an OS drop) and `settings_import_file` (the JSON settings file from the open dialog). `settings_import_file` caps the file at 1 MiB, requires a non-empty JSON object, parses it as `AppSettings` and repairs the values before returning them; `App.tsx` then saves the result through `settings_set`. Every other operation that touches a file takes a `rootId` and a root-relative path, looks up that root in the config, and resolves the path with `paths::safe_join`. A leading slash means the root on purpose. A command never guesses which root a path belongs to.

`read_file`, `write_file`, `create_entry`, `rename_entry`, `transfer_entry`, `trash_entry`, `restore_entry` and `bundle_import` return the canonical root-relative path of the file they touched. The UI uses that returned path for selection and remapping, so a renamed or moved file keeps one identity even when the request was written with a leading slash or a `.` segment. The command list and payload field names do not change.

## Common flows

**Open a file.** A tree click calls `selectFile` and then `session.open(path)`. The session calls `api.read`, which invokes `read_file`. Rust resolves the path inside the root, checks the 8 MiB limit and returns the text plus the canonical relative path, mtime and size. A file without an extension is read like text; if the bytes are not valid UTF-8 or contain a NUL byte, Rust returns `kind: "binary"` and the session builds a binary document from the `lookup` metadata instead. Image documents take the same route and also use `lookup` for their size and mtime. Each open has a request generation, so a late read from an earlier selection or root is ignored. On failure the session clears the old document instead of leaving it editable.

**View a PDF.** A `.pdf` file is a binary document, so the session opens it without reading the bytes into the editor and `App.tsx` renders `PdfView` from the asset URL. `PdfView` fetches the file (capped at 200 MB), gives the bytes to pdf.js, and renders each page to a canvas at the device pixel ratio. Pages are rendered lazily when they approach the viewport and re-rendered when the PDF's own zoom settles. A `Ctrl`/`Cmd` + wheel gesture scales the already-drawn pages with a CSS transform and commits the new scale 150 ms after the last wheel event, so the gesture stays continuous and only one re-render follows it; a keyboard zoom step renders immediately. `App.tsx` routes the PDF's `Ctrl`/`Cmd` `+`, `-`, `0` and `Left`/`Right` to the viewer's handle, so they work without clicking into the viewer; a text field keeps its own keys. The app's main zoom leaves PDFs alone, and the app's main scroll handles `j`, `k`, `gg`, `G` and the pen. The thumbnail rail is a sticky column inside the same scroll, so page clicks and the reading-position mark share the main scroll. Rows keep a fixed height so only the thumbnails inside the computed window are drawn (`pdfThumbnails.ts`), and the row for the page at the reading line is marked from the element under the pointer, not from a second scroll model. `cmaps/`, `standard_fonts/`, `wasm/` and `iccs/` from pdf.js are copied into the build: the CMaps and standard fonts cover text that depends on them, the wasm decoders draw JBIG2 and JPEG 2000 scans, and the ICC profiles keep CMYK images in colour.

**Find in a view.** The find bar is app state; each view owns its search. Markdown marks matches in its rendered DOM through `findInView.ts`. HTML sends find, step and clear messages to the injected bridge inside the sandbox; the bridge wraps each match in a `span[data-mdlite-find]`, styles the active one, scrolls it into view and reports the total and index back, so the app never reads the preview DOM. Closing the bar sends `find-clear` and the bridge removes those spans. PDF builds a page-text index from `getTextContent()` on the first search, finds matches with `pdfSearch.ts`, and, when stepping to a match, scrolls that page into view and adds a positioned `.pdf-find-hit` element over the match in the page's text layer. Closing the bar removes that element. The text index and the text layer do not always line up, so a phrase split across PDF text items may be missed; that trade keeps the code small.

**Save.** The session sends the draft, the mtime, the size and a content hash of the document it loaded. Rust compares all three with the file on disk. A match writes through a temporary file, calls `sync_all` and renames it into place. A mismatch returns `kind: "conflict"` with a preview capped at 1 MiB. The session exposes `reload`, which re-reads the full file with `read_file` before showing it, so the capped payload cannot truncate a reload. `force` skips the check only for an explicit overwrite. A scratch file with an origin path is written back to that path through `save_text_file`; the write-back replaces the file without the in-root conflict check, because the origin is outside every root. Without an origin path it is exported through the dialogs port. Its document content is updated after the write so dirty clears. The document keeps the bytes it loaded: a file with CRLF line endings is compared and edited as LF and is written back with CRLF, so a save never rewrites a line ending the user did not touch. After a successful save the view reloads only the saved document's root; the other active roots are left untouched, so a root that is missing or offline cannot surface as a save error.

**Dirty state.** `src/lib/session.ts` derives dirty once by comparing the draft with the document content, ignoring line-ending differences, and the snapshot, the `settle` guard and the save check all read that value. The draft is normalized to LF when a document is opened, reloaded, adopted or discarded, and the raw content stays alongside it for the conflict hash and the file's line ending. `settle` calls `askSave`, which returns `save`, `discard` or `cancel`. With tabs on, the view runs it only when a tab closes or the window closes, once per dirty tab; switching tabs, opening a folder, Settings or the trash keeps the draft and asks nothing. With tabs off, it runs before switching file or folder, opening Settings or the trash, switching or removing a root, opening a temporary file and toggling edit to view, as before. `discard` resets the draft and closes the dialog. `cancel` or a failed save keeps the current view. There is no save on blur and no save timer.

**Active roots.** The config keeps every root and an active set. `root_set_active` toggles one id, and `root_remove` removes a root without requiring a replacement; an empty root list is valid. `info` also returns the ids of roots whose folder is missing or is no longer a directory. The sidebar leaves those roots out, the file finder and search skip them, and Settings marks them **Unavailable** without removing them from the config. The tree command reports a missing root as `not_found`, so the view can hide it instead of showing a save-time error. The sidebar renders one tree. Each active root is a normal root row at depth 0, with its children indented one level; a single root has no root row. The tree keeps per-root operations, expansion and current folder, while selection, filter, sort, scroll and drag state are shared across the roots. Adding, toggling or removing a root refreshes the active set and the watcher set. Toggling a root off closes an open document from that root after the dirty guard, and removing a root does the same, so every open document belongs to an active root. Every root also carries a `search` flag, toggled by `root_set_search`. Search (`⌃E` and `⌃G`) uses the active roots whose flag is on, so a root can stay in the tree without appearing in search results. A hidden root is never searched.

**File operations.** `src/lib/fileOperations.ts` owns create, rename, move, trash, paste, cut, copy, undo, the clipboard, the root guard and rollback. The app creates one instance per root, bound to that root's API and undo stack. The tree passes explicit target paths; the module never reads the selection or the marked rows. Each call captures its root id before its dialog, runs the dirty guard, checks the root id again, and checks it once more before every mutation. Completed steps of a multi-file operation are recorded and reversed in reverse order on failure. The result carries the changed paths (`from`/`to`), the failed paths and a typed `ApiError` or null, so the view can branch on the error kind while it remaps the selection, refreshes the tree and shows the status or error message. A root change during a dialog or between steps rejects the operation with `kind: "conflict"`. Every undo entry has the same shape (a label and the steps), and the module calls `session.rename` or `session.remove` after each mutation so the open document follows the canonical path.

**Rename or remove the open file.** The file operations module calls `session.rename(from, to)` with the canonical paths after a rename, move or cut-paste, and the session remaps the open document when it is at or under `from`. A trash or a removed paste copy calls `session.remove(path)`, which clears the document when it is at or under the removed path. The view then remaps or clears its selection and shows the folder fallback or the empty state.

**Show an image.** Markdown contains a relative path. The renderer resolves it against the note path and calls `convertFileSrc` to produce a Tauri asset URL. The URL shape is platform-specific: `asset://localhost/...` on macOS and Linux, `http://asset.localhost/...` on Windows. The Tauri asset protocol reads the file. Video files use the same path. Uploaded media is written by the `upload` command to an `images/` folder beside the note. For a temporary file, that folder is `<root>/images/`.

**Search.** `search_grep` first runs `rg --json --no-config` in the root. Because `--no-ignore` is not passed, `.gitignore` and `.ignore` rules apply. When `searchUseGitignore` (default on) is off, `--no-ignore-vcs` turns off the git ignore files while `.ignore` still applies. If `rg` cannot start or returns an error, the pure-Rust fallback walks with the `ignore` crate's `WalkBuilder` using the same rules (git ignore files only while `searchUseGitignore` is on), applies `is_ignored`, reads files up to 2 MB and matches case-insensitively by default. Both paths shorten lines at 240 characters and stop at 120 files, 6 matches per file and 400 matches.

**React to outside changes.** `watch.rs` watches every active root recursively with a watcher per root. Events are collected on a channel and flushed after 250 ms of quiet, so one editor save does not produce several refreshes. The payload carries `rootId` and a deduplicated list of that root's relative paths. The view refreshes that root's tree and, when the open document belongs to the same root, calls `session.reconcileDisk(paths)`. The session ignores paths that do not include the open document, and it ignores media and binary documents. One change batch is reconciled once: a disk copy that matches the draft is adopted, a clean document reloads, and a dirty document shows the conflict banner.

**Export and import a bundle.** `bundle_files` lists the files under an item so the export dialog can show checkboxes. `bundle_export` writes only the chosen files into a zip at the absolute target from the native save dialog. The zip holds `mdlite.json` (format version, kind, name, timestamp, and the pen and table data for the chosen paths) and `content/...` with the files and their folder structure. `bundle_import` reads the manifest, refuses an existing target with `exists`, rejects entry names that escape the folder and entries marked as symlinks, and extracts under the destination folder. `bundleData.ts` collects the per-file data from the webview store on export and writes it back under the imported paths; the zip never contains storage keys. A `.mdlite` dropped from outside is caught in `App.tsx` before the temporary-file path and imported into the folder under the pointer; a file row or the empty space below a row means the folder that holds that row, and a drop outside the tree goes into the focused root's current folder.

## Error model

Commands return `ApiResult<T>`, which is `Result<T, ApiError>`. Errors serialize as:

```json
{
  "kind": "conflict",
  "message": "file changed on disk",
  "mtime": 1730000000000,
  "content": "..."
}
```

The seam normalises every rejection into one `ApiError` with `kind`, `message` and optional `mtime` and `content`. The known kinds are `bad_request`, `forbidden`, `not_found`, `conflict`, `io`, `too_large`, `exists`, `binary`, `state` and `rg`. Any other kind, and any rejection that is not a command payload, becomes `unknown`. `kind` is the stable part; `message` is for display. The front end switches on `kind`, not on an HTTP status code. `rename_entry`, `transfer_entry` and `restore_entry` return `exists` when the destination is taken; they do not overwrite.

## Security model

- **Path jail.** `paths::safe_join` joins the requested path to the root, removes `.` and `..` lexically, then canonicalizes the deepest existing ancestor and requires the result to stay under the root. This also rejects a new file written through a symlink that points outside. Leading slashes are treated as root-relative, so `/etc/passwd` means `<root>/etc/passwd`.
- **Name rules.** `rename_entry` calls `assert_name`, which rejects an empty name, `.`, `..`, a slash or backslash and a name longer than 200 bytes. Dot names are allowed. `create_entry` does not call `assert_name`; it accepts a root-relative path, creates missing parent folders and therefore supports nested creation.
- **Ignored paths.** The entries in `IGNORED_DIRS` are skipped by the tree, the fallback search, the watcher and the bundle commands. Dot files and dot folders are kept, except `.DS_Store`, which is skipped when the `hideDsStore` setting is on (the default) and passed to the tree, search and bundle commands from the saved config. `.git`, `node_modules`, `.obsidian`, `.trash`, `.cache`, `dist` and `.mdlite-trash` are always skipped. `.gitignore` rules apply to the tree only when `treeUseGitignore` is on and to search when `searchUseGitignore` is on (the default). Symlinks are not followed in the tree.
- **Uploads.** Only listed image and video extensions are accepted, the decoded payload is capped at 60 MB and the file name is reduced to a safe stem.
- **Interface language and text font.** Every string the webview shows passes through `src/lib/i18n.ts`. The English text is the key and the Chinese and Japanese tables map it, so a missing entry falls back to English instead of a raw key. `App.tsx` calls `setLocale(settings.language)` on each render, so the whole interface switches immediately; text that comes from Rust (error messages) and native dialogs stays in English. `list_fonts` enumerates installed families with `fontdb`, caches the sorted list and flags a family as monospace when any of its faces is fixed-pitch. Every font setting is an ordered list: `uiTextVars` and `fontFamilyListValue` quote the families in priority order and append the built-in stack, so a missing glyph falls through to the next installed font. `uiFontFamily` and `uiFontSize` are written to `--ui-font` and `--ui-scale` on the document root, so portaled menus read them too; every interface font size in `src/styles.css` multiplies its base size by `--ui-scale`. `viewFontFamily`, `editFontFamily` and `codeFontFamily` are written to `--view-font`, `--edit-font` and `--code-font` on `.app`, with `viewFontSize` and `editFontSize` in `--view-size` and `--edit-size`; the reading view reads the view pair, the editor theme reads the edit pair and starts from the monospace stack, and code blocks in both read `--code-font`. The HTML preview cannot read the app's variables across the sandbox, so `HtmlView` passes the resolved reading font and size into `htmlDocument`; its style sits before the page's own styles, so page CSS wins.
- **Native UI.** WebView2's general autofill suggestions stay off (`generalAutofillEnabled: false` on the window). That dropdown appears over any focused input, ignores `autocomplete="off"` and looks like a popup from another program. WebView2's own accelerator keys stay off too (`browserAcceleratorKeys: false`): with them on, Ctrl+F, F3 and Ctrl+G open its Find-on-Page bar and Ctrl+P opens its print dialog whenever the app does not claim the key. The app owns find, print and reload. `tauriConfig.test.ts` guards both settings. Password and credit card autofill are separate features and stay at their defaults.
- **Markdown sanitizing.** Markdown is rendered with raw HTML enabled (`markdown-it` `html: true`), then passed through DOMPurify before insertion with `dangerouslySetInnerHTML`. Scripts, event handlers and dangerous URLs are removed, while images, video, audio, tables and Mermaid markup are kept. Mermaid runs with `securityLevel: "strict"`.
- **Remote content.** The app has no server and no HTTP API, but raw HTML and plain URLs turned into links in a note can load remote images. The window uses `csp: null` and the asset protocol scope is `**`, because roots can be anywhere on disk and notes can point at media beside them. The sanitizer is the content boundary; revisit CSP and asset scope before changing the Markdown pipeline.
- **HTML preview.** `.html` and `.htm` open in a sandboxed iframe with an opaque origin. The app renders the saved source with `srcdoc`, adds a `<base>` for the asset directory so relative CSS and classic scripts still load, and injects a small bridge. It also adds a `<style>` with the resolved reading font and size before the page's own styles, so a page that declares its own font keeps it. The sandbox omits `allow-same-origin`, so the page cannot read other files through the asset protocol or call Tauri commands. ES modules, `fetch` and storage do not work; the bridge forwards the app's scroll keys and shortcuts, and reports the scroll ratio back to the app. Clicked links go through the bridge too: `htmlLinkTarget` in `src/lib/htmlDocument.ts` resolves a relative href inside the root for `HtmlView` to open, and sends `http(s)` URLs to `api.openUrl`. The preview takes focus when a file opens from the keyboard, the finder or a link, not from a sidebar row click. The find bar sends queries through the same bridge and receives match counts; the app does not read the preview DOM.
- **PDF.** pdf.js runs in the webview on the app's own origin. The file bytes are fetched through the asset protocol and passed to the worker; PDF scripts and embedded JavaScript are not executed by the viewer. The build copies pdf.js's CMaps, standard fonts, wasm decoders and ICC profiles, and a PDF above 200 MB is refused before it is parsed.
- **Drag and drop.** The window keeps Tauri's native drag-drop handler on (`dragDropEnabled: true`), because it is the only way to receive files dragged in from outside the app. `App.tsx` listens to `getCurrentWebview().onDragDropEvent`, turns the reported OS paths into `File` objects through the asset protocol, and reuses the temporary-file and media upload paths. Wry labels the drag position as physical, but macOS and Linux report AppKit/GTK points and Windows reports device pixels, so `treeDrop.ts` normalises the point before `document.elementFromPoint` runs. A `.mdlite` drag marks the folder row it would land in and imports there; anything else keeps the whole-window hint. The tree does not use HTML5 drag events; it moves rows with pointer events (`pointerdown`, `pointermove`, `pointerup`) and resolves the target with `document.elementFromPoint` and the same row-to-folder rule, so it does not compete with Tauri's native handler. Turning the native handler off breaks external drops; replacing the tree drag with HTML5 drag breaks internal moves.
- **Self-test.** A self-test build carries a suite that creates, renames, moves and trashes files in the active root. It runs only when `MDLITE_SELFTEST=1`, `MDLITE_CONFIG` names a throwaway config, `MDLITE_ROOT` names a folder, and that folder is the active root. `selftest_gate` makes that decision, and the suite returns before it writes anything when the answer is no, so an e2e build launched by hand is inert.

## Storage

| What | Where |
|---|---|
| Root folders, active roots, editor settings, shortcut overrides | `~/.config/mdlite/mdlite.json` (`%USERPROFILE%\.config\mdlite\mdlite.json` on Windows) |
| Recent files | `mdlite-recent.json` beside the config file, so opening a note rewrites only this small file. The name follows `MDLITE_CONFIG`: `/tmp/x.json` uses `/tmp/x-recent.json` |
| Config override | `MDLITE_CONFIG` environment variable; it also skips the one-time import |
| Imported once when the new file does not exist | the earlier OS app-support config if present, then `~/.mdlite.json` |
| Corrupt config | Renamed to `mdlite.json.corrupt-<timestamp>`; the app then starts from a fresh config (seeded by `MDLITE_ROOT` if set) instead of overwriting the file silently |
| Permissions | The config file and the recent file are written with owner-only permissions on Unix and replaced atomically: temporary file, `sync_all`, rename |
| Path choice | `~/.config/mdlite/mdlite.json` is used on every platform on purpose, so the file is easy to find; it is not the OS-specific app config folder |
| First-run root seed | `MDLITE_ROOT` environment variable; otherwise no root is stored and the app shows the Open a folder screen until an OS-opened temporary file is displayed |
| Trash | Flat entries at `<root>/.mdlite-trash/<name>`, with `-<timestamp>` appended only when the name is already taken. A hidden `.mdlite-meta-<hash>.json` beside each entry stores the original path and deletion time. |
| Uploaded media | `<note folder>/images/`; `<root>/images/` for a temporary file |
| Table column widths | webview `localStorage`, key `mdlite:v1:table:<rootId>:<path>:<index>`; percentages that add up to 100, so they survive zoom and window changes |
| Pen overlays | webview `localStorage`, key `mdlite:v1:overlay:<rootId>:<path>`; strokes and text in content coordinates. The newest 30 files or 1.5 MB are kept, whichever comes first, and one file is capped at 200 KB |
| `.mdlite` bundles | A zip with `mdlite.json` for the format version, kind, name and the per-file pen and table data, plus `content/...` for the files. Exports and imports use a native path dialog; the trash and ignored build folders are left out |
| Vim settings | stored in the app config: leader key, the two clipboard switches, line numbers, indentation, search and up to 200 remaps |
| Scroll position | in memory, one ratio per root and file |
| Undo | in memory, per root, for the current session |

`trash_list` reads the metadata. When metadata is missing, the entry shows `original path unknown` and the trash browser asks for a relative restore path. Restoring, renaming or moving onto an existing path returns `exists`; choose another name or destination.

The config `active` field is an array of root ids. An old config that stored a single id string is read as a one-root active set. A missing or empty-string `active` value activates every configured root; an explicit empty array keeps no roots active. An empty `roots` array is valid; the app then shows the open-a-folder screen while no temporary file is open and does not open a folder picker by itself. Each root also carries a `search` flag that defaults to true for configs that predate it.

The recent-file list is kept out of the config, because it is rewritten on every text note that opens. It lives in `mdlite-recent.json` beside the config file and holds up to five `{rootId, path}` entries, newest first. Entries whose root is no longer configured, empty paths and duplicates are dropped whenever the list is read or saved. `info` returns the list and `recent_set` replaces it.

Per-file data in the webview store (table widths and pen overlays) lives under `mdlite:v1:<kind>:<rootId>:<path>` in a wrapper that records when it was written. `src/lib/localStore.ts` keeps one metadata key, `mdlite:v1:meta`, with the byte size and write time of every entry. A write touches the entry, then drops the least recently written entries of that kind until both the count and the byte cap hold. `mdlite:v1:roots` maps each root path to its last id, so a root that is removed and added again adopts its old table widths and overlays; roots that never come back fall out through the LRU cap. A file rename or move carries the keys, a trash removes them, a tree refresh sweeps keys whose file disappeared from an active root, and rendering a note prunes table columns beyond its current table count. A one-time read moves old per-path table keys into the scoped format and deletes them.

Editor settings are `vimEnabled`, `vimLeader`, the two clipboard switches (`vimDeleteToBlackhole` and `vimUseSystemClipboard`, both true by default), `vimKeepSelection`, `vimRemaps`, `scrollOff`, `lineNumbers`, `showLineNumbers`, `tabSize`, `indentWidth`, `insertSpaces`, `ignoreCase`, `smartCase`, `wordWrap`, `mainWidth`, `sidebarWidth`, `diagramMaxHeight`, `showModeToggle`, `showPenButton`, `hideDsStore`, `treeUseGitignore` (default false), `searchUseGitignore` (default true), `pdfThumbnails`, `language`, `viewFontFamily`, `editFontFamily`, `codeFontFamily`, `viewFontSize`, `editFontSize`, `uiFontFamily`, `uiFontSize`, `tabsEnabled` and `tabLimit`. `language` is `en`, `zh` or `ja` and defaults to `en`; `viewFontFamily`, `editFontFamily` and `codeFontFamily` are ordered lists of installed families, first one first, capped at 8. An empty list keeps the built-in stack, and the editor starts from the built-in monospace stack. `codeFontFamily` only lists installed monospace families. `viewFontSize` and `editFontSize` are 0 for the built-in size or 8–48 px; `uiFontFamily` is an ordered list and `uiFontSize` is 0 for the built-in 14px or 11–18 px for the sidebar, menus, dialogs and settings. An older config keeps loading: its single `fontFamily` becomes the reading list, its `fontSize` becomes both reading and editor sizes, and its single `codeFontFamily` and `uiFontFamily` are read as one-item lists. `showLineNumbers` defaults to true and `lineNumbers` to `absolute`, and both apply without Vim. An older config whose `lineNumbers` is `off` is repaired to absolute with `showLineNumbers` false. `tabsEnabled` defaults to true and `tabLimit` to false; the limit is ignored while tabs are off. With the limit on, `src/lib/tabs.ts` places the newest tab on the left and the oldest on the right, and opening a sixth file settles and closes the oldest. The Vim-only settings (`scrollOff`, the two clipboard switches, `vimKeepSelection` and the remaps) apply only while `vimEnabled` is true; `vimConfig.ts` keeps line numbers and indentation active either way. `mainWidth` defaults to 80 and is clamped to 50–100. `sidebarWidth` defaults to 296, is 0 (hidden) or clamped to 230–600, and 0 hides the sidebar; `sidebarVisible` (default true) is the explicit hide/shown switch used by the sidebar shortcut and never changes the width. `App.tsx` writes the resolved width to the `--sidebar-width` CSS variable and the drag handle saves the same setting. `diagramMaxHeight` defaults to 80 and is clamped to 20–100; `App.tsx` writes it to the `--diagram-max-height` CSS variable, which caps the `.mermaid` box at that share of the window height. `showModeToggle` and `showPenButton` default to true and only hide the floating buttons; their shortcuts stay active. `App.tsx` measures the main pane and reads the current view's cap from the stylesheet (the view root's `max-width`, or the CodeMirror content's when the view is the editor), then sets the `.main-zoom` wrapper to the main width in px capped by the view's max-width, adding the reclaimed sidebar width to that cap while the sidebar is hidden, and sets matching horizontal padding on `.main-body` to centre it, so the setting affects the folder view, editor, Markdown view, trash and Settings. The cap is only ever read from a CSS value, never from a live element width, because the element is sized from the cap. The same wrapper carries the main-area zoom: `src/lib/mainZoom.ts` holds the limits and the layout math, and when the zoomed page outgrows the pane the padding reaches `0` and `.main-body` scrolls sideways from the page's left edge. An open Excalidraw drawing or an HTML preview in view mode adds the `full` class to `.main-body` and uses the full main area width; Excalidraw keeps its own zoom, while HTML view handles its own preview zoom and the app's main zoom leaves it alone.

## Front-end layout

| Path | Responsibility |
|---|---|
| `src/main.tsx` | Mounts the React app and imports the self-test when `VITE_MDLITE_SELFTEST=1` |
| `src/App.tsx` | View state (active roots, per-root trees, recents, open tabs, folder view, overlays), routing between views, global shortcuts and temporary-file drops |
| `src/api.ts` | The only Tauri seam; the `Api` interface, the desktop adapter and error normalization |
| `src/styles.css` | All application CSS, `:root` tokens and layout |
| `src/assets/logo.png` | Sidebar logo generated by `npm run icons` |
| `src/components/BundleExportDialog.tsx` | Export file list with checkboxes, select all, and the save-path step |
| `src/components/ContextMenu.tsx` | Right-click menu for tree and folder rows |
| `src/components/DialogHost.tsx` | Confirm, prompt, save and folder dialogs |
| `src/components/Editor.tsx` | CodeMirror editor, media drop and Vim wiring |
| `src/components/ExcalidrawView.tsx` | Lazy-loaded Excalidraw canvas |
| `src/components/HtmlView.tsx` | Sandboxed HTML preview, scroll bridge and find bar bridge |
| `src/components/FileTree.tsx` | Sidebar tree with normal root rows, filters, selection, drag-move and context menu |
| `src/components/FindBar.tsx` | Find bar for the reading view: input, match count, previous/next and close |
| `src/components/FontListEditor.tsx` | Ordered font list rows: picker, move up/down, remove and add |
| `src/components/FolderView.tsx` | Table for the current folder |
| `src/components/MarkdownView.tsx` | Rendered Markdown view |
| `src/components/MediaView.tsx` | Image view and binary card |
| `src/components/Palette.tsx` | Fuzzy file finder and content search |
| `src/components/PenOverlay.tsx` | Presentation pen: select, pen, text, eraser, colour, undo, redo, clear and close |
| `src/components/PdfView.tsx` | Lazy-loaded PDF viewer: page canvas, text layer, lazy page rendering, thumbnail rail, its own zoom and text search |
| `src/components/SettingsView.tsx` | Roots, editor, shortcuts and about pages |
| `src/components/TrashView.tsx` | Trash browser, restore and permanent delete |
| `src/lib/dialogs.ts` | Promise-based confirm, prompt, save and folder dialogs |
| `src/lib/editorKeys.ts` | Tab handling, half-page scroll, page and screen-edge commands, and the per-view mapping router inside CodeMirror |
| `src/lib/editorTheme.ts` | CodeMirror theme, including the focused-editor outline, Vim message bar and block cursor |
| `src/lib/excalidrawScene.ts` | Excalidraw scene stamp used to skip writes on zoom, scroll and selection |
| `src/lib/fakeApi.ts` | In-memory adapter that implements `Api` for tests |
| `src/lib/fileType.ts` | One extension table: kind, editability, language, filter group, media, drop safety, icons and icon tones |
| `src/lib/vimRegisters.ts` | Vim register policy: which unnamed deletes go to the black hole, which edits reach the clipboard, and the linewise shape |
| `src/lib/clipboard.ts` | The only OS clipboard seam: one serialized queue for reads and writes, platform line endings, retries and failure notices |
| `src/lib/print.ts` | Print page sizes and the `@page` rule used by the Markdown-to-PDF export |
| `src/lib/i18n.ts` | English source strings as keys, the Chinese and Japanese tables, and the active locale |
| `src/lib/textFont.ts` | CSS font-family quoting for ordered lists, the size clamps, the interface CSS variables and the monospace font filter |
| `src/lib/fileOperations.ts` | Create, rename, move, trash, paste, cut, copy, undo, clipboard, root guard and rollback |
| `src/lib/findInView.ts` | Reading-view find marks, plus the range lookup used by the PDF find |
| `src/lib/format.ts` | Shared size, date, deleted-at and recent-time text |
| `src/lib/keyboard.ts` | App-level shortcut guard |
| `src/lib/languages.ts` | Lazy CodeMirror language loaders, including fenced code block languages inside Markdown |
| `src/lib/lineEndings.ts` | LF normalization, the line ending a file uses, and re-applying it on save |
| `src/lib/localStore.ts` | Root-scoped webview store for per-file data: wrapped entries, LRU metadata, count and byte caps, rename/move/sweep and root-id adoption |
| `src/lib/bundleData.ts` | Collects the pen and table data for the files in a `.mdlite` export and restores it under the imported paths |
| `src/lib/treeDrop.ts` | Drop point conversion and the row-to-folder rule shared by the native drop and the tree drag |
| `src/lib/mainBody.ts` | Main-body classes: the edit-page surface belongs to the editor only, never Settings or Trash |
| `src/lib/mainZoom.ts` | Main-area zoom limits, key and wheel steps, and the centred page layout math. `App.tsx` resets the zoom when the open file changes and leaves Excalidraw's own zoom alone. |
| `src/lib/modalSurface.ts` | Single-dialog rule: opening one transient surface closes the others |
| `src/lib/markdown.ts` | Markdown rendering and sanitizing, Shiki, Mermaid, the diagram zoom pill and wheel zoom, maximize surface and drag pan, image and table resizing, search highlights |
| `src/lib/overlayStore.ts` | Loads and saves a pen overlay per root and file, dropping the entry when the overlay is empty |
| `src/lib/tableWidths.ts` | Markdown table column shares: content-based defaults, stored percentages and drag math |
| `src/lib/tabs.ts` | Open-tab ordering: append or newest-first placement, activation, overflow and close neighbour |
| `src/lib/tableStore.ts` | Table width keys in `localStorage`: normalized writes, stale-table pruning, rename and move, removal with the file, and old per-path key migration |
| `src/lib/pageWidth.ts` | Reads the page cap for the main-area zoom from a stylesheet `max-width` (the view root or the CodeMirror content), never from a live element width |
| `src/lib/palette.ts` | Initial file order for the finder, taking files from every active root in turn |
| `src/lib/pen.ts` | Pen availability rule, stroke and text settings, a scene history with undo and redo, whole-stroke and whole-label hit testing, point mapping and stored-scene sanitising |
| `src/lib/penSelect.ts` | Pen selection: item bounds, click hits, marquee intersection with partial overlap, and moving the selected strokes and labels |
| `src/lib/platform.ts` | Platform label for the Reveal action (Finder, File Explorer, file manager) |
| `src/lib/paths.ts` | The only creator of branded relative and absolute paths, plus path arithmetic, glob matching and content hashing |
| `src/lib/pdf.ts` | PDF fit scale and page-size math used by the viewer |
| `src/lib/pdfThumbnails.ts` | Thumbnail row sizes, the rendered window and the sidebar scroll that reveals a row |
| `src/lib/pdfSearch.ts` | Turns each PDF page's text into matches with a page number and a match number for navigation |
| `src/lib/row.ts` | Row state classes, leading slots (with `rowLeading`, because only folder rows have a twisty slot), trailing text, activation and keyboard moves |
| `src/lib/scroll.ts` | Smooth scrolling with reduced-motion support, and the half-page step |
| `src/lib/selection.ts` | Cursor, anchor and marked rows for the tree, folder table and palette |
| `src/lib/selftest.ts` | Packaged self-test and JSON report; it asks `selftest_gate` first and writes nothing when the run is not armed |
| `src/lib/shortcutE2e.ts` | Packaged self-test suite for every keyboard shortcut |
| `src/lib/session.ts` | Open document session: open, save, discard, dirty guard, conflict, scratch and the snapshot |
| `src/lib/settings.ts` | Default application settings |
| `src/lib/shortcuts.ts` | Shortcut catalog, binding parser, matcher and formatter |
| `src/lib/tree.ts` | Node search, tree walks, pruning, flattening and sorting |
| `src/lib/useFileOperations.ts` | File operations snapshot bridge to React |
| `src/lib/useSelection.ts` | Selection snapshot bridge to React |
| `src/lib/useSession.ts` | Session snapshot bridge to React |
| `src/lib/useSnapshot.ts` | The single `useSyncExternalStore` adapter the three snapshot hooks share |
| `src/lib/vim.ts` | Vim `:w`, save and system clipboard bridge, engine options and mapping registration |
| `src/lib/vimConfig.ts` | Derives the editor settings the Vim layer reads from the app settings |
| `src/lib/vimKeys.ts` | Normalizes key notation and compiles the remap table |
| `src/lib/vimKeymap.ts` | Converts key events and decides when a multi-key mapping buffers, dispatches or flushes |
| `src/lib/documentUrl.ts` | Builds the asset URL an HTML preview iframe loads |
| `src/lib/dialogKeys.ts` | Save-prompt `y`/`n` choice and the arrow-key move between a dialog's buttons |
| `src/lib/htmlDocument.ts` | Builds the HTML preview srcdoc with its base URL, the reading font default and the scroll, zoom, key, link and find bridge, plus the link target rule |
| `src/lib/vimScroll.ts` | Vim half-page coordinate fallback for unrendered target lines |
| `src/**/*.test.ts` | TypeScript unit tests; the glob in the `test` script discovers every file |
| `shared/types.ts` | Types shared by the UI and tooling |
| `shared/fuzzy.ts` | Fuzzy ranking for the file finder on top of the `fzf` library: file-name weighting and highlight indices |

## Rust layout

| Path | Responsibility |
|---|---|
| `src-tauri/src/main.rs` | Binary entry point; calls `mdlite_lib::run()` |
| `src-tauri/src/lib.rs` | Command handlers and app setup |
| `src-tauri/src/bundle.rs` | `.mdlite` zip read and write: file listing, manifest, traversal checks and extraction |
| `src-tauri/src/fonts.rs` | Installed font families with a fixed-pitch flag for the settings pickers |
| `src-tauri/src/gitignore.rs` | Enclosing-repository `.gitignore` rule stack for the tree walk |
| `src-tauri/src/error.rs` | `ApiError` and `ApiResult` |
| `src-tauri/src/files.rs` | Read, write, conflict check, create, rename, transfer, trash, restore, upload |
| `src-tauri/src/paths.rs` | Path jail, canonical relative paths, ignore rules, media name checks |
| `src-tauri/src/recent.rs` | Recent-file store: its own JSON file beside the config, the five-entry cap and pruning |
| `src-tauri/src/search.rs` | `rg` JSON stream and the pure-Rust fallback |
| `src-tauri/src/settings.rs` | App settings model and validation |
| `src-tauri/src/state.rs` | Combined config, root list, active roots, watcher registry, config path, home directory helpers |
| `src-tauri/src/tree.rs` | Breadth-first, gitignore-aware tree build with a 20,000-entry budget and truncation flag |
| `src-tauri/src/watch.rs` | Recursive watcher, debounce and `fs-change` event |
| `src-tauri/build.rs` | Tauri build script |
| `src-tauri/tauri.conf.json` | Window, CSP, asset protocol scope and bundle configuration |
| `src-tauri/capabilities/default.json` | Window capabilities for core window actions, dialogs and clipboard text and HTML |

## Concurrency and limits

- Filesystem and process work run as async Tauri commands on worker threads. `save_text_file` is synchronous because it only writes one text file: an export target or the origin of a temporary file. Config-only commands are synchronous. The UI still shows loading state around slow commands.
- The watcher runs on its own thread and only emits after the 250 ms debounce.
- The tree is a snapshot. There is no database and no cache on disk beyond the config file and the webview's local storage.
- Large folders are capped at 20,000 entries; search is capped at 120 files, 6 matches per file and 400 matches total. These caps keep the UI responsive and the watcher quiet. A bundle lists and imports at most 20,000 files, and an import is refused above 512 MB of uncompressed entries. A PDF above 200 MB is refused before pdf.js parses it. The full user-facing list is in [Features: Limits](features.md#limits).

## Verification

See [Development: Checks](development.md#checks) for the command list and test inventory.
