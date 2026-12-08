export type LineEnding = '\n' | '\r\n'

/**
 * The editor and the session compare and edit text with LF breaks. A file read
 * from disk can use CRLF or a lone CR, so both sides normalize before comparing
 * and the draft re-applies the file's own ending when it is saved.
 */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

/** The line ending the file on disk uses; the first line break decides. */
export function fileEol(text: string): LineEnding {
  const index = text.indexOf('\n')
  return index > 0 && text[index - 1] === '\r' ? '\r\n' : '\n'
}

/** Writes LF text back with the given file's own line ending. */
export function withEol(text: string, eol: LineEnding): string {
  const normalized = normalizeEol(text)
  return eol === '\n' ? normalized : normalized.replace(/\n/g, '\r\n')
}

/** True when two texts are the same document, ignoring their line endings. */
export function sameEolText(a: string, b: string): boolean {
  return normalizeEol(a) === normalizeEol(b)
}
