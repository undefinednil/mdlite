/** The Open a folder screen is the empty state: no root configured and no document open. */
export function showsOpenFolderScreen(rootCount: number, hasDocument: boolean): boolean {
  return rootCount === 0 && !hasDocument
}
