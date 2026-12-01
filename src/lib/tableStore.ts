import { moveStored, pruneStored, readStored, removeStored, writeStored } from './localStore'
import { normalizeWidths, parseStoredWidths } from './tableWidths'

const LEGACY_PREFIX = 'mdlite:table:'

function isNumberList(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  )
}

/**
 * Read the stored column shares. A key from the old per-path scheme is moved to
 * the root-scoped key on first read and then deleted.
 */
export function readTableWidths(
  storage: Storage,
  rootId: string,
  path: string,
  index: number,
  natural: readonly number[],
): number[] | null {
  const stored = readStored<unknown>(storage, 'table', rootId, path, index)
  if (isNumberList(stored)) return normalizeWidths(stored)

  const legacyKey = `${LEGACY_PREFIX}${path}:${index}`
  let legacy: string | null = null
  try {
    legacy = storage.getItem(legacyKey)
  } catch {
    return null
  }
  if (!legacy) return null
  const widths = parseStoredWidths(legacy, natural.length, natural)
  if (!widths) return null
  if (writeTableWidths(storage, rootId, path, index, widths)) {
    storage.removeItem(legacyKey)
  }
  return widths
}

export function writeTableWidths(
  storage: Storage,
  rootId: string,
  path: string,
  index: number,
  widths: readonly number[],
): boolean {
  return writeStored(storage, 'table', rootId, path, index, normalizeWidths(widths))
}

export function pruneTableWidths(
  storage: Storage,
  rootId: string,
  path: string,
  count: number,
): void {
  pruneStored(storage, 'table', rootId, path, count)
}

export function removeTableWidths(storage: Storage, rootId: string, path: string): void {
  removeStored(storage, 'table', rootId, path)
}

export function moveTableWidths(
  storage: Storage,
  rootId: string,
  from: string,
  to: string,
): void {
  moveStored(storage, 'table', rootId, from, rootId, to)
}
