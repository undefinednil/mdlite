import assert from 'node:assert/strict'
import test from 'node:test'
import { findPdfMatches, PDF_FIND_LIMIT } from './pdfSearch'

test('finds matches with a page number and the match number on that page', () => {
  const matches = findPdfMatches(['alpha beta alpha', 'nothing', 'Alpha again'], 'alpha', false)
  assert.deepEqual(matches, [
    { page: 1, ordinal: 0 },
    { page: 1, ordinal: 1 },
    { page: 3, ordinal: 0 },
  ])
})

test('honours case sensitivity and trims the query', () => {
  assert.deepEqual(findPdfMatches(['Alpha alpha'], 'alpha', true), [{ page: 1, ordinal: 0 }])
  assert.deepEqual(findPdfMatches(['Alpha alpha'], '  alpha  ', false), [
    { page: 1, ordinal: 0 },
    { page: 1, ordinal: 1 },
  ])
})

test('an empty query finds nothing', () => {
  assert.deepEqual(findPdfMatches(['alpha'], '   ', false), [])
})

test('matches do not overlap and stop at the limit', () => {
  assert.deepEqual(findPdfMatches(['aaaa'], 'aa', false, 10), [
    { page: 1, ordinal: 0 },
    { page: 1, ordinal: 1 },
  ])
  const capped = findPdfMatches(['one one one one'], 'one', false, 2)
  assert.equal(capped.length, 2)
  assert.equal(PDF_FIND_LIMIT, 500)
})
