import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultAppSettings } from './settings'
import { editorSettingsFromApp, vimSourceKey } from './vimConfig'

test('defaults keep line numbers and indentation without vim', () => {
  const vim = editorSettingsFromApp(defaultAppSettings)
  assert.equal(vim.tabstop, 2)
  assert.equal(vim.shiftwidth, 2)
  assert.equal(vim.expandtab, true)
  assert.equal(vim.number, true)
  assert.equal(vim.relativeNumber, false)
  assert.equal(vim.leader, ' ')
  assert.deepEqual(vim.mappings, [])
  assert.equal(vim.scrolloff, 0)
  assert.equal(vim.deleteToBlackhole, false)
  assert.equal(vim.useSystemClipboard, false)
  assert.equal(vim.keepVisualSelection, false)
})

test('line numbers map to the editor flags with or without vim', () => {
  const off = editorSettingsFromApp({ ...defaultAppSettings, lineNumbers: 'off' })
  assert.equal(off.number, false)
  assert.equal(off.relativeNumber, false)

  const hidden = editorSettingsFromApp({ ...defaultAppSettings, showLineNumbers: false })
  assert.equal(hidden.number, false)

  const absolute = editorSettingsFromApp({
    ...defaultAppSettings,
    lineNumbers: 'absolute',
    showLineNumbers: true,
  })
  assert.equal(absolute.number, true)
  assert.equal(absolute.relativeNumber, false)

  const relative = editorSettingsFromApp({
    ...defaultAppSettings,
    lineNumbers: 'relative',
    showLineNumbers: true,
  })
  assert.equal(relative.number, true)
  assert.equal(relative.relativeNumber, true)
})

test('a non-space leader is passed through', () => {
  const vim = editorSettingsFromApp({ ...defaultAppSettings, vimLeader: ',' })
  assert.equal(vim.leader, ',')
})

test('vim-only settings are inert when vim is disabled', () => {
  const vim = editorSettingsFromApp({
    ...defaultAppSettings,
    vimEnabled: false,
    lineNumbers: 'relative',
    showLineNumbers: true,
    tabSize: 8,
    indentWidth: 8,
    insertSpaces: false,
    vimDeleteToBlackhole: true,
    vimUseSystemClipboard: true,
    vimRemaps: [{ mode: 'normal', lhs: 'x', rhs: 'y' }],
  })
  assert.equal(vim.number, true)
  assert.equal(vim.relativeNumber, true)
  assert.equal(vim.tabstop, 8)
  assert.equal(vim.shiftwidth, 8)
  assert.equal(vim.expandtab, false)
  assert.equal(vim.deleteToBlackhole, false)
  assert.equal(vim.useSystemClipboard, false)
  assert.equal(vim.scrolloff, 0)
  assert.deepEqual(vim.mappings, [])
})

test('default settings turn both clipboard toggles on and drop the old targets', () => {
  assert.equal(defaultAppSettings.vimDeleteToBlackhole, true)
  assert.equal(defaultAppSettings.vimUseSystemClipboard, true)
  const removed = ['vimYankTarget', 'vimDeleteTarget', 'vimPasteSource', 'vimPolicyVersion']
  for (const key of removed) {
    assert.equal(key in defaultAppSettings, false, key)
  }
})

test('the clipboard toggles follow the settings only while vim is on', () => {
  const on = editorSettingsFromApp({
    ...defaultAppSettings,
    vimEnabled: true,
    vimDeleteToBlackhole: false,
    vimUseSystemClipboard: true,
  })
  assert.equal(on.deleteToBlackhole, false)
  assert.equal(on.useSystemClipboard, true)
})

test('the source key changes with editor options only', () => {
  const base = vimSourceKey(defaultAppSettings)
  assert.equal(
    vimSourceKey({ ...defaultAppSettings, shortcuts: { 'app.save': 'ctrl+k' } }),
    base,
  )
  assert.equal(vimSourceKey({ ...defaultAppSettings, vimLeader: ',' }), base)
  assert.equal(
    vimSourceKey({
      ...defaultAppSettings,
      vimRemaps: [{ mode: 'normal', lhs: 'x', rhs: 'y' }],
    }),
    base,
  )
  assert.notEqual(vimSourceKey({ ...defaultAppSettings, tabSize: 4 }), base)
  assert.notEqual(vimSourceKey({ ...defaultAppSettings, lineNumbers: 'off' }), base)
  assert.notEqual(vimSourceKey({ ...defaultAppSettings, showLineNumbers: false }), base)
})
