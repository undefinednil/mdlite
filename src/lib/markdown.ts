import { t } from './i18n'
import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'
import type { Env } from 'markdown-it'
import type { Highlighter } from 'shiki'
import type { RelPath } from '../../shared/types'
import { resolveRelative } from './paths'
import { pruneTableWidths, readTableWidths, writeTableWidths } from './tableStore'
import { normalizeWidths, resizeColumns } from './tableWidths'

const md = new MarkdownIt({ html: true, linkify: true, breaks: true, typographer: false })

const TASK_MARKER = /^\[([ xX])\](?:[ \t]+|$)/
const TASK_MARKER_AT = /^\[[ xX]\]$/

/** Start offset of every line in `source`. */
function lineStarts(source: string): number[] {
  const starts = [0]
  for (let index = 0; index < source.length; index++) {
    if (source.charCodeAt(index) === 10) starts.push(index + 1)
  }
  return starts
}

/**
 * Where a task marker sits in the source. The item's first paragraph starts on
 * `map[0]`, and the marker is the first `[ ]` or `[x]` on that line, because the
 * bullet and any quote prefix cannot hold one.
 */
function markerOffset(
  source: string,
  starts: number[],
  line: number | undefined,
  mark: string,
): number {
  if (line === undefined || line < 0 || line >= starts.length) return -1
  const from = starts[line]!
  const to = starts[line + 1] ?? source.length
  const found = source.slice(from, to).indexOf(`[${mark}]`)
  return found === -1 ? -1 : from + found
}

/**
 * GFM task lists. markdown-it has no rule for them, so a leading `[ ]`, `[x]` or
 * `[X]` reaches the note as plain text. Each box carries its place among the
 * note's task markers, and the source offset of every marker lands in
 * `env.taskOffsets`, so a click can write the marker back.
 */
md.core.ruler.after('inline', 'task-list', (state) => {
  const tokens = state.tokens
  const starts = lineStarts(state.src)
  const offsets: number[] = []
  state.env.taskOffsets = offsets
  for (let token = 2; token < tokens.length; token++) {
    const inline = tokens[token]!
    const item = tokens[token - 2]!
    if (inline.type !== 'inline' || item.type !== 'list_item_open') continue
    const lead = inline.children?.[0]
    if (!lead || lead.type !== 'text') continue
    const marker = TASK_MARKER.exec(lead.content)
    if (!marker) continue
    lead.content = lead.content.slice(marker[0].length)
    const box = new state.Token('html_inline', '', 0)
    const checked = marker[1] === ' ' ? '' : ' checked'
    box.content = `<input type="checkbox" disabled data-task-index="${offsets.length}"${checked}>`
    inline.children!.unshift(box)
    item.attrJoin('class', 'task-list-item')
    offsets.push(markerOffset(state.src, starts, inline.map?.[0], marker[1]!))
  }
})

const LANGS = [
  'ts', 'tsx', 'js', 'jsx', 'json', 'jsonc', 'bash', 'sh', 'shell', 'go', 'php', 'yaml',
  'sql', 'md', 'markdown', 'python', 'html', 'css', 'scss', 'diff', 'kotlin', 'swift',
  'dockerfile', 'toml', 'ini', 'xml', 'graphql', 'protobuf', 'csharp', 'java', 'ruby',
  'rust', 'svelte', 'vue', 'hcl',
]

let highlighterPromise: Promise<Highlighter> | null = null

function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then(({ createHighlighter }) =>
      createHighlighter({ themes: ['github-light'], langs: LANGS }),
    )
  }
  return highlighterPromise
}

let mermaidPromise: Promise<any> | null = null
let mermaidReady = false

async function getMermaid() {
  if (!mermaidPromise) mermaidPromise = import('mermaid').then((module) => module.default)
  const mermaid = await mermaidPromise
  if (!mermaidReady) {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'default',
      securityLevel: 'strict',
      fontFamily: 'inherit',
      themeVariables: { background: '#ffffff' },
    })
    mermaidReady = true
  }
  return mermaid
}

