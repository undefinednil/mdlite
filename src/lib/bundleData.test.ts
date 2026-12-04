import assert from 'node:assert/strict'
import test from 'node:test'
import { bundleKey, collectBundleData, restoreBundleData } from './bundleData'
import { readStored, writeStored } from './localStore'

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
}

const scene = {
  strokes: [{ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], color: '#ff0000', width: 2 }],
  texts: [
    { id: 't1', x: 5, y: 6, text: 'note', color: '#111111', size: 14 },
  ],
}

test('bundleKey is relative to the exported item', () => {
  assert.equal(bundleKey('docs', 'docs/a.md'), 'a.md')
  assert.equal(bundleKey('docs', 'docs/deep/b.md'), 'deep/b.md')
  assert.equal(bundleKey('docs', 'docs'), 'docs')
  assert.equal(bundleKey('', 'docs/a.md'), 'docs/a.md')
})

test('collects pen and table data for the chosen files only', () => {
  const storage = new MemoryStorage()
  writeStored(storage, 'overlay', 'r1', 'docs/a.md', 0, scene)
  writeStored(storage, 'table', 'r1', 'docs/a.md', 1, [40, 60])
  writeStored(storage, 'overlay', 'r1', 'docs/b.md', 0, scene)

  const data = collectBundleData(storage, 'r1', 'docs', ['docs/a.md'])
  assert.deepEqual(Object.keys(data.overlays), ['a.md'])
  assert.deepEqual(data.overlays['a.md'], scene)
  assert.deepEqual(data.tables, { 'a.md': { '1': [40, 60] } })
})

test('restores bundle data under the imported folder', () => {
  const storage = new MemoryStorage()
  const counts = restoreBundleData(
    storage,
    'r2',
    'copy/docs',
    { overlays: { 'a.md': scene }, tables: { 'a.md': { '0': [50, 50] } } },
    'dir',
  )
  assert.deepEqual(counts, { overlays: 1, tables: 1 })
  assert.deepEqual(readStored(storage, 'overlay', 'r2', 'copy/docs/a.md'), scene)
  assert.deepEqual(readStored(storage, 'table', 'r2', 'copy/docs/a.md', 0), [50, 50])
})

test('a file bundle writes its data on the imported file', () => {
  const storage = new MemoryStorage()
  restoreBundleData(storage, 'r1', 'notes/.env', { overlays: { '.env': scene } }, 'file')
  assert.deepEqual(readStored(storage, 'overlay', 'r1', 'notes/.env'), scene)
})

test('ignores unsafe keys and malformed values', () => {
  const storage = new MemoryStorage()
  const counts = restoreBundleData(
    storage,
    'r1',
    'docs',
    {
      overlays: {
        '../escape.md': scene,
        'notes/b.md': { strokes: 'nope' },
      },
      tables: { 'notes/a.md': { '0': [1, 'x'], '1': [25, 75] } },
    },
    'dir',
  )
  assert.deepEqual(counts, { overlays: 0, tables: 1 })
  assert.equal(readStored(storage, 'overlay', 'r1', 'escape.md'), null)
  assert.deepEqual(readStored(storage, 'table', 'r1', 'docs/notes/a.md', 1), [25, 75])
})
