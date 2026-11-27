import assert from 'node:assert/strict'
import test from 'node:test'
import { interleaveGroups } from './palette'

test('takes items one group at a time and keeps each group in order', () => {
  assert.deepEqual(interleaveGroups([['a', 'b', 'c'], ['d']], 4), ['a', 'd', 'b', 'c'])
  assert.deepEqual(interleaveGroups([['a'], ['b', 'c']], 5), ['a', 'b', 'c'])
})

test('stops at the limit and at the end of the groups', () => {
  assert.deepEqual(interleaveGroups([['a'], ['b']], 1), ['a'])
  assert.deepEqual(interleaveGroups([['a']], 0), [])
  assert.deepEqual(interleaveGroups([], 5), [])
  assert.deepEqual(interleaveGroups([[], ['b']], 5), ['b'])
})