const WIDTH_PATTERN = /!\[([^\]]*)\]\(([^)\s]+)\)\{width=(\d+)\}/g

const SANITIZE_OPTIONS = {
  ADD_TAGS: ['video', 'audio', 'source', 'input'],
  ADD_ATTR: ['controls', 'width', 'height', 'checked', 'disabled', 'type', 'target', 'rel'],
}

export function renderMarkdown(source: string): string {
  const expanded = source.replace(
    WIDTH_PATTERN,
    (_match, alt: string, src: string, width: string) =>
      `<img src="${src}" alt="${alt.replace(/"/g, '&quot;')}" width="${width}" />`,
  )
  return DOMPurify.sanitize(md.render(expanded), SANITIZE_OPTIONS)
}

/**
 * Flip the Nth task marker of `source`, where N is the index the renderer put on
 * that box. The source is parsed again here, because the render parses the
 * expanded text and its offsets would not point into the note. A missing or
 * unreadable marker returns null and the caller leaves the note alone.
 */
export function toggleTaskInSource(source: string, index: number): string | null {
  if (!Number.isInteger(index) || index < 0) return null
  const env: Env = {}
  md.parse(source, env)
  const offsets = env.taskOffsets
  if (!Array.isArray(offsets)) return null
  const at = offsets[index]
  if (typeof at !== 'number' || at < 0) return null
  const marker = source.slice(at, at + 3)
  if (!TASK_MARKER_AT.test(marker)) return null
  const next = marker === '[ ]' ? '[x]' : '[ ]'
  return source.slice(0, at) + next + source.slice(at + 3)
}

