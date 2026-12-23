import { isTextControl } from './inputKeys'

/** The input types that keep a caret, so they can copy and paste text. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password', 'email'])

/** A text field whose selection can be copied; other input types have no caret. */
export function isTextSelectionControl(target: EventTarget | null): boolean {
  if (!isTextControl(target)) return false
  const element = target as { tagName?: string; type?: string }
  if (element.tagName === 'TEXTAREA') return true
  return TEXT_INPUT_TYPES.has((element.type ?? 'text').toLowerCase())
}

export type TextShortcutSurface = 'control' | 'editor' | 'tree' | 'selection'

/**
 * Which surface owns a text copy or paste. The file tree and the editor keep
 * their own clipboard keys, so the app leaves those two alone. Everything
 * else, the reading view and a text field included, uses the text command.
 */
export function textShortcutSurface(target: Element | null): TextShortcutSurface {
  if (isTextSelectionControl(target)) return 'control'
  if (target?.closest('.tree')) return 'tree'
  if (target?.closest('.cm-editor, .excalidraw-host')) return 'editor'
  return 'selection'
}

/** The selected slice of a field value, or null when the caret is collapsed. */
export function selectedText(
  value: string,
  start: number | null,
  end: number | null,
): string | null {
  if (start === null || end === null || start === end) return null
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  return value.slice(from, to)
}

/** A single-line input keeps no line breaks, so a pasted block becomes one line. */
export function singleLineText(text: string): string {
  return text.replace(/\r\n?|\n/g, ' ')
}

export interface InsertedText {
  value: string
  caret: number
}

/** Insert pasted text at a caret range and report the new value and caret. */
export function insertTextAt(
  value: string,
  start: number | null,
  end: number | null,
  text: string,
): InsertedText {
  const length = value.length
  const from = Math.max(0, Math.min(start ?? length, end ?? length, length))
  const to = Math.max(0, Math.min(Math.max(start ?? length, end ?? length), length))
  return { value: value.slice(0, from) + text + value.slice(to), caret: from + text.length }
}
