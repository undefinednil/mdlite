import type { RelPath } from '../../shared/types'
import { isSameOrInside, relPath, remapPath } from './paths'

export type StoreKind = 'table' | 'overlay'

export interface StoreLimits {
  /** Most entries kept for this kind. */
  entries: number
  /** Character budget for the whole kind, approximated from the JSON text. */
  bytes: number
  /** Largest single entry; a bigger write is refused. */
  entryBytes: number
}

export const STORE_LIMITS: Record<StoreKind, StoreLimits> = {
  table: { entries: 500, bytes: 300_000, entryBytes: 60_000 },
  overlay: { entries: 30, bytes: 1_500_000, entryBytes: 200_000 },
}

const PREFIX = 'mdlite:v1:'
const META_KEY = `${PREFIX}meta`
const ROOTS_KEY = `${PREFIX}roots`

interface MetaEntry {
  usedAt: number
  bytes: number
}

type Meta = Record<string, MetaEntry>

interface ValueKey {
  kind: StoreKind
  rootId: string
  path: RelPath
  index: number
}

function valueKey(kind: StoreKind, rootId: string, path: string, index: number): string {
  const base = `${PREFIX}${kind}:${rootId}:${path}`
  return kind === 'table' ? `${base}:${index}` : base
}

function parseKey(key: string): ValueKey | null {
  if (!key.startsWith(PREFIX)) return null
  const rest = key.slice(PREFIX.length)
  const kindSplit = rest.indexOf(':')
  if (kindSplit <= 0) return null
  const kind = rest.slice(0, kindSplit)
  if (kind !== 'table' && kind !== 'overlay') return null
  const afterKind = rest.slice(kindSplit + 1)
  const rootSplit = afterKind.indexOf(':')
  if (rootSplit <= 0) return null
  const rootId = afterKind.slice(0, rootSplit)
  const remainder = afterKind.slice(rootSplit + 1)
  if (!remainder) return null
  if (kind === 'overlay') return { kind, rootId, path: relPath(remainder), index: 0 }
  const indexSplit = remainder.lastIndexOf(':')
  if (indexSplit <= 0) return null
  const index = Number(remainder.slice(indexSplit + 1))
  if (!Number.isInteger(index) || index < 0) return null
  return { kind, rootId, path: relPath(remainder.slice(0, indexSplit)), index }
}

function allKeys(storage: Storage): string[] {
  const keys: string[] = []
  for (let position = 0; position < storage.length; position++) {
    const key = storage.key(position)
    if (key) keys.push(key)
  }
  return keys
}

function readMeta(storage: Storage): Meta {
  let raw: string | null = null
  try {
    raw = storage.getItem(META_KEY)
  } catch {
    return {}
  }
  if (raw === null) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const meta: Meta = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!key.startsWith(PREFIX)) continue
      const entry = value as Partial<MetaEntry>
      if (typeof entry.usedAt !== 'number' || typeof entry.bytes !== 'number') continue
      meta[key] = { usedAt: entry.usedAt, bytes: entry.bytes }
    }
    return meta
  } catch {
    return rebuildMeta(storage)
  }
}

function rebuildMeta(storage: Storage): Meta {
  const meta: Meta = {}
  for (const key of allKeys(storage)) {
    if (!parseKey(key)) continue
    let raw: string | null = null
    try {
      raw = storage.getItem(key)
    } catch {
      continue
    }
    if (raw === null) continue
    meta[key] = { usedAt: 0, bytes: raw.length * 2 }
  }
  return meta
}

function writeMeta(storage: Storage, meta: Meta): void {
  try {
    storage.setItem(META_KEY, JSON.stringify(meta))
  } catch {
    // ignore unavailable storage
  }
}

function evict(
  storage: Storage,
  kind: StoreKind,
  limits: StoreLimits,
  meta: Meta,
  keep: string,
): void {
  const entries = Object.entries(meta)
    .filter(([key]) => parseKey(key)?.kind === kind)
    .sort((a, b) => a[1].usedAt - b[1].usedAt || a[0].localeCompare(b[0]))
  let count = entries.length
  let bytes = entries.reduce((total, [, entry]) => total + entry.bytes, 0)
  for (const [key, entry] of entries) {
    if (count <= limits.entries && bytes <= limits.bytes) break
    if (key === keep) continue
    storage.removeItem(key)
    delete meta[key]
    count -= 1
    bytes -= entry.bytes
  }
}

