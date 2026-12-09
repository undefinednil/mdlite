import assert from 'node:assert/strict'
import test from 'node:test'
import { jumpAppliesToDoc, jumpPosition, type JumpTarget } from './jump'
import { relPath } from './paths'

const doc = ['alpha', 'beta the', 'gamma the', 'delta'].join('\n')

test('a jump takes the query position inside the requested line', () => {
  assert.equal(jumpPosition(doc, { line: 2, text: 'beta the', query: 'the' }), 11)
})

test('the match is found without case and around the line text edge', () => {
  assert.equal(jumpPosition(doc, { line: 2, text: ' beta the ', query: 'THE' }), 11)
})

test('a query that is not literal falls back to the line text', () => {
  assert.equal(jumpPosition(doc, { line: 3, text: 'gamma the', query: '^gamma' }), 15)
})

test('an unreachable needle leaves the caret at the line start', () => {
  assert.equal(jumpPosition(doc, { line: 3, text: 'missing', query: 'zzz' }), 15)
})

test('the line number is clamped to the document', () => {
  assert.equal(jumpPosition(doc, { line: 99, text: 'delta', query: 'delta' }), 25)
  assert.equal(jumpPosition(doc, { line: 0, text: 'alpha', query: 'alpha' }), 0)
})

test('an empty document keeps the caret at zero', () => {
  assert.equal(jumpPosition('', { line: 4, text: 'x', query: 'x' }), 0)
})

test('a jump applies to its own document only', () => {
  const jump: JumpTarget = {
    rootId: 'root-a',
    path: relPath('notes/a.md'),
    line: 1,
    text: 'alpha',
    query: 'alpha',
  }
  assert.equal(jumpAppliesToDoc(jump, { rootId: 'root-a', path: relPath('notes/a.md') }), true)
  assert.equal(jumpAppliesToDoc(jump, { rootId: 'root-a', path: relPath('notes/b.md') }), false)
  assert.equal(jumpAppliesToDoc(jump, { rootId: 'root-b', path: relPath('notes/a.md') }), false)
  assert.equal(jumpAppliesToDoc(jump, null), false)
  assert.equal(jumpAppliesToDoc(null, { rootId: 'root-a', path: relPath('notes/a.md') }), false)
})

test('a legacy document without a root id matches by path', () => {
  const jump: JumpTarget = {
    rootId: 'root-a',
    path: relPath('notes/a.md'),
    line: 1,
    text: 'alpha',
    query: 'alpha',
  }
  assert.equal(jumpAppliesToDoc(jump, { rootId: '', path: relPath('notes/a.md') }), true)
})
