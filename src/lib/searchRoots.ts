import type { RootEntry } from '../../shared/types'

/** Search covers roots shown in the tree that have their search switch on. */
export function searchableRoots(
  roots: readonly RootEntry[],
  activeIds: readonly string[],
): RootEntry[] {
  return roots.filter((root) => root.search && activeIds.includes(root.id))
}