interface EnhanceOptions {
  source?: string
  query?: string | string[]
  rootId?: string
  isCancelled?: () => boolean
  onSourceChange?: (next: string) => void
  rawUrl?: (path: RelPath) => string
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i

function rewriteResources(
  root: HTMLElement,
  filePath: RelPath,
  rawUrl?: (path: RelPath) => string,
) {
  for (const img of Array.from(root.querySelectorAll('img'))) {
    const src = img.getAttribute('src')
    if (!src) continue
    // Keep the note-relative source across re-runs; only the resolved src may change.
    const raw = img.dataset.rawSrc ?? src
    img.dataset.rawSrc = raw
    const resolved = resolveRelative(filePath, raw)
    if (resolved) img.setAttribute('src', rawUrl ? rawUrl(resolved) : resolved)
  }

  for (const node of Array.from(root.querySelectorAll<HTMLElement>('video, audio, source'))) {
    const src = node.getAttribute('src')
    if (!src) continue
    const resolved = resolveRelative(filePath, src)
    if (resolved) node.setAttribute('src', rawUrl ? rawUrl(resolved) : resolved)
  }

  for (const img of Array.from(root.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? ''
    if (!VIDEO_EXT.test(src.split('?')[0] ?? '') && !VIDEO_EXT.test(src)) continue
    const video = document.createElement('video')
    video.setAttribute('src', src)
    video.setAttribute('controls', '')
    video.className = 'md-video'
    img.replaceWith(video)
  }

  for (const anchor of Array.from(root.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href')
    if (!href) continue
    const resolved = resolveRelative(filePath, href)
    if (!resolved) {
      if (/^https?:/i.test(href)) {
        anchor.dataset.mdUrl = href
        anchor.removeAttribute('target')
        anchor.removeAttribute('rel')
      }
      continue
    }
    const [target] = resolved.split('#')
    if (!target) continue
    anchor.dataset.mdPath = target
  }
}

async function highlightCode(root: HTMLElement, isCancelled: () => boolean) {
  const codes = Array.from(root.querySelectorAll('pre > code'))
  if (!codes.length) return

  let highlighter: Highlighter
  try {
    highlighter = await getHighlighter()
  } catch {
    return
  }

  for (const code of codes) {
    if (isCancelled()) return
    const langClass = Array.from(code.classList).find((c) => c.startsWith('language-'))
    const lang = langClass?.slice('language-'.length)
    if (!lang || lang === 'mermaid') continue
    if (!LANGS.includes(lang)) continue
    const pre = code.parentElement
    if (!pre) continue
    try {
      const html = highlighter.codeToHtml(code.textContent ?? '', { lang, theme: 'github-light' })
      const wrapper = document.createElement('div')
      wrapper.innerHTML = html
      const replacement = wrapper.firstElementChild
      if (replacement) pre.replaceWith(replacement)
    } catch {
      continue
    }
  }
}

const MERMAID_ZOOM_STEP = 0.25
const MERMAID_ZOOM_MIN = 0.25
const MERMAID_ZOOM_MAX = 4
const DIAGRAM_PAN_THRESHOLD = 3
const DIAGRAM_PAN_SELECTABLE = new Set(['text', 'tspan', 'foreignobject', 'a'])

function clampDiagramZoom(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(MERMAID_ZOOM_MAX, Math.max(MERMAID_ZOOM_MIN, Math.round(value * 100) / 100))
}

export function stepDiagramZoom(zoom: number, direction: 1 | -1): number {
  return clampDiagramZoom(zoom + direction * MERMAID_ZOOM_STEP)
}

export function wheelDiagramZoom(zoom: number, deltaY: number, deltaMode = 0): number {
  if (!deltaY) return zoom
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 800 : deltaY
  return clampDiagramZoom(zoom * Math.exp(-pixels * 0.002))
}

export interface DiagramZoomPoint {
  x: number
  y: number
}

export function diagramAnchorFraction(
  cursor: number,
  scroll: number,
  viewport: number,
  padding: number,
  size: number,
  centered: boolean,
): number {
  if (!(size > 0)) return 0.5
  const offset = padding + (centered ? Math.max(0, (viewport - size) / 2) : 0)
  return Math.min(1, Math.max(0, (scroll + cursor - offset) / size))
}

export function diagramZoomScroll(
  cursor: number,
  viewport: number,
  padding: number,
  size: number,
  anchor: number,
  centered: boolean,
): number {
  const offset = padding + (centered ? Math.max(0, (viewport - size) / 2) : 0)
  return offset + anchor * size - cursor
}

export function canStartDiagramPan(target: Element | null): boolean {
  for (let node = target; node; node = node.parentElement) {
    if (DIAGRAM_PAN_SELECTABLE.has(node.localName.toLowerCase())) return false
  }
  return true
}

export function diagramPanScroll(start: number, origin: number, current: number): number {
  return start - (current - origin)
}

function diagramWidth(svg: SVGSVGElement, scale: number): number {
  const viewBox = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  if (viewBox.length === 4 && Number.isFinite(viewBox[2]) && viewBox[2]! > 0) {
    return Math.round(viewBox[2]!)
  }
  const attribute = Number(svg.getAttribute('width'))
  if (Number.isFinite(attribute) && attribute > 0) return Math.round(attribute)
  const measured = svg.getBoundingClientRect().width / scale
  return measured > 0 ? Math.round(measured) : 0
}

function zoomButton(icon: string, label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'icon-btn'
  button.title = label
  button.setAttribute('aria-label', label)
  const glyph = document.createElement('span')
  glyph.className = 'material-symbols-rounded'
  glyph.textContent = icon
  button.appendChild(glyph)
  button.addEventListener('click', onClick)
  return button
}

interface DiagramZoomControl {
  step: (direction: 1 | -1) => void
  reset: () => void
  wheel: (deltaY: number, deltaMode: number, point?: DiagramZoomPoint) => void
}

interface MaximizedDiagram {
  block: HTMLElement
  placeholder: Comment
  overlay: HTMLElement
  toggle: HTMLButtonElement
  glyph: HTMLElement
  zoom: DiagramZoomControl
  onKeyDown: (event: KeyboardEvent) => void
}

let maximized: MaximizedDiagram | null = null

function setMaximizeState(
  toggle: HTMLButtonElement,
  glyph: HTMLElement,
  isMaximized: boolean,
): void {
  const label = isMaximized ? t('Minimize diagram') : t('Maximize diagram')
  toggle.title = label
  toggle.setAttribute('aria-label', label)
  toggle.setAttribute('aria-pressed', String(isMaximized))
  glyph.textContent = isMaximized ? 'fullscreen_exit' : 'fullscreen'
}

/** Close a diagram that fills the main area and put it back in the note. */
export function closeMaximizedDiagram(): void {
  const current = maximized
  if (!current) return
  maximized = null
  document.removeEventListener('keydown', current.onKeyDown, true)
  current.overlay.remove()
  if (current.placeholder.parentNode) {
    current.placeholder.replaceWith(current.block)
    current.toggle.focus({ preventScroll: true })
  }
  setMaximizeState(current.toggle, current.glyph, false)
}

/** Step the zoom of the diagram that fills the main area; false when none is open. */
export function stepMaximizedDiagramZoom(direction: 1 | -1): boolean {
  if (!maximized) return false
  maximized.zoom.step(direction)
  return true
}

/** Reset the zoom of the diagram that fills the main area; false when none is open. */
export function resetMaximizedDiagramZoom(): boolean {
  if (!maximized) return false
  maximized.zoom.reset()
  return true
}

/** Zoom the maximized diagram by a wheel delta; false when none is open or nothing scrolls. */
export function wheelMaximizedDiagramZoom(
  deltaY: number,
  deltaMode = 0,
  point?: DiagramZoomPoint,
): boolean {
  if (!maximized || !deltaY) return false
  maximized.zoom.wheel(deltaY, deltaMode, point)
  return true
}

function maximizeDiagram(
  block: HTMLElement,
  toggle: HTMLButtonElement,
  glyph: HTMLElement,
  zoom: DiagramZoomControl,
): void {
  const main = document.querySelector<HTMLElement>('.main')
  if (!main) return
  closeMaximizedDiagram()
  const overlay = document.createElement('div')
  overlay.className = 'diagram-max'
  overlay.tabIndex = -1
  overlay.setAttribute('role', 'region')
  overlay.setAttribute('aria-label', t('Maximized diagram'))
  const placeholder = document.createComment('mermaid-max')
  block.replaceWith(placeholder)
  overlay.appendChild(block)
  main.appendChild(overlay)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing) return
    // A dialog closes first; the pen closes before the diagram.
    if (document.querySelector('.overlay, .pen-layer.active')) return
    event.preventDefault()
    event.stopPropagation()
    closeMaximizedDiagram()
  }
  document.addEventListener('keydown', onKeyDown, true)
  maximized = { block, placeholder, overlay, toggle, glyph, zoom, onKeyDown }
  setMaximizeState(toggle, glyph, true)
  overlay.focus()
}

interface DiagramZoomAnchor {
  scale: number
  cursorX: number
  cursorY: number
  screenX: number
  screenY: number
  viewportWidth: number
  viewportHeight: number
  paddingLeft: number
  paddingTop: number
  centerY: boolean
  anchorX: number
  anchorY: number
}

function captureDiagramZoom(
  host: HTMLElement,
  svg: SVGSVGElement,
  point?: DiagramZoomPoint,
): DiagramZoomAnchor | null {
  const scale = elementScale(host)
  const hostRect = host.getBoundingClientRect()
  const svgRect = svg.getBoundingClientRect()
  const width = svgRect.width / scale
  const height = svgRect.height / scale
  if (!(host.clientWidth > 0) || !(host.clientHeight > 0) || !(width > 0) || !(height > 0)) {
    return null
  }
  const style = window.getComputedStyle(host)
  const paddingLeft = parseFloat(style.paddingLeft) || 0
  const paddingRight = parseFloat(style.paddingRight) || 0
  const paddingTop = parseFloat(style.paddingTop) || 0
  const paddingBottom = parseFloat(style.paddingBottom) || 0
  const viewportWidth = Math.max(0, host.clientWidth - paddingLeft - paddingRight)
  const viewportHeight = Math.max(0, host.clientHeight - paddingTop - paddingBottom)
  const cursorX = point ? (point.x - hostRect.left) / scale - host.clientLeft : host.clientWidth / 2
  const cursorY = point ? (point.y - hostRect.top) / scale - host.clientTop : host.clientHeight / 2
  const screenX = point ? point.x : hostRect.left + (host.clientLeft + cursorX) * scale
  const screenY = point ? point.y : hostRect.top + (host.clientTop + cursorY) * scale
  const centerY = style.display === 'flex'
  return {
    scale,
    cursorX,
    cursorY,
    screenX,
    screenY,
    viewportWidth,
    viewportHeight,
    paddingLeft,
    paddingTop,
    centerY,
    anchorX: diagramAnchorFraction(cursorX, host.scrollLeft, viewportWidth, paddingLeft, width, true),
    anchorY: diagramAnchorFraction(cursorY, host.scrollTop, viewportHeight, paddingTop, height, centerY),
  }
}

function restoreDiagramZoom(host: HTMLElement, svg: SVGSVGElement, anchor: DiagramZoomAnchor): void {
  const rect = svg.getBoundingClientRect()
  const width = rect.width / anchor.scale
  const height = rect.height / anchor.scale
  if (!(width > 0) || !(height > 0)) return
  host.scrollLeft = diagramZoomScroll(
    anchor.cursorX,
    anchor.viewportWidth,
    anchor.paddingLeft,
    width,
    anchor.anchorX,
    true,
  )
  host.scrollTop = diagramZoomScroll(
    anchor.cursorY,
    anchor.viewportHeight,
    anchor.paddingTop,
    height,
    anchor.anchorY,
    anchor.centerY,
  )
  const settled = svg.getBoundingClientRect()
  const dx = settled.left + anchor.anchorX * settled.width - anchor.screenX
  const dy = settled.top + anchor.anchorY * settled.height - anchor.screenY
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
  const outer = host.closest<HTMLElement>('.main-body')
  if (!outer) return
  if (Math.abs(dx) >= 0.5) outer.scrollLeft += dx
  if (Math.abs(dy) >= 0.5) outer.scrollTop += dy
}

export function attachMermaidZoom(host: HTMLElement) {
  const svg = host.querySelector('svg')
  if (!svg) return
  const baseWidth = diagramWidth(svg, elementScale(host))
  if (!baseWidth) return

  const block = document.createElement('div')
  block.className = 'mermaid-block'
  host.replaceWith(block)
  block.appendChild(host)

  const controls = document.createElement('div')
  controls.className = 'mermaid-zoom'
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', t('Diagram controls'))

  const value = document.createElement('button')
  value.type = 'button'
  value.className = 'mermaid-zoom-value'
  value.title = t('Reset zoom to 100%')
  value.setAttribute('aria-label', t('Reset zoom to 100%'))

  let zoom = 1

  const apply = () => {
    value.textContent = `${Math.round(zoom * 100)}%`
    svg.style.width = `${Math.round(baseWidth * zoom)}px`
    svg.style.maxWidth = 'none'
  }

  const setZoom = (next: number, point?: DiagramZoomPoint) => {
    const target = clampDiagramZoom(next)
    if (target === zoom) return
    const anchor = captureDiagramZoom(host, svg, point)
    zoom = target
    apply()
    if (anchor) restoreDiagramZoom(host, svg, anchor)
  }

  const zoomControl: DiagramZoomControl = {
    step: (direction) => setZoom(stepDiagramZoom(zoom, direction)),
    reset: () => setZoom(1),
    wheel: (deltaY, deltaMode, point) => setZoom(wheelDiagramZoom(zoom, deltaY, deltaMode), point),
  }

  const onWheel = (event: WheelEvent) => {
    // Ctrl/Cmd + wheel stays with the main-area zoom in the note; a maximized
    // diagram handles it from App.tsx instead.
    if (event.ctrlKey || event.metaKey) return
    if (!event.deltaY) return
    event.preventDefault()
    event.stopPropagation()
    zoomControl.wheel(event.deltaY, event.deltaMode, { x: event.clientX, y: event.clientY })
  }
  block.addEventListener('wheel', onWheel, { passive: false })

  controls.append(
    zoomButton('remove', t('Zoom out'), () => zoomControl.step(-1)),
    value,
    zoomButton('add', t('Zoom in'), () => zoomControl.step(1)),
  )
  const toggle = zoomButton('fullscreen', t('Maximize diagram'), () => {
    if (maximized?.toggle === toggle) {
      closeMaximizedDiagram()
      return
    }
    const glyph = toggle.querySelector<HTMLElement>('.material-symbols-rounded')
    if (glyph) maximizeDiagram(block, toggle, glyph, zoomControl)
  })
  toggle.setAttribute('aria-pressed', 'false')
  controls.appendChild(toggle)
  value.addEventListener('click', () => zoomControl.reset())
  block.appendChild(controls)
  apply()
}

export function attachDiagramPan(host: HTMLElement) {
  let pointerId: number | null = null
  let startX = 0
  let startY = 0
  let startLeft = 0
  let startTop = 0
  let panning = false
  let suppressClick = false
  let selectionWasCollapsed = true

  const onPointerDown = (event: PointerEvent) => {
    suppressClick = false
    if (event.button !== 0 || event.pointerType !== 'mouse') return
    const target = event.target instanceof Element ? event.target : null
    if (!canStartDiagramPan(target)) return
    pointerId = event.pointerId
    startX = event.clientX
    startY = event.clientY
    startLeft = host.scrollLeft
    startTop = host.scrollTop
    panning = false
    selectionWasCollapsed = window.getSelection()?.isCollapsed ?? true
  }

  const onPointerMove = (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return
    if (!panning) {
      const selection = window.getSelection()
      if (selectionWasCollapsed && selection && !selection.isCollapsed) {
        pointerId = null
        return
      }
      const dx = event.clientX - startX
      const dy = event.clientY - startY
      if (Math.abs(dx) < DIAGRAM_PAN_THRESHOLD && Math.abs(dy) < DIAGRAM_PAN_THRESHOLD) return
      panning = true
      host.classList.add('dragging')
      window.getSelection()?.removeAllRanges()
      host.setPointerCapture?.(event.pointerId)
    }
    event.preventDefault()
    host.scrollLeft = diagramPanScroll(startLeft, startX, event.clientX)
    host.scrollTop = diagramPanScroll(startTop, startY, event.clientY)
  }

  const onPointerEnd = (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return
    if (panning) {
      panning = false
      suppressClick = true
      host.classList.remove('dragging')
      if (host.hasPointerCapture?.(event.pointerId)) host.releasePointerCapture(event.pointerId)
    }
    pointerId = null
  }

  const onClick = (event: MouseEvent) => {
    if (!suppressClick) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }

  host.addEventListener('pointerdown', onPointerDown)
  host.addEventListener('pointermove', onPointerMove)
  host.addEventListener('pointerup', onPointerEnd)
  host.addEventListener('pointercancel', onPointerEnd)
  host.addEventListener('click', onClick, true)
}

async function renderMermaid(root: HTMLElement, isCancelled: () => boolean) {
  const blocks = Array.from(root.querySelectorAll('pre > code.language-mermaid'))
  if (!blocks.length) return

  const mermaid = await getMermaid()
  // A cancelled pass must leave the source in place. Replacing it with a host
  // first would leave that host without a diagram, and the pass that replaces
  // this one would find no blocks to render.
  if (isCancelled()) return
  const targets: HTMLElement[] = []

  for (const code of blocks) {
    const pre = code.parentElement
    if (!pre) continue
    const host = document.createElement('div')
    host.className = 'mermaid'
    host.textContent = code.textContent ?? ''
    pre.replaceWith(host)
    targets.push(host)
  }

  for (const node of targets) {
    try {
      await mermaid.run({ nodes: [node] })
    } catch (error) {
      node.classList.add('mermaid-error')
      node.textContent = `Mermaid error: ${error instanceof Error ? error.message : String(error)}`
      continue
    }
    attachMermaidZoom(node)
    attachDiagramPan(node)
  }
}

function applyHighlight(root: HTMLElement, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return false

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    const value = node.nodeValue
    if (!value || !value.toLowerCase().includes(needle)) continue
    if (node.parentElement?.closest('mark, .mermaid, script, style')) continue
    nodes.push(node)
  }

