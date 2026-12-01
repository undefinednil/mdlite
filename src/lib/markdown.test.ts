import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' })
const window = dom.window as unknown as Window & typeof globalThis
const globals: Record<string, unknown> = {
  window,
  document: window.document,
  Node: window.Node,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  localStorage: window.localStorage,
}
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
}

const { attachMermaidZoom, enhance, renderMarkdown } = await import('./markdown')
const { relPath } = await import('./paths')
const { readStored } = await import('./localStore')
const { removeTableWidths, writeTableWidths } = await import('./tableStore')

const ROOT = 'r1'

function stubWidth(element: HTMLElement, width: number): void {
  Object.defineProperty(element, 'offsetWidth', { configurable: true, value: width })
}

function tableRoot(path: string): { root: HTMLElement; table: HTMLTableElement } {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(
    '| Name | Description | Note |\n| --- | --- | --- |\n| a | a longer description | x |\n',
  )
  const table = root.querySelector('table') as HTMLTableElement
  const cells = Array.from(table.querySelectorAll('tr:first-child > *')) as HTMLElement[]
  ;[200, 700, 100].forEach((width, index) => {
    stubWidth(cells[index]!, width)
  })
  localStorage.removeItem(`mdlite:table:${path}:0`)
  removeTableWidths(localStorage, ROOT, path)
  return { root, table }
}

function colWidths(table: HTMLTableElement): string[] {
  return Array.from(table.querySelectorAll('col')).map((col) => (col as HTMLElement).style.width)
}

test('external links open outside the app and note links keep the in-app path', async () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('[site](https://example.com/page) [note](other.md) [part](#part)')
  await enhance(root, relPath('notes/current.md'))

  const [site, note, part] = Array.from(root.querySelectorAll('a'))

  assert.equal(site.dataset.mdUrl, 'https://example.com/page')
  assert.equal(site.getAttribute('target'), null)
  assert.equal(note.dataset.mdPath, 'notes/other.md')
  assert.equal(note.dataset.mdUrl, undefined)
  assert.equal(part.dataset.mdPath, undefined)
  assert.equal(part.dataset.mdUrl, undefined)
})

test('a mermaid diagram zooms in, out and back to 100%', () => {
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML = '<svg width="400" viewBox="0 0 400 200"><rect width="400" height="200"></rect></svg>'

  attachMermaidZoom(host)

  const block = host.parentElement
  assert.equal(block?.className, 'mermaid-block')
  const svg = host.querySelector('svg') as SVGSVGElement
  assert.equal(svg.style.width, '400px')
  assert.equal(svg.style.maxWidth, 'none')

  const zoomIn = block?.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')
  const zoomOut = block?.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')
  const reset = block?.querySelector<HTMLButtonElement>('[aria-label="Reset zoom to 100%"]')
  assert.ok(zoomIn && zoomOut && reset)

  zoomIn.click()
  assert.equal(svg.style.width, '500px')
  assert.equal(reset.textContent, '125%')

  zoomOut.click()
  zoomOut.click()
  assert.equal(svg.style.width, '300px')

  for (let index = 0; index < 10; index++) zoomOut.click()
  assert.equal(svg.style.width, '100px')
  assert.equal(reset.textContent, '25%')

  reset.click()
  assert.equal(svg.style.width, '400px')
  assert.equal(reset.textContent, '100%')
})

test('a mermaid error block gets no zoom controls', () => {
  const host = document.createElement('div')
  host.className = 'mermaid mermaid-error'
  host.textContent = 'Mermaid error: bad diagram'
  attachMermaidZoom(host)
  assert.equal(host.parentElement, null)
  assert.equal(host.querySelector('.mermaid-zoom'), null)
})

test('a table starts at the share its columns need and fills the row', async () => {
  const path = relPath('notes/table-share.md')
  const { root, table } = tableRoot(path)

  await enhance(root, path, { rootId: ROOT })

  assert.equal(table.classList.contains('resizable-table'), true)
  assert.deepEqual(colWidths(table), ['20%', '70%', '10%'])
  assert.equal(table.querySelectorAll('colgroup').length, 1)
  assert.equal(table.querySelectorAll('.col-resize').length, 3)
})

test('stored pixel widths are read as column shares', async () => {
  const path = relPath('notes/table-stored.md')
  const { root, table } = tableRoot(path)
  localStorage.setItem('mdlite:table:notes/table-stored.md:0', JSON.stringify([300, 300, 300]))

  await enhance(root, path, { rootId: ROOT })

  assert.deepEqual(colWidths(table), ['33.34%', '33.33%', '33.33%'])
  assert.equal(localStorage.getItem('mdlite:table:notes/table-stored.md:0'), null)
  assert.deepEqual(readStored(localStorage, 'table', ROOT, path, 0), [33.34, 33.33, 33.33])
})

test('keys for tables that left the note are removed', async () => {
  const path = relPath('notes/table-shrink.md')
  const { root } = tableRoot(path)
  writeTableWidths(localStorage, ROOT, path, 0, [20, 70, 10])
  writeTableWidths(localStorage, ROOT, path, 1, [50, 50])
  writeTableWidths(localStorage, ROOT, path, 2, [50, 50])

  await enhance(root, path, { rootId: ROOT })

  assert.notEqual(readStored(localStorage, 'table', ROOT, path, 0), null)
  assert.equal(readStored(localStorage, 'table', ROOT, path, 1), null)
  assert.equal(readStored(localStorage, 'table', ROOT, path, 2), null)
})

test('a note without tables drops all of its stored keys', async () => {
  const path = relPath('notes/table-gone.md')
  writeTableWidths(localStorage, ROOT, path, 0, [50, 50])
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('no tables here')

  await enhance(root, path, { rootId: ROOT })

  assert.equal(readStored(localStorage, 'table', ROOT, path, 0), null)
})

test('a second enhancement keeps one colgroup and one handle per column', async () => {
  const path = relPath('notes/table-twice.md')
  const { root, table } = tableRoot(path)

  await enhance(root, path, { rootId: ROOT })
  await enhance(root, path, { rootId: ROOT })

  assert.equal(table.querySelectorAll('colgroup').length, 1)
  assert.equal(table.querySelectorAll('.col-resize').length, 3)
  assert.deepEqual(colWidths(table), ['20%', '70%', '10%'])
})

test('a new file path reads that file again and keeps one colgroup', async () => {
  const { root, table } = tableRoot('notes/table-a.md')
  await enhance(root, relPath('notes/table-a.md'), { rootId: ROOT })
  writeTableWidths(localStorage, ROOT, relPath('notes/table-b.md'), 0, [10, 80, 10])

  await enhance(root, relPath('notes/table-b.md'), { rootId: ROOT })

  assert.equal(table.querySelectorAll('colgroup').length, 1)
  assert.deepEqual(colWidths(table), ['10%', '80%', '10%'])
})
