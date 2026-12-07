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

// This process proves the fallback when the engine refuses to alias '*'. The
// engine's own '+' path then writes navigator.clipboard, so that is stubbed
// with a counter and the app clipboard port must stay untouched.
const navigatorState = { writes: [] as string[] }
Object.defineProperty(window.navigator, 'clipboard', {
  configurable: true,
  value: {
    writeText: async (text: string) => {
      navigatorState.writes.push(text)
    },
    readText: async () => '',
  },
})

const { Vim } = await import('@replit/codemirror-vim')
const originalDefineRegister = Vim.defineRegister
// Break the alias before the first applyVimSettings call installs it.
Vim.defineRegister = (() => {
  throw new Error('alias blocked')
}) as never

type EditorViewType = import('@codemirror/view').EditorView

const { EditorState } = await import('@codemirror/state')
const { EditorView } = await import('@codemirror/view')
const { history } = await import('@codemirror/commands')
const { setClipboardPort } = await import('./clipboard')
const { applyVimSettings } = await import('./vim')
const { editorKeyExtensions } = await import('./editorKeys')

let appWrites = 0
setClipboardPort({
  readText: async () => null,
  writeText: async () => {
    appWrites += 1
  },
  writeHtml: async () => {
    appWrites += 1
  },
})

const controller = Vim.getRegisterController()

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

function press(view: EditorViewType, key: string): void {
  view.contentDOM.dispatchEvent(
    new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }),
  )
}

function openEditor(): EditorViewType {
  return new EditorView({
    state: EditorState.create({
      doc: 'alpha\nbeta\ngamma',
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
}

test('an explicit + yank falls back to the navigator clipboard when * cannot be aliased', () => {
  try {
    applyVimSettings(settings(), true)

    assert.equal(controller.isValidRegister('*'), false)
    assert.equal(controller.getRegister('*'), controller.unnamedRegister)

    controller.pushText('+', 'yank', 'plus', false, false)

    assert.equal(controller.getRegister('+').toString(), 'plus')
    assert.deepEqual(navigatorState.writes, ['plus'])
    assert.equal(appWrites, 0)

    // "+p resolves this same register in the paste shim, so it pastes 'plus'.
    assert.equal(controller.getRegister('+').toString(), 'plus')

    // The fallback also refreshes the snapshot that plain p reads.
    controller.unnamedRegister.setText('other')
    const pasteView = openEditor()
    press(pasteView, 'p')
    assert.ok(pasteView.state.doc.toString().includes('plus'))
    assert.ok(!pasteView.state.doc.toString().includes('other'))
    pasteView.destroy()

    // The wrapper is installed even though the alias failed. A real unnamed dd
    // that the stock engine would store in the unnamed and "1 registers is
    // discarded, and nothing reaches the app clipboard port.
    controller.unnamedRegister.setText('keep')
    controller.getRegister('0').setText('yanked')
    controller.getRegister('1').setText('line')
    controller.getRegister('-').setText('char')
    const view = openEditor()
    press(view, 'd')
    press(view, 'd')
    assert.equal(view.state.doc.toString(), 'beta\ngamma')
    assert.equal(controller.unnamedRegister.toString(), 'keep')
    assert.equal(controller.getRegister('0').toString(), 'yanked')
    assert.equal(controller.getRegister('1').toString(), 'line')
    assert.equal(controller.getRegister('-').toString(), 'char')
    assert.equal(appWrites, 0)
    view.destroy()
  } finally {
    Vim.defineRegister = originalDefineRegister
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: undefined })
    applyVimSettings(settings(), false)
  }
})
