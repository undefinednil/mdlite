import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PDF_THUMB_LIST_PADDING,
  PDF_THUMB_ROW_EXTRA,
  PDF_THUMB_WIDTH,
  pdfThumbFrameHeight,
  pdfThumbRevealScroll,
  pdfThumbRowHeight,
  pdfThumbWindow,
} from './pdfThumbnails'

test('a thumbnail frame keeps the page aspect ratio at the sidebar width', () => {
  assert.equal(pdfThumbFrameHeight(300, 200), Math.round((PDF_THUMB_WIDTH * 200) / 300))
  assert.equal(pdfThumbFrameHeight(200, 300), Math.round((PDF_THUMB_WIDTH * 300) / 200))
  assert.equal(pdfThumbFrameHeight(0, 300), Math.round(PDF_THUMB_WIDTH * 1.4))
  assert.equal(pdfThumbFrameHeight(300, Number.NaN), Math.round(PDF_THUMB_WIDTH * 1.4))
})

test('a row adds its caption space and never collapses', () => {
  assert.equal(pdfThumbRowHeight(150), 150 + PDF_THUMB_ROW_EXTRA)
  assert.equal(pdfThumbRowHeight(Number.NaN), PDF_THUMB_WIDTH + PDF_THUMB_ROW_EXTRA)
  assert.equal(pdfThumbRowHeight(-4), PDF_THUMB_WIDTH + PDF_THUMB_ROW_EXTRA)
})

test('the thumbnail window covers the visible rows plus overscan', () => {
  const row = 200
  const height = 600
  assert.deepEqual(pdfThumbWindow(0, height, row, 50), { start: 0, end: 5 })
  assert.deepEqual(pdfThumbWindow(PDF_THUMB_LIST_PADDING + row * 10, height, row, 50), {
    start: 8,
    end: 15,
  })
  assert.deepEqual(pdfThumbWindow(0, height, row, 50, 0), { start: 0, end: 3 })
})

test('the thumbnail window stops at the last page and never goes negative', () => {
  const row = 200
  assert.deepEqual(pdfThumbWindow(PDF_THUMB_LIST_PADDING + row * 48, 600, row, 50), {
    start: 46,
    end: 50,
  })
  assert.deepEqual(pdfThumbWindow(-500, 0, row, 10), { start: 0, end: 2 })
  assert.deepEqual(pdfThumbWindow(0, 600, row, 0), { start: 0, end: 0 })
  assert.deepEqual(pdfThumbWindow(0, 600, 0, 10), { start: 0, end: 0 })
  assert.deepEqual(pdfThumbWindow(Number.NaN, Number.NaN, row, 10), { start: 0, end: 2 })
})

test('the sidebar only moves to reveal a thumbnail that is out of view', () => {
  const row = 200
  const height = 600
  assert.equal(pdfThumbRevealScroll(0, height, row, 0), null)
  assert.equal(pdfThumbRevealScroll(0, height, row, 1), null)
  assert.equal(
    pdfThumbRevealScroll(PDF_THUMB_LIST_PADDING + row * 10, height, row, 3),
    Math.max(0, PDF_THUMB_LIST_PADDING + row * 3 - PDF_THUMB_LIST_PADDING),
  )
  assert.equal(
    pdfThumbRevealScroll(0, height, row, 9),
    PDF_THUMB_LIST_PADDING + row * 10 - height,
  )
  assert.equal(pdfThumbRevealScroll(0, height, row, -1), null)
  assert.equal(pdfThumbRevealScroll(0, height, 0, 1), null)
  assert.equal(pdfThumbRevealScroll(-80, 0, row, 0), PDF_THUMB_LIST_PADDING + row)
})
