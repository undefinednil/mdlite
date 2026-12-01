import assert from 'node:assert/strict'
import test from 'node:test'
import {
  adoptRoots,
  moveRootData,
  moveStored,
  pruneStored,
  readStored,
  removeRootData,
  removeStored,
  STORE_LIMITS,
  sweepRoot,
  writeStored,
} from './localStore'

class MemoryStorage implements Storage {
  private items = new Map<string, string>()

  get length(): number {
    return this.items.size
  }

  clear(): void {
    this.items.clear()
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.items.delete(key)
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value)
  }

  keys(): string[] {
    return [...this.items.keys()].sort()
  }
}

let clock = 1000
const next = (): number => {
  clock += 1
  return clock
}

test('stores a wrapped value and reads it back', () => {
  const storage = new MemoryStorage()
  assert.equal(writeStored(storage, 'overlay', 'r1', 'notes/a.md', 0, { strokes: [1] }, next()), true)

  assert.deepEqual(readStored(storage, 'overlay', 'r1', 'notes/a.md'), { strokes: [1] })
  assert.equal(readStored(storage, 'overlay', 'r1', 'notes/b.md'), null)
  assert.equal(readStored(storage, 'overlay', 'r2', 'notes/a.md'), null)
})

test('evicts the least recently written overlay to stay under the count cap', () => {
  const storage = new MemoryStorage()
  const cap = STORE_LIMITS.overlay.entries
  for (let index = 0; index < cap + 2; index++) {
    writeStored(storage, 'overlay', 'r1', `notes/${index}.md`, 0, { index }, next())
  }

  assert.equal(readStored(storage, 'overlay', 'r1', 'notes/0.md'), null)
  assert.equal(readStored(storage, 'overlay', 'r1', 'notes/1.md'), null)
  assert.notEqual(readStored(storage, 'overlay', 'r1', `notes/${cap + 1}.md`), null)
})

test('evicts by bytes as well as by count', () => {
  const original = { ...STORE_LIMITS.overlay }
  STORE_LIMITS.overlay = { entries: 100, bytes: 4_000, entryBytes: 2_000 }
  try {
    const storage = new MemoryStorage()
    const value = 'x'.repeat(700)
    for (let index = 0; index < 5; index++) {
      assert.equal(writeStored(storage, 'overlay', 'r1', `notes/${index}.md`, 0, value, next()), true)
    }
    const kept = [0, 1, 2, 3, 4].filter(
      (index) => readStored(storage, 'overlay', 'r1', `notes/${index}.md`) !== null,
    )
    assert.ok(kept.length < 5)
    assert.deepEqual(kept, kept.slice().sort((a, b) => a - b))
    assert.ok(kept.includes(4))
  } finally {
    STORE_LIMITS.overlay = original
  }
})

test('refuses a write without a root id', () => {
  const storage = new MemoryStorage()
  assert.equal(writeStored(storage, 'overlay', '', 'notes/a.md', 0, 'a', next()), false)
  assert.equal(readStored(storage, 'overlay', '', 'notes/a.md'), null)
})

test('refuses a single entry above its size limit', () => {
  const original = { ...STORE_LIMITS.overlay }
  STORE_LIMITS.overlay = { entries: 10, bytes: 10_000, entryBytes: 200 }
  try {
    const storage = new MemoryStorage()
    assert.equal(writeStored(storage, 'overlay', 'r1', 'notes/a.md', 0, 'x'.repeat(400), next()), false)
    assert.equal(readStored(storage, 'overlay', 'r1', 'notes/a.md'), null)
  } finally {
    STORE_LIMITS.overlay = original
  }
})

test('scopes removal to one root and one path', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'r1', 'notes/a.md', 0, [50, 50], next())
  writeStored(storage, 'table', 'r1', 'notes/a.md', 1, [40, 60], next())
  writeStored(storage, 'table', 'r1', 'notes/a.md.bak', 0, [30, 70], next())
  writeStored(storage, 'table', 'r2', 'notes/a.md', 0, [20, 80], next())

  removeStored(storage, 'table', 'r1', 'notes/a.md')

  assert.equal(readStored(storage, 'table', 'r1', 'notes/a.md', 0), null)
  assert.equal(readStored(storage, 'table', 'r1', 'notes/a.md', 1), null)
  assert.notEqual(readStored(storage, 'table', 'r1', 'notes/a.md.bak', 0), null)
  assert.notEqual(readStored(storage, 'table', 'r2', 'notes/a.md', 0), null)
})

test('removes a folder subtree for both kinds', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'r1', 'notes/a.md', 0, [50, 50], next())
  writeStored(storage, 'overlay', 'r1', 'notes/sub/b.md', 0, { strokes: [] }, next())
  writeStored(storage, 'table', 'r1', 'notes2/c.md', 0, [50, 50], next())

  removeRootData(storage, 'r1', 'notes')

  assert.equal(readStored(storage, 'table', 'r1', 'notes/a.md', 0), null)
  assert.equal(readStored(storage, 'overlay', 'r1', 'notes/sub/b.md'), null)
  assert.notEqual(readStored(storage, 'table', 'r1', 'notes2/c.md', 0), null)
})

