import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { VimSettings } from './vimConfig'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
const window = dom.window as unknown as Window & typeof globalThis
Object.defineProperty(window.navigator, 'platform', { configurable: true, value: 'MacIntel' })

const rect = {
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  toJSON() {},
}
const emptyRects = () => Object.assign([], { item: () => null })
Object.defineProperty(window.Range.prototype, 'getClientRects', {
  configurable: true,
  value: emptyRects,
})
Object.defineProperty(window.Range.prototype, 'getBoundingClientRect', {
  configurable: true,
  value: () => rect,
})
Object.defineProperty(window.Element.prototype, 'getClientRects', {
  configurable: true,
  value: emptyRects,
})
Object.defineProperty(window.Element.prototype, 'getBoundingClientRect', {
  configurable: true,
  value: () => rect,
})

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const globals: Record<string, unknown> = {
  window,
  document: window.document,
  navigator: window.navigator,
  MutationObserver: window.MutationObserver,
  Range: window.Range,
  Node: window.Node,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  KeyboardEvent: window.KeyboardEvent,
  Window: window.Window,
  getSelection: window.getSelection.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  ResizeObserver: ResizeObserverStub,
}
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
}

type EditorViewType = import('@codemirror/view').EditorView

const { EditorSelection, EditorState } = await import('@codemirror/state')
const { EditorView } = await import('@codemirror/view')
const { history } = await import('@codemirror/commands')
const { getCM, Vim } = await import('@replit/codemirror-vim')
const {
  flushClipboard,
  onClipboardFailure,
  onClipboardWritten,
  resetClipboard,
  setClipboardPlatform,
  setClipboardPort,
  setClipboardRetryDelays,
  writeClipboardText,
} = await import('./clipboard')
const {
  applyVimSettings,
  attachVim,
  resetVimClipboardBridge,
  setSyncCoalesceDelay,
  setSyncDeadline,
  syncVimRegisterFromSystem,
} = await import('./vim')
const { editorKeyExtensions } = await import('./editorKeys')

const clipboard = {
  text: '',
  reads: 0,
  writes: [] as string[],
  failWrites: false,
  failReads: false,
}

function installPort() {
  setClipboardPort({
    readText: async () => {
      clipboard.reads += 1
      if (clipboard.failReads) throw new Error('clipboard read denied')
      return clipboard.text
    },
    writeText: async (text: string) => {
      if (clipboard.failWrites) throw new Error('clipboard write denied')
      clipboard.writes.push(text)
      clipboard.text = text
    },
    writeHtml: async () => {},
  })
}

installPort()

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

let detach: (() => void) | null = null

function open(policy: Partial<VimSettings> = {}, doc = 'alpha\nbeta\ngamma'): EditorViewType {
  resetVimClipboardBridge()
  resetClipboard()
  setClipboardPlatform('macos')
  setClipboardRetryDelays([])
  setSyncCoalesceDelay(5)
  installPort()
  clipboard.reads = 0
  clipboard.writes = []
  clipboard.failWrites = false
  clipboard.failReads = false
  // Registers are process-wide, so start every test from a known set.
  controller.unnamedRegister.setText('')
  controller.getRegister('+').setText('', false, false)
  controller.getRegister('0').setText('')
  controller.getRegister('1').setText('')
  controller.getRegister('-').setText('')
  controller.getRegister('a').setText('')
  applyVimSettings(settings(policy), true)
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        history(),
        editorKeyExtensions({
          getIndent: () => '\t',
          vimEnabled: true,
          getShortcuts: () => ({}),
          getMappings: () => [],
          getDocKey: () => '',
        }),
      ],
    }),
    parent: document.body,
  })
  detach = attachVim(view, () => {})
  return view
}

function press(view: EditorViewType, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new window.KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    ...init,
  })
  view.contentDOM.dispatchEvent(event)
  return event
}

function copy(view: EditorViewType, type = 'copy') {
  view.contentDOM.dispatchEvent(new window.Event(type))
}

function close(view: EditorViewType) {
  detach?.()
  detach = null
  view.destroy()
  applyVimSettings(settings(), false)
}

test('+ paste is synchronous and makes its own undo step', async () => {
  clipboard.text = 'alpha\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  const before = clipboard.reads
  press(view, '"')
  press(view, '+')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nalpha\nbeta\ngamma')
  assert.equal(clipboard.reads, before)
  await settle()
  assert.equal(view.state.doc.toString(), 'alpha\nalpha\nbeta\ngamma')
  press(view, 'u')
  assert.equal(view.state.doc.toString(), 'alpha\nbeta\ngamma')
  close(view)
})

