import test from 'node:test'
import assert from 'node:assert/strict'
import { cssDropPoint, dropFolderFor, physicalDropPoint } from './treeDrop'

test('a drop lands in the folder row or in the folder that holds a file row', () => {
  assert.deepEqual(dropFolderFor({ rootId: 'a', path: 'temp', dir: true }), {
    rootId: 'a',
    dir: 'temp',
  })
  assert.deepEqual(dropFolderFor({ rootId: 'a', path: 'temp/keys', dir: true }), {
    rootId: 'a',
    dir: 'temp/keys',
  })
  assert.deepEqual(dropFolderFor({ rootId: 'a', path: 'note.md', dir: false }), {
    rootId: 'a',
    dir: '',
  })
  assert.deepEqual(dropFolderFor({ rootId: 'a', path: 'temp/keys/seed.md', dir: false }), {
    rootId: 'a',
    dir: 'temp/keys',
  })
  assert.deepEqual(dropFolderFor({ rootId: 'b', path: '', dir: true }), {
    rootId: 'b',
    dir: '',
  })
})

test('a logical drag position is used as is and a physical one is divided', () => {
  assert.deepEqual(cssDropPoint({ x: 120, y: 340 }, 2, false), { x: 120, y: 340 })
  assert.deepEqual(cssDropPoint({ x: 240, y: 680 }, 2, true), { x: 120, y: 340 })
  assert.deepEqual(cssDropPoint({ x: 240, y: 680 }, 0, true), { x: 240, y: 680 })
  assert.deepEqual(cssDropPoint({ x: 120, y: 340 }, 1, true), { x: 120, y: 340 })
})

test('a synthetic drag point is scaled up on the platform that reports device pixels', () => {
  assert.deepEqual(physicalDropPoint({ x: 120, y: 340 }, 2, false), { x: 120, y: 340 })
  assert.deepEqual(physicalDropPoint({ x: 120, y: 340 }, 2, true), { x: 240, y: 680 })
  assert.deepEqual(physicalDropPoint({ x: 120, y: 340 }, 0, true), { x: 120, y: 340 })
  assert.deepEqual(physicalDropPoint({ x: 120, y: 340 }, 1, true), { x: 120, y: 340 })
})
