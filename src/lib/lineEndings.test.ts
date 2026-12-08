import assert from 'node:assert/strict'
import test from 'node:test'
import { fileEol, normalizeEol, sameEolText, withEol } from './lineEndings'

test('normalizes CRLF and lone CR breaks to LF', () => {
  assert.equal(normalizeEol('a\r\nb\r\n'), 'a\nb\n')
  assert.equal(normalizeEol('a\rb\rc'), 'a\nb\nc')
  assert.equal(normalizeEol('a\nb'), 'a\nb')
  assert.equal(normalizeEol(''), '')
})

test('reads the file line ending from its first line break', () => {
  assert.equal(fileEol('a\r\nb'), '\r\n')
  assert.equal(fileEol('\r\nleading'), '\r\n')
  assert.equal(fileEol('a\nb\r\nc'), '\n')
  assert.equal(fileEol('one line'), '\n')
  assert.equal(fileEol(''), '\n')
})

test('writes LF text back with the file line ending', () => {
  assert.equal(withEol('a\nb\n', '\r\n'), 'a\r\nb\r\n')
  assert.equal(withEol('a\r\nb\r\n', '\r\n'), 'a\r\nb\r\n')
  assert.equal(withEol('a\r\nb\r\n', '\n'), 'a\nb\n')
  assert.equal(withEol('', '\r\n'), '')
})

test('treats line-ending-only differences as the same text', () => {
  assert.equal(sameEolText('a\r\nb', 'a\nb'), true)
  assert.equal(sameEolText('a\r\nb', 'a\nB'), false)
  assert.equal(sameEolText('', ''), true)
})