test('"*p reads the same register as "+p', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  press(view, '"')
  press(view, '*')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nos\nbeta\ngamma')
  close(view)
})

test(':put + inserts the + register', async () => {
  clipboard.text = 'alpha\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  Vim.handleEx(getCM(view) as never, 'put +')
  assert.equal(view.state.doc.toString(), 'alpha\nalpha\nbeta\ngamma')
  close(view)
})

test(':put + pastes charwise clipboard text as a line', async () => {
  clipboard.text = 'solo'
  const view = open({ useSystemClipboard: true })
  await settle()
  Vim.handleEx(getCM(view) as never, 'put +')
  assert.equal(view.state.doc.toString(), 'alpha\nsolo\nbeta\ngamma')
  close(view)
})

test('P pastes the clipboard snapshot before the current line', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  view.dispatch({ selection: { anchor: 6 } })
  press(view, 'P')
  assert.equal(view.state.doc.toString(), 'alpha\nos\nbeta\ngamma')
  close(view)
})

test('Ctrl-R inserts the + register in insert mode', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true }, 'alpha\nbeta')
  await settle()
  press(view, 'i')
  press(view, 'r', { ctrlKey: true })
  press(view, '+')
  press(view, 'Escape')
  assert.equal(view.state.doc.toString(), 'os\nalpha\nbeta')
  close(view)
})

test('a visual block yank publishes a blockwise register', async () => {
  const view = open({ useSystemClipboard: true })
  await settle()
  press(view, 'l')
  press(view, 'v', { ctrlKey: true })
  press(view, 'l')
  press(view, '"')
  press(view, '+')
  press(view, 'y')
  await settle()
  const register = controller.getRegister('+')
  assert.equal(register.blockwise, true)
  assert.equal(register.toString(), 'lp')
  close(view)
})

test('a visual block yank pastes as a block through the clipboard snapshot', async () => {
  const run = async (policy: Partial<VimSettings>) => {
    const view = open(policy, 'abcdef\nghijkl\nmnopqr\nstuvwx\nyzabcd')
    await settle()
    press(view, 'l')
    press(view, 'v', { ctrlKey: true })
    press(view, 'l')
    press(view, 'j')
    press(view, 'y')
    await settle()
    press(view, 'g')
    press(view, 'g')
    press(view, 'p')
    const out = view.state.doc.toString()
    close(view)
    return out
  }
  const fromRegister = await run({ useSystemClipboard: false })
  const fromSnapshot = await run({ useSystemClipboard: true })
  assert.equal(fromSnapshot, fromRegister)
})

test('a discarded visual overwrite restores the unnamed register shape', async () => {
  const view = open(
    { deleteToBlackhole: true, useSystemClipboard: false },
    'abcdef\nghijkl\nmnopqr\nstuvwx\nyzabcd',
  )
  await settle()
  controller.unnamedRegister.setText('zz', false, true)
  const before = controller.unnamedRegister.toString()
  const beforeLinewise = controller.unnamedRegister.linewise
  const beforeBlockwise = controller.unnamedRegister.blockwise
  assert.equal(beforeBlockwise, true)
  press(view, '3')
  press(view, 'G')
  press(view, 'V')
  press(view, 'p')
  assert.equal(controller.unnamedRegister.toString(), before)
  assert.equal(controller.unnamedRegister.linewise, beforeLinewise)
  assert.equal(controller.unnamedRegister.blockwise, beforeBlockwise)
  close(view)
})

test('a system read of unchanged text resets the block shape', async () => {
  const view = open({ useSystemClipboard: true }, 'abcdef\nghijkl\nmnopqr')
  await settle()
  press(view, 'l')
  press(view, 'v', { ctrlKey: true })
  press(view, 'l')
  press(view, 'j')
  press(view, 'y')
  await settle()
  assert.equal(controller.getRegister('+').blockwise, true)

  await syncVimRegisterFromSystem()
  assert.equal(controller.getRegister('+').blockwise, false)
  close(view)
})

