import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

export type ShortcutScope = 'app' | 'editor' | 'tree'

export interface ShortcutCommand {
  id: string
  label: string
  hint: string
  scope: ShortcutScope
  defaultBinding: string
}

export const SHORTCUT_SCOPES: { key: ShortcutScope; label: string }[] = [
  { key: 'app', label: 'Global' },
  { key: 'editor', label: 'Editor' },
  { key: 'tree', label: 'File tree' },
]

export const SHORTCUT_COMMANDS: ShortcutCommand[] = [
  { id: 'app.findFile', label: 'Find file', hint: 'Open the fuzzy file finder', scope: 'app', defaultBinding: 'ctrl+e' },
  { id: 'app.searchContent', label: 'Search content', hint: 'Search inside files', scope: 'app', defaultBinding: 'ctrl+g' },
  { id: 'app.find', label: 'Find in note', hint: 'Search the open note, in the reading view and the editor', scope: 'app', defaultBinding: 'ctrl+f' },
  { id: 'app.recentFiles', label: 'Recent files', hint: 'Cycle through the last five opened files', scope: 'app', defaultBinding: 'ctrl+tab' },
  { id: 'app.recentFilesBack', label: 'Recent files backwards', hint: 'Cycle through the last five opened files in reverse', scope: 'app', defaultBinding: 'ctrl+shift+tab' },
  { id: 'app.closeFile', label: 'Close page', hint: 'Close the open file, Settings or Trash', scope: 'app', defaultBinding: 'ctrl+w' },
  { id: 'app.save', label: 'Save', hint: 'Save the open file', scope: 'app', defaultBinding: 'ctrl+s' },
  { id: 'app.copy', label: 'Copy text', hint: 'Copy the selected text in the reading view, a PDF or a text field', scope: 'app', defaultBinding: 'ctrl+c' },
  { id: 'app.paste', label: 'Paste text', hint: 'Paste into the focused text field', scope: 'app', defaultBinding: 'ctrl+v' },
  { id: 'app.toggleEdit', label: 'Toggle view and edit', hint: 'Switch the open file between reading and editing', scope: 'app', defaultBinding: 'ctrl+shift+v, ctrl+shift+e' },
  { id: 'app.togglePen', label: 'Presentation pen', hint: 'Open or close the drawing overlay in the reading view', scope: 'app', defaultBinding: 'ctrl+shift+w' },
  { id: 'app.focusTree', label: 'Focus the file tree', hint: 'Move keyboard focus to the sidebar', scope: 'app', defaultBinding: 'ctrl+h' },
  { id: 'app.focusMain', label: 'Focus the main area', hint: 'Move keyboard focus to the open file or folder', scope: 'app', defaultBinding: 'ctrl+l' },
  { id: 'app.toggleSidebar', label: 'Toggle the sidebar', hint: 'Show or hide the file tree sidebar', scope: 'app', defaultBinding: 'ctrl+b' },
  { id: 'editor.pageDown', label: 'Page down', hint: 'Move down one screen in the editor', scope: 'editor', defaultBinding: 'alt+down' },
  { id: 'editor.pageUp', label: 'Page up', hint: 'Move up one screen in the editor', scope: 'editor', defaultBinding: 'alt+up' },
  { id: 'editor.halfPageDown', label: 'Half page down', hint: 'Scroll down half a screen and keep the cursor on its line', scope: 'editor', defaultBinding: 'ctrl+d' },
  { id: 'editor.halfPageUp', label: 'Half page up', hint: 'Scroll up half a screen and keep the cursor on its line', scope: 'editor', defaultBinding: 'ctrl+u' },
  { id: 'editor.jumpBottom', label: 'Jump to the bottom', hint: 'Move the cursor to the last visible line without scrolling', scope: 'editor', defaultBinding: 'alt+shift+down' },
  { id: 'editor.jumpTop', label: 'Jump to the top', hint: 'Move the cursor to the first visible line without scrolling', scope: 'editor', defaultBinding: 'alt+shift+up' },
  { id: 'tree.down', label: 'Move down', hint: 'Next row in the tree and folder table; scroll the reader', scope: 'tree', defaultBinding: 'j' },
  { id: 'tree.up', label: 'Move up', hint: 'Previous row in the tree and folder table; scroll the reader', scope: 'tree', defaultBinding: 'k' },
  { id: 'tree.collapse', label: 'Collapse or go up', hint: 'Close the folder or move to its parent', scope: 'tree', defaultBinding: 'h' },
  { id: 'tree.expand', label: 'Expand or open', hint: 'Open the folder or file under the cursor', scope: 'tree', defaultBinding: 'l' },
  { id: 'tree.top', label: 'Go to the top', hint: 'Jump to the top of the tree or the rendered note', scope: 'tree', defaultBinding: 'g' },
  { id: 'tree.bottom', label: 'Go to the bottom', hint: 'Jump to the bottom of the tree or the rendered note', scope: 'tree', defaultBinding: 'shift+g' },
  { id: 'tree.newFile', label: 'New file', hint: 'Create a file; end the name with / for a folder', scope: 'tree', defaultBinding: 'a' },
  { id: 'tree.rename', label: 'Rename', hint: 'Rename the row under the cursor', scope: 'tree', defaultBinding: 'r' },
  { id: 'tree.trash', label: 'Move to trash', hint: 'Move the row, or every marked row, to the trash', scope: 'tree', defaultBinding: 'd, delete' },
  { id: 'tree.move', label: 'Move to folder', hint: 'Pick another folder for the row, or every marked row', scope: 'tree', defaultBinding: 'm' },
  { id: 'tree.cut', label: 'Cut', hint: 'Mark the row for moving', scope: 'tree', defaultBinding: 'x' },
  { id: 'tree.copy', label: 'Copy', hint: 'Mark the row for copying', scope: 'tree', defaultBinding: 'y, ctrl+c' },
  { id: 'tree.paste', label: 'Paste', hint: 'Paste into the current folder', scope: 'tree', defaultBinding: 'p, ctrl+v' },
  { id: 'tree.undo', label: 'Undo', hint: 'Undo the last create, rename, move or trash', scope: 'tree', defaultBinding: 'u' },
]

