import type { RelPath } from '../../shared/types'
import { dirname, relPath } from './paths'

/** A tree row a drop can point at, as read from the row's data attributes. */
export interface DropRow {
  rootId: string
  path: string
  dir: boolean
}

export interface DropFolder {
  rootId: string
  dir: RelPath
}

/**
 * The folder a drop on this row lands in. A folder row is the folder itself;
 * a file row resolves to the folder that holds it.
 */
export function dropFolderFor(row: DropRow): DropFolder {
  return {
    rootId: row.rootId,
    dir: row.dir ? relPath(row.path) : dirname(relPath(row.path)),
  }
}

/**
 * A pointer position in CSS pixels, which is what `elementFromPoint` expects.
 * Wry labels the drag position as physical, but macOS and Linux report logical
 * points and only Windows reports device pixels.
 */
export function cssDropPoint(
  position: { x: number; y: number },
  ratio: number,
  physical: boolean,
): { x: number; y: number } {
  const scale = physical && ratio > 0 ? ratio : 1
  return { x: position.x / scale, y: position.y / scale }
}

/**
 * The inverse of `cssDropPoint`, for a synthetic drag event: a point measured
 * in the webview must be scaled up on the platform that reports device pixels,
 * so the app divides it back to the same CSS pixel.
 */
export function physicalDropPoint(
  point: { x: number; y: number },
  ratio: number,
  physical: boolean,
): { x: number; y: number } {
  const scale = physical && ratio > 0 ? ratio : 1
  return { x: point.x * scale, y: point.y * scale }
}
