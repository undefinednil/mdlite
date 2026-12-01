export const TAB_LIMIT = 5

export interface TabLike {
  id: string
}

/** New tabs go to the left in recent mode, otherwise to the right. */
export function placeTab<T extends TabLike>(
  tabs: readonly T[],
  tab: T,
  recentFirst: boolean,
): T[] {
  return recentFirst ? [tab, ...tabs] : [...tabs, tab]
}

/** In recent mode, activating a tab moves it to the front. */
export function activateTab<T extends TabLike>(
  tabs: readonly T[],
  id: string,
  recentFirst: boolean,
): T[] {
  if (!recentFirst) return [...tabs]
  const tab = tabs.find((entry) => entry.id === id)
  if (!tab || tabs[0]?.id === id) return [...tabs]
  return [tab, ...tabs.filter((entry) => entry.id !== id)]
}

/** The oldest tab when the limit is exceeded; it is the rightmost tab. */
export function overflowTab<T extends TabLike>(tabs: readonly T[], limit: number | null): T | null {
  if (!limit || tabs.length <= limit) return null
  return tabs[tabs.length - 1] ?? null
}

/** Remove a tab and pick its right neighbour, or its left neighbour at the end. */
export function removeTab<T extends TabLike>(
  tabs: readonly T[],
  id: string,
): { tabs: T[]; next: T | null } {
  const index = tabs.findIndex((entry) => entry.id === id)
  if (index < 0) return { tabs: [...tabs], next: null }
  const next = [...tabs.slice(0, index), ...tabs.slice(index + 1)]
  return { tabs: next, next: next[Math.min(index, next.length - 1)] ?? null }
}
