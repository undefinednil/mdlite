import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { isMarkdownPath, printPageCss } from './print'

test('the print rule carries the size and orientation', () => {
  assert.equal(
    printPageCss('A4', 'portrait'),
    '@media print { @page { size: A4 portrait; margin: 16mm; } }',
  )
  assert.equal(
    printPageCss('Letter', 'landscape'),
    '@media print { @page { size: Letter landscape; margin: 16mm; } }',
  )
})

test('only markdown files are exportable', () => {
  assert.equal(isMarkdownPath('notes/a.md'), true)
  assert.equal(isMarkdownPath('notes/a.MD'), true)
  assert.equal(isMarkdownPath('notes/a.markdown'), true)
  assert.equal(isMarkdownPath('notes/a.mdx'), true)
  assert.equal(isMarkdownPath('notes/a.txt'), false)
  assert.equal(isMarkdownPath('notes/a.md.bak'), false)
})

test('the print stylesheet keeps pictures and hides only their resize handle', () => {
  const path = new URL('../styles.css', import.meta.url)
  const css = readFileSync(path, 'utf8')
  const start = css.indexOf('@media print')
  assert.ok(start >= 0, 'the print block exists')
  const print = css.slice(start)
  // Pictures live inside the resize wrapper, so hiding the wrapper removes
  // every picture from the printout. Only the handle must be hidden.
  assert.ok(
    !/\.markdown \.img-resize[^}]*display:\s*none/.test(print),
    'print must not hide the image wrapper',
  )
  assert.ok(
    /\.markdown \.img-handle[^}]*display:\s*none/.test(print),
    'print hides the resize handle',
  )
})
