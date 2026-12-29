import type { RelPath } from '../../shared/types'
import { relPath, resolveRelative } from './paths'

export const HTML_SCROLL_EVENT = 'mdlite-html-scroll'

export type HtmlLinkTarget =
  | { kind: 'internal'; path: RelPath }
  | { kind: 'external'; url: string }

/** Decides where a clicked HTML anchor goes: a file in the root, or the OS browser. */
export function htmlLinkTarget(fromFile: RelPath, href: string): HtmlLinkTarget | null {
  const value = href.trim()
  if (!value || value.startsWith('#')) return null
  const resolved = resolveRelative(fromFile, value)
  if (resolved) {
    const path = resolved.split(/[?#]/)[0] ?? ''
    return path ? { kind: 'internal', path: relPath(path) } : null
  }
  if (/^https?:\/\//i.test(value)) return { kind: 'external', url: value }
  return null
}

const SCROLL_SCRIPT = `<script data-mdlite-scroll>/* mdlite-zoom */(function () {
  var behavior = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  var zoom = 1
  function applyZoom(next) {
    zoom = Math.min(3, Math.max(0.5, Math.round(next * 100) / 100))
    document.documentElement.style.zoom = String(zoom)
  }
  function maxScroll() {
    var root = document.documentElement
    var body = document.body
    var height = Math.max(root ? root.scrollHeight : 0, body ? body.scrollHeight : 0)
    return Math.max(0, height - window.innerHeight)
  }
  function ratio() {
    var max = maxScroll()
    return max > 0 ? window.scrollY / max : 0
  }
  window.addEventListener('scroll', function () {
    window.parent.postMessage({ source: 'mdlite-html', type: 'scroll', ratio: ratio(), top: window.scrollY }, '*')
  }, { passive: true })
  window.addEventListener('wheel', function (event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return
    event.preventDefault()
    var unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1
    applyZoom(zoom * Math.exp(-event.deltaY * unit * 0.002))
  }, { passive: false })
  window.addEventListener('keydown', function (event) {
    if (event.key === 'Control' || event.key === 'Shift' || event.key === 'Alt' || event.key === 'Meta') return
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing) {
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        event.stopPropagation()
        applyZoom(zoom + 0.1)
        return
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        event.stopPropagation()
        applyZoom(zoom - 0.1)
        return
      }
      if (event.key === '0') {
        event.preventDefault()
        event.stopPropagation()
        applyZoom(1)
        return
      }
    }
    var target = event.target
    var typing = !!(target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]'))
    window.parent.postMessage({
      source: 'mdlite-html',
      type: 'key',
      key: event.key,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      repeat: event.repeat,
      isComposing: event.isComposing,
      typing: typing
    }, '*')
  }, true)
  document.addEventListener('click', function (event) {
    var node = event.target
    var anchor = node && node.closest ? node.closest('a[href]') : null
    if (!anchor) return
    var href = anchor.getAttribute('href')
    if (!href || href.trim().charAt(0) === '#') return
    event.preventDefault()
    window.parent.postMessage({ source: 'mdlite-html', type: 'link', href: href }, '*')
  }, true)
  var findMarks = []
  var findActive = -1
  function ensureFindStyle() {
    if (document.querySelector('style[data-mdlite-find]')) return
    var style = document.createElement('style')
    style.setAttribute('data-mdlite-find', '')
    style.textContent = 'span[data-mdlite-find]{background-color:#fde68a !important;color:inherit !important;border-radius:2px}span[data-mdlite-find].mdlite-find-active{background-color:#f59e0b !important}'
    ;(document.head || document.documentElement).appendChild(style)
  }
  function clearFindMarks() {
    var marks = document.querySelectorAll('span[data-mdlite-find]')
    var parents = []
    for (var index = 0; index < marks.length; index += 1) {
      var mark = marks[index]
      var parent = mark.parentNode
      if (!parent) continue
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark)
      parent.removeChild(mark)
      if (parents.indexOf(parent) === -1) parents.push(parent)
    }
    for (var position = 0; position < parents.length; position += 1) {
      if (parents[position].normalize) parents[position].normalize()
    }
    findMarks = []
    findActive = -1
  }
  function reportFind() {
    window.parent.postMessage({
      source: 'mdlite-html',
      type: 'find-result',
      total: findMarks.length,
      index: findActive < 0 ? 0 : findActive
    }, '*')
  }
  function activateFind(index) {
    if (!findMarks.length) {
      findActive = -1
      reportFind()
      return
    }
    findActive = ((index % findMarks.length) + findMarks.length) % findMarks.length
    for (var position = 0; position < findMarks.length; position += 1) {
      if (position === findActive) findMarks[position].classList.add('mdlite-find-active')
      else findMarks[position].classList.remove('mdlite-find-active')
    }
    var mark = findMarks[findActive]
    var rect = mark.getBoundingClientRect ? mark.getBoundingClientRect() : null
    if (rect) window.scrollBy({ top: rect.top - window.innerHeight * 0.35, left: 0, behavior: 'auto' })
    reportFind()
  }
  function runFind(query, caseSensitive) {
    query = String(query || '').trim()
    clearFindMarks()
    if (!query) {
      reportFind()
      return
    }
    ensureFindStyle()
    var needle = caseSensitive ? query : query.toLowerCase()
    var root = document.body || document.documentElement
    if (!root) {
      reportFind()
      return
    }
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    var nodes = []
    while (walker.nextNode()) {
      var node = walker.currentNode
      var parent = node.parentElement
      if (parent && parent.closest('script, style, noscript, template')) continue
      var haystack = caseSensitive ? node.nodeValue : (node.nodeValue || '').toLowerCase()
      if (haystack && haystack.indexOf(needle) !== -1) nodes.push(node)
    }
    for (var index = 0; index < nodes.length && findMarks.length < 500; index += 1) {
      var text = nodes[index]
      var value = text.nodeValue || ''
      var lower = caseSensitive ? value : value.toLowerCase()
      var fragment = document.createDocumentFragment()
      var cursor = 0
      var at = lower.indexOf(needle)
      while (at !== -1 && findMarks.length < 500) {
        if (at > cursor) fragment.appendChild(document.createTextNode(value.slice(cursor, at)))
        var mark = document.createElement('span')
        mark.setAttribute('data-mdlite-find', '')
        mark.textContent = value.slice(at, at + needle.length)
        fragment.appendChild(mark)
        findMarks.push(mark)
        cursor = at + needle.length
        at = lower.indexOf(needle, cursor)
      }
      if (cursor < value.length) fragment.appendChild(document.createTextNode(value.slice(cursor)))
      if (text.parentNode) text.parentNode.replaceChild(fragment, text)
    }
    if (findMarks.length) activateFind(0)
    else reportFind()
  }
  window.addEventListener('message', function (event) {
    var data = event.data
    if (!data || data.source !== 'mdlite') return
    if (data.type === 'by') {
      window.scrollBy({ top: Number(data.top) || 0, left: 0, behavior: behavior })
    } else if (data.type === 'top') {
      window.scrollTo({ top: 0, left: 0, behavior: behavior })
    } else if (data.type === 'bottom') {
      window.scrollTo({ top: maxScroll(), left: 0, behavior: behavior })
    } else if (data.type === 'restore') {
      window.scrollTo({ top: maxScroll() * (Number(data.ratio) || 0), left: 0, behavior: 'auto' })
    } else if (data.type === 'find') {
      runFind(data.query, !!data.caseSensitive)
    } else if (data.type === 'find-step') {
      if (findMarks.length) activateFind(findActive + (Number(data.direction) < 0 ? -1 : 1))
      else reportFind()
    } else if (data.type === 'find-clear') {
      clearFindMarks()
    } else if (data.type === 'find-state') {
      window.parent.postMessage({
        source: 'mdlite-html',
        type: 'find-state',
        total: findMarks.length,
        index: findActive < 0 ? 0 : findActive
      }, '*')
    }
  })
})()</script>`

/** The directory URL a relative asset in the page resolves against. */
export function htmlBaseUrl(documentUrl: string): string {
  const cut = documentUrl.lastIndexOf('/')
  return cut >= 0 ? documentUrl.slice(0, cut + 1) : documentUrl
}

export interface HtmlKeyMessage {
  key?: unknown
  ctrlKey?: unknown
  shiftKey?: unknown
  altKey?: unknown
  metaKey?: unknown
  repeat?: unknown
  isComposing?: unknown
  typing?: unknown
}

/** Plain keys belong to the page while the page has a text field focused. */
export function shouldForwardKey(data: HtmlKeyMessage): boolean {
  if (!data.typing) return true
  return Boolean(data.ctrlKey || data.metaKey || data.altKey)
}

export function keyEventInit(data: HtmlKeyMessage): KeyboardEventInit {
  return {
    key: typeof data.key === 'string' ? data.key : '',
    ctrlKey: Boolean(data.ctrlKey),
    shiftKey: Boolean(data.shiftKey),
    altKey: Boolean(data.altKey),
    metaKey: Boolean(data.metaKey),
    repeat: Boolean(data.repeat),
    isComposing: Boolean(data.isComposing),
    bubbles: true,
    cancelable: true,
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** The reading font the preview starts from. */
export interface HtmlFont {
  /** A resolved CSS font-family value. */
  family: string
  /** A CSS length such as "15.5px"; an empty string leaves the page default. */
  size: string
}

const FONT_SIZE = /^\d+(?:\.\d+)?px$/

/**
 * The preview's default font. It sits before the page's own styles, so a page
 * that declares its own font keeps it, and a plain page follows the reading
 * settings.
 */
export function htmlFontStyle(font: HtmlFont | undefined): string {
  if (!font) return ''
  const family = font.family.trim()
  const size = font.size.trim()
  const rules = [
    family && !family.includes('<') ? `font-family:${family};` : '',
    FONT_SIZE.test(size) ? `font-size:${size};` : '',
  ].join('')
  return rules ? `<style data-mdlite-font>html,body{${rules}}</style>` : ''
}

/**
 * Builds the srcdoc for the HTML preview. The base keeps relative assets
 * working when the document is no longer loaded from its asset URL, and the
 * injected script forwards scroll commands in and key events out.
 */
export function htmlDocument(content: string, baseUrl: string, font?: HtmlFont): string {
  const head = `<base href="${escapeAttribute(baseUrl)}">${htmlFontStyle(font)}`
  const doctype = content.match(/^\s*<!doctype[^>]*>/i)
  const withBase = doctype
    ? content.slice(0, doctype[0].length) + head + content.slice(doctype[0].length)
    : head + content

  const lower = withBase.toLowerCase()
  const bodyEnd = lower.lastIndexOf('</body>')
  if (bodyEnd >= 0) return withBase.slice(0, bodyEnd) + SCROLL_SCRIPT + withBase.slice(bodyEnd)

  const htmlEnd = lower.lastIndexOf('</html>')
  if (htmlEnd >= 0) return withBase.slice(0, htmlEnd) + SCROLL_SCRIPT + withBase.slice(htmlEnd)

  return withBase + SCROLL_SCRIPT
}
