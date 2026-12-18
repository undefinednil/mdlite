import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' })
const window = dom.window as unknown as Window & typeof globalThis
const globals: Record<string, unknown> = {
  window,
  document: window.document,
  Node: window.Node,
  NodeFilter: window.NodeFilter,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  localStorage: window.localStorage,
}
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
}

// jsdom has no scrollIntoView; the jump highlight scrolls its first mark into view.
Object.defineProperty(window.Element.prototype, 'scrollIntoView', {
  configurable: true,
  writable: true,
  value: () => {},
})

const {
  attachDiagramPan,
  attachMermaidZoom,
  canStartDiagramPan,
  clearJumpHighlights,
  diagramAnchorFraction,
  diagramPanScroll,
  diagramZoomScroll,
  enhance,
  renderMarkdown,
  resetMaximizedDiagramZoom,
  stepDiagramZoom,
  stepMaximizedDiagramZoom,
  toggleTaskInSource,
  wheelDiagramZoom,
  wheelMaximizedDiagramZoom,
} = await import('./markdown')
const { relPath } = await import('./paths')
const { markFindHits } = await import('./findInView')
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

test('a task list marker becomes a disabled checkbox', () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('- [ ] todo\n- [x] done\n- [X] done too\n- plain\n')

  const items = Array.from(root.querySelectorAll('li'))
  const boxes = Array.from(root.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"]'))

  assert.equal(boxes.length, 3)
  assert.deepEqual(
    boxes.map((box) => box.checked),
    [false, true, true],
  )
  assert.equal(
    boxes.some((box) => !box.disabled),
    false,
  )
  assert.deepEqual(
    items.map((item) => item.className),
    ['task-list-item', 'task-list-item', 'task-list-item', ''],
  )
  assert.equal(root.textContent?.includes('['), false)
})

test('a checkbox needs a list item and keeps the text after it', () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(
    '[ ] not a task\n\n1. [x] ordered\n2. plain\n\n- [ ] [note](other.md)\n- [ ]\n',
  )

  assert.equal(root.querySelectorAll('input[type="checkbox"]').length, 3)
  assert.equal(root.querySelector('.task-list-item > a')?.textContent, 'note')
  assert.equal(root.querySelector('p')?.textContent, '[ ] not a task')
  assert.equal(
    Array.from(root.querySelectorAll('li')).some((item) => item.textContent?.includes('[')),
    false,
  )
})

test('a click writes the toggled marker back to the source', () => {
  const source = '![shot](pic.png){width=120}\n\n- [ ] first\n- [x] second\n- [X] third\n'
  assert.equal(
    toggleTaskInSource(source, 0),
    '![shot](pic.png){width=120}\n\n- [x] first\n- [x] second\n- [X] third\n',
  )
  assert.equal(
    toggleTaskInSource(source, 1),
    '![shot](pic.png){width=120}\n\n- [ ] first\n- [ ] second\n- [X] third\n',
  )
  assert.equal(
    toggleTaskInSource(source, 2),
    '![shot](pic.png){width=120}\n\n- [ ] first\n- [x] second\n- [ ] third\n',
  )
  assert.equal(toggleTaskInSource(source, 3), null)
})

test('a marker in a code fence is text and a quoted list is a task', () => {
  const source = '```\n- [ ] code\n```\n\n> - [ ] quoted\n\n- [ ] real\n'
  assert.equal(
    toggleTaskInSource(source, 0),
    '```\n- [ ] code\n```\n\n> - [x] quoted\n\n- [ ] real\n',
  )
  assert.equal(
    toggleTaskInSource(source, 1),
    '```\n- [ ] code\n```\n\n> - [ ] quoted\n\n- [x] real\n',
  )
})

test('a nested task item maps to its own line', () => {
  const source = '- parent\n  - [ ] child\n'
  assert.equal(toggleTaskInSource(source, 0), '- parent\n  - [x] child\n')
})

test('a rendered box writes the source back on a click', async () => {
  const source = '![shot](pic.png){width=120}\n\n- [ ] first\n- [x] second\n'
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(source)
  let next = ''
  await enhance(root, relPath('notes/tasks.md'), {
    source,
    onSourceChange: (value) => {
      next = value
    },
  })

  const boxes = Array.from(root.querySelectorAll<HTMLInputElement>('input[data-task-index]'))
  assert.equal(boxes.length, 2)
  assert.deepEqual(
    boxes.map((box) => box.disabled),
    [false, false],
  )
  assert.equal(boxes[0]?.getAttribute('aria-label'), 'first')

  boxes[1]?.click()
  assert.equal(next, '![shot](pic.png){width=120}\n\n- [ ] first\n- [ ] second\n')
})

