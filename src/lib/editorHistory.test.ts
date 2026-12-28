import assert from 'node:assert/strict'
import test from 'node:test'
import { Compartment, EditorState, Transaction } from '@codemirror/state'
import { history, undo, undoDepth } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import {
  HISTORY_LIMIT,
  editorHistoryExtension,
  pruneHistories,
  restoreEditorHistory,
  saveEditorHistory,
  type SavedEditorHistory,
} from './editorHistory'
import { contentHash } from './paths'

function fakeView(state: EditorState): EditorView {
  const view = {
    state,
    setState(next: EditorState) {
      view.state = next
    },
  }
  return view as unknown as EditorView
}

function undoView(view: EditorView): void {
  const target = {
    state: view.state,
    dispatch: (transaction: Transaction) => view.setState(transaction.state),
  }
  undo(target as never)
}

test('replacing the history compartment clears the undo stack', () => {
  const compartment = new Compartment()
  let state = EditorState.create({
    doc: 'one',
    extensions: [compartment.of(editorHistoryExtension())],
  })
  state = state.update({ changes: { from: 3, insert: ' two' } }).state
  assert.ok(undoDepth(state) > 0)

  state = state.update({ effects: compartment.reconfigure([]) }).state
  state = state.update({ effects: compartment.reconfigure(editorHistoryExtension()) }).state
  assert.equal(undoDepth(state), 0)
})

test('a full-document sync stays out of the undo stack', () => {
  let state = EditorState.create({ doc: 'one', extensions: [history()] })
  state = state.update({
    changes: { from: 0, to: 3, insert: 'another file' },
    annotations: Transaction.addToHistory.of(false),
  }).state
  assert.equal(undoDepth(state), 0)
})

test('undo after a file switch leaves the new file alone', () => {
  const compartment = new Compartment()
  const extensions = [compartment.of(editorHistoryExtension())]
  let state = EditorState.create({ doc: 'first', extensions })
  state = state.update({ changes: { from: 5, insert: ' file' } }).state
  assert.ok(undoDepth(state) > 0)

  state = state.update({
    changes: { from: 0, to: state.doc.length, insert: 'second' },
    annotations: Transaction.addToHistory.of(false),
  }).state
  state = state.update({ effects: compartment.reconfigure([]) }).state
  state = state.update({ effects: compartment.reconfigure(editorHistoryExtension()) }).state
  assert.equal(undoDepth(state), 0)

  let changed = false
  const ran = undo({
    state,
    dispatch: (transaction: Transaction) => {
      changed = true
      state = transaction.state
    },
  } as never)
  assert.equal(ran, false)
  assert.equal(changed, false)
  assert.equal(state.doc.toString(), 'second')
})

test('each file keeps its own undo history', () => {
  const compartment = new Compartment()
  const extensions = [compartment.of(editorHistoryExtension())]
  const histories = new Map()

  let alpha = EditorState.create({ doc: 'alpha', extensions })
  alpha = alpha.update({ changes: { from: 5, insert: '!' } }).state
  const view = fakeView(alpha)
  saveEditorHistory(histories, 'a', view)

  let beta = EditorState.create({ doc: 'beta', extensions })
  beta = beta.update({ changes: { from: 4, insert: '!' } }).state
  view.setState(beta)
  saveEditorHistory(histories, 'b', view)

  restoreEditorHistory(histories, 'a', 'alpha!', extensions, view)
  assert.equal(view.state.doc.toString(), 'alpha!')
  assert.ok(undoDepth(view.state) > 0)
  undoView(view)
  assert.equal(view.state.doc.toString(), 'alpha')

  restoreEditorHistory(histories, 'b', 'beta!', extensions, view)
  assert.equal(view.state.doc.toString(), 'beta!')
  assert.ok(undoDepth(view.state) > 0)
  undoView(view)
  assert.equal(view.state.doc.toString(), 'beta')
})

test('a history whose text changed is dropped instead of restored', () => {
  const compartment = new Compartment()
  const extensions = [compartment.of(editorHistoryExtension())]
  const histories = new Map()

  let state = EditorState.create({ doc: 'alpha', extensions })
  state = state.update({ changes: { from: 5, insert: '!' } }).state
  const view = fakeView(state)
  saveEditorHistory(histories, 'a', view)

  restoreEditorHistory(histories, 'a', 'alpha changed on disk', extensions, view)
  assert.equal(view.state.doc.toString(), 'alpha changed on disk')
  assert.equal(undoDepth(view.state), 0)
  assert.equal(histories.has('a'), false)
})

test('a corrupt history starts fresh instead of failing', () => {
  const compartment = new Compartment()
  const extensions = [compartment.of(editorHistoryExtension())]
  const histories = new Map()
  const view = fakeView(EditorState.create({ doc: 'alpha', extensions }))
  histories.set('a', {
    hash: contentHash('alpha'),
    selection: { ranges: [], main: 0 },
    history: 'broken',
    size: 10,
  })

  restoreEditorHistory(histories, 'a', 'alpha', extensions, view)
  assert.equal(view.state.doc.toString(), 'alpha')
  assert.equal(undoDepth(view.state), 0)
  assert.equal(histories.has('a'), false)
})

test('oldest file histories are evicted past the limit', () => {
  const compartment = new Compartment()
  const extensions = [compartment.of(editorHistoryExtension())]
  const histories = new Map()
  const view = fakeView(EditorState.create({ doc: 'note', extensions }))

  for (let index = 0; index < HISTORY_LIMIT + 2; index += 1) {
    view.setState(EditorState.create({ doc: `note ${index}`, extensions }))
    saveEditorHistory(histories, `file-${index}`, view)
  }

  assert.equal(histories.size, HISTORY_LIMIT)
  assert.equal(histories.has('file-0'), false)
  assert.equal(histories.has('file-1'), false)
  assert.equal(histories.has(`file-${HISTORY_LIMIT + 1}`), true)
})

function stored(size: number): SavedEditorHistory {
  return { hash: 'h', selection: { ranges: [], main: 0 }, history: [], size }
}

test('the count limit evicts the least recently stored history', () => {
  const histories = new Map([
    ['a', stored(1)],
    ['b', stored(1)],
    ['c', stored(1)],
  ])
  pruneHistories(histories, 2, 100)
  assert.deepEqual([...histories.keys()], ['b', 'c'])
})

test('the size budget evicts old histories by serialized size', () => {
  const histories = new Map([
    ['a', stored(4)],
    ['b', stored(4)],
    ['c', stored(4)],
  ])
  pruneHistories(histories, 10, 8)
  assert.deepEqual([...histories.keys()], ['b', 'c'])
})

test('the newest history survives even when it is over the size budget', () => {
  const histories = new Map([
    ['a', stored(1)],
    ['b', stored(100)],
  ])
  pruneHistories(histories, 1, 10)
  assert.deepEqual([...histories.keys()], ['b'])
})

test('saving a file again makes it the newest history', () => {
  const compartment = new Compartment()
  const extensions = [compartment.of(editorHistoryExtension())]
  const histories = new Map()
  const view = fakeView(EditorState.create({ doc: 'a', extensions }))
  saveEditorHistory(histories, 'a', view)
  view.setState(EditorState.create({ doc: 'b', extensions }))
  saveEditorHistory(histories, 'b', view)
  view.setState(EditorState.create({ doc: 'a', extensions }))
  saveEditorHistory(histories, 'a', view)

  pruneHistories(histories, 1)
  assert.deepEqual([...histories.keys()], ['a'])
})
