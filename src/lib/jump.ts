import type { RelPath } from '../../shared/types'

export interface JumpTarget {
  rootId: string
  path: RelPath
  line: number
  text: string
  query: string
}

interface JumpContent {
  line: number
  text: string
  query: string
}

/** The caret position a content-search jump reveals in a plain document. */
export function jumpPosition(doc: string, jump: JumpContent): number {
  const lines = doc.split('\n')
  const number = Number.isFinite(jump.line) ? Math.trunc(jump.line) : 1
  const index = Math.min(Math.max(number, 1), lines.length) - 1
  let start = 0
  for (let step = 0; step < index; step += 1) start += lines[step]!.length + 1
  const line = lines[index]!
  const lower = line.toLowerCase()
  for (const needle of [jump.query, jump.text]) {
    const value = needle.trim().toLowerCase()
    if (!value) continue
    const at = lower.indexOf(value)
    if (at >= 0) return start + at
  }
  return start
}

/** Whether a jump belongs to the open document. */
export function jumpAppliesToDoc(
  jump: JumpTarget | null,
  doc: { rootId: string; path: RelPath } | null,
): boolean {
  if (!jump || !doc) return false
  if (jump.path !== doc.path) return false
  return doc.rootId === '' || jump.rootId === doc.rootId
}