test('a box stays disabled where a click cannot write', async () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('- [ ] todo\n')
  await enhance(root, relPath('notes/tasks.md'))
  assert.equal((root.querySelector('input[data-task-index]') as HTMLInputElement).disabled, true)
})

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

test('a content-search jump marks its matches and a clear restores the text', async () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('alpha beta alpha')
  await enhance(root, relPath('notes/current.md'), { query: 'alpha' })
  assert.equal(root.querySelectorAll('mark.jump-hit').length, 2)
  clearJumpHighlights(root)
  assert.equal(root.querySelectorAll('mark.jump-hit').length, 0)
  assert.equal(root.textContent?.trim(), 'alpha beta alpha')
})

test('re-running the jump highlight does not nest marks', async () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('alpha beta alpha')
  await enhance(root, relPath('notes/current.md'), { query: 'alpha' })
  await enhance(root, relPath('notes/current.md'), { query: 'alpha' })
  assert.equal(root.querySelectorAll('mark.jump-hit').length, 2)
  assert.equal(root.querySelectorAll('mark.jump-hit mark').length, 0)
})

test('clearing jump marks leaves find marks and note marks alone', async () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('alpha beta <mark>alpha</mark>')
  await enhance(root, relPath('notes/current.md'), { query: 'alpha' })
  markFindHits(root, 'beta')
  clearJumpHighlights(root)
  assert.equal(root.querySelectorAll('mark.jump-hit').length, 0)
  assert.equal(root.querySelectorAll('mark.find-hit').length, 1)
  assert.ok(root.querySelector('mark:not(.find-hit)'), 'a note mark stays')
  assert.equal(root.textContent?.trim(), 'alpha beta alpha')
})

test('a cancelled render paints no jump marks', async () => {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown('alpha beta')
  await enhance(root, relPath('notes/current.md'), { query: 'alpha', isCancelled: () => true })
  assert.equal(root.querySelectorAll('mark.jump-hit').length, 0)
})

test('re-running enhance keeps one image wrapper and the note-relative source', async () => {
  const source = '![shot](pic.png)'
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(source)
  const options = {
    source,
    rootId: ROOT,
    rawUrl: (path: string) => `asset://${path}`,
    onSourceChange: () => {},
  }
  await enhance(root, relPath('notes/current.md'), options)
  await enhance(root, relPath('notes/current.md'), options)
  assert.equal(root.querySelectorAll('.img-resize').length, 1)
  assert.equal(root.querySelectorAll('.img-handle').length, 1)
  const img = root.querySelector('img') as HTMLImageElement
  assert.equal(img.dataset.rawSrc, 'pic.png')
  assert.equal(img.getAttribute('src'), 'asset://notes/pic.png')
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

test('diagram zoom helpers clamp their steps and wheel deltas', () => {
  assert.equal(stepDiagramZoom(1, 1), 1.25)
  assert.equal(stepDiagramZoom(1, -1), 0.75)
  assert.equal(stepDiagramZoom(0.25, -1), 0.25)
  assert.equal(stepDiagramZoom(4, 1), 4)
  assert.equal(wheelDiagramZoom(1, 0), 1)
  assert.ok(wheelDiagramZoom(1, -100) > 1)
  assert.ok(wheelDiagramZoom(1, 100) < 1)
  assert.equal(wheelDiagramZoom(1, -100000), 4)
  assert.equal(wheelDiagramZoom(1, 100000), 0.25)
  assert.equal(wheelDiagramZoom(1, -6, 1), 1.21)
})

test('diagram zoom anchors at the cursor', () => {
  assert.equal(diagramAnchorFraction(400, 0, 764, 18, 400, true), 0.5)
  assert.equal(diagramAnchorFraction(0, 0, 764, 18, 400, true), 0)
  assert.equal(diagramAnchorFraction(800, 0, 764, 18, 400, true), 1)
  assert.equal(diagramAnchorFraction(100, 0, 300, 18, 400, false), (100 - 18) / 400)
  assert.equal(diagramZoomScroll(400, 764, 18, 900, 0.5, true), 68)
  assert.equal(diagramZoomScroll(300, 764, 18, 900, 0.25, true), -57)
  assert.equal(diagramZoomScroll(100, 300, 18, 400, 0.2, false), -2)
})

test('the mouse wheel keeps the point under the cursor while zooming', () => {
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML = '<svg width="400" viewBox="0 0 400 200"><rect width="400" height="200"></rect></svg>'
  host.style.padding = '18px'
  stubWidth(host, 500)
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 500 })
  Object.defineProperty(host, 'clientHeight', { configurable: true, value: 500 })
  Object.defineProperty(host, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width: 500, height: 500 }),
  })
  attachMermaidZoom(host)
  const block = host.parentElement as HTMLElement
  document.body.appendChild(block)

  const svg = host.querySelector('svg') as SVGSVGElement
  Object.defineProperty(svg, 'getBoundingClientRect', {
    configurable: true,
    value: () => {
      const width = parseFloat(svg.style.width) || 400
      return { left: 0, top: 0, width, height: width / 2 }
    },
  })

  host.dispatchEvent(
    new window.WheelEvent('wheel', {
      deltaY: -100,
      clientX: 300,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    }),
  )
  assert.equal(svg.style.width, '488px')
  assert.ok(Math.abs(host.scrollLeft - 23) < 0.01, `scrollLeft ${host.scrollLeft}`)
  assert.ok(Math.abs(host.scrollTop - 18.04) < 0.1, `scrollTop ${host.scrollTop}`)
  block.remove()
})

