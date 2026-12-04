import assert from 'node:assert/strict'
import test from 'node:test'
import { fitPdfScale, pdfDisplaySize, PDF_PAGE_MARGIN } from './pdf'

test('fits a page to the space between the margins', () => {
  assert.equal(fitPdfScale(1000, 500), (1000 - PDF_PAGE_MARGIN * 2) / 500)
  assert.equal(fitPdfScale(1248, 600), 2)
})

test('keeps a usable scale when the container or page is not measured', () => {
  assert.equal(fitPdfScale(0, 500), 1)
  assert.equal(fitPdfScale(1000, 0), 1)
  assert.equal(fitPdfScale(40, 500), 1)
})

test('scales a page in CSS px and never collapses it', () => {
  assert.deepEqual(pdfDisplaySize({ width: 600, height: 800 }, 1.5), { width: 900, height: 1200 })
  assert.deepEqual(pdfDisplaySize({ width: 600, height: 800 }, 0), { width: 600, height: 800 })
  assert.deepEqual(pdfDisplaySize({ width: 600, height: 800 }, Number.NaN), {
    width: 600,
    height: 800,
  })
  assert.deepEqual(pdfDisplaySize({ width: 1, height: 1 }, 0.0001), { width: 1, height: 1 })
})