  for (const node of nodes) {
    const value = node.nodeValue ?? ''
    const lower = value.toLowerCase()
    const fragment = document.createDocumentFragment()
    let cursor = 0
    let index = lower.indexOf(needle)
    while (index !== -1) {
      if (index > cursor) fragment.append(value.slice(cursor, index))
      const mark = document.createElement('mark')
      mark.className = 'jump-hit'
      mark.textContent = value.slice(index, index + needle.length)
      fragment.append(mark)
      cursor = index + needle.length
      index = lower.indexOf(needle, cursor)
    }
    if (cursor < value.length) fragment.append(value.slice(cursor))
    node.replaceWith(fragment)
  }

  const first = root.querySelector('mark.jump-hit')
  if (first) first.scrollIntoView({ block: 'center' })
  return nodes.length > 0
}

function highlightText(root: HTMLElement, queries: string | string[]) {
  const list = (Array.isArray(queries) ? queries : [queries]).filter(Boolean)
  for (const query of list) {
    if (applyHighlight(root, query)) return
  }
}

/** How long a content-search jump highlight stays before it is removed. */
export const JUMP_HIGHLIGHT_MS = 2000

/** Removes the transient jump highlights without touching note or find marks. */
export function clearJumpHighlights(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll<HTMLElement>('mark.jump-hit'))
  if (!marks.length) return
  for (const mark of marks) mark.replaceWith(document.createTextNode(mark.textContent ?? ''))
  root.normalize()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function withImageWidth(source: string, src: string, width: number): string {
  const pattern = new RegExp(`(!\\[[^\\]]*\\]\\()${escapeRegExp(src)}(\\))(\\{width=\\d+\\})?`, 'g')
  return source.replace(pattern, (_match, open: string, close: string) => `${open}${src}${close}{width=${width}}`)
}

