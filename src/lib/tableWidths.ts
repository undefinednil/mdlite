export const MIN_COLUMN_PERCENT = 6

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** Turn any positive weights into percentages that add up to 100. */
export function normalizeWidths(values: readonly number[]): number[] {
  if (values.length === 0) return []
  const safe = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0))
  const total = safe.reduce((sum, value) => sum + value, 0)
  const percents =
    total > 0 ? safe.map((value) => (value / total) * 100) : safe.map(() => 100 / safe.length)
  const rounded = percents.map(round)
  const drift = round(100 - rounded.reduce((sum, value) => sum + value, 0))
  if (drift !== 0) {
    const largest = rounded.indexOf(Math.max(...rounded))
    rounded[largest] = round(rounded[largest]! + drift)
  }
  return rounded
}

/**
 * Read a stored column list. Older versions stored pixels; a list whose values
 * do not add up to 100 is treated as weights and converted. A zero entry means
 * "no stored width", so the natural width is used for that column.
 */
export function parseStoredWidths(
  raw: string | null,
  count: number,
  natural: readonly number[],
): number[] | null {
  if (!raw || count === 0) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length !== count) return null
  const values = parsed.map((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    const fallback = natural[index]
    return typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0 ? fallback : 1
  })
  return normalizeWidths(values)
}

/**
 * Grow a column by `delta` percent and take the same amount from its neighbour,
 * so the table keeps its width. A positive delta always grows `index`; for the
 * last column that means shrinking the column before it.
 */
export function resizeColumns(
  widths: readonly number[],
  index: number,
  delta: number,
  min = MIN_COLUMN_PERCENT,
): number[] {
  const next = widths.slice()
  const count = next.length
  if (count < 2 || index < 0 || index >= count || !Number.isFinite(delta) || delta === 0) {
    return next
  }
  const neighbor = index + 1 < count ? index + 1 : index - 1
  const grow = Math.max(0, next[neighbor]! - min)
  const shrink = Math.max(0, next[index]! - min)
  const change = Math.max(-shrink, Math.min(grow, delta))
  if (change === 0) return next
  next[index] = round(next[index]! + change)
  next[neighbor] = round(next[neighbor]! - change)
  const total = next.reduce((sum, value) => sum + value, 0)
  next[neighbor] = round(next[neighbor]! + (100 - total))
  return next
}
