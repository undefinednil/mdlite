export interface FuzzyMatch {
  score: number
  indices: number[]
}

export interface RankedFuzzy<T> {
  item: T
  score: number
  indices: number[]
}

const BOUNDARY = new Set(['/', '-', '_', '.', ' ', '(', ')', '[', ']'])

// A hit in the file name is worth more than the same hit in a folder name.
const BASENAME_BONUS = 16

function align(query: string, target: string, direction: 1 | -1): FuzzyMatch | null {
  const indices: number[] = []
  let cursor = direction === 1 ? 0 : target.length - 1
  let score = 0
  let streak = 0
  let previous = -1

  for (
    let qi = direction === 1 ? 0 : query.length - 1;
    qi >= 0 && qi < query.length;
    qi += direction
  ) {
    const ch = query[qi]!
    if (ch === ' ') continue

    let found = -1
    for (let i = cursor; i >= 0 && i < target.length; i += direction) {
      if (target[i] === ch) {
        found = i
        break
      }
    }
    if (found === -1) return null

    streak = previous !== -1 && found === previous + direction ? streak + 1 : 0
    score += 16 + streak * 10
    const before = found === 0 ? '/' : target[found - 1]!
    if (BOUNDARY.has(before)) score += 12
    if (found === 0) score += 8

    indices.push(found)
    previous = found
    cursor = found + direction
  }

  indices.sort((a, b) => a - b)
  score -= Math.floor(target.length / 10)
  score -= Math.floor(indices[indices.length - 1]! / 8)
  return { score, indices }
}

export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  const q = query.trim().toLowerCase()
  if (!q) return { score: 0, indices: [] }

  const t = target.toLowerCase()
  // Greedy from the left takes the first usable characters; greedy from the
  // right finds the tightest run near the end. Keep whichever scores higher.
  const forward = align(q, t, 1)
  const backward = align(q, t, -1)
  if (!forward) return backward
  if (!backward) return forward
  return backward.score > forward.score ? backward : forward
}

function bestMatch(query: string, target: string): FuzzyMatch | null {
  const whole = fuzzyMatch(query, target)
  const start = target.lastIndexOf('/') + 1
  const name = fuzzyMatch(query, target.slice(start))
  if (!name) return whole
  name.indices = name.indices.map((index) => index + start)
  name.score += BASENAME_BONUS
  if (!whole || name.score > whole.score) return name
  return whole
}

export function rankFuzzy<T>(
  query: string,
  items: readonly T[],
  text: (item: T) => string,
  limit = 60,
): RankedFuzzy<T>[] {
  if (!query.trim()) {
    return items.slice(0, limit).map((item) => ({ item, score: 0, indices: [] }))
  }

  const ranked: (RankedFuzzy<T> & { text: string })[] = []
  for (const item of items) {
    const target = text(item)
    const match = bestMatch(query, target)
    if (match) ranked.push({ item, text: target, score: match.score, indices: match.indices })
  }
  ranked.sort(
    (a, b) =>
      b.score - a.score || a.text.length - b.text.length || a.text.localeCompare(b.text),
  )
  return ranked.slice(0, limit).map(({ item, score, indices }) => ({ item, score, indices }))
}
