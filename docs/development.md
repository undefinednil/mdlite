# Development

## Prerequisites

[mise](https://mise.jdx.dev) installs every tool this project needs. `mise.toml` pins Node.js 26 and Rust 1.99, and keeps rustup, cargo and the toolchains inside mise's own data directory, so the machine needs no separate Node.js, nvm or rustup install.

1. Install mise: `curl https://mise.run | sh`, or `brew install mise` on macOS.
2. Activate it in your shell: `echo 'eval "$(mise activate zsh)"' >> ~/.zshrc`, then open a new terminal. See [mise shell setup](https://mise.jdx.dev/shell-setup.html) for bash, fish and PowerShell.
3. Run `mise install` in the repository to install the pinned versions.

`mise exec -- <command>` runs one command with those tools without shell activation. Plain `npm` and `cargo` work once mise is activated.

- macOS: Xcode command line tools.
- Windows: Visual Studio Build Tools with the C++ workload, and WebView2 (preinstalled on Windows 10 and 11).

Use npm. The repository has a `package-lock.json` and the scripts assume npm. The declared library versions are in [Tech stack](tech-stack.md). Repo code conventions and the full definition of done are in [AGENTS.md](../AGENTS.md).

### Toolchain

`mise.toml` is the only place the tool versions live:

```toml
[tools]
node = "26"
rust = "1.99"

[settings.rust]
rustup_home = "~/.local/share/mise/rustup"
cargo_home = "~/.local/share/mise/cargo"
```

- `mise install` installs the pinned versions. `mise upgrade` moves a pinned line forward, for example from 26.13.1 to the newest 26.x.
- Node.js lives in `~/.local/share/mise/installs/node/26` and brings its own `npm`.
- `rustup`, `cargo` and `rustc` are in `~/.local/share/mise/cargo/bin`, and the toolchains in `~/.local/share/mise/rustup`. mise sets `RUSTUP_TOOLCHAIN`, so `cargo` uses the pinned version without a `rust-toolchain.toml`.
- Do not install Node.js or Rust another way. A Homebrew `node` or a rustup install in `~/.cargo` can sit earlier in `PATH` and shadow the pinned version.
- Add a tool by editing `mise.toml` and running `mise install`. Do not use `npm install -g` or `cargo install` for anything the app needs.

`mise ls` shows what resolves in the repository. `mise doctor` explains why a version does not match.

## Run the app

The commands below assume the shell has mise activated. Without activation, put `mise exec --` in front of each one, for example `mise exec -- npm install`.

```bash
npm install
npm run dev
```

`npm run dev` starts Vite on port 5173 and opens the Tauri window against it. Edits to the React code reload in place. Rust changes rebuild and restart the app.

Build the front end only:

```bash
npm run build
```

Build a release bundle with one command:

```bash
npm run build:app
```

With mise installed and activated, a fresh clone needs only this command. It runs `npm ci` first when `node_modules` is missing or does not match `package.json` and `package-lock.json`, then runs the Tauri release build. Cargo fetches the locked Rust crates during the same build.

On macOS the result is `src-tauri/target/release/bundle/macos/mdlite.app`. On Windows it is an NSIS installer.

## Build for Windows

Windows builds must run on Windows; Tauri does not cross-compile.

1. Install the [Visual Studio Build Tools](https://visualstudio.microsoft.com/vs/features/cplusplus/) with the "Desktop development with C++" workload. This provides the linker and resource compiler Rust needs; you do not write any C or C++.
2. Install mise and activate it in PowerShell, then run `mise install`. rustup installs the MSVC toolchain by default because the Build Tools are present.
3. Run `npm run build:app` or `npm run bundle:win`; the command installs the npm dependencies first when they are missing or out of date.

The installer lands in `src-tauri/target/release/bundle/nsis/mdlite_0.1.0_x64-setup.exe`. WebView2 is preinstalled on Windows 10 and 11. The CI workflow builds the same installer on `windows-latest`, so a tag produces a Windows installer without a Windows machine.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Tauri development window with hot reload |
| `npm run build` | Production build of the front end into `dist/` (no type check) |
| `npm run build:app` | One-command desktop release build for the current platform; syncs npm dependencies first |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Runs every file matching the `src/**/*.test.ts` glob from `package.json` |
| `npm run icons` | Rebuild the app icon, platform icon set and sidebar logo |
| `npm run bundle` | Release bundle for the current platform |
| `npm run bundle:mac` | macOS `.app` |
| `npm run bundle:dmg` | macOS `.dmg`; needs a signed-in desktop session |
| `npm run bundle:win` | Windows NSIS installer; run on Windows |
| `npm run bundle:win:msi` | Windows MSI; run on Windows |

`scripts/build.mjs` owns the dependency check and the Tauri build. It hashes `package.json` and `package-lock.json` into `node_modules/.mdlite-deps`; the root `postinstall` script refreshes that stamp. `npm run build:app` runs `npm ci` first when the stamp differs or the Tauri CLI or Vite files are missing. `npm run build:app` and `scripts/bundle.mjs` both use this runner; `scripts/bundle.mjs` forwards the target to `tauri build --bundles`. With no argument it picks `app` on macOS, `nsis` on Windows and `deb` on Linux.

## Checks

Run this before calling a change done, in a shell with the tools from `mise.toml` on `PATH`:

```bash
npm run check
cargo test --manifest-path src-tauri/Cargo.toml
```

`npm run check` runs `npm run typecheck`, `npm test` and `npm run build` in that order. `npm run build` does not typecheck, so keep them together.

`npm test` runs every file matching the `src/**/*.test.ts` glob from the `test` script, so a new test file runs without editing the script. `tsx` runs the TypeScript test files. The current files cover:

- `paths.test.ts` covers path helpers and remapping.
- `scroll.test.ts` covers smooth-scroller accumulation and clamping.
- `shortcuts.test.ts` covers the shortcut catalogue, binding parser and matcher.
- `vimConfig.test.ts` and `vimMapping.test.ts` cover the settings derived for the editor and key routing, including leader mappings.
- `vimKeys.test.ts` covers key notation, modifier order and remap compilation.
- `vimKeymap.test.ts` covers key conversion and the mapping prefix buffer.
- `scrolloff.test.ts` covers the cursor-surrounding-lines adjustment.
- `vim.test.ts` covers Vim clipboard registers.
- `keyboard.test.ts` covers the app-level shortcut guard and which focus surface may run each app command.
- `editorKeys.test.ts` covers editor key handling with `jsdom`.
- `editorTheme.test.ts` covers the focused-editor outline with `jsdom`.
- `languages.test.ts` covers Markdown fenced code language matching and loading.
- `findInView.test.ts` covers reading-view find marking, clearing, the active match and the text range lookup used by the PDF find.
- `mainZoom.test.ts` covers the main-area zoom steps, wheel, centred page layout and the zoom anchor.
- `mainBody.test.ts` covers the main-body classes, including that Settings and Trash never take the editor-page surface.
- `modalSurface.test.ts` covers that opening a transient surface closes the others.
- `pdf.test.ts` covers the PDF fit scale, page rows, page jumps and page display sizes.
- `pdfSearch.test.ts` covers PDF text matching, page numbers and the match limit.
- `penSelect.test.ts` covers stroke bounds, marquee intersection, click hits and moving a selection.
- `cycle.test.ts` covers the recent-file menu keys and starting row: the configured next/previous bindings step, Ctrl+N/Ctrl+P and the arrow keys step the open menu, Enter opens, Escape cancels, and the menu starts on the previous file when the current file is first.
- `inputKeys.test.ts` covers the Ctrl+U clear-input key and which text controls it applies to.
- `dialogKeys.test.ts` covers the save-prompt y/n choice and the arrow-key move between a dialog's buttons.
- `lineEndings.test.ts` covers LF normalization, the line ending a file uses and re-applying it on save.
- `sidebar.test.ts` covers the sidebar width clamp and the 0-hidden state.
- `scroll.test.ts` covers the smooth scroller steps and the ratio used to remember a file's position.
- `pageWidth.test.ts` covers reading the page cap from the stylesheet.
- `pen.test.ts` covers pen availability, stroke history with undo and redo, the whole-stroke eraser, point mapping and the content-space/zoom transform.
- `platform.test.ts` covers the Reveal label per platform.
- `tauriConfig.test.ts` keeps `dragDropEnabled: true`, so Tauri reports files dropped from outside the app, and `generalAutofillEnabled: false` plus `browserAcceleratorKeys: false`, so WebView2 never shows its autofill suggestion popup or its own find/print shortcuts over an input.
- `markdown.test.ts` covers link rewriting, Mermaid zoom, the jump highlight and image resize, and the Markdown pipeline with `jsdom`.
- `htmlDocument.test.ts` covers the preview base URL, the injected scroll and link bridges, the key forwarding rules and the HTML link target rule.
- `vimScroll.test.ts` covers the Vim half-page scroll when the target line is outside the rendered viewport.
- `api.test.ts` covers command mapping, error normalization and the injected desktop client.
- `fakeApi.test.ts` covers the fake adapter contract, including separate vaults per root and an empty root list.
- `fileOperations.test.ts` covers create, rename, move, trash, paste, undo, rollback and the root guard.
- `fileType.test.ts` covers the extension table, editability, filter groups, icons and the drop predicate.
- `format.test.ts` covers size, date, deleted-at and recent-time text.
- `row.test.ts` covers row classes, leading slots, trailing text, activation and keyboard moves.
- `selection.test.ts` covers cursor seeding, movement, extend, marks, remap and removal.
- `session.test.ts` covers open, save, conflict, dirty, line endings, settle, scratch and disk reconciliation.
- `tree.test.ts` covers node search, pruning, flattening, sorting and tree walks.

Rust tests live in `#[cfg(test)] mod tests` inside the module they cover and use a fresh temp directory per test. They cover the path jail, tree walking, file conflicts, file operations, trash naming and listings, uploads, config repair and the search fallback. Add one for a new path rule, file operation or config rule.

React screens are checked by typecheck, the production bundle and the packaged self-test.

A Windows-target type check is optional:

```bash
rustup target add x86_64-pc-windows-msvc
cargo check --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-msvc
```

This catches target-specific code errors but does not produce an installer. Build the real Windows bundle on Windows; see [Build for Windows](#build-for-windows). If the check needs a resource compiler, install LLVM (`brew install llvm` on macOS).

## Self-test

The self-test runs inside a packaged build and writes a JSON report. `npm run e2e` builds the packaged app with the self-test flag, runs it against a throwaway vault, and fails when any keyboard-shortcut check fails. The suite renames, moves, creates and trashes files in the active root, so the build is inert until it is armed: `runSelfTest` asks `selftest_gate` first and returns without touching a file unless `MDLITE_SELFTEST=1`, `MDLITE_CONFIG` names a throwaway config, `MDLITE_ROOT` names a folder, and that folder is the active root. An e2e build that is opened by hand therefore does nothing. The shortcut suite covers every command in the shortcut catalogue, plus the content-search jump and its cleared highlight, the editor jump to the matched line, the Markdown list color, sidebar clicks keeping tree focus, HTML internal and external links, editor-focus clipboard refresh, tree Ctrl+C/Ctrl+V, the recent-file cycle, button, arrow and Ctrl+N/Ctrl+P menu keys, a single dialog at a time, the plain Settings background, the save prompt's arrow keys and its y/n answers, two active roots as normal root rows with file creation, root visibility toggles, root search toggles, tree drag-move, a native file drop, page close, sidebar width, view-button toggles, tabs switching and closing, the pen shortcut and persistence, editor pen zoom, Mermaid diagram zoom and drag-pan, the PDF page layout, arrows, a full-height fit and search, Ctrl+U and Escape. The `tree.dragMove` check drives the tree's pointer drag, `asset.text` reads a file through the same asset URL that external drops use, and `drop.native` emits Tauri's drag-drop event with an absolute path and verifies the temporary file opens. `tauriConfig.test.ts` guards the `dragDropEnabled: true` setting that keeps external drops flowing. The runner deliberately leaves the spawned window in the background, and the `MDLITE_SELFTEST` guard keeps a run from raising or focusing the window, so a self-test never takes focus from what you are doing. On macOS, a self-test run also disables App Nap and keeps its window on screen above other windows with only a few pixels showing and clicks passing through: WebKit only keeps rendering for a visible window, and the app still never activates. The first run compiles the release app; later runs can reuse the build with `MDLITE_E2E_SKIP_BUILD=1 npm run e2e`.

The manual steps remain useful when you want to inspect the full report:

1. Build with the flag:

   ```bash
   VITE_MDLITE_SELFTEST=1 npm run build:app
   ```

2. Create a throwaway vault with at least one text file and one image. The image makes the `assetImage` check load a real file; without one it reports `no images in root`. Never point the test at a real vault.

   ```bash
   mkdir -p /tmp/mdlite-selftest-vault
   printf '# self-test\n' > /tmp/mdlite-selftest-vault/note.md
   cp /path/to/any.png /tmp/mdlite-selftest-vault/image.png
   ```

3. Run the packaged app with the throwaway config and root:

   ```bash
   MDLITE_SELFTEST=1 \
   MDLITE_CONFIG=/tmp/mdlite-selftest.json \
   MDLITE_ROOT=/tmp/mdlite-selftest-vault \
   ./src-tauri/target/release/bundle/macos/mdlite.app/Contents/MacOS/mdlite
   ```

   Without `MDLITE_SELFTEST=1` the packaged build starts normally and the suite never runs.

4. Read `/tmp/mdlite-selftest-vault/temp/__selftest.json`. `runSelfTest` asks `selftest_gate` first, then calls `info`, `tree`, then `read` and `rawUrl` only when the tree has a file, `grep`, `assetImage`, `settings`, `write`, `dialogs`, and a `ui` block with tree rows, folder rows and the brand text. The `shortcuts` array records one `{ id, pass, detail }` entry for every shortcut check.

5. Quit the app, delete the temporary vault and rebuild without the flag:

   ```bash
   npm run build:app
   ```

The flag is read at build time. A normal `npm run build:app` does not include the self-test import.

## Icons

The source artwork is `src-tauri/icon_base.png`.

`npm run icons` does four things:

1. Trims the artwork and places it on a white rounded card, written to `src-tauri/app-icon.png`.
2. Writes a 128 px preview to `src-tauri/app-icon-128.png`.
3. Keys the white background out of the same artwork and writes a transparent `src/assets/logo.png` used in the sidebar.
4. Runs `npx tauri icon` to generate `src-tauri/icons/`, then deletes the platform files the bundle does not use.

The bundle config references only `32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.icns` and `icon.ico`.

If macOS keeps showing an old Dock icon, see [Troubleshooting: old icon](troubleshooting.md#the-dock-or-app-window-still-shows-the-old-icon).

## Release

- The bundle is ad-hoc signed (`bundle.macOS.signingIdentity` is `-`). It runs locally without a prompt because nothing marks it as downloaded. Copying it to another Mac requires right-click, Open once, or a Developer ID signature and notarization.
- `bundle:dmg` drives Finder through AppleScript, so it needs a signed-in desktop session.
- The Windows installer is built on Windows; see [Build for Windows](#build-for-windows).

## CI

`.github/workflows/desktop.yml` runs on a `v*` tag or manual dispatch. It does not use mise; it installs Node.js 22 and stable Rust with the standard GitHub actions, so its tool versions can differ from `mise.toml`.

- The `windows` job runs on `windows-latest`: `npm ci`, `npm run typecheck`, `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml`, then `npm run bundle:win`. It uploads the NSIS output and any MSI output.
- The `macos` job runs on `macos-latest` with the same test steps, then `npm run bundle:mac`. It uploads the `.app`.

There is no lint step; typecheck and tests are the gate.

## Environment variables

| Variable | Effect |
|---|---|
| `MDLITE_CONFIG` | Path to the config file instead of `~/.config/mdlite/mdlite.json`; also skips the legacy import |
| `MDLITE_ROOT` | Root folder used to seed the config when it does not exist |
| `MDLITE_SELFTEST` | Runtime switch; `1` lets a self-test build run its suite, and only when `MDLITE_CONFIG` and `MDLITE_ROOT` make the run throwaway |
| `VITE_MDLITE_SELFTEST` | Build-time flag; `1` includes the self-test code in the build |

## Code map

See [Architecture: front-end layout](architecture.md#front-end-layout) and [Architecture: Rust layout](architecture.md#rust-layout) for the file lists. Two rules:

- Put every disk operation behind a Tauri command and expose it through `src/api.ts`. Do not call `invoke` from components.
- Keep paths inside `safe_join`. A new file operation takes a root-relative path, not an absolute path.

Generated output lives in `dist/`, `src-tauri/target/` and `src-tauri/gen/`; all three are git-ignored.
