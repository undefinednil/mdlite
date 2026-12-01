import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeWidths, parseStoredWidths, resizeColumns } from './tableWidths'

function total(widths: number[]): number {
  return Math.round(widths.reduce((sum, value) => sum + value, 0) * 100) / 100
}

test('normalizes content widths to percentages that fill the row', () => {
  assert.deepEqual(normalizeWidths([200, 700, 100]), [20, 70, 10])
  assert.deepEqual(normalizeWidths([1, 1, 1]), [33.34, 33.33, 33.33])
  assert.equal(total(normalizeWidths([77, 853, 69])), 100)
})

test('falls back to equal widths when nothing was measured', () => {
  assert.deepEqual(normalizeWidths([0, 0]), [50, 50])
  assert.deepEqual(normalizeWidths([Number.NaN, 0, 0]), [33.34, 33.33, 33.33])
  assert.deepEqual(normalizeWidths([]), [])
})

test('turns stored pixel widths into the same percentage shares', () => {
  assert.deepEqual(parseStoredWidths('[300,300,300]', 3, [200, 700, 100]), [33.34, 33.33, 33.33])
  assert.deepEqual(parseStoredWidths('[20,70,10]', 3, [200, 700, 100]), [20, 70, 10])
  assert.deepEqual(parseStoredWidths('[0,700,100]', 3, [200, 700, 100]), [20, 70, 10])
})

test('ignores malformed or mismatched stored widths', () => {
  assert.equal(parseStoredWidths(null, 3, [200, 700, 100]), null)
  assert.equal(parseStoredWidths('nope', 3, [200, 700, 100]), null)
  assert.equal(parseStoredWidths('{"a":1}', 3, [200, 700, 100]), null)
  assert.equal(parseStoredWidths('[1,2]', 3, [200, 700, 100]), null)
})

test('trades width with the next column', () => {
  assert.deepEqual(resizeColumns([20, 70, 10], 0, 10), [30, 60, 10])
  assert.equal(total(resizeColumns([20, 70, 10], 0, 10)), 100)
})

test('keeps both columns above the minimum', () => {
  assert.deepEqual(resizeColumns([20, 70, 10], 0, 100), [84, 6, 10])
  assert.deepEqual(resizeColumns([20, 70, 10], 0, -100), [6, 84, 10])
  assert.deepEqual(resizeColumns([20, 70, 10], 2, 5), [20, 65, 15])
})

test('a single column and a zero delta stay as they are', () => {
  assert.deepEqual(resizeColumns([100], 0, 10), [100])
  assert.deepEqual(resizeColumns([20, 70, 10], 1, 0), [20, 70, 10])
  assert.deepEqual(resizeColumns([20, 70, 10], 9, 10), [20, 70, 10])
})

test('a long chain of resizes keeps the total at 100', () => {
  let widths = normalizeWidths([200, 700, 100])
  let seed = 7
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }

  for (let step = 0; step < 200; step++) {
    const index = Math.floor(random() * widths.length)
    const delta = (random() - 0.5) * 200
    widths = resizeColumns(widths, index, delta)
    const sum = Math.round(widths.reduce((total, value) => total + value, 0) * 100) / 100
    assert.equal(sum, 100)
    assert.ok(widths.every((value) => value > 0 && value <= 100))
  }
})
