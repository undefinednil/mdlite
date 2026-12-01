import assert from 'node:assert/strict'
import test from 'node:test'
import { activateTab, overflowTab, placeTab, removeTab, TAB_LIMIT } from './tabs'

const tab = (id: string) => ({ id })

test('new tabs append or go to the front', () => {
  assert.deepEqual(placeTab([tab('a')], tab('b'), false).map((entry) => entry.id), ['a', 'b'])
  assert.deepEqual(placeTab([tab('a')], tab('b'), true).map((entry) => entry.id), ['b', 'a'])
})

test('activating moves a tab to the front only in recent mode', () => {
  const tabs = [tab('a'), tab('b'), tab('c')]
  assert.deepEqual(activateTab(tabs, 'c', true).map((entry) => entry.id), ['c', 'a', 'b'])
  assert.deepEqual(activateTab(tabs, 'c', false).map((entry) => entry.id), ['a', 'b', 'c'])
  assert.deepEqual(activateTab(tabs, 'a', true).map((entry) => entry.id), ['a', 'b', 'c'])
})

test('the oldest tab over the limit is the rightmost one', () => {
  const tabs = Array.from({ length: TAB_LIMIT + 1 }, (_, index) => tab(String(index)))
  assert.equal(overflowTab(tabs, TAB_LIMIT)?.id, String(TAB_LIMIT))
  assert.equal(overflowTab(tabs.slice(0, TAB_LIMIT), TAB_LIMIT), null)
  assert.equal(overflowTab(tabs, null), null)
})

test('closing a tab picks its right neighbour or the previous one', () => {
  const tabs = [tab('a'), tab('b'), tab('c')]
  assert.deepEqual(removeTab(tabs, 'b').tabs.map((entry) => entry.id), ['a', 'c'])
  assert.equal(removeTab(tabs, 'b').next?.id, 'c')
  assert.equal(removeTab(tabs, 'c').next?.id, 'b')
  assert.equal(removeTab(tabs, 'a').next?.id, 'b')
  assert.equal(removeTab([tab('a')], 'a').next, null)
  assert.equal(removeTab(tabs, 'missing').next, null)
})
