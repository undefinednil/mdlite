---
name: mdlite-frontend-styling
description: Visual and CSS conventions for the mdlite React frontend. Use when adding or changing screens, settings pages, dialogs, forms, tables, trees, or any styling in this repository.
---

# mdlite frontend styling

mdlite has one visual language: a light, calm, document-first desktop app. The React layer holds no styling library. All CSS lives in `src/styles.css`, and every component reuses the same tokens and primitives. Match an existing screen before inventing a new pattern.

## Ground rules

- Put app styles in `src/styles.css`. There is no CSS framework and no CSS-in-JS. The CodeMirror theme is the one exception: it is an object in `src/lib/editorTheme.ts`. Third-party widgets such as CodeMirror, Excalidraw, Mermaid, and Shiki handle their own styling.
- Read tokens from `:root` and prefer them for every surface, border, and text color. A few legacy rules still use literal whites; do not add more.
- The app is light theme only. Do not add dark-mode branches.
- Use `material-symbols-rounded` for icons. The default size is 18px; adjust it only for a specific component.
- Use real `<button>` elements. Give icon-only buttons a `title` and unlabeled controls an `aria-label`.
- Keep class names kebab-case. Put state in a second class: `active`, `selected`, `marked`, `cut`, `recording`, `empty`.
- Use inline styles only for dynamic geometry, such as tree row position, picker indentation, or generated widths.
- Add new selectors next to the block they belong to. The stylesheet follows the screen order: tokens, reset, sidebar, tree, main, buttons, overlays, palette, folder view, media, Markdown, editor, drop zone, settings, dialogs, recent-file cycle, trash.

## Tokens

| Variable | Value | Use |
|---|---|---|
| `--bg` | `#ffffff` | Main canvas |
| `--panel` | `#f7f8fa` | Sidebar, headers, inset panels |
| `--panel-alt` | `#f1f3f6` | Muted surfaces, segmented controls |
| `--border` | `#e3e6ea` | Dividers and quiet borders |
| `--border-strong` | `#d3d8df` | Inputs, dialogs, controls |
| `--fg` | `#1f2328` | Primary text |
| `--fg-dim` | `#4b5563` | Body and secondary text |
| `--fg-muted` | `#6b7280` | Metadata, labels, placeholders |
| `--accent` | `#2563eb` | Action, focus, selection |
| `--accent-soft` | `#2563eb12` | Selected rows, active chips, focus rings |
| `--accent-wash` | `#dbeafe` | Focused tree row |
| `--accent-strong` | `#1d4ed8` | Primary hover and pressed states |
| `--danger` | `#dc2626` | Destructive actions and errors |
| `--mark` | `#f59e0b` | Dirty marker |
| `--mono` | system monospace stack | Paths, UI chrome, key bindings and the code-font fallback |
| `--ui-font` | Inter stack; from the Interface font list | All app chrome, including portaled menus |
| `--ui-scale` | `1`; from the Interface text size setting | Multiplies every interface text size in the stylesheet |
| `--view-font` | unset; from the Reading font list, built-in stack last | The reading view and the HTML preview default |
| `--view-size` | unset; from the Reading text size setting | Markdown body; tables are 0.87em of it |
| `--edit-font` | unset; from the Editor font list, monospace stack last | CodeMirror text and message bar |
| `--edit-size` | unset; from the Editor text size setting | CodeMirror text |
| `--reading-font` | Inter stack | The reading view's fallback while Reading font is empty |
| `--code-font` | unset; from the Code font list, `--mono` last | Code blocks in Markdown and the editor |
| `--sidebar-width` | `296px` default | App sidebar; `App.tsx` overrides it from the Sidebar width setting (0 hides the sidebar) |
| `--main-width` | `80%` default | Content width; `App.tsx` turns it into the `.main-zoom` column width. Set in Settings → Editor, 50–100%. The view's own max-width still caps it; a hidden sidebar adds its reclaimed width to that cap. Ignored by Excalidraw and by HTML view mode, which get `full` on `.main-body` and use the whole main area. |

Status colors use the same families already in the file: green `#15803d` / `#ecfdf5`, amber `#92400e` / `#fef3c7`, red `#b91c1c` / `#fef2f2`.

## Type and spacing

