import assert from 'node:assert/strict'
import test from 'node:test'
import { dialogButtonIndex, dialogMove, savePromptChoice } from './dialogKeys'

test('y saves and n discards a save prompt, in either case', () => {
  assert.equal(savePromptChoice('y'), 'save')
  assert.equal(savePromptChoice('Y'), 'save')
  assert.equal(savePromptChoice('n'), 'discard')
  assert.equal(savePromptChoice('N'), 'discard')
})

test('other keys leave the save prompt to the app', () => {
  assert.equal(savePromptChoice('c'), null)
  assert.equal(savePromptChoice('Enter'), null)
  assert.equal(savePromptChoice('Escape'), null)
  assert.equal(savePromptChoice('yes'), null)
  assert.equal(savePromptChoice(''), null)
})

test('arrow keys map to next and previous', () => {
  assert.equal(dialogMove('ArrowRight'), 'next')
  assert.equal(dialogMove('ArrowDown'), 'next')
  assert.equal(dialogMove('ArrowLeft'), 'previous')
  assert.equal(dialogMove('ArrowUp'), 'previous')
  assert.equal(dialogMove('Tab'), null)
  assert.equal(dialogMove('Enter'), null)
})

test('arrow keys wrap around the dialog buttons', () => {
  assert.equal(dialogButtonIndex('ArrowRight', 0, 3), 1)
  assert.equal(dialogButtonIndex('ArrowRight', 2, 3), 0)
  assert.equal(dialogButtonIndex('ArrowDown', 2, 3), 0)
  assert.equal(dialogButtonIndex('ArrowLeft', 0, 3), 2)
  assert.equal(dialogButtonIndex('ArrowUp', 1, 3), 0)
})

test('no focused button or no button at all keeps the event', () => {
  assert.equal(dialogButtonIndex('ArrowRight', -1, 3), null)
  assert.equal(dialogButtonIndex('ArrowRight', 0, 0), null)
  assert.equal(dialogButtonIndex('Enter', 0, 3), null)
})