export function readStored<T>(
  storage: Storage,
  kind: StoreKind,
  rootId: string,
  path: string,
  index = 0,
): T | null {
  let raw: string | null = null
  try {
    raw = storage.getItem(valueKey(kind, rootId, path, index))
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; value?: unknown }
    if (parsed?.v !== 1 || !('value' in parsed)) return null
    return parsed.value as T
  } catch {
    return null
  }
}

/** Store one entry, touch it for the LRU and evict older entries if needed. */
export function writeStored<T>(
  storage: Storage,
  kind: StoreKind,
  rootId: string,
  path: string,
  index: number,
  value: T,
  usedAt = Date.now(),
): boolean {
  const limits = STORE_LIMITS[kind]
  if (!rootId) return false
  let raw: string
  try {
    raw = JSON.stringify({ v: 1, usedAt, value })
  } catch {
    return false
  }
  if (raw.length * 2 > limits.entryBytes) return false
  const key = valueKey(kind, rootId, path, index)
  try {
    storage.setItem(key, raw)
  } catch {
    return false
  }
  const meta = storage.getItem(META_KEY) === null ? rebuildMeta(storage) : readMeta(storage)
  meta[key] = { usedAt, bytes: raw.length * 2 }
  evict(storage, kind, limits, meta, key)
  writeMeta(storage, meta)
  return true
}

/** Read every entry for one file, ordered by index. */
export function readPathEntries<T>(
  storage: Storage,
  kind: StoreKind,
  rootId: string,
  path: string,
): { index: number; value: T }[] {
  const target = relPath(path)
  const out: { index: number; value: T }[] = []
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (!parsed || parsed.kind !== kind || parsed.rootId !== rootId || parsed.path !== target) {
      continue
    }
    let raw: string | null = null
    try {
      raw = storage.getItem(key)
    } catch {
      continue
    }
    if (raw === null) continue
    try {
      const decoded = JSON.parse(raw) as { v?: unknown; value?: unknown }
      if (decoded?.v !== 1 || !('value' in decoded)) continue
      out.push({ index: parsed.index, value: decoded.value as T })
    } catch {
      continue
    }
  }
  out.sort((a, b) => a.index - b.index)
  return out
}

/** Remove every entry for a file, or for everything inside a folder. */
export function removeStored(
  storage: Storage,
  kind: StoreKind,
  rootId: string,
  path: string,
): void {
  if (!path) return
  const target = relPath(path)
  const meta = storage.getItem(META_KEY) === null ? null : readMeta(storage)
  let changed = false
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (!parsed || parsed.kind !== kind || parsed.rootId !== rootId) continue
    if (!isSameOrInside(parsed.path, target)) continue
    storage.removeItem(key)
    if (meta) delete meta[key]
    changed = true
  }
  if (meta && changed) writeMeta(storage, meta)
}

/** Drop table columns that no longer exist in the note. */
export function pruneStored(
  storage: Storage,
  kind: StoreKind,
  rootId: string,
  path: string,
  count: number,
): void {
  const target = relPath(path)
  const meta = storage.getItem(META_KEY) === null ? null : readMeta(storage)
  let changed = false
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (!parsed || parsed.kind !== kind || parsed.rootId !== rootId) continue
    if (parsed.path !== target || parsed.index < count) continue
    storage.removeItem(key)
    if (meta) delete meta[key]
    changed = true
  }
  if (meta && changed) writeMeta(storage, meta)
}

