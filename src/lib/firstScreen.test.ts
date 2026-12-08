import assert from 'node:assert/strict'
import test from 'node:test'
import { showsOpenFolderScreen } from './firstScreen'

test('shows the open-folder screen only without roots and without an open document', () => {
  assert.equal(showsOpenFolderScreen(0, false), true)
  assert.equal(showsOpenFolderScreen(0, true), false)
  assert.equal(showsOpenFolderScreen(1, false), false)
  assert.equal(showsOpenFolderScreen(1, true), false)
})