function elementScale(element: HTMLElement): number {
  const layout = element.offsetWidth
  if (!layout) return 1
  const scale = element.getBoundingClientRect().width / layout
  return scale > 0 ? scale : 1
}

function attachImageResize(root: HTMLElement, source: string, onSourceChange?: (next: string) => void) {
  if (!onSourceChange) return

  for (const img of Array.from(root.querySelectorAll('img'))) {
    const original = img.dataset.rawSrc
    if (!original) continue
    if (img.closest('.img-resize')) continue

    const wrapper = document.createElement('span')
    wrapper.className = 'img-resize'
    img.replaceWith(wrapper)
    wrapper.appendChild(img)

    const handle = document.createElement('span')
    handle.className = 'img-handle'
    handle.title = t('Drag to resize')
    handle.tabIndex = 0
    handle.setAttribute('role', 'slider')
    handle.setAttribute('aria-label', t('Resize image'))
    wrapper.appendChild(handle)

    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      event.stopPropagation()
      const current = Math.round(img.offsetWidth)
      const step = event.key === 'ArrowRight' ? 10 : -10
      const width = Math.max(60, current + step * (event.shiftKey ? 5 : 1))
      img.style.width = `${width}px`
      img.style.maxWidth = 'none'
      onSourceChange(withImageWidth(source, original, width))
    })

    handle.addEventListener('mousedown', (event) => {
      event.preventDefault()
      const startX = event.clientX
      const startWidth = img.offsetWidth
      const scale = elementScale(img)

      const move = (moveEvent: MouseEvent) => {
        const width = Math.max(60, Math.round(startWidth + (moveEvent.clientX - startX) / scale))
        img.style.width = `${width}px`
        img.style.maxWidth = 'none'
      }

      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        const width = Math.round(img.offsetWidth)
        onSourceChange(withImageWidth(source, original, width))
      }

      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    })
  }
}