test('moves a file and a folder to new paths', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'r1', 'notes/a.md', 0, [20, 80], next())
  writeStored(storage, 'overlay', 'r1', 'notes/a.md', 0, { strokes: [1] }, next())
  writeStored(storage, 'table', 'r1', 'notes/sub/b.md', 0, [40, 60], next())

  moveRootData(storage, 'r1', 'notes', 'archive')

  assert.equal(readStored(storage, 'table', 'r1', 'notes/a.md', 0), null)
  assert.deepEqual(readStored(storage, 'table', 'r1', 'archive/a.md', 0), [20, 80])
  assert.deepEqual(readStored(storage, 'overlay', 'r1', 'archive/a.md'), { strokes: [1] })
  assert.deepEqual(readStored(storage, 'table', 'r1', 'archive/sub/b.md', 0), [40, 60])
})

test('prunes table columns above the current count', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'r1', 'notes/a.md', 0, [50, 50], next())
  writeStored(storage, 'table', 'r1', 'notes/a.md', 1, [50, 50], next())
  writeStored(storage, 'table', 'r1', 'notes/a.md', 2, [50, 50], next())

  pruneStored(storage, 'table', 'r1', 'notes/a.md', 2)

  assert.notEqual(readStored(storage, 'table', 'r1', 'notes/a.md', 0), null)
  assert.notEqual(readStored(storage, 'table', 'r1', 'notes/a.md', 1), null)
  assert.equal(readStored(storage, 'table', 'r1', 'notes/a.md', 2), null)
})

test('sweeps files that left the tree but keeps inactive roots', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'r1', 'notes/a.md', 0, [50, 50], next())
  writeStored(storage, 'overlay', 'r1', 'notes/gone.md', 0, { strokes: [] }, next())
  writeStored(storage, 'table', 'r2', 'notes/other.md', 0, [50, 50], next())

  sweepRoot(storage, 'r1', new Set(['notes/a.md']))

  assert.notEqual(readStored(storage, 'table', 'r1', 'notes/a.md', 0), null)
  assert.equal(readStored(storage, 'overlay', 'r1', 'notes/gone.md'), null)
  assert.notEqual(readStored(storage, 'table', 'r2', 'notes/other.md', 0), null)
})

test('a re-added root adopts its previous namespace', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'old', 'notes/a.md', 0, [20, 80], next())
  writeStored(storage, 'overlay', 'old', 'notes/a.md', 0, { strokes: [2] }, next())
  adoptRoots(storage, [{ id: 'old', path: '/vault/notes' }])

  adoptRoots(storage, [{ id: 'new', path: '/vault/notes' }])

  assert.equal(readStored(storage, 'table', 'old', 'notes/a.md', 0), null)
  assert.deepEqual(readStored(storage, 'table', 'new', 'notes/a.md', 0), [20, 80])
  assert.deepEqual(readStored(storage, 'overlay', 'new', 'notes/a.md'), { strokes: [2] })
})

test('keeps the root registry small when old roots have no data left', () => {
  const storage = new MemoryStorage()
  adoptRoots(storage, [{ id: 'old', path: '/vault/old' }])
  assert.ok(storage.getItem('mdlite:v1:roots')?.includes('/vault/old'))

  adoptRoots(storage, [{ id: 'current', path: '/vault/current' }])

  assert.ok(!storage.getItem('mdlite:v1:roots')?.includes('/vault/old'))
})

test('rebuilds the LRU metadata when it is missing', () => {
  const original = { ...STORE_LIMITS.overlay }
  STORE_LIMITS.overlay = { entries: 2, bytes: 1_000_000, entryBytes: 200_000 }
  try {
    const storage = new MemoryStorage()
    writeStored(storage, 'overlay', 'r1', 'notes/a.md', 0, 'a', next())
    writeStored(storage, 'overlay', 'r1', 'notes/b.md', 0, 'b', next())
    storage.removeItem('mdlite:v1:meta')

    writeStored(storage, 'overlay', 'r1', 'notes/c.md', 0, 'c', next())

    assert.notEqual(readStored(storage, 'overlay', 'r1', 'notes/c.md'), null)
    const kept = ['a', 'b', 'c'].filter(
      (name) => readStored(storage, 'overlay', 'r1', `notes/${name}.md`) !== null,
    )
    assert.deepEqual(kept, ['b', 'c'])
  } finally {
    STORE_LIMITS.overlay = original
  }
})

test('a table write can target more than one index', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'table', 'r1', 'notes/a.md', 0, [20, 80], next())
  writeStored(storage, 'table', 'r1', 'notes/a.md', 1, [60, 40], next())
  moveStored(storage, 'table', 'r1', 'notes/a.md', 'r1', 'notes/b.md')

  assert.equal(readStored(storage, 'table', 'r1', 'notes/a.md', 0), null)
  assert.deepEqual(readStored(storage, 'table', 'r1', 'notes/b.md', 0), [20, 80])
  assert.deepEqual(readStored(storage, 'table', 'r1', 'notes/b.md', 1), [60, 40])
})
