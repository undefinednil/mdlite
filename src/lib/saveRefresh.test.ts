import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rootToRefreshAfterSave } from './saveRefresh'

test('a saved root document reloads only its own root', () => {
  assert.equal(rootToRefreshAfterSave({ scratch: null, document: { rootId: 'r1' } }), 'r1')
})

test('a scratch save reloads no root', () => {
  assert.equal(
    rootToRefreshAfterSave({ scratch: { name: 'dropped.md' }, document: { rootId: 'r1' } }),
    null,
  )
})

test('a document without a root reloads nothing', () => {
  assert.equal(rootToRefreshAfterSave({ scratch: null, document: { rootId: '' } }), null)
  assert.equal(rootToRefreshAfterSave({ scratch: null, document: null }), null)
})
