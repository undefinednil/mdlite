import assert from 'node:assert/strict'
import test from 'node:test'
import { openedSurface } from './modalSurface'

test('opening the finder closes the recent-file menu', () => {
  assert.deepEqual(openedSurface('palette'), { palette: true, cycle: false })
})

test('opening the recent-file menu closes the finder', () => {
  assert.deepEqual(openedSurface('cycle'), { palette: false, cycle: true })
})

test('opening a modal dialog closes the finder and the recent-file menu', () => {
  assert.deepEqual(openedSurface('dialog'), { palette: false, cycle: false })
})