test('a recorded macro replays a + paste', async () => {
  clipboard.text = 'X\n'
  const view = open({ useSystemClipboard: true }, 'base')
  await settle()
  press(view, 'q')
  press(view, 'a')
  press(view, 'p')
  press(view, 'q')
  assert.equal(view.state.doc.toString(), 'base\nX')
  press(view, '@')
  press(view, 'a')
  assert.equal(view.state.doc.toString(), 'base\nX\nX')
  close(view)
})

test('a sync racing a publish is dropped', async () => {
  clipboard.text = 'from-os'
  const view = open({ useSystemClipboard: true })
  await settle()
  let release: (value: string | null) => void = () => {}
  const gate = new Promise<string | null>((resolve) => {
    release = resolve
  })
  let readStarted = false
  setClipboardPort({
    readText: () => {
      readStarted = true
      return gate
    },
    writeText: async (text) => {
      clipboard.writes.push(text)
      clipboard.text = text
    },
    writeHtml: async () => {},
  })
  const pending = syncVimRegisterFromSystem()
  await tick()
  assert.equal(readStarted, true)
  controller.pushText(undefined, 'yank', 'mine', false, false)
  release('other')
  await pending
  assert.equal(controller.getRegister('+').toString(), 'mine')
  close(view)
})

test('focus events coalesce into one read', async () => {
  const view = open({ useSystemClipboard: true })
  await settle()
  const before = clipboard.reads
  window.dispatchEvent(new window.Event('focus'))
  window.dispatchEvent(new window.Event('focus'))
  await new Promise((resolve) => setTimeout(resolve, 40))
  await settle()
  assert.equal(clipboard.reads, before + 1)
  close(view)
})

test('editor focus refreshes the clipboard before the next paste', async () => {
  clipboard.text = 'old\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  clipboard.text = 'dialog name\n'
  view.contentDOM.dispatchEvent(new window.Event('focusin', { bubbles: true }))
  await settle()
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\ndialog name\nbeta\ngamma')
  close(view)
})

test('p pastes the clipboard snapshot when the toggle is on', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  controller.unnamedRegister.setText('local\n', true)
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nos\nbeta\ngamma')
  close(view)
})

test('p pastes the unnamed register when the toggle is off', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: false })
  await settle()
  controller.pushText(undefined, 'yank', 'local', true, false)
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nlocal\nbeta\ngamma')
  assert.deepEqual(clipboard.writes, [])
  close(view)
})

test('a named yank then p still pastes the clipboard with the toggle on', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  press(view, '"')
  press(view, 'a')
  press(view, 'y')
  press(view, 'y')
  assert.equal(controller.getRegister('a').toString(), 'alpha\n')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nos\nbeta\ngamma')
  close(view)
})

test('a visual overwrite with the black hole on keeps the clipboard snapshot', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true, deleteToBlackhole: true })
  await settle()
  controller.unnamedRegister.setText('keep')
  const writes = clipboard.writes.length
  press(view, 'V')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'os\nbeta\ngamma')
  assert.equal(clipboard.writes.length, writes)
  assert.equal(clipboard.text, 'os\n')
  assert.equal(controller.getRegister('+').toString(), 'os\n')
  assert.equal(controller.unnamedRegister.toString(), 'keep')
  close(view)
})

test('a visual overwrite publishes the replaced text when the clipboard is on', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true, deleteToBlackhole: false })
  await settle()
  const writes = clipboard.writes.length
  press(view, 'V')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'os\nbeta\ngamma')
  await settle()
  assert.equal(clipboard.writes.length, writes + 1)
  assert.equal(controller.getRegister('+').toString(), 'alpha\n')
  assert.equal(controller.getRegister('+').linewise, true)
  assert.equal(clipboard.text, 'alpha\n')

  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'os\nalpha\nbeta\ngamma')
  close(view)
})

test('copy joins multiple ranges and updates + and the snapshot', async () => {
  const view = open({ useSystemClipboard: true }, 'one\ntwo\nthree')
  await settle()
  view.dispatch({
    selection: EditorSelection.create([
      EditorSelection.range(0, 3),
      EditorSelection.range(4, 7),
    ]),
  })
  copy(view)
  assert.equal(controller.getRegister('+').toString(), 'one\ntwo')
  assert.equal(controller.getRegister('+').blockwise, false)
  assert.deepEqual(clipboard.writes, [])
  close(view)
})

test('copy in visual line mode appends a newline and marks the register linewise', async () => {
  const view = open({ useSystemClipboard: true }, 'one\ntwo\nthree')
  await settle()
  press(view, 'V')
  copy(view)
  assert.equal(controller.getRegister('+').toString(), 'one\n')
  assert.equal(controller.getRegister('+').linewise, true)
  close(view)
})