test('the mouse wheel zooms a mermaid diagram in and out', () => {
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML = '<svg width="400" viewBox="0 0 400 200"><rect width="400" height="200"></rect></svg>'
  attachMermaidZoom(host)

  const svg = host.querySelector('svg') as SVGSVGElement
  const value = host.parentElement?.querySelector('.mermaid-zoom-value')

  const wheel = (deltaY: number, ctrlKey = false) => {
    const event = new window.WheelEvent('wheel', { deltaY, ctrlKey, bubbles: true, cancelable: true })
    host.dispatchEvent(event)
    return event
  }

  assert.equal(wheel(0).defaultPrevented, false)
  assert.equal(wheel(-100).defaultPrevented, true)
  assert.equal(svg.style.width, '488px')
  assert.equal(value?.textContent, '122%')
  wheel(100)
  assert.equal(svg.style.width, '400px')
  assert.equal(value?.textContent, '100%')

  for (let index = 0; index < 20; index++) wheel(100)
  assert.equal(value?.textContent, '25%')
  assert.equal(svg.style.width, '100px')
  for (let index = 0; index < 40; index++) wheel(-100)
  assert.equal(value?.textContent, '400%')
  assert.equal(svg.style.width, '1600px')

  assert.equal(wheel(-100, true).defaultPrevented, false)
})

test('a mermaid diagram maximizes over the main area and restores', () => {
  const main = document.createElement('div')
  main.className = 'main'
  document.body.appendChild(main)
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML = '<svg width="400" viewBox="0 0 400 200"><rect width="400" height="200"></rect></svg>'
  document.body.appendChild(host)

  attachMermaidZoom(host)
  const block = host.parentElement as HTMLElement
  const toggle = block.querySelector<HTMLButtonElement>('[aria-label="Maximize diagram"]')
  assert.ok(toggle)

  toggle.click()
  const overlay = document.querySelector<HTMLElement>('.diagram-max')
  assert.ok(overlay)
  assert.equal(overlay.parentElement, main)
  assert.equal(overlay.contains(host), true)
  assert.equal(block.parentElement, overlay)
  assert.equal(document.querySelector('.markdown .mermaid'), null)
  assert.equal(toggle.getAttribute('aria-label'), 'Minimize diagram')
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')
  assert.equal(overlay.querySelector('[aria-pressed="true"]'), toggle)

  const svg = host.querySelector('svg') as SVGSVGElement
  assert.equal(stepMaximizedDiagramZoom(1), true)
  assert.equal(svg.style.width, '500px')
  assert.equal(overlay.querySelector('.mermaid-zoom-value')?.textContent, '125%')
  assert.equal(wheelMaximizedDiagramZoom(-100), true)
  assert.equal(svg.style.width, '612px')
  assert.equal(overlay.querySelector('.mermaid-zoom-value')?.textContent, '153%')
  assert.equal(resetMaximizedDiagramZoom(), true)
  assert.equal(svg.style.width, '400px')
  assert.equal(overlay.querySelector('.mermaid-zoom-value')?.textContent, '100%')
  assert.equal(wheelMaximizedDiagramZoom(0), false)

  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.equal(document.querySelector('.diagram-max'), null)
  assert.equal(block.parentElement, document.body)
  assert.equal(host.parentElement, block)
  assert.equal(toggle.getAttribute('aria-label'), 'Maximize diagram')
  assert.equal(toggle.getAttribute('aria-pressed'), 'false')
  assert.equal(stepMaximizedDiagramZoom(1), false)
  assert.equal(resetMaximizedDiagramZoom(), false)
  assert.equal(wheelMaximizedDiagramZoom(-100), false)

  toggle.click()
  const minimize = document.querySelector<HTMLButtonElement>('[aria-label="Minimize diagram"]')
  assert.ok(minimize)
  minimize.click()
  assert.equal(document.querySelector('.diagram-max'), null)
  assert.equal(host.parentElement, block)

  block.remove()
  main.remove()
})

