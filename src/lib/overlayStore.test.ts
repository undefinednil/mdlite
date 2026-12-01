import assert from 'node:assert/strict'
import test from 'node:test'
import { readStored } from './localStore'
import { loadOverlay, saveOverlay } from './overlayStore'
import { emptyPenScene, PEN_STROKE_WIDTH, type PenScene } from './pen'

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

const scene: PenScene = {
  strokes: [
    {
      points: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ],
      color: '#000000',
      width: PEN_STROKE_WIDTH,
    },
  ],
  texts: [{ id: 't1', x: 10, y: 20, text: 'hello', color: '#e11d48', size: 16 }],
}

test('saves and loads a scene for one root and path', () => {
  const storage = new MemoryStorage()
  assert.equal(saveOverlay(storage, 'r1', 'notes/a.md', scene), true)

  assert.deepEqual(loadOverlay(storage, 'r1', 'notes/a.md'), scene)
  assert.equal(loadOverlay(storage, 'r2', 'notes/a.md'), null)
  assert.equal(loadOverlay(storage, 'r1', 'notes/b.md'), null)
})

test('an empty scene removes the stored entry', () => {
  const storage = new MemoryStorage()
  saveOverlay(storage, 'r1', 'notes/a.md', scene)

  assert.equal(saveOverlay(storage, 'r1', 'notes/a.md', emptyPenScene()), true)

  assert.equal(loadOverlay(storage, 'r1', 'notes/a.md'), null)
  assert.equal(readStored(storage, 'overlay', 'r1', 'notes/a.md'), null)
})

test('drops stored parts that no longer make sense', () => {
  const storage = new MemoryStorage()
  storage.setItem(
    'mdlite:v1:overlay:r1:notes/a.md',
    JSON.stringify({
      v: 1,
      usedAt: 1,
      value: {
        strokes: [
          { points: [{ x: 1, y: 2 }], color: '#000000', width: 3 },
          { points: [{ x: 'bad', y: 2 }], color: '#000000', width: 3 },
          { points: [{ x: 1, y: 2 }], color: 7, width: 3 },
        ],
        texts: [
          { id: 'ok', x: 1, y: 2, text: 'fine', color: '#000000', size: 16 },
          { id: '', x: 1, y: 2, text: 'no id', color: '#000000', size: 16 },
          { id: 'bad', x: 1, y: 2, text: 'no size', color: '#000000' },
        ],
      },
    }),
  )

  const loaded = loadOverlay(storage, 'r1', 'notes/a.md')

  assert.equal(loaded?.strokes.length, 1)
  assert.equal(loaded?.texts.length, 1)
  assert.equal(loaded?.texts[0]?.id, 'ok')
})
