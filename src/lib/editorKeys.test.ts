import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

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

const { EditorState, EditorSelection } = await import('@codemirror/state')
const { EditorView, keymap } = await import('@codemirror/view')
const { defaultKeymap } = await import('@codemirror/commands')
const { indentUnit } = await import('@codemirror/language')
const { getCM, Vim } = await import('@replit/codemirror-vim')
const { editorKeyExtensions } = await import('./editorKeys')
const { collapseSearchSelection } = await import('./searchSelection')

interface Options {
  vim: boolean
  indent?: string
  doc?: string
  shortcuts?: Record<string, string>
}

function createView(options: Options): EditorViewType {
  return new EditorView({
    state: EditorState.create({
      doc: options.doc ?? 'alpha\nbeta\ngamma\ndelta',
      extensions: [
        keymap.of([...defaultKeymap]),
        ...editorKeyExtensions({
          getIndent: () => options.indent ?? '\t',
          vimEnabled: options.vim,
          getShortcuts: () => options.shortcuts ?? {},
          getMappings: () => [],
          getDocKey: () => '',
        }),
        EditorState.tabSize.of(8),
        indentUnit.of(options.indent ?? '\t'),
      ],
    }),
    parent: document.body,
  })
}

function press(view: EditorViewType, init: KeyboardEventInit): KeyboardEvent {
  const event = new window.KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  })
  view.contentDOM.dispatchEvent(event)
  return event
}

// jsdom has no layout, so pin the line a half-page move lands on and leave the
// scroll effect out of the assertion.
function stubHalfPageTarget(view: EditorViewType, line: number) {
  view.moveVertically = () => EditorSelection.cursor(view.state.doc.line(line).from)
  view.coordsAtPos = () => null
}

test('the app half-page binding owns Ctrl+D with vim on', () => {
  const view = createView({ vim: true })
  const event = press(view, { key: 'd', ctrlKey: true })
  assert.equal(view.state.doc.toString(), 'alpha\nbeta\ngamma\ndelta')
  assert.equal(event.defaultPrevented, true)
  view.destroy()
})

test('the app half-page binding owns Ctrl+D without vim', () => {
  const view = createView({ vim: false })
  const event = press(view, { key: 'd', ctrlKey: true })
  assert.equal(view.state.doc.toString(), 'alpha\nbeta\ngamma\ndelta')
  assert.equal(event.defaultPrevented, true)
  view.destroy()
})

test('Ctrl+D moves the cursor down half a page with vim on', () => {
  const view = createView({ vim: true })
  const before = view.state.doc.lineAt(view.state.selection.main.head).number
  press(view, { key: 'd', ctrlKey: true })
  const after = view.state.doc.lineAt(view.state.selection.main.head).number
  assert.ok(after > before, `cursor stayed on line ${before}`)
  view.destroy()
})

const longDoc = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n')

test('Ctrl+D extends the visual selection and keeps visual mode', () => {
  const view = createView({ vim: true, doc: longDoc })
  stubHalfPageTarget(view, 21)
  press(view, { key: 'v' })
  press(view, { key: 'l' })
  const before = view.state.selection.main
  press(view, { key: 'd', ctrlKey: true })
  const after = view.state.selection.main
  assert.equal(getCM(view)?.state.vim?.visualMode, true)
  assert.equal(after.anchor, before.anchor)
  assert.ok(after.head > before.head, 'the selection did not grow')
  assert.equal(view.state.doc.toString(), longDoc)
  view.destroy()
})

test('Ctrl+D keeps a linewise visual selection linewise', () => {
  const view = createView({ vim: true, doc: longDoc })
  stubHalfPageTarget(view, 21)
  press(view, { key: 'V' })
  press(view, { key: 'd', ctrlKey: true })
  assert.equal(getCM(view)?.state.vim?.visualMode, true)
  assert.equal(getCM(view)?.state.vim?.visualLine, true)
  assert.equal(view.state.selection.main.from, view.state.doc.line(1).from)
  assert.equal(view.state.selection.main.to, view.state.doc.line(21).to)
  view.destroy()
})

