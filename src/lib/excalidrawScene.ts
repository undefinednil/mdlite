export interface SceneSnapshot {
  ids: string[]
  versions: number[]
  nonces: number[]
  background: string
  grid: number | null
  files: unknown
}

interface SceneAppState {
  viewBackgroundColor?: string
  gridSize?: number | null
}

/**
 * A cheap record of what the saved file depends on. Zoom, scroll and selection
 * live in appState and are deliberately left out, so moving the view is never
 * mistaken for an edit.
 */
export function sceneSnapshot(
  elements: readonly Record<string, unknown>[],
  appState: SceneAppState,
  files: unknown,
): SceneSnapshot {
  return {
    ids: elements.map((element) => String(element.id ?? '')),
    versions: elements.map((element) => Number(element.version ?? 0)),
    nonces: elements.map((element) => Number(element.versionNonce ?? 0)),
    background: appState.viewBackgroundColor ?? '',
    grid: appState.gridSize ?? null,
    files,
  }
}

/**
 * True when nothing that is written to the file changed. This runs on every
 * Excalidraw store update, including every zoom tick, so it must not allocate.
 */
export function sameScene(
  snapshot: SceneSnapshot,
  elements: readonly Record<string, unknown>[],
  appState: SceneAppState,
  files: unknown,
): boolean {
  if (files !== snapshot.files) return false
  if ((appState.viewBackgroundColor ?? '') !== snapshot.background) return false
  if ((appState.gridSize ?? null) !== snapshot.grid) return false
  if (elements.length !== snapshot.ids.length) return false

  for (let index = 0; index < elements.length; index++) {
    const element = elements[index]!
    if (String(element.id ?? '') !== snapshot.ids[index]) return false
    if (Number(element.version ?? 0) !== snapshot.versions[index]) return false
    if (Number(element.versionNonce ?? 0) !== snapshot.nonces[index]) return false
  }
  return true
}