export const SHORTCUT_BY_ID = new Map(SHORTCUT_COMMANDS.map((command) => [command.id, command]))

/** A command can have two keys, primary and secondary. */
export const MAX_BINDINGS = 2

/** Split a stored binding into its alternatives, trimmed and capped at two. */
export function bindingAlternatives(binding: string): string[] {
  return binding
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, MAX_BINDINGS)
}

/** The two fixed slots a binding is shown and edited in; a missing slot is empty. */
export function bindingSlots(binding: string): [string, string] {
  const parts = bindingAlternatives(binding)
  return [parts[0] ?? '', parts[1] ?? '']
}

/** Store slots back into one binding string, dropping empty slots. */
export function composeBinding(parts: readonly (string | null | undefined)[]): string {
  return parts
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .slice(0, MAX_BINDINGS)
    .join(', ')
}

let recordingShortcut = false

export function setShortcutRecording(value: boolean) {
  recordingShortcut = value
}

export function isRecordingShortcut(): boolean {
  return recordingShortcut
}

interface ParsedBinding {
  mod: boolean
  meta: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
  key: string
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent)
}

/**
 * The key an automated press should use for `app.toggleEdit`. The editor keeps
 * Ctrl+Shift+V as plain paste off macOS, so only macOS can use that
 * alternative; the other platforms press the second one, Ctrl+Shift+E.
 */
export function toggleEditPress(): { key: string; ctrlKey: boolean; shiftKey: boolean } {
  return { key: isMacPlatform() ? 'v' : 'e', ctrlKey: true, shiftKey: true }
}

const KEY_ALIASES: Record<string, string> = {
  escape: 'esc',
  esc: 'esc',
  space: 'space',
  spacebar: 'space',
  return: 'enter',
  enter: 'enter',
  cr: 'enter',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  backspace: 'backspace',
  delete: 'delete',
  del: 'delete',
  insert: 'insert',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
  tab: 'tab',
}

const KEY_LABELS: Record<string, string> = {
  esc: 'Esc',
  space: 'Space',
  enter: 'Enter',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  backspace: '⌫',
  delete: 'Del',
  insert: 'Ins',
  home: 'Home',
  end: 'End',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  tab: 'Tab',
}

function normalizeKey(raw: string): string | null {
  if (!raw) return null
  const lower = raw.toLowerCase()
  if (Object.prototype.hasOwnProperty.call(KEY_ALIASES, lower)) return KEY_ALIASES[lower] ?? null
  if (raw === ' ') return 'space'
  if (raw.length === 1) return lower
  if (['control', 'shift', 'alt', 'meta', 'os', 'altgraph', 'capslock', 'dead'].includes(lower)) {
    return null
  }
  return lower
}