test('Ctrl+U extends the visual selection upward and keeps visual mode', () => {
  const view = createView({ vim: true, doc: longDoc })
  const doc = view.state.doc
  // Put the cursor on the last line, then open visual mode there, so the test
  // does not depend on the G and k motions, which need layout.
  view.dispatch({ selection: EditorSelection.cursor(doc.line(39).from) })
  press(view, { key: 'v' })
  stubHalfPageTarget(view, 21)
  const before = view.state.selection.main
  press(view, { key: 'u', ctrlKey: true })
  const after = view.state.selection.main
  assert.equal(getCM(view)?.state.vim?.visualMode, true)
  // The anchor stays on the last line; the engine moves it one character to
  // make a reversed visual selection inclusive, which is its normal shape.
  assert.equal(doc.lineAt(after.anchor).number, 39)
  assert.ok(after.head < before.head, 'the selection did not grow')
  view.destroy()
})

test('Ctrl+U keeps its insert-mode meaning with vim on', () => {
  const view = createView({ vim: true })
  press(view, { key: 'i' })
  press(view, { key: 'X' })
  press(view, { key: 'u', ctrlKey: true })
  assert.equal(view.state.doc.toString().startsWith('X'), false)
  view.destroy()
})

test('Tab inserts the configured indent in vim insert mode', () => {
  const view = createView({ vim: true })
  press(view, { key: 'i' })
  assert.equal(getCM(view)?.state.vim?.insertMode, true)
  press(view, { key: 'Tab' })
  assert.equal(view.state.doc.toString().startsWith('\t'), true)
  view.destroy()
})

test('Tab inserts spaces when the indent is spaces', () => {
  const view = createView({ vim: true, indent: '  ' })
  press(view, { key: 'i' })
  press(view, { key: 'Tab' })
  assert.equal(view.state.doc.toString().startsWith('  '), true)
  view.destroy()
})

test('Shift+Tab outdents the current line', () => {
  const view = createView({ vim: false, doc: '\talpha' })
  const event = press(view, { key: 'Tab', shiftKey: true })
  assert.equal(view.state.doc.toString(), 'alpha')
  assert.equal(event.defaultPrevented, true)
  view.destroy()
})

test('Tab is consumed in vim normal mode without editing', () => {
  const view = createView({ vim: true })
  const event = press(view, { key: 'Tab' })
  assert.equal(view.state.doc.toString(), 'alpha\nbeta\ngamma\ndelta')
  assert.equal(event.defaultPrevented, true)
  view.destroy()
})

test('custom editor shortcuts run while vim is active', () => {
  const view = createView({ vim: true, shortcuts: { 'editor.pageDown': 'alt+f12' } })
  const event = press(view, { key: 'F12', altKey: true })
  assert.equal(event.defaultPrevented, true)
  view.destroy()
})

test('a search selection collapses to a cursor so a click cannot extend it', () => {
  const view = createView({ vim: false, doc: 'alpha beta' })
  view.dispatch({ selection: { anchor: 0, head: 5 }, userEvent: 'select.search' })
  collapseSearchSelection(view, 0, 5)
  assert.equal(view.state.selection.main.empty, true)
  assert.equal(view.state.selection.main.head, 0)
  view.destroy()
})

test('a changed selection is not collapsed by a stale search result', () => {
  const view = createView({ vim: false, doc: 'alpha beta' })
  view.dispatch({ selection: { anchor: 6, head: 10 }, userEvent: 'select' })
  collapseSearchSelection(view, 0, 5)
  assert.equal(view.state.selection.main.from, 6)
  assert.equal(view.state.selection.main.to, 10)
  view.destroy()
})

test('custom editor shortcuts run when vim is disabled', () => {
  const view = createView({ vim: false, shortcuts: { 'editor.pageDown': 'alt+f12' } })
  const event = press(view, { key: 'F12', altKey: true })
  assert.equal(event.defaultPrevented, true)
  view.destroy()
})
