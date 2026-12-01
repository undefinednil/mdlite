import { readStored, removeStored, writeStored } from './localStore'
import { sanitizePenScene, type PenScene } from './pen'

export function loadOverlay(storage: Storage, rootId: string, path: string): PenScene | null {
  return sanitizePenScene(readStored<unknown>(storage, 'overlay', rootId, path))
}

/** Save the scene, or remove the entry when there is nothing left to keep. */
export function saveOverlay(
  storage: Storage,
  rootId: string,
  path: string,
  scene: PenScene,
): boolean {
  if (scene.strokes.length === 0 && scene.texts.length === 0) {
    removeStored(storage, 'overlay', rootId, path)
    return true
  }
  return writeStored(storage, 'overlay', rootId, path, 0, scene)
}
