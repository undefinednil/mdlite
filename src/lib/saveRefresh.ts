export interface SaveRefreshSource {
  scratch: { name: string } | null
  document: { rootId: string } | null
}

/**
 * A save only changes the document's own root. Returning one root keeps an
 * unrelated root that is missing or offline out of the refresh, so its error
 * does not look like a failed save.
 */
export function rootToRefreshAfterSave(snapshot: SaveRefreshSource): string | null {
  if (snapshot.scratch) return null
  return snapshot.document?.rootId || null
}