test('copy in visual block mode marks the register blockwise', async () => {
  const view = open({ useSystemClipboard: true }, 'one\ntwo\nthree')
  await settle()
  press(view, 'l')
  press(view, 'v', { ctrlKey: true })
  press(view, 'l')
  assert.equal(getCM(view)?.state.vim?.visualBlock, true)
  copy(view)
  assert.equal(controller.getRegister('+').blockwise, true)
  assert.equal(controller.getRegister('+').toString(), 'ne')
  close(view)
})

test('cut updates the + register without writing the OS', async () => {
  const view = open({ useSystemClipboard: true }, 'one\ntwo\nthree')
  await settle()
  press(view, 'V')
  copy(view, 'cut')
  assert.equal(controller.getRegister('+').toString(), 'one\n')
  assert.deepEqual(clipboard.writes, [])
  close(view)
})

test('a failed read does not fire a clipboard notice', async () => {
  let written = 0
  let failed = 0
  const offWritten = onClipboardWritten(() => {
    written += 1
  })
  const offFailure = onClipboardFailure(() => {
    failed += 1
  })
  const view = open({ useSystemClipboard: true })
  await settle()
  clipboard.failReads = true
  await syncVimRegisterFromSystem()
  await settle()
  assert.equal(written, 0)
  assert.equal(failed, 0)
  offWritten()
  offFailure()
  close(view)
})

test('the DOM triggers install without __TAURI_INTERNALS__', async () => {
  const view = open({ useSystemClipboard: true })
  await settle()
  const before = clipboard.reads
  assert.doesNotThrow(() => {
    window.dispatchEvent(new window.Event('focus'))
    document.dispatchEvent(new window.Event('visibilitychange'))
  })
  await new Promise((resolve) => setTimeout(resolve, 40))
  await settle()
  assert.ok(clipboard.reads > before)
  close(view)
})

test('a real dd and cw with the black hole on and the clipboard off touch no register', async () => {
  const view = open({ deleteToBlackhole: true, useSystemClipboard: false })
  await settle()
  controller.unnamedRegister.setText('keep')
  controller.getRegister('0').setText('yank')
  controller.getRegister('1').setText('old')
  controller.getRegister('-').setText('char')

  press(view, 'd')
  press(view, 'd')
  assert.equal(view.state.doc.toString(), 'beta\ngamma')
  assert.equal(controller.unnamedRegister.toString(), 'keep')
  assert.equal(controller.getRegister('0').toString(), 'yank')
  assert.equal(controller.getRegister('1').toString(), 'old')
  assert.equal(controller.getRegister('-').toString(), 'char')
  assert.deepEqual(clipboard.writes, [])

  press(view, 'c')
  press(view, 'w')
  press(view, 'Escape')
  assert.equal(view.state.doc.toString(), '\ngamma')
  assert.equal(controller.unnamedRegister.toString(), 'keep')
  assert.equal(controller.getRegister('0').toString(), 'yank')
  assert.equal(controller.getRegister('1').toString(), 'old')
  assert.equal(controller.getRegister('-').toString(), 'char')
  assert.deepEqual(clipboard.writes, [])
  close(view)
})

test('a real dd with both toggles off fills the unnamed register and p pastes it', async () => {
  const view = open({ deleteToBlackhole: false, useSystemClipboard: false })
  await settle()
  press(view, 'd')
  press(view, 'd')
  assert.equal(controller.unnamedRegister.toString(), 'alpha\n')
  assert.equal(controller.getRegister('1').toString(), 'alpha\n')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'beta\nalpha\ngamma')
  assert.deepEqual(clipboard.writes, [])
  close(view)
})

test('a paste never publishes to the system clipboard', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  const writes = clipboard.writes.length

  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nos\nbeta\ngamma')
  assert.equal(clipboard.writes.length, writes)

  press(view, 'P')
  assert.equal(clipboard.writes.length, writes)

  press(view, '"')
  press(view, '+')
  press(view, 'y')
  press(view, 'y')
  await settle()
  const published = clipboard.writes.length
  assert.equal(published, writes + 1)

  press(view, 'p')
  assert.equal(clipboard.writes.length, published)
  close(view)
})

