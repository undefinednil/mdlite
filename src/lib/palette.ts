/** Take up to `limit` items one group at a time, keeping each group's own order. */
export function interleaveGroups<T>(groups: readonly (readonly T[])[], limit: number): T[] {
  const out: T[] = []
  if (limit <= 0) return out

  for (let index = 0; out.length < limit; index++) {
    let added = false
    for (const group of groups) {
      if (index >= group.length) continue
      out.push(group[index]!)
      added = true
      if (out.length === limit) break
    }
    if (!added) break
  }
  return out
}
