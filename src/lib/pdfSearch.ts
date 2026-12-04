/** One match in a PDF: the 1-based page and the 0-based match number on that page. */
export interface PdfTextMatch {
  page: number
  ordinal: number
}

/** A search stops after this many matches so a common word cannot flood the find bar. */
export const PDF_FIND_LIMIT = 500

/**
 * Find a query in the plain text of each PDF page. Pages are joined text
 * content, not layout, so a phrase split across text items may not match.
 * Matches never overlap, the same rule the reading view uses.
 */
export function findPdfMatches(
  pages: readonly string[],
  query: string,
  caseSensitive: boolean,
  limit = PDF_FIND_LIMIT,
): PdfTextMatch[] {
  const needle = query.trim()
  if (!needle || limit <= 0) return []
  const compare = caseSensitive ? needle : needle.toLowerCase()
  const matches: PdfTextMatch[] = []

  for (let index = 0; index < pages.length && matches.length < limit; index += 1) {
    const text = pages[index] ?? ''
    const haystack = caseSensitive ? text : text.toLowerCase()
    let from = 0
    let ordinal = 0
    while (matches.length < limit) {
      const at = haystack.indexOf(compare, from)
      if (at === -1) break
      matches.push({ page: index + 1, ordinal })
      ordinal += 1
      from = at + compare.length
    }
  }
  return matches
}
