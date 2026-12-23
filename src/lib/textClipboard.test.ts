import assert from 'node:assert/strict'
import test from 'node:test'
import {
  insertTextAt,
  isTextSelectionControl,
  selectedText,
  singleLineText,
  textShortcutSurface,
} from './textClipboard'

function control(init: Record<string, unknown> = {}) {
  return {
    tagName: 'INPUT',
    type: 'text',
    disabled: false,
    readOnly: false,
    ...init,
  } as unknown as EventTarget
}

function element(selector: string | null) {
  return {
    closest: (query: string) => (selector && query.includes(selector) ? {} : null),
  } as unknown as Element
}

test('only fields with a caret copy and paste text', () => {
  assert.equal(isTextSelectionControl(control()), true)
  assert.equal(isTextSelectionControl(control({ type: 'search' })), true)
  assert.equal(isTextSelectionControl(control({ tagName: 'TEXTAREA', type: undefined })), true)
  assert.equal(isTextSelectionControl(control({ type: 'checkbox' })), false)
  assert.equal(isTextSelectionControl(control({ type: 'number' })), false)
  assert.equal(isTextSelectionControl(control({ disabled: true })), false)
  assert.equal(isTextSelectionControl(element(null)), false)
  assert.equal(isTextSelectionControl(null), false)
})

test('the tree and the editor keep their own clipboard keys', () => {
  assert.equal(
    textShortcutSurface({
      ...control({ type: 'search' }),
      closest: (query: string) => (query.includes('.tree') ? {} : null),
    } as unknown as Element),
    'control',
  )
  assert.equal(textShortcutSurface(element('.tree')), 'tree')
  assert.equal(textShortcutSurface(element('.cm-editor')), 'editor')
  assert.equal(textShortcutSurface(element('.excalidraw-host')), 'editor')
  assert.equal(textShortcutSurface(element('.main-body')), 'selection')
  assert.equal(textShortcutSurface(null), 'selection')
})

test('a collapsed caret has nothing to copy', () => {
  assert.equal(selectedText('abcdef', 2, 2), null)
  assert.equal(selectedText('abcdef', null, 4), null)
  assert.equal(selectedText('abcdef', null, null), null)
  assert.equal(selectedText('abcdef', 1, 4), 'bcd')
  assert.equal(selectedText('abcdef', 4, 1), 'bcd')
})

test('a pasted block becomes one line in a single-line input', () => {
  assert.equal(singleLineText('one\ntwo\r\nthree\rfour'), 'one two three four')
  assert.equal(singleLineText('plain'), 'plain')
})

test('paste inserts at the selection and places the caret after the text', () => {
  assert.deepEqual(insertTextAt('hello world', 6, 11, 'there'), {
    value: 'hello there',
    caret: 11,
  })
  assert.deepEqual(insertTextAt('abcd', 1, 3, ''), { value: 'ad', caret: 1 })
  assert.deepEqual(insertTextAt('abcd', 3, 1, 'X'), { value: 'aXd', caret: 2 })
  assert.deepEqual(insertTextAt('abcd', null, null, 'Z'), { value: 'abcdZ', caret: 5 })
  assert.deepEqual(insertTextAt('abcd', 99, 120, 'Z'), { value: 'abcdZ', caret: 5 })
})
