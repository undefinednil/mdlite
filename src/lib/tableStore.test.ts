import assert from 'node:assert/strict'
import test from 'node:test'
import { readStored } from './localStore'
import { readTableWidths, writeTableWidths } from './tableStore'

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

const natural = [200, 700, 100]

test('reads a root-scoped entry as normalized shares', () => {
  const storage = new MemoryStorage()
  writeTableWidths(storage, 'r1', 'notes/a.md', 0, [10, 70, 20])

  assert.deepEqual(readTableWidths(storage, 'r1', 'notes/a.md', 0, natural), [10, 70, 20])
  assert.equal(readTableWidths(storage, 'r2', 'notes/a.md', 0, natural), null)
})

test('turns a legacy pixel list into the scoped format and removes the old key', () => {
  const storage = new MemoryStorage()
  storage.setItem('mdlite:table:notes/a.md:0', JSON.stringify([300, 300, 300]))

  const widths = readTableWidths(storage, 'r1', 'notes/a.md', 0, natural)

  assert.deepEqual(widths, [33.34, 33.33, 33.33])
  assert.equal(storage.getItem('mdlite:table:notes/a.md:0'), null)
  assert.deepEqual(readStored(storage, 'table', 'r1', 'notes/a.md', 0), [33.34, 33.33, 33.33])
})

test('ignores a broken legacy list', () => {
  const storage = new MemoryStorage()
  storage.setItem('mdlite:table:notes/a.md:0', 'not json')

  assert.equal(readTableWidths(storage, 'r1', 'notes/a.md', 0, natural), null)
})
