import type { PenScene } from './pen'
import { sanitizePenScene } from './pen'
import { readPathEntries, writeStored } from './localStore'
import { baseName, joinPath, relPath } from './paths'

/**
 * What a .mdlite bundle carries beside the files: the pen overlays and the
 * stored table widths, keyed by the path inside the bundle.
 */
export interface BundleData {
  version: 1
  overlays: Record<string, PenScene>
  tables: Record<string, Record<string, number[]>>
}

export interface BundleDataCounts {
  overlays: number
  tables: number
}

export function emptyBundleData(): BundleData {
  return { version: 1, overlays: {}, tables: {} }
}

/** The key a file gets inside a bundle exported from `base`. */
export function bundleKey(base: string, path: string): string {
  if (!base) return path
  if (path === base) return baseName(path)
  if (path.startsWith(`${base}/`)) return path.slice(base.length + 1)
  return path
}

function numberList(value: unknown): number[] | null {
  if (!Array.isArray(value) || !value.length) return null
  if (!value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) return null
  return value as number[]
}

function validKey(value: string): boolean {
  if (!value || value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** Read the stored UI data for the chosen files, keyed relative to the export base. */
export function collectBundleData(
  storage: Storage,
  rootId: string,
  basePath: string,
  paths: readonly string[],
): BundleData {
  const data = emptyBundleData()
  for (const path of paths) {
    const key = bundleKey(basePath, path)
    const scene = sanitizePenScene(
      readPathEntries<unknown>(storage, 'overlay', rootId, path)[0]?.value ?? null,
    )
    if (scene && (scene.strokes.length || scene.texts.length)) data.overlays[key] = scene

    const tables: Record<string, number[]> = {}
    for (const entry of readPathEntries<unknown>(storage, 'table', rootId, path)) {
      const widths = numberList(entry.value)
      if (widths) tables[String(entry.index)] = widths
    }
    if (Object.keys(tables).length) data.tables[key] = tables
  }
  return data
}

/** Write the bundle's stored UI data under the imported path. */
export function restoreBundleData(
  storage: Storage,
  rootId: string,
  destPath: string,
  data: unknown,
  kind: 'file' | 'dir',
): BundleDataCounts {
  const counts: BundleDataCounts = { overlays: 0, tables: 0 }
  const record = asRecord(data)
  const targetFor = (key: string): string | null => {
    if (!validKey(key)) return null
    return kind === 'file' ? destPath : joinPath(relPath(destPath), key)
  }

  for (const [key, value] of Object.entries(asRecord(record.overlays))) {
    const target = targetFor(key)
    if (!target) continue
    const scene = sanitizePenScene(value)
    if (!scene || (!scene.strokes.length && !scene.texts.length)) continue
    if (writeStored(storage, 'overlay', rootId, target, 0, scene)) counts.overlays += 1
  }

  for (const [key, value] of Object.entries(asRecord(record.tables))) {
    const target = targetFor(key)
    if (!target) continue
    for (const [index, widths] of Object.entries(asRecord(value))) {
      const slot = Number(index)
      const list = numberList(widths)
      if (!Number.isInteger(slot) || slot < 0 || !list) continue
      if (writeStored(storage, 'table', rootId, target, slot, list)) counts.tables += 1
    }
  }
  return counts
}
