import assert from 'node:assert/strict'
import test from 'node:test'
import type { RootEntry } from '../../shared/types'
import { absPath } from './paths'
import { searchableRoots } from './searchRoots'

const root = (id: string, search: boolean): RootEntry => ({
  id,
  name: id,
  path: absPath(`/vault/${id}`),
  search,
})

test('keeps roots that are shown in the tree and searchable', () => {
  const roots = [root('a', true), root('b', false), root('c', true)]
  assert.deepEqual(
    searchableRoots(roots, ['a', 'b', 'c']).map((entry) => entry.id),
    ['a', 'c'],
  )
})

test('leaves out a searchable root that is hidden from the tree', () => {
  const roots = [root('a', true), root('b', true)]
  assert.deepEqual(
    searchableRoots(roots, ['b']).map((entry) => entry.id),
    ['b'],
  )
})

test('keeps the configured root order', () => {
  const roots = [root('b', true), root('a', true)]
  assert.deepEqual(
    searchableRoots(roots, ['a', 'b']).map((entry) => entry.id),
    ['b', 'a'],
  )
})