function parseOne(input: string): ParsedBinding | null {
  const text = input.trim()
  if (!text) return null
  const tokens = text.split('+')
  let keyToken = (tokens.pop() ?? '').trim()
  if (!keyToken) {
    if (!text.endsWith('+')) return null
    keyToken = '+'
    if ((tokens[tokens.length - 1] ?? '').trim() === '') tokens.pop()
  }

  let impliedShift = false
  if (keyToken.length === 1 && /[A-Z]/.test(keyToken)) {
    impliedShift = true
    keyToken = keyToken.toLowerCase()
  }
  const key = normalizeKey(keyToken)
  if (!key) return null

  const parsed: ParsedBinding = {
    mod: false,
    meta: false,
    ctrl: false,
    alt: false,
    shift: impliedShift,
    key,
  }
  for (const token of tokens) {
    const name = token.trim().toLowerCase()
    if (name === 'mod') parsed.mod = true
    else if (name === 'cmd' || name === 'command' || name === 'meta') parsed.meta = true
    else if (name === 'ctrl' || name === 'control') parsed.ctrl = true
    else if (name === 'alt' || name === 'option' || name === 'opt') parsed.alt = true
    else if (name === 'shift') parsed.shift = true
    else return null
  }
  if (parsed.mod && (parsed.meta || parsed.ctrl)) return null
  return parsed
}

function splitAlternatives(binding: string): ParsedBinding[] {
  return bindingAlternatives(binding)
    .map((part) => parseOne(part))
    .filter((parsed): parsed is ParsedBinding => parsed !== null)
}

function canonical(parsed: ParsedBinding): string {
  const mac = isMacPlatform()
  const parts: string[] = []
  if (parsed.meta || (parsed.mod && mac)) parts.push('meta')
  if (parsed.ctrl || (parsed.mod && !mac)) parts.push('ctrl')
  if (parsed.alt) parts.push('alt')
  if (parsed.shift) parts.push('shift')
  parts.push(parsed.key)
  return parts.join('+')
}

function eventKey(event: KeyboardEvent | ReactKeyboardEvent): string | null {
  return normalizeKey(event.key)
}

function parsedMatches(parsed: ParsedBinding, event: KeyboardEvent | ReactKeyboardEvent): boolean {
  const key = eventKey(event)
  if (!key || parsed.key !== key) return false
  const mac = isMacPlatform()
  const wantMeta = parsed.meta || (parsed.mod && mac)
  const wantCtrl = parsed.ctrl || (parsed.mod && !mac)
  if (event.metaKey !== wantMeta) return false
  if (event.ctrlKey !== wantCtrl) return false
  if (event.altKey !== parsed.alt) return false
  if (event.shiftKey !== parsed.shift) return false
  return true
}

export function defaultBinding(id: string): string {
  return SHORTCUT_BY_ID.get(id)?.defaultBinding ?? ''
}

export function effectiveBinding(shortcuts: Record<string, string>, id: string): string {
  if (Object.prototype.hasOwnProperty.call(shortcuts, id)) return shortcuts[id] ?? ''
  return defaultBinding(id)
}

export function isCustomized(shortcuts: Record<string, string>, id: string): boolean {
  return Object.prototype.hasOwnProperty.call(shortcuts, id)
}

export function matchesBinding(binding: string, event: KeyboardEvent | ReactKeyboardEvent): boolean {
  return splitAlternatives(binding).some((parsed) => parsedMatches(parsed, event))
}

export function matchesCommand(
  shortcuts: Record<string, string>,
  id: string,
  event: KeyboardEvent | ReactKeyboardEvent,
): boolean {
  return matchesBinding(effectiveBinding(shortcuts, id), event)
}

export function bindingFromEvent(event: KeyboardEvent | ReactKeyboardEvent): string | null {
  const key = eventKey(event)
  if (!key) return null
  const parts: string[] = []
  if (isMacPlatform()) {
    if (event.metaKey && event.ctrlKey) return null
    if (event.metaKey) parts.push('mod')
    else if (event.ctrlKey) parts.push('ctrl')
  } else {
    if (event.ctrlKey && event.metaKey) return null
    if (event.ctrlKey) parts.push('mod')
    else if (event.metaKey) parts.push('meta')
  }
  if (event.altKey) parts.push('alt')
  if (event.shiftKey) parts.push('shift')
  parts.push(key)
  return parts.join('+')
}