test('a mermaid error block gets no zoom controls', () => {
  const host = document.createElement('div')
  host.className = 'mermaid mermaid-error'
  host.textContent = 'Mermaid error: bad diagram'
  attachMermaidZoom(host)
  assert.equal(host.parentElement, null)
  assert.equal(host.querySelector('.mermaid-zoom'), null)
})

test('a diagram drag leaves labels and links selectable', () => {
  const host = document.createElement('div')
  host.innerHTML =
    '<svg><a href="#"><rect></rect></a><text>label</text><tspan>span</tspan><foreignObject></foreignObject><rect id="free"></rect></svg>'
  assert.equal(canStartDiagramPan(host.querySelector('text')), false)
  assert.equal(canStartDiagramPan(host.querySelector('tspan')), false)
  assert.equal(canStartDiagramPan(host.querySelector('foreignObject')), false)
  assert.equal(canStartDiagramPan(host.querySelector('a')), false)
  assert.equal(canStartDiagramPan(host.querySelector('a rect')), false)
  assert.equal(canStartDiagramPan(host.querySelector('#free')), true)
  assert.equal(canStartDiagramPan(host), true)
  assert.equal(canStartDiagramPan(null), true)
})

test('a diagram drag scrolls against the pointer movement', () => {
  assert.equal(diagramPanScroll(100, 50, 80), 70)
  assert.equal(diagramPanScroll(0, 10, 40), -30)
})

test('a zoomed mermaid diagram pans by dragging but keeps text selection', () => {
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML =
    '<svg width="600" height="400"><rect width="600" height="400"></rect><text>label</text></svg>'
  Object.defineProperty(host, 'scrollWidth', { configurable: true, value: 800 })
  Object.defineProperty(host, 'scrollHeight', { configurable: true, value: 600 })
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 400 })
  Object.defineProperty(host, 'clientHeight', { configurable: true, value: 300 })
  host.scrollLeft = 100
  host.scrollTop = 60
  document.body.appendChild(host)
  attachDiagramPan(host)

  const pointer = (type: string, target: Element, x: number, y: number) => {
    const event = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    Object.defineProperty(event, 'pointerType', { value: 'mouse' })
    target.dispatchEvent(event)
  }

  const label = host.querySelector('text')!
  pointer('pointerdown', label, 200, 150)
  pointer('pointermove', label, 120, 100)
  pointer('pointerup', label, 120, 100)
  assert.equal(host.scrollLeft, 100)
  assert.equal(host.scrollTop, 60)

  const shape = host.querySelector('rect')!
  pointer('pointerdown', shape, 300, 200)
  pointer('pointermove', shape, 260, 170)
  assert.equal(host.scrollLeft, 140)
  assert.equal(host.scrollTop, 90)
  assert.equal(host.classList.contains('dragging'), true)
  pointer('pointerup', shape, 260, 170)
  assert.equal(host.classList.contains('dragging'), false)

  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true })
  shape.dispatchEvent(click)
  assert.equal(click.defaultPrevented, true)
  const next = new window.MouseEvent('click', { bubbles: true, cancelable: true })
  shape.dispatchEvent(next)
  assert.equal(next.defaultPrevented, false)
  host.remove()
})

test('a diagram that fits still pans from its background', () => {
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML = '<svg width="200" height="100"></svg>'
  document.body.appendChild(host)
  attachDiagramPan(host)

  const pointer = (type: string, x: number, y: number) => {
    const event = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    Object.defineProperty(event, 'pointerType', { value: 'mouse' })
    host.dispatchEvent(event)
  }
  pointer('pointerdown', 100, 100)
  pointer('pointermove', 50, 50)
  assert.equal(host.classList.contains('dragging'), true)
  pointer('pointerup', 50, 50)
  assert.equal(host.classList.contains('dragging'), false)
  host.remove()
})

test('a mermaid diagram starts at its native size instead of the fitted width', () => {
  const host = document.createElement('div')
  host.className = 'mermaid'
  host.innerHTML =
    '<svg width="100%" viewBox="0 0 800 400"><rect width="800" height="400"></rect></svg>'
  const svg = host.querySelector('svg') as SVGSVGElement
  Object.defineProperty(svg, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ width: 320, height: 160 }),
  })
  attachMermaidZoom(host)
  assert.equal(svg.style.width, '800px')
  assert.equal(host.parentElement?.querySelector('.mermaid-zoom-value')?.textContent, '100%')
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
