import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fitPageScale,
  fitPdfScale,
  pdfAssetUrls,
  pdfDisplaySize,
  pdfFitWidth,
  pdfRows,
  pdfRowStep,
  PDF_PAGE_GAP,
  PDF_PAGE_MARGIN,
} from './pdf'

test('fits a page to the space between the margins', () => {
  assert.equal(fitPdfScale(1000, 500), (1000 - PDF_PAGE_MARGIN * 2) / 500)
  assert.equal(fitPdfScale(1248, 600), 2)
})

test('keeps a usable scale when the container or page is not measured', () => {
  assert.equal(fitPdfScale(0, 500), 1)
  assert.equal(fitPdfScale(1000, 0), 1)
  assert.equal(fitPdfScale(40, 500), 1)
})

test('two-page view halves the width a page may use', () => {
  assert.equal(pdfFitWidth(1000, false), 1000)
  assert.equal(pdfFitWidth(1000, true, PDF_PAGE_GAP), (1000 - PDF_PAGE_GAP) / 2)
  assert.equal(pdfFitWidth(0, true), 0)
})

test('page rows follow the two-page, cover and reverse options', () => {
  const plain = { twoPage: false, cover: false, reverse: false }
  assert.deepEqual(pdfRows(5, plain), [[1], [2], [3], [4], [5]])
  assert.deepEqual(pdfRows(5, { ...plain, twoPage: true }), [[1, 2], [3, 4], [5]])
  assert.deepEqual(pdfRows(5, { ...plain, twoPage: true, cover: true }), [[1], [2, 3], [4, 5]])
  assert.deepEqual(pdfRows(5, { ...plain, twoPage: true, reverse: true }), [[2, 1], [4, 3], [5]])
  assert.deepEqual(pdfRows(5, { ...plain, twoPage: true, cover: true, reverse: true }), [
    [1],
    [3, 2],
    [5, 4],
  ])
  assert.deepEqual(pdfRows(0, { twoPage: true, cover: true, reverse: true }), [])
})

test('fit page uses the tighter of the width and the full height', () => {
  const height = 800 / 700
  assert.ok(Math.abs(fitPageScale(1000, 800, 500, 700, false) - height) < 1e-9)
  const halfWidth = (1000 - PDF_PAGE_GAP) / 2 / 500
  assert.ok(Math.abs(fitPageScale(1000, 800, 500, 700, true) - halfWidth) < 1e-9)
  assert.equal(fitPageScale(0, 0, 500, 700, false), 0)
})

test('a page jump moves one row and stops at the ends', () => {
  const rows = [[1], [2, 3], [4]]
  assert.deepEqual(pdfRowStep(rows, 1, 1), [2, 3])
  assert.deepEqual(pdfRowStep(rows, 3, 1), [4])
  assert.deepEqual(pdfRowStep(rows, 4, 1), [4])
  assert.deepEqual(pdfRowStep(rows, 4, -1), [2, 3])
  assert.deepEqual(pdfRowStep(rows, 1, -1), [1])
  assert.deepEqual(pdfRowStep(rows, 99, -1), [1])
  assert.equal(pdfRowStep([], 1, 1), null)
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

test('pdf.js asset urls end in a slash under the app base', () => {
  const urls = pdfAssetUrls('http://tauri.localhost/')
  assert.deepEqual(urls, {
    cMapUrl: 'http://tauri.localhost/pdfjs/cmaps/',
    standardFontDataUrl: 'http://tauri.localhost/pdfjs/standard_fonts/',
    wasmUrl: 'http://tauri.localhost/pdfjs/wasm/',
    iccUrl: 'http://tauri.localhost/pdfjs/iccs/',
  })
  assert.equal(pdfAssetUrls('http://localhost:5173').wasmUrl, 'http://localhost:5173/pdfjs/wasm/')
})
