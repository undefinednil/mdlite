import test from 'node:test'
import assert from 'node:assert/strict'
import { flushClipboard, resetClipboard, setClipboardPort } from './clipboard'
import {
  applyVimSettings,
  resetVimClipboardBridge,
  setSyncCoalesceDelay,
  setWindowFocusSource,
} from './vim'
import type { VimSettings } from './vimConfig'

let reads = 0
setClipboardPort({
  readText: async () => {
    reads += 1
    return 'system\n'
  },
  writeText: async () => {},
  writeHtml: async () => {},
})

let focus: ((event: { payload: boolean }) => void) | null = null

function settings(): VimSettings {
  return {
    source: 'test',
    sourceKey: 'test',
    exists: true,
    leader: ' ',
    options: {},
    mappings: [],
    skipped: [],
    applied: 0,
    tabstop: 8,
    shiftwidth: 8,
    expandtab: false,
    number: true,
    relativeNumber: false,
    scrolloff: 0,
    deleteToBlackhole: true,
    useSystemClipboard: true,
    keepVisualSelection: false,
  }
}

test('the window focus event reads the clipboard, and blur does not', async () => {
  setWindowFocusSource({
    onFocusChanged(handler) {
      focus = handler
      return Promise.resolve(() => {})
    },
  })
  resetVimClipboardBridge()
  resetClipboard()
  setSyncCoalesceDelay(5)
  reads = 0

  applyVimSettings(settings(), true)
  await flushClipboard()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const afterEnable = reads
  assert.ok(afterEnable >= 1, 'enabling Vim should read the clipboard once')
  assert.ok(focus !== null, 'the focus source should be subscribed')

  focus!({ payload: true })
  await new Promise((resolve) => setTimeout(resolve, 20))
  await flushClipboard()
  assert.equal(reads, afterEnable + 1, 'focus should read the clipboard')

  focus!({ payload: false })
  await new Promise((resolve) => setTimeout(resolve, 20))
  await flushClipboard()
  assert.equal(reads, afterEnable + 1, 'blur should not read the clipboard')

  applyVimSettings(settings(), false)
})
