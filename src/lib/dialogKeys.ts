import type { SaveChoice } from './dialogs'

export type DialogMove = 'next' | 'previous'

/**
 * Plain y and n answer the save prompt: y saves, n keeps the file as it is.
 * Multi-letter keys and other keys belong to the app.
 */
export function savePromptChoice(key: string): SaveChoice | null {
  if (key.length !== 1) return null
  const lower = key.toLowerCase()
  if (lower === 'y') return 'save'
  if (lower === 'n') return 'discard'
  return null
}

/** Arrow keys walk the dialog's buttons; other keys do not move the focus. */
export function dialogMove(key: string): DialogMove | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') return 'next'
  if (key === 'ArrowLeft' || key === 'ArrowUp') return 'previous'
  return null
}

/**
 * The index the arrow key moves the focus to, wrapping at both ends. Returns
 * null when the key is not an arrow or no button in the dialog has focus, so
 * the caller leaves the event to the focused control.
 */
export function dialogButtonIndex(key: string, current: number, count: number): number | null {
  const move = dialogMove(key)
  if (!move || count <= 0 || current < 0) return null
  const step = move === 'next' ? 1 : -1
  return (Math.min(current, count - 1) + step + count) % count
}