- Base font is Inter with the system stack, 14px. The Interface font and Interface text size settings set `--ui-font` and `--ui-scale`; every interface font size in the stylesheet multiplies its base size by `--ui-scale`, so panels keep their proportions. Reading and editor text have their own ordered font lists and sizes, and the editor falls back to the monospace stack.
- Settings page titles are 23px with a tight tracking. Markdown body is 15px with `line-height: 1.7`.
- Metadata and helpers are 11–13px in `--fg-muted`.
- Uppercase labels are 9.5–11px with 0.06–0.09em letter spacing.
- Paths, shortcuts and tabular values use `--mono`; code uses `--code-font`, falling back to `--mono`.
- Radii: 4px badges, 6px buttons and inputs, 7–8px fields and pickers, 10–12px cards and dialogs, 999px chips and pills.
- Spacing uses a small rhythm: 6, 8, 10, 12, 14, 16px. Page padding is 24–48px; settings sections leave 30px below.
- Most text fields get a 3px `var(--accent-soft)` ring plus an accent border; compact number and date fields use an accent border only. Buttons and other controls get a 2px accent outline with a 2px offset. Do not leave a focused control without a visible cue.
- Hover is restrained: white on tree rows, accent on interactive text, a slightly stronger border on controls. Transitions are 0.12–0.15s ease.

## Layout

- `.app` is a full-height grid: `var(--sidebar-width) minmax(0, 1fr)`. The page itself never scrolls. A `.sidebar-resize` strip sits on the sidebar edge; dragging it updates the Sidebar width setting, and a width of 0 hides the sidebar while leaving the strip at the left edge.
- `.sidebar` is a flex column: 46px header, then one `.tree` with the filter area, scrolling tree and footer. Root folders are normal `.tree-row`s. A single root has no root row, so its children start at depth 0. With several roots, each root is a normal folder row at depth 0 and its children are indented one level. Do not add a separate section header, border or background for roots.
- `.main` is a flex column: 46px header on `--panel`, then a body that scrolls in view mode and clips in edit mode.
- `.main-body` scrolls the main area and holds one `.main-zoom` wrapper. `App.tsx` measures the pane width and reads the view's cap from the stylesheet (the view root's `max-width`, or the CodeMirror content's for the editor), then sets the wrapper to the Main area width in px capped at that value and sets the body's left and right padding so that page is centred. The cap is never read from a live element width, because the element is sized from the cap. The wrapper carries the `zoom` value, so the whole main area scales together: the padding shrinks to `0` when the zoomed page fills the pane, and further zoom makes `.main-body` scroll sideways from the page's left edge. The `full` class sets both paddings to `0`; `App.tsx` adds it while an Excalidraw drawing is open, so drawings always use the full main area at 100% zoom.
- Tree rows are 26px tall and virtualized. Folder-table rows are 38px.
- Markdown, media, settings and trash views are centered with a maximum width of about 1000–1100px.
- Overlays for the palette, dialogs, recent-file cycle, and drop zone are fixed and sit above the app.
- The settings page is a 186px sticky side menu plus a panel. Below 1200px the menu stacks above the panel.

## Primitives

Reuse these instead of new controls:

- `.btn`, `.btn.primary`, `.btn.danger` for actions.
- `.icon-btn` for a single Material icon in a 28px square.
- `.chip`, `.chip.small`, `.chip.active` for filters and segmented tags.
- `.text-input`, `.text-input.mono`, `.text-input.narrow` for text fields.
- `.segmented` for two or three mutually exclusive choices.
- `.switch` with an input and `.switch-track` for booleans.
- `.key-button` for recorded shortcuts.
- `.dialog`, `.overlay`, `.dialog-actions`, `.dialog-message` for modal work.
- `.context-menu` for right-click file actions; fixed, icon plus label, with disabled and danger states.
- `.toast` for errors and `.toast.info` for neutral confirmations.
- `.settings-section`, `.settings-section-title`, `.setting-list`, `.setting-row`, `.setting-copy`, `.setting-title`, `.setting-help` for settings pages.
- `.setting-number` for a number input with a `%` suffix, used by the Main area width setting.

## Component notes

