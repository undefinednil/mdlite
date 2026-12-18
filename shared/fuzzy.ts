import { Fzf } from 'fzf'

export interface FuzzyMatch {
  score: number
  indices: number[]
}

export interface RankedFuzzy<T> {
  item: T
  score: number
  indices: number[]
}

// A hit in the file name is worth more than the same hit in a folder name.
const BASENAME_BONUS = 16

const baseOptions = { casing: 'case-insensitive' as const, sort: false as const }

/** Spaces in a query are ignored, so "note pad" matches "notepad.md". */
function queryText(query: string): string {
  return query.trim().replace(/\s+/g, '')
}

function basenameStart(target: string): number {
  return target.lastIndexOf('/') + 1
}

function ascending(positions: Set<number>, offset = 0): number[] {
  return [...positions].sort((a, b) => a - b).map((index) => index + offset)
}

export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  const q = queryText(query)
  if (!q) return { score: 0, indices: [] }

  const [found] = new Fzf([target], baseOptions).find(q)
  if (!found) return null
  return { score: found.score, indices: ascending(found.positions) }
}

export function rankFuzzy<T>(
  query: string,
  items: readonly T[],
  text: (item: T) => string,
  limit = 60,
): RankedFuzzy<T>[] {
  const q = queryText(query)
  if (!q) {
    return items.slice(0, limit).map((item) => ({ item, score: 0, indices: [] }))
  }

  const entries = items.map((item) => ({ item, target: text(item) }))
  const best = new Map<(typeof entries)[number], FuzzyMatch>()

  for (const result of new Fzf(entries, { ...baseOptions, selector: (entry) => entry.target }).find(q)) {
    best.set(result.item, { score: result.score, indices: ascending(result.positions) })
  }
  for (const result of new Fzf(entries, {
    ...baseOptions,
    selector: (entry) => entry.target.slice(basenameStart(entry.target)),
  }).find(q)) {
    const entry = result.item
    const name = {
      score: result.score + BASENAME_BONUS,
      indices: ascending(result.positions, basenameStart(entry.target)),
    }
    const whole = best.get(entry)
    if (!whole || name.score > whole.score) best.set(entry, name)
  }

  const ranked = [...best.entries()].map(([entry, match]) => ({
    item: entry.item,
    target: entry.target,
    score: match.score,
    indices: match.indices,
  }))
  ranked.sort(
    (a, b) =>
      b.score - a.score || a.target.length - b.target.length || a.target.localeCompare(b.target),
  )
  return ranked.slice(0, limit).map(({ item, score, indices }) => ({ item, score, indices }))
}