export function formatBinding(binding: string): string {
  const alternatives = splitAlternatives(binding)
  if (!alternatives.length) return 'Unassigned'
  return alternatives.map(formatOne).join(' / ')
}

function formatOne(parsed: ParsedBinding): string {
  const hasModifier = parsed.mod || parsed.meta || parsed.ctrl || parsed.alt || parsed.shift
  const mac = isMacPlatform()
  let prefix = ''
  if (mac) {
    if (parsed.mod || parsed.meta) prefix += '⌘'
    if (parsed.ctrl) prefix += '⌃'
    if (parsed.alt) prefix += '⌥'
    if (parsed.shift) prefix += '⇧'
  } else {
    const mods: string[] = []
    if (parsed.mod || parsed.ctrl) mods.push('Ctrl')
    if (parsed.meta) mods.push('Win')
    if (parsed.alt) mods.push('Alt')
    if (parsed.shift) mods.push('Shift')
    prefix = mods.length ? `${mods.join('+')}+` : ''
  }
  const label =
    parsed.key.length === 1
      ? hasModifier
        ? parsed.key.toUpperCase()
        : parsed.key
      : Object.prototype.hasOwnProperty.call(KEY_LABELS, parsed.key)
        ? KEY_LABELS[parsed.key]
        : parsed.key
  return `${prefix}${label}`
}


export function canonicalKeys(binding: string): string[] {
  return splitAlternatives(binding).map(canonical)
}

const RESERVED_BINDINGS = new Set([
  'meta+q',
  'ctrl+q',
  'meta+w',
  'meta+tab',
  'meta+shift+tab',
  'meta+n',
  'ctrl+n',
  'meta+p',
  'ctrl+p',
  'meta+a',
  'ctrl+a',
  'meta+left',
  'ctrl+left',
  'tab',
  'shift+tab',
  'enter',
  'esc',
  'shift+enter',
  'up',
  'down',
  'left',
  'right',
  'shift+up',
  'shift+down',
  'shift+left',
  'shift+right',
  'space',
  'shift+space',
])

export function isReservedBinding(binding: string): boolean {
  return canonicalKeys(binding).some((key) => RESERVED_BINDINGS.has(key))
}

/**
 * The text clipboard and the tree file clipboard share Ctrl+C and Ctrl+V by
 * default. They never answer the same key press, because the tree owns its
 * rows and the text command leaves the tree alone, so the pair is not a
 * conflict.
 */
const SHARED_DEFAULT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['app.copy', 'tree.copy'],
  ['app.paste', 'tree.paste'],
]

/** Two commands clash unless they are the known text and file clipboard pair. */
export function bindingConflict(left: string, right: string): boolean {
  if (left === right) return false
  return !SHARED_DEFAULT_PAIRS.some(
    ([first, second]) =>
      (first === left && second === right) || (first === right && second === left),
  )
}

export function findConflict(
  shortcuts: Record<string, string>,
  id: string,
  binding: string,
  commands: ShortcutCommand[] = SHORTCUT_COMMANDS,
): ShortcutCommand | null {
  const wanted = new Set(canonicalKeys(binding))
  if (!wanted.size) return null
  for (const command of commands) {
    if (!bindingConflict(id, command.id)) continue
    const current = canonicalKeys(effectiveBinding(shortcuts, command.id))
    if (current.some((key) => wanted.has(key))) return command
  }
  return null
}

export function conflictsById(shortcuts: Record<string, string>): Map<string, string[]> {
  const seen = new Map<string, string[]>()
  for (const command of SHORTCUT_COMMANDS) {
    for (const key of canonicalKeys(effectiveBinding(shortcuts, command.id))) {
      const list = seen.get(key) ?? []
      list.push(command.id)
      seen.set(key, list)
    }
  }
  const conflicts = new Map<string, string[]>()
  for (const ids of seen.values()) {
    if (ids.length < 2) continue
    for (const id of ids) {
      const others = conflicts.get(id) ?? []
      for (const other of ids) {
        if (bindingConflict(id, other) && !others.includes(other)) others.push(other)
      }
      if (others.length) conflicts.set(id, others)
    }
  }
  return conflicts
}
