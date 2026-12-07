import assert from 'node:assert/strict'
import test from 'node:test'
import { flushClipboard, setClipboardPort, setClipboardRetryDelays, resetClipboard } from './clipboard'
import { applyVimSettings, resetVimClipboardBridge, setSyncCoalesceDelay, syncVimRegisterFromSystem } from './vim'
import type { VimSettings } from './vimConfig'
import { Vim } from '@replit/codemirror-vim'

const clipboard = {
  text: '',
  reads: 0,
  writes: [] as string[],
  failWrites: false,
}

setClipboardPort({
  readText: async () => {
    clipboard.reads += 1
    return clipboard.text
  },
  writeText: async (text: string) => {
    if (clipboard.failWrites) throw new Error('clipboard write denied')
    clipboard.writes.push(text)
    clipboard.text = text
  },
  writeHtml: async () => {},
})

const controller = Vim.getRegisterController()

function settings(policy: Partial<VimSettings> = {}): VimSettings {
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
    deleteToBlackhole: false,
    useSystemClipboard: false,
    keepVisualSelection: false,
    ...policy,
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function settle() {
  await flushClipboard()
  await tick()
}

function fresh(policy: Partial<VimSettings> = {}): void {
  resetVimClipboardBridge()
  resetClipboard()
  setClipboardRetryDelays([])
  clipboard.text = ''
  clipboard.reads = 0
  clipboard.writes = []
  clipboard.failWrites = false
  applyVimSettings(settings(policy), true)
}

function disable(): void {
  applyVimSettings(settings(), false)
}

test('a yank publishes only when the clipboard toggle is on', async () => {
  fresh()
  controller.pushText(undefined, 'yank', 'hello', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, [])
  assert.equal(controller.unnamedRegister.toString(), 'hello')
  assert.equal(controller.getRegister('0').toString(), 'hello')

  fresh({ useSystemClipboard: true })
  await settle()
  controller.pushText(undefined, 'yank', 'world', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['world'])
  assert.equal(controller.getRegister('+').toString(), 'world')
  disable()
})

test('an unnamed delete with the black hole on leaves every register untouched', async () => {
  fresh({ deleteToBlackhole: true, useSystemClipboard: true })
  await settle()
  const writesBefore = clipboard.writes.length
  controller.unnamedRegister.setText('keep')
  controller.getRegister('0').setText('yanked')
  controller.getRegister('1').setText('line')
  controller.getRegister('-').setText('char')

  controller.pushText(undefined, 'delete', 'gone', false, false)
  await settle()
  assert.equal(controller.unnamedRegister.toString(), 'keep')
  assert.equal(controller.getRegister('0').toString(), 'yanked')
  assert.equal(controller.getRegister('1').toString(), 'line')
  assert.equal(controller.getRegister('-').toString(), 'char')
  assert.equal(clipboard.writes.length, writesBefore)

  controller.pushText(undefined, 'change', 'typed', false, false)
  await settle()
  assert.equal(controller.unnamedRegister.toString(), 'keep')
  assert.equal(controller.getRegister('1').toString(), 'line')
  assert.equal(clipboard.writes.length, writesBefore)
  disable()
})

test('with the black hole on and the clipboard off, delete and change discard while yank still stores', async () => {
  fresh({ deleteToBlackhole: true, useSystemClipboard: false })
  await settle()
  controller.unnamedRegister.setText('keep')
  controller.getRegister('0').setText('yanked')
  controller.getRegister('1').setText('line')
  controller.getRegister('-').setText('char')

  controller.pushText(undefined, 'delete', 'gone', false, false)
  controller.pushText(undefined, 'change', 'typed', false, false)
  await settle()
  assert.equal(controller.unnamedRegister.toString(), 'keep')
  assert.equal(controller.getRegister('0').toString(), 'yanked')
  assert.equal(controller.getRegister('1').toString(), 'line')
  assert.equal(controller.getRegister('-').toString(), 'char')
  assert.deepEqual(clipboard.writes, [])

  controller.pushText(undefined, 'yank', 'fresh', false, false)
  await settle()
  assert.equal(controller.unnamedRegister.toString(), 'fresh')
  assert.equal(controller.getRegister('0').toString(), 'fresh')
  assert.deepEqual(clipboard.writes, [])

  controller.pushText('+', 'yank', 'plus', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['plus'])
  assert.equal(controller.getRegister('+').toString(), 'plus')
  disable()
})

test('an unnamed delete publishes when the black hole is off and the clipboard is on', async () => {
  fresh({ deleteToBlackhole: false, useSystemClipboard: true })
  await settle()
  controller.pushText(undefined, 'delete', 'bye', true, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['bye\n'])
  assert.equal(controller.getRegister('+').toString(), 'bye\n')
  assert.equal(controller.unnamedRegister.toString(), 'bye\n')
  assert.equal(controller.getRegister('1').toString(), 'bye\n')
  disable()
})

test('an explicit + publishes with both toggles off and with the black hole on', async () => {
  fresh({ deleteToBlackhole: false, useSystemClipboard: false })
  controller.pushText('+', 'delete', 'plus', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['plus'])
  assert.equal(controller.getRegister('+').toString(), 'plus')

  fresh({ deleteToBlackhole: true, useSystemClipboard: false })
  controller.pushText('+', 'delete', 'again', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['again'])
  assert.equal(controller.getRegister('+').toString(), 'again')
  disable()
})

test('a * yank publishes with both toggles off', async () => {
  fresh({ deleteToBlackhole: true, useSystemClipboard: false })
  controller.pushText('*', 'yank', 'star', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['star'])
  assert.equal(controller.getRegister('+').toString(), 'star')
  disable()
})

test('a yank into register 0 follows the clipboard toggle', async () => {
  fresh({ useSystemClipboard: false })
  controller.pushText('0', 'yank', 'line', true, false)
  await settle()
  assert.deepEqual(clipboard.writes, [])
  assert.equal(controller.getRegister('0').toString(), 'line\n')

  fresh({ useSystemClipboard: true })
  await settle()
  controller.pushText('0', 'yank', 'other', true, false)
  await settle()
  assert.deepEqual(clipboard.writes, ['other\n'])
  assert.equal(controller.unnamedRegister.toString(), 'other\n')
  disable()
})

test('a named register never publishes', async () => {
  fresh({ deleteToBlackhole: false, useSystemClipboard: true })
  await settle()
  controller.pushText('a', 'yank', 'named', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, [])
  assert.equal(controller.getRegister('a').toString(), 'named')

  controller.pushText('a', 'delete', 'gone', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, [])
  assert.equal(controller.getRegister('a').toString(), 'gone')
  disable()
})

test('a named blockwise yank marks the unnamed register blockwise', async () => {
  fresh()
  await settle()
  controller.pushText('a', 'yank', 'ab\ncd', false, true)
  assert.equal(controller.getRegister('a').blockwise, true)
  assert.equal(controller.unnamedRegister.blockwise, true)
  disable()
})

test('a non-edit operator does nothing', async () => {
  fresh({ deleteToBlackhole: false, useSystemClipboard: true })
  await settle()
  controller.pushText(undefined, 'scroll', 'noise', false, false)
  await settle()
  assert.deepEqual(clipboard.writes, [])
  disable()
})

test('nothing is read while Vim is disabled', async () => {
  fresh({ useSystemClipboard: true })
  await settle()
  disable()
  const reads = clipboard.reads
  await syncVimRegisterFromSystem()
  assert.equal(clipboard.reads, reads)
})

test('a settings change does not read the clipboard', async () => {
  fresh({ useSystemClipboard: true })
  await settle()
  const reads = clipboard.reads
  applyVimSettings(settings({ useSystemClipboard: true, options: { scrolloff: 4 } }), true)
  await settle()
  assert.equal(clipboard.reads, reads)
  disable()
})

test('a failed publish schedules one resync back to the real clipboard', async () => {
  fresh({ deleteToBlackhole: false, useSystemClipboard: true })
  setSyncCoalesceDelay(5)
  await settle()
  clipboard.text = 'old'
  await syncVimRegisterFromSystem()
  assert.equal(controller.getRegister('+').toString(), 'old')

  clipboard.failWrites = true
  controller.pushText(undefined, 'delete', 'kept', false, false)
  await settle()
  assert.equal(controller.getRegister('+').toString(), 'kept')

  await new Promise((resolve) => setTimeout(resolve, 40))
  await settle()
  assert.equal(controller.getRegister('+').toString(), 'old')
  assert.equal(controller.unnamedRegister.toString(), 'kept')
  disable()
})
