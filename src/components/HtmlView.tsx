import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { api, type RootApi } from '../api'
import { HTML_SCROLL_EVENT, htmlBaseUrl, htmlDocument, htmlLinkTarget, keyEventInit, shouldForwardKey, type HtmlKeyMessage } from '../lib/htmlDocument'
import { baseName } from '../lib/paths'
import type { RelPath } from '../../shared/types'

interface Props {
  path: RelPath
  rootApi: RootApi
  content: string
  changeTick: number
  fontFamily: string
  fontSize: string
  initialScrollRatio?: number
  findOpen: boolean
  findQuery: string
  findCaseSensitive: boolean
  onFindResult: (total: number, index: number) => void
  onNavigate: (path: RelPath) => void
}

export interface HtmlViewHandle {
  scrollBy: (delta: number) => void
  scrollToTop: () => void
  scrollToBottom: () => void
  scrollRatio: () => number
  scrollTop: () => number
  stepFind: (direction: 1 | -1) => void
  clearFind: () => void
}

// The sandbox deliberately omits allow-same-origin: the page gets an opaque
// origin, so it cannot read other files through the asset protocol or reach
// the app. Relative CSS and classic scripts still load through the base tag.
// The injected script forwards scroll commands from the app and key events back.
export const HtmlView = forwardRef<HtmlViewHandle, Props>(function HtmlView(
  {
    path,
    rootApi,
    content,
    changeTick,
    fontFamily,
    fontSize,
    initialScrollRatio = 0,
    findOpen,
    findQuery,
    findCaseSensitive,
    onFindResult,
    onNavigate,
  }: Props,
  ref,
) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const ratioRef = useRef(initialScrollRatio)
  const scrollTopRef = useRef(0)
  const [loaded, setLoaded] = useState(false)
  const url = rootApi.htmlUrl(path)
  const srcDoc = useMemo(
    () => htmlDocument(content, htmlBaseUrl(url), { family: fontFamily, size: fontSize }),
    [content, url, fontFamily, fontSize],
  )
  const onFindResultRef = useRef(onFindResult)
  onFindResultRef.current = onFindResult
  const onNavigateRef = useRef(onNavigate)
  onNavigateRef.current = onNavigate
  const pathRef = useRef(path)
  pathRef.current = path
  const findStateRef = useRef({ open: findOpen, query: findQuery, caseSensitive: findCaseSensitive })
  findStateRef.current = { open: findOpen, query: findQuery, caseSensitive: findCaseSensitive }

  const post = (message: Record<string, unknown>) => {
    frameRef.current?.contentWindow?.postMessage({ source: 'mdlite', ...message }, '*')
  }

  useEffect(() => {
    if (!findOpen) {
      post({ type: 'find-clear' })
      return
    }
    post({ type: 'find', query: findQuery, caseSensitive: findCaseSensitive })
  }, [findOpen, findQuery, findCaseSensitive])

  useImperativeHandle(ref, () => ({
    scrollBy: (delta) => post({ type: 'by', top: delta }),
    scrollToTop: () => post({ type: 'top' }),
    scrollToBottom: () => post({ type: 'bottom' }),
    scrollRatio: () => ratioRef.current,
    scrollTop: () => scrollTopRef.current,
    stepFind: (direction) => post({ type: 'find-step', direction }),
    clearFind: () => post({ type: 'find-clear' }),
  }), [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as
        | (HtmlKeyMessage & {
            source?: string
            type?: string
            ratio?: unknown
            top?: unknown
            total?: unknown
            index?: unknown
            href?: unknown
          })
        | null
      if (!data || data.source !== 'mdlite-html') return
      if (data.type === 'link') {
        if (typeof data.href !== 'string') return
        const target = htmlLinkTarget(pathRef.current, data.href)
        if (!target) return
        if (target.kind === 'internal') onNavigateRef.current(target.path)
        else void api.openUrl(target.url)
        return
      }
      if (data.type === 'find-result') {
        const total =
          typeof data.total === 'number' && Number.isFinite(data.total)
            ? Math.max(0, data.total)
            : 0
        const index =
          typeof data.index === 'number' && Number.isFinite(data.index)
            ? Math.max(0, data.index)
            : 0
        onFindResultRef.current(total, index)
        return
      }
      if (data.type === 'scroll') {
        if (typeof data.ratio === 'number' && Number.isFinite(data.ratio)) {
          ratioRef.current = data.ratio
          if (frameRef.current) frameRef.current.dataset.scrollRatio = data.ratio.toFixed(4)
        }
        if (typeof data.top === 'number' && Number.isFinite(data.top)) {
          scrollTopRef.current = data.top
        }
        window.dispatchEvent(new Event(HTML_SCROLL_EVENT))
        return
      }
      if (data.type !== 'key') return
      if (!shouldForwardKey(data)) return
      const init = keyEventInit(data)
      if (!init.key) return
      window.dispatchEvent(new KeyboardEvent('keydown', init))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <div className="html-view">
      <iframe
        ref={frameRef}
        key={`${path}:${changeTick}`}
        className={`html-frame ${loaded ? 'loaded' : ''}`}
        srcDoc={srcDoc}
        title={baseName(path)}
        sandbox="allow-scripts allow-forms allow-modals allow-popups"
        referrerPolicy="no-referrer"
        onLoad={() => {
          setLoaded(true)
          ratioRef.current = initialScrollRatio
          scrollTopRef.current = 0
          post({ type: 'restore', ratio: initialScrollRatio })
          const find = findStateRef.current
          if (find.open) {
            post({ type: 'find', query: find.query, caseSensitive: find.caseSensitive })
          }
        }}
      />
    </div>
  )
})
