export interface AppShortcutContext {
  target: Element | null
  mac: boolean
  paletteOpen: boolean
  settingsOpen: boolean
  cycleOpen: boolean
  /** Ids of the app-scope commands whose binding matches this key event. */
  commands: readonly string[]
}

/**
 * The app commands that still run on each focus surface. A surface owns its
 * keys, so a command missing from its list is left to the surface. Adding a
 * command to `SHORTCUT_COMMANDS` fails `keyboard.test.ts` until it is listed in
 * one of these tables, so no command can be blocked from every surface by
 * accident.
 */
export const FIELD_APP_COMMANDS = new Set(['app.save', 'app.copy', 'app.paste'])
export const EDITOR_APP_COMMANDS = new Set([
  'app.save',
  'app.findFile',
  'app.searchContent',
  'app.find',
  'app.closeFile',
  'app.toggleEdit',
  'app.focusTree',
  'app.focusMain',
])
export const CANVAS_APP_COMMANDS = new Set([
  'app.save',
  'app.closeFile',
  'app.focusTree',
  'app.focusMain',
])
/** Settings is a page but behaves like a modal for shortcuts. */
export const SETTINGS_APP_COMMANDS = new Set([
  'app.save',
  'app.closeFile',
  'app.copy',
  'app.paste',
])
/** The palette and the recent-file menu own their keys except save and the text clipboard. */
export const MODAL_APP_COMMANDS = new Set(['app.save', 'app.copy', 'app.paste'])
/** App commands whose only surface is the plain page: tree, reading view, trash. */
export const PAGE_ONLY_APP_COMMANDS = new Set([
  'app.recentFiles',
  'app.recentFilesBack',
  'app.togglePen',
  'app.toggleSidebar',
])

export function appShortcutAllowed(event: KeyboardEvent, context: AppShortcutContext): boolean {
  if (event.isComposing || event.repeat) return false
  if (!(event.metaKey || event.ctrlKey || event.altKey)) return false

  const commands = context.commands
  const gatedOn = (allowed: ReadonlySet<string>) =>
    commands.length > 0 && commands.every((id) => allowed.has(id))

  if (context.settingsOpen) return gatedOn(SETTINGS_APP_COMMANDS)
  if (context.paletteOpen || context.cycleOpen) return gatedOn(MODAL_APP_COMMANDS)

  const target = context.target
  if (target?.closest('.cm-editor')) {
    // On Windows and Linux the editor keeps Ctrl+Shift+V as plain paste.
    const plainPaste =
      !context.mac && event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'v'
    if (plainPaste && commands.includes('app.toggleEdit')) return false
    return gatedOn(EDITOR_APP_COMMANDS)
  }
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
    return gatedOn(FIELD_APP_COMMANDS)
  }
  if (target?.closest('.excalidraw-host')) return gatedOn(CANVAS_APP_COMMANDS)
  return true
}
