import assert from 'node:assert/strict'
import test from 'node:test'
import { mainBodyClassName } from './mainBody'

const base = {
  showSettings: false,
  showTrash: false,
  showEditor: false,
  kind: 'markdown' as const,
  fullMainWidth: false,
  findOpen: false,
}

test('the editor keeps the edit-page surface', () => {
  assert.equal(
    mainBodyClassName({ ...base, showEditor: true }),
    'main-body edit editor-body',
  )
})

test('Settings and Trash drop the editor surface while a file is in edit mode', () => {
  assert.equal(
    mainBodyClassName({ ...base, showEditor: true, showSettings: true }),
    'main-body view settings-body',
  )
  assert.equal(
    mainBodyClassName({ ...base, showEditor: true, showTrash: true }),
    'main-body view',
  )
})

test('reading view keys flags and full width onto the plain background', () => {
  assert.equal(
    mainBodyClassName({ ...base, kind: 'markdown', findOpen: true }),
    'main-body view find-open',
  )
  assert.equal(
    mainBodyClassName({ ...base, kind: 'excalidraw', fullMainWidth: true }),
    'main-body edit full',
  )
})