- **Dialogs.** A 440px card on a dimmed, blurred overlay, capped to the viewport height and scrollable; a folder picker may widen to 560px. Messages are 13.5px. Actions sit right aligned. The save prompt has three actions: Save (primary), Don't save (danger), and Cancel. Only one dialog or transient overlay shows at a time; opening a new one closes the previous one.
- **Folder picker.** A bordered list capped at 320px tall. Rows show an icon, a name, and a right-aligned muted monospace path for folders. The active row uses `--accent-soft`.
- **Palette.** A 760px card capped at 70vh, a 15px search field with a bottom border only, accent-soft on the active row, and monospace content matches.
- **Recent files.** A centered card 380–560px wide, 14vh from the top, with icon, file name, and muted directory per row. Rows are buttons; clicking one opens it, and clicking outside closes the card. The sidebar history button opens the same card.
- **Settings.** Use section titles in uppercase muted text. A setting row is a white bordered card with a title, one-line help, and a control. Group related rows with `.setting-list`. Number inputs use `type="number"` with min/max and an `aria-label`; they keep a text draft, and blur or Enter commits the clamped value. A font list uses `.font-list` and `.font-row`s. The first row is a `.text-input` font picker that shows Default, with a small Add font plus button; later rows add Move up, Move down and Remove icon buttons. The top row wins, and the built-in stack sits where a row shows Default or last when none does.
- **Find bar.** A small floating card at the top-right of the main area (54px from the top, 22px from the right), above the content: a search icon, a 200px `.text-input`, a right-aligned match count in muted tabular numbers, and previous/next/close `.icon-btn` controls. Matches in the reading view are `<mark class="find-hit">`; the active match adds `find-active` with the stronger amber background.
- **Pen overlay.** `.pen-layer` is absolutely positioned inside `.main`, starting below the 46px header, above the content (z-index 10) and below the floating actions. The canvas fills the layer at the device pixel ratio; the toolbar is a rounded card at the top centre, grouped by thin `.pen-divider` rules: select, pen, text and eraser tools, the native colour input, Undo and Redo, Clear and Close. The pen button and the Edit pill share the fixed `.floating-actions` row at the bottom right, and the pen shows an accent fill while it is on.
- **Trees and tables.** Hover uses white or `--panel`. Active selection uses `--accent-soft`; a marked multi-selection uses solid `--accent` with white text. Metadata is muted and right aligned. The tree footer appears only when it has something to say, with each item in a compact rounded chip; the clipboard chip carries an icon, a Copy or Cut label and the file name. Row state class names, leading slots, trailing text and keyboard moves come from `src/lib/row.ts`; do not rebuild the class template in a view. Read the leading slots with `rowLeading`: only folder rows have a twisty slot, so a file row has its icon at position 0. Use `.row-icon` on a leading icon and `.row-label` on a truncating name or path. Add the state class the row model returns (`active`, `selected`, `marked`, `cut`, `context`, `current-dir`, `is-dir`) instead of writing one by hand.
- **Markdown.** Headings are dark blue; links use the accent; inline code uses clay text on a pale clay tint; blockquotes are pale blue; tables have quiet borders and zebra rows. Table text is 0.87em, so it follows the reading text size while keeping the 13.5px default. Table cells and inline code use `overflow-wrap: anywhere` so long code tokens wrap instead of breaking the table. Code blocks keep the `github-light` Shiki theme. A Mermaid diagram sits in a `.mermaid-block` card with a small `.mermaid-zoom` control (zoom out, percentage, zoom in, maximize) in the top-right corner; the mouse wheel zooms the diagram itself. A maximized diagram fills `.main` below the header, keeps the SVG at its set width instead of letting the flex box shrink it, and scrolls and pans when it overflows. A task item drops its bullet: a rounded 16px box sits on the text edge and the text hangs from it, filled with the accent and a white tick when the marker is `x`.
- **Editor.** In edit mode the editor page is a white column with side borders on the `--panel` surround, so the writing area is clear from the side whitespace. Settings and Trash keep the plain `.main` background, so scrolling them never moves a white column. CodeMirror uses the Editor font and text size settings, with the built-in monospace stack as the default, a white canvas, 1.75 line height, centered content up to 1100px, an accent caret, a solid `#93c5fd` Vim block cursor with dark text, and a light blue selection. Fenced and indented code blocks get a full-line `#f6f8fa` background; inline code uses clay `#a14d2f` text without a background. Markdown syntax highlights follow the jetmind palette adapted for light: blue headings, amber bold, magenta emphasis, yellow lists, green blockquotes, rules and syntax marks, and clay inline code. Code highlighting uses the full jetmind palette adapted for light: coral keywords, green strings, cyan numbers, blue functions, amber classes and tags, magenta properties, teal types and gold escapes, including language highlighting inside Markdown fences. The Vim message bar uses the editor text font in `--fg-muted`, including its confirmation messages.
- **Empty states.** Centered or padded muted text, usually 12.5px. Keep them short and literal.

## Do not

- Add a UI library, a CSS framework, or a second global stylesheet.
- Introduce a new color, shadow, radius, or spacing scale when a token or existing value fits.
- Style by tag where a class exists.
- Use decorative animation. Motion should only confirm state changes.
- Write clever or branded copy. Labels are short and literal.