/** Carry entries to a new path after a rename or move. */
export function moveStored(
  storage: Storage,
  kind: StoreKind,
  fromRootId: string,
  fromPath: string,
  toRootId: string,
  toPath: string,
): void {
  if (!fromPath || (fromRootId === toRootId && fromPath === toPath)) return
  const source = relPath(fromPath)
  const target = relPath(toPath)
  const meta = storage.getItem(META_KEY) === null ? null : readMeta(storage)
  let changed = false
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (!parsed || parsed.kind !== kind || parsed.rootId !== fromRootId) continue
    if (!isSameOrInside(parsed.path, source)) continue
    const value = storage.getItem(key)
    if (value === null) continue
    const nextKey = valueKey(kind, toRootId, remapPath(parsed.path, source, target), parsed.index)
    storage.removeItem(key)
    storage.setItem(nextKey, value)
    if (meta) {
      meta[nextKey] = meta[key] ?? { usedAt: 0, bytes: value.length * 2 }
      delete meta[key]
    }
    changed = true
  }
  if (meta && changed) writeMeta(storage, meta)
}

export function moveRootData(
  storage: Storage,
  rootId: string,
  from: string,
  to: string,
): void {
  moveStored(storage, 'table', rootId, from, rootId, to)
  moveStored(storage, 'overlay', rootId, from, rootId, to)
}

export function removeRootData(storage: Storage, rootId: string, path: string): void {
  removeStored(storage, 'table', rootId, path)
  removeStored(storage, 'overlay', rootId, path)
}

/** Remove entries whose file is no longer in the root's current tree. */
export function sweepRoot(
  storage: Storage,
  rootId: string,
  livePaths: ReadonlySet<string>,
): void {
  const meta = storage.getItem(META_KEY) === null ? null : readMeta(storage)
  let changed = false
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (!parsed || parsed.rootId !== rootId) continue
    if (livePaths.has(parsed.path)) continue
    storage.removeItem(key)
    if (meta) delete meta[key]
    changed = true
  }
  if (meta && changed) writeMeta(storage, meta)
}

function moveNamespace(storage: Storage, fromRootId: string, toRootId: string): void {
  const meta = storage.getItem(META_KEY) === null ? null : readMeta(storage)
  let changed = false
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (!parsed || parsed.rootId !== fromRootId) continue
    const value = storage.getItem(key)
    if (value === null) continue
    const nextKey = valueKey(parsed.kind, toRootId, parsed.path, parsed.index)
    storage.removeItem(key)
    storage.setItem(nextKey, value)
    if (meta) {
      meta[nextKey] = meta[key] ?? { usedAt: 0, bytes: value.length * 2 }
      delete meta[key]
    }
    changed = true
  }
  if (meta && changed) writeMeta(storage, meta)
}

function readRegistry(storage: Storage): Record<string, string> {
  try {
    const raw = storage.getItem(ROOTS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const registry: Record<string, string> = {}
    for (const [path, id] of Object.entries(parsed)) {
      if (typeof id === 'string' && id) registry[path] = id
    }
    return registry
  } catch {
    return {}
  }
}

function writeRegistry(storage: Storage, registry: Record<string, string>): void {
  try {
    storage.setItem(ROOTS_KEY, JSON.stringify(registry))
  } catch {
    // ignore unavailable storage
  }
}

/**
 * Give a re-added root its previous namespace. The config creates a new id for
 * a folder that was removed and added again; the registry remembers the path so
 * the old table widths and overlays follow the new id.
 */
export function adoptRoots(storage: Storage, roots: readonly { id: string; path: string }[]): void {
  const registry = readRegistry(storage)
  const currentPaths = new Set(roots.map((root) => root.path))
  const ids = new Set<string>()
  for (const key of allKeys(storage)) {
    const parsed = parseKey(key)
    if (parsed) ids.add(parsed.rootId)
  }
  let changed = storage.getItem(ROOTS_KEY) === null

  for (const root of roots) {
    const previous = registry[root.path]
    if (previous && previous !== root.id) {
      moveNamespace(storage, previous, root.id)
      ids.delete(previous)
      ids.add(root.id)
      changed = true
    }
    if (registry[root.path] !== root.id) {
      registry[root.path] = root.id
      changed = true
    }
  }

  for (const [path, id] of Object.entries(registry)) {
    if (!currentPaths.has(path) && !ids.has(id)) {
      delete registry[path]
      changed = true
    }
  }

  if (changed) writeRegistry(storage, registry)
}