test('a named register paste reads that register, not the clipboard snapshot', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  const writes = clipboard.writes.length
  press(view, '"')
  press(view, 'a')
  press(view, 'y')
  press(view, 'y')
  assert.equal(controller.getRegister('a').toString(), 'alpha\n')

  press(view, '"')
  press(view, 'a')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nalpha\nbeta\ngamma')
  assert.equal(clipboard.writes.length, writes)
  close(view)
})

test('a toolbar copy reaches the + register through onClipboardWritten', async () => {
  clipboard.text = 'old\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  await writeClipboardText('toolbar\n')
  await settle()
  assert.equal(controller.getRegister('+').toString(), 'toolbar\n')

  press(view, '"')
  press(view, '+')
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\ntoolbar\nbeta\ngamma')
  close(view)
})

test('a toolbar copy also refreshes the snapshot that p reads', async () => {
  clipboard.text = 'old\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  await writeClipboardText('toolbar\n')
  await settle()
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\ntoolbar\nbeta\ngamma')
  close(view)
})

test('a paste repeats with dot with the clipboard on', async () => {
  clipboard.text = 'X\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  press(view, 'p')
  assert.equal(view.state.doc.toString(), 'alpha\nX\nbeta\ngamma')
  press(view, '.')
  assert.equal(view.state.doc.toString(), 'alpha\nX\nX\nbeta\ngamma')
  close(view)
})

test(':yank through the ex dispatcher copies with the clipboard on', async () => {
  const view = open({ useSystemClipboard: true })
  await settle()
  Vim.handleEx(getCM(view) as never, 'yank')
  await settle()
  assert.deepEqual(clipboard.writes, ['alpha\n'])
  assert.equal(controller.getRegister('0').toString(), 'alpha\n')
  close(view)
})

test(':yank through the ex dispatcher stays local with the clipboard off', async () => {
  const view = open({ useSystemClipboard: false })
  await settle()
  Vim.handleEx(getCM(view) as never, 'yank')
  await settle()
  assert.deepEqual(clipboard.writes, [])
  assert.equal(controller.getRegister('0').toString(), 'alpha\n')
  close(view)
})

test(':put with no register pastes the clipboard snapshot', async () => {
  clipboard.text = 'os\n'
  const view = open({ useSystemClipboard: true })
  await settle()
  Vim.handleEx(getCM(view) as never, 'put')
  assert.equal(view.state.doc.toString(), 'alpha\nos\nbeta\ngamma')
  close(view)
})

test('a failed system read keeps the + register and fires no notice', async () => {
  let written = 0
  let failed = 0
  const stopWritten = onClipboardWritten(() => {
    written += 1
  })
  const stopFailure = onClipboardFailure(() => {
    failed += 1
  })
  const view = open({ useSystemClipboard: true })
  await settle()
  controller.getRegister('+').setText('known', false, false)
  clipboard.failReads = true
  const reads = clipboard.reads
  await syncVimRegisterFromSystem()
  await settle()
  assert.equal(clipboard.reads, reads + 1)
  assert.equal(controller.getRegister('+').toString(), 'known')
  assert.equal(written, 0)
  assert.equal(failed, 0)
  stopWritten()
  stopFailure()
  close(view)
})

test('a hanging system read releases the sync flag after the deadline', async () => {
  const view = open({ useSystemClipboard: true })
  await settle()
  setSyncDeadline(5)
  let release: (value: string | null) => void = () => {}
  const gate = new Promise<string | null>((resolve) => {
    release = resolve
  })
  let calls = 0
  setClipboardPort({
    readText: () => {
      clipboard.reads += 1
      calls += 1
      return calls === 1 ? gate : Promise.resolve(clipboard.text)
    },
    writeText: async (text) => {
      clipboard.writes.push(text)
      clipboard.text = text
    },
    writeHtml: async () => {},
  })

  await syncVimRegisterFromSystem()
  // The read is still pending; release it so the queue can advance, and prove a
  // later sync is not skipped because the flag stayed set.
  release('stale')
  await flushClipboard()
  clipboard.text = 'second'
  await syncVimRegisterFromSystem()
  assert.equal(controller.getRegister('+').toString(), 'second')
  close(view)
})

test('an untrusted compositionend does not read the clipboard', async () => {
  const view = open({ useSystemClipboard: true })
  await settle()
  const reads = clipboard.reads
  view.contentDOM.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 40))
  await settle()
  assert.equal(clipboard.reads, reads)
  close(view)
})
