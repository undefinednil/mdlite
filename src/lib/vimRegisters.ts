function isEditOperator(operator: string): boolean {
  return operator === 'yank' || operator === 'delete' || operator === 'change'
}

/**
 * An unnamed delete or change is thrown away when the black hole is on, so the
 * unnamed register keeps its old text. A yank is never discarded and a named
 * register always keeps its text.
 */
export function shouldBlackhole(input: {
  operator: string
  unnamed: boolean
  deleteToBlackhole: boolean
}): boolean {
  const { operator, unnamed, deleteToBlackhole } = input
  return deleteToBlackhole && (operator === 'delete' || operator === 'change') && unnamed
}

/**
 * Whether the text of this write also goes to the system clipboard: an
 * explicit `+` or `*`, or an unnamed write while the clipboard is on.
 */
export function shouldPublish(input: {
  operator: string
  registerName: string | null | undefined
  unnamed: boolean
  useSystemClipboard: boolean
}): boolean {
  const { operator, registerName, unnamed, useSystemClipboard } = input
  if (!isEditOperator(operator)) return false
  if (registerName === '+' || registerName === '*') return true
  return useSystemClipboard && unnamed
}

/** The engine appends a newline to linewise text; keep the same rule on import. */
export function registerShape(text: string): { text: string; linewise: boolean } {
  return { text, linewise: text.endsWith('\n') }
}