function attachTaskCheckboxes(
  root: HTMLElement,
  source: string,
  onSourceChange?: (next: string) => void,
) {
  if (!onSourceChange) return

  for (const box of Array.from(root.querySelectorAll<HTMLInputElement>('input[data-task-index]'))) {
    if (box.dataset.mdTaskBound) continue
    box.dataset.mdTaskBound = '1'
    box.disabled = false
    const label = box.closest('.task-list-item')?.textContent?.trim()
    if (label) box.setAttribute('aria-label', label)
    box.addEventListener('click', () => {
      const next = toggleTaskInSource(source, Number(box.dataset.taskIndex))
      if (next === null) {
        // The source no longer holds this marker, so put the box back.
        box.checked = !box.checked
        return
      }
      onSourceChange(next)
    })
  }
}

function attachTableResize(root: HTMLElement, rootId: string, filePath: RelPath) {
  const tables = Array.from(root.querySelectorAll('table'))
  const fileKey = `${rootId}:${filePath}`

  tables.forEach((table, index) => {
    if (table.dataset.mdTable === fileKey) return
    const headerRow = table.querySelector('tr')
    if (!headerRow || headerRow.children.length === 0) return

    const cells = Array.from(headerRow.children) as HTMLElement[]
    const count = cells.length

    // Measure the auto layout first, so the columns start at the share their
    // content needs instead of an even split. The share is a percentage, so it
    // also survives zooming and window changes.
    table.classList.remove('resizable-table')
    table.querySelectorAll('colgroup').forEach((group) => group.remove())
    table.querySelectorAll('.col-resize').forEach((node) => node.remove())
    const natural = cells.map((cell) => cell.offsetWidth)

    let stored: number[] | null = null
    try {
      stored = readTableWidths(localStorage, rootId, filePath, index, natural)
    } catch {
      // ignore unavailable storage
    }
    let widths = stored ?? normalizeWidths(natural)

    const colgroup = document.createElement('colgroup')
    const cols = widths.map((percent) => {
      const col = document.createElement('col')
      col.style.width = `${percent}%`
      colgroup.appendChild(col)
      return col
    })
    table.prepend(colgroup)
    table.classList.add('resizable-table')
    table.dataset.mdTable = fileKey

    const apply = () => {
      cols.forEach((col, columnIndex) => {
        col.style.width = `${widths[columnIndex]}%`
      })
    }
    const persist = () => {
      try {
        writeTableWidths(localStorage, rootId, filePath, index, widths)
      } catch {
        // ignore unavailable storage
      }
    }
    const tableWidth = () => table.offsetWidth || 1

    if (count < 2) return

    cells.forEach((cell, columnIndex) => {
      const handle = document.createElement('span')
      handle.className = 'col-resize'
      handle.tabIndex = 0
      handle.setAttribute('role', 'separator')
      handle.setAttribute('aria-label', t('Resize column'))
      cell.appendChild(handle)

      handle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        event.stopPropagation()
        const step = (10 / tableWidth()) * 100 * (event.shiftKey ? 5 : 1)
        widths = resizeColumns(widths, columnIndex, event.key === 'ArrowRight' ? step : -step)
        apply()
        persist()
      })

      handle.addEventListener('mousedown', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const startX = event.clientX
        const startWidths = widths.slice()
        const scale = elementScale(cell)

        const move = (moveEvent: MouseEvent) => {
          const delta = ((moveEvent.clientX - startX) / scale / tableWidth()) * 100
          widths = resizeColumns(startWidths, columnIndex, delta)
          apply()
        }

        const up = () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          persist()
        }

        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      })
    })
  })

  try {
    pruneTableWidths(localStorage, rootId, filePath, tables.length)
  } catch {
    // ignore unavailable storage
  }
}

export async function enhance(root: HTMLElement, filePath: RelPath, options: EnhanceOptions = {}) {
  const isCancelled = options.isCancelled ?? (() => false)

  rewriteResources(root, filePath, options.rawUrl)
  attachImageResize(root, options.source ?? '', options.onSourceChange)
  attachTaskCheckboxes(root, options.source ?? '', options.onSourceChange)
  attachTableResize(root, options.rootId ?? '', filePath)
  await highlightCode(root, isCancelled)
  if (isCancelled()) return
  await renderMermaid(root, isCancelled)
  if (isCancelled()) return
  if (options.query && !isCancelled()) highlightText(root, options.query)
}
