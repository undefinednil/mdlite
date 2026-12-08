import { t } from '../lib/i18n'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  clampMainZoom,
  MAIN_ZOOM_MAX,
  MAIN_ZOOM_MIN,
  scrollForZoomAt,
  stepMainZoom,
  wheelMainZoom,
  zoomAnchorAt,
  type ZoomAnchor,
} from '../lib/mainZoom'
import {
  fitPageScale,
  fitPdfScale,
  pdfDisplaySize,
  pdfFitWidth,
  pdfRows,
  pdfRowStep,
  PDF_PAGE_GAP,
  PDF_PAGE_MARGIN,
} from '../lib/pdf'
import {
  PDF_THUMB_WIDTH,
  pdfThumbFrameHeight,
  pdfThumbRevealScroll,
  pdfThumbRowHeight,
  pdfThumbWindow,
} from '../lib/pdfThumbnails'
import { textOccurrenceRange } from '../lib/findInView'
import { findPdfMatches, type PdfTextMatch } from '../lib/pdfSearch'
import { scrollTopAtRatio } from '../lib/scroll'

GlobalWorkerOptions.workerSrc = workerUrl

const MAX_PDF_BYTES = 200 * 1024 * 1024
const assetBase = (): string => new URL('pdfjs/', document.baseURI).href

interface Props {
  url: string
  name: string
  initialScrollRatio?: number
  findOpen: boolean
  findQuery: string
  findCaseSensitive: boolean
  onFindResult: (total: number, index: number) => void
  thumbnails: boolean
}

export interface PdfViewHandle {
  stepFind: (direction: 1 | -1) => void
  clearFind: () => void
  stepPage: (direction: 1 | -1) => void
  zoomBy: (direction: 1 | -1) => void
  fit: () => void
}

interface PagePoints {
  width: number
  height: number
}

/** Where a point inside the pane must stay while the scale changes. */
interface ZoomSpot {
  anchor: ZoomAnchor
  offsetX: number
  offsetY: number
}

/** A wheel gesture drawn at the old scale and committed when it stops. */
interface ZoomPreview {
  baseScale: number
  zoom: number
}

interface PageProps {
  pdf: PDFDocumentProxy
  pageNumber: number
  scale: number
  placeholder: PagePoints
  onTextRendered?: (pageNumber: number) => void
}

function PdfPage({ pdf, pageNumber, scale, placeholder, onTextRendered }: PageProps) {
  const pageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const renderIdRef = useRef(0)
  const onTextRenderedRef = useRef(onTextRendered)
  onTextRenderedRef.current = onTextRendered
  const [visible, setVisible] = useState(false)
  const [points, setPoints] = useState<PagePoints | null>(null)
  const size = points ? pdfDisplaySize(points, scale) : placeholder

  useEffect(() => {
    const element = pageRef.current
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible(Boolean(entries[0]?.isIntersecting))
      },
      { rootMargin: '800px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (visible) return
    const canvas = canvasRef.current
    if (canvas) {
      canvas.width = 1
      canvas.height = 1
      canvas.style.width = `${size.width}px`
      canvas.style.height = `${size.height}px`
    }
    textRef.current?.replaceChildren()
  }, [visible, size.width, size.height])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.style.width = `${size.width}px`
    canvas.style.height = `${size.height}px`
  }, [size.width, size.height])

  useEffect(() => {
    if (!visible || !(scale > 0)) return
    const canvas = canvasRef.current
    const text = textRef.current
    if (!canvas || !text) return
    const id = ++renderIdRef.current
    let task: ReturnType<PDFPageProxy['render']> | null = null

    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber)
        if (id !== renderIdRef.current) return
        const unit = page.getViewport({ scale: 1 })
        const nextPoints = { width: unit.width, height: unit.height }
        setPoints((current) =>
          current && current.width === nextPoints.width && current.height === nextPoints.height
            ? current
            : nextPoints,
        )
        const css = page.getViewport({ scale })
        const ratio = Math.min(window.devicePixelRatio || 1, 3)
        const device = page.getViewport({ scale: scale * ratio })
        canvas.width = Math.max(1, Math.floor(device.width))
        canvas.height = Math.max(1, Math.floor(device.height))
        canvas.style.width = `${css.width}px`
        canvas.style.height = `${css.height}px`

        text.replaceChildren()
        text.style.setProperty('--total-scale-factor', String(scale))
        text.style.setProperty('--scale-round-x', '1px')
        text.style.setProperty('--scale-round-y', '1px')

        task = page.render({ canvas, viewport: device })
        await task.promise
        if (id !== renderIdRef.current) return

        const textLayer = new TextLayer({
          textContentSource: page.streamTextContent(),
          container: text,
          viewport: css,
        })
        await textLayer.render()
        if (id !== renderIdRef.current) {
          textLayer.cancel()
          text.replaceChildren()
          return
        }
        onTextRenderedRef.current?.(pageNumber)
      } catch {
        // A scale change cancels the previous render; the next one draws the page.
      }
    })()

    return () => {
      renderIdRef.current += 1
      task?.cancel()
    }
  }, [pdf, pageNumber, scale, visible])

  return (
    <div
      ref={pageRef}
      className="pdf-page"
      data-pdf-page={pageNumber}
      style={{ width: `${size.width}px`, height: `${size.height}px` }}
      role="group"
      aria-label={t('Page {number}', { number: pageNumber })}
    >
      <canvas ref={canvasRef} className="pdf-canvas" aria-hidden="true" />
      <div ref={textRef} className="pdf-text-layer" />
    </div>
  )
}

interface ThumbnailProps {
  pdf: PDFDocumentProxy
  pageNumber: number
  width: number
  height: number
}

/** One sidebar thumbnail, drawn only while its row is near the visible part. */
function PdfThumbnail({ pdf, pageNumber, width, height }: ThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    let task: ReturnType<PDFPageProxy['render']> | null = null
    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber)
        if (cancelled) return
        const unit = page.getViewport({ scale: 1 })
        const fit = Math.min(width / unit.width, height / unit.height)
        const css = page.getViewport({ scale: fit })
        const ratio = Math.min(window.devicePixelRatio || 1, 2)
        const device = page.getViewport({ scale: fit * ratio })
        const canvas = canvasRef.current
        if (!canvas) return
        canvas.width = Math.max(1, Math.floor(device.width))
        canvas.height = Math.max(1, Math.floor(device.height))
        canvas.style.width = `${css.width}px`
        canvas.style.height = `${css.height}px`
        task = page.render({ canvas, viewport: device })
        await task.promise
      } catch {
        // A cancelled thumbnail leaves its frame empty; the next window entry redraws it.
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, pageNumber, width, height])

  return <canvas ref={canvasRef} className="pdf-thumb-canvas" aria-hidden="true" />
}

const PdfView = forwardRef<PdfViewHandle, Props>(function PdfView(
  {
    url,
    name,
    initialScrollRatio = 0,
    findOpen,
    findQuery,
    findCaseSensitive,
    onFindResult,
    thumbnails,
  }: Props,
  ref,
) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [pageSize, setPageSize] = useState<PagePoints | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  const [activePage, setActivePage] = useState(1)
  const [railOpen, setRailOpen] = useState(thumbnails)
  const [twoPage, setTwoPage] = useState(false)
  const [coverPage, setCoverPage] = useState(false)
  const [reversePairs, setReversePairs] = useState(false)
  const [fitPage, setFitPage] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [thumbRange, setThumbRange] = useState({ start: 0, end: 0 })
  const [thumbHeight, setThumbHeight] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const stackRef = useRef<HTMLDivElement>(null)
  const thumbsRef = useRef<HTMLElement>(null)
  const zoomRef = useRef(zoom)
  const fitRef = useRef(0)
  const scaleRef = useRef(0)
  const fitPageRef = useRef(fitPage)
  const anchorRef = useRef<ZoomSpot | null>(null)
  const previewRef = useRef<ZoomPreview | null>(null)
  const previewAnchorRef = useRef<ZoomSpot | null>(null)
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const restoredRef = useRef(false)
  const findOpenRef = useRef(findOpen)
  const findQueryRef = useRef(findQuery)
  const findCaseSensitiveRef = useRef(findCaseSensitive)
  const onFindResultRef = useRef(onFindResult)
  const pdfRef = useRef<PDFDocumentProxy | null>(null)
  const textIndexRef = useRef<string[] | null>(null)
  const textIndexPromiseRef = useRef<Promise<string[]> | null>(null)
  const matchesRef = useRef<PdfTextMatch[]>([])
  const activeMatchRef = useRef(0)
  const searchTokenRef = useRef(0)
  const applyMatchRef = useRef<(match: PdfTextMatch) => void>(() => {})
  zoomRef.current = zoom
  findOpenRef.current = findOpen
  findQueryRef.current = findQuery
  findCaseSensitiveRef.current = findCaseSensitive
  onFindResultRef.current = onFindResult
  const frameHeight = pdfThumbFrameHeight(pageSize?.width ?? 0, pageSize?.height ?? 0)
  const rowHeight = pdfThumbRowHeight(frameHeight)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    let task: PDFDocumentLoadingTask | null = null
    pdfRef.current = null
    textIndexRef.current = null
    textIndexPromiseRef.current = null
    matchesRef.current = []
    activeMatchRef.current = 0
    setPdf(null)
    setPageCount(0)
    setPageSize(null)
    setError(null)
    setZoom(1)
    setActivePage(1)
    setThumbRange({ start: 0, end: 0 })
    restoredRef.current = false

    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error(t('Could not read this PDF ({status}).', { status: response.status }))
        const length = Number(response.headers.get('content-length') ?? '0')
        if (length > MAX_PDF_BYTES) {
          throw new Error(t('This PDF is larger than 200 MB and cannot be displayed.'))
        }
        const data = new Uint8Array(await response.arrayBuffer())
        if (data.byteLength > MAX_PDF_BYTES) {
          throw new Error(t('This PDF is larger than 200 MB and cannot be displayed.'))
        }
        if (cancelled) return
        const base = assetBase()
        const loadingTask = getDocument({
          data,
          cMapUrl: `${base}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${base}standard_fonts/`,
        })
        task = loadingTask
        const pdf = await loadingTask.promise
        if (cancelled) {
          void loadingTask.destroy()
          return
        }
        const first = await pdf.getPage(1)
        if (cancelled) return
        const viewport = first.getViewport({ scale: 1 })
        pdfRef.current = pdf
        setPdf(pdf)
        setPageCount(pdf.numPages)
        setPageSize({ width: viewport.width, height: viewport.height })
      } catch (reason) {
        if (cancelled) return
        if (reason instanceof Error && reason.name === 'PasswordException') {
          setError(t('This PDF is password protected.'))
        } else {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
      pdfRef.current = null
      void task?.destroy()
    }
  }, [url])

  useEffect(() => {
    return () => {
      containerRef.current?.querySelectorAll('.pdf-find-hit').forEach((node) => node.remove())
    }
  }, [])

  useLayoutEffect(() => {
    const element = pagesRef.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [pdf, pageSize, thumbnails])

  useLayoutEffect(() => {
    const body = containerRef.current?.closest<HTMLElement>('.main-body')
    if (!body) return
    const measure = () => setThumbHeight(body.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    return () => observer.disconnect()
  }, [])

  const scroller = (): HTMLElement | null =>
    containerRef.current?.closest<HTMLElement>('.main-body') ?? null

  const spotAt = (body: HTMLElement, offsetX: number, offsetY: number): ZoomSpot => ({
    anchor: zoomAnchorAt(
      body.scrollLeft,
      body.scrollTop,
      offsetX,
      offsetY,
      body.scrollWidth,
      body.scrollHeight,
    ),
    offsetX,
    offsetY,
  })

  const spotAtCenter = (body: HTMLElement): ZoomSpot =>
    spotAt(body, body.clientWidth / 2, body.clientHeight / 2)

  const clearPreviewStyles = () => {
    const stack = stackRef.current
    if (!stack) return
    stack.style.transform = ''
    stack.style.transformOrigin = ''
    stack.style.willChange = ''
  }

  const clearPreview = () => {
    if (wheelTimerRef.current) {
      clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = null
    }
    previewRef.current = null
    previewAnchorRef.current = null
    clearPreviewStyles()
  }

  const changeZoom = (next: number) => {
    clearPreview()
    const clamped = clampMainZoom(next)
    if (!fitPageRef.current && Math.abs(clamped - zoomRef.current) < 0.001) return
    fitPageRef.current = false
    setFitPage(false)
    const body = scroller()
    anchorRef.current = body ? spotAtCenter(body) : null
    setZoom(clamped)
  }

  const fitToViewport = () => {
    clearPreview()
    if (fitPageRef.current) return
    const body = scroller()
    anchorRef.current = body ? spotAtCenter(body) : null
    fitPageRef.current = true
    setFitPage(true)
  }

  /** Finish a wheel gesture: keep the new scale and drop the stretched bitmap. */
  const commitPreview = () => {
    wheelTimerRef.current = null
    const preview = previewRef.current
    const spot = previewAnchorRef.current
    previewRef.current = null
    previewAnchorRef.current = null
    if (!preview) {
      clearPreviewStyles()
      return
    }
    const clamped = clampMainZoom(preview.zoom)
    if (!fitPageRef.current && Math.abs(clamped - zoomRef.current) < 0.001) {
      clearPreviewStyles()
      return
    }
    anchorRef.current = spot
    zoomRef.current = clamped
    fitPageRef.current = false
    setFitPage(false)
    setZoom(clamped)
    // The layout effect below removes the transform in the same frame as the
    // newly rendered scale, so no frame shows the old scale without it.
  }
  const commitPreviewRef = useRef(commitPreview)
  commitPreviewRef.current = commitPreview

  useLayoutEffect(() => {
    if (!previewRef.current) clearPreviewStyles()
    const spot = anchorRef.current
    anchorRef.current = null
    if (!spot) return
    const body = scroller()
    if (!body) return
    const next = scrollForZoomAt(
      spot.anchor,
      spot.offsetX,
      spot.offsetY,
      body.scrollWidth,
      body.scrollHeight,
    )
    body.scrollLeft = next.left
    body.scrollTop = next.top
  }, [zoom, fitPage])

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      event.stopPropagation()
      const body = scroller()
      const stack = stackRef.current
      if (!body || !stack || !(scaleRef.current > 0)) return
      const bodyBox = body.getBoundingClientRect()
      let preview = previewRef.current
      if (!preview) {
        const stackBox = stack.getBoundingClientRect()
        preview = {
          baseScale: scaleRef.current,
          zoom: fitRef.current > 0 ? scaleRef.current / fitRef.current : zoomRef.current,
        }
        previewRef.current = preview
        previewAnchorRef.current = spotAt(
          body,
          event.clientX - bodyBox.left,
          event.clientY - bodyBox.top,
        )
        stack.style.transformOrigin = `${event.clientX - stackBox.left}px ${event.clientY - stackBox.top}px`
        stack.style.willChange = 'transform'
      }
      preview.zoom = wheelMainZoom(preview.zoom, event.deltaY, event.deltaMode)
      const factor =
        fitRef.current > 0
          ? (fitRef.current * preview.zoom) / preview.baseScale
          : preview.zoom
      stack.style.transform = `scale(${factor})`
      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = setTimeout(() => commitPreviewRef.current(), 150)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      element.removeEventListener('wheel', onWheel)
      if (wheelTimerRef.current) {
        clearTimeout(wheelTimerRef.current)
        wheelTimerRef.current = null
      }
      clearPreviewStyles()
    }
  }, [])

  useEffect(() => {
    if (!pdf) return
    const body = scroller()
    const container = containerRef.current
    if (!body || !container) return
    let frame = 0
    const update = () => {
      frame = 0
      const box = body.getBoundingClientRect()
      if (!(box.width > 0) || !(box.height > 0)) return
      const surface = pagesRef.current
      const x = surface
        ? surface.getBoundingClientRect().left + surface.clientWidth / 2
        : box.left + box.width / 2
      const hit = document.elementFromPoint(x, box.top + box.height * 0.35)
      const page = hit instanceof Element ? hit.closest<HTMLElement>('[data-pdf-page]') : null
      if (!page || !container.contains(page)) return
      const number = Number(page.dataset.pdfPage)
      if (number > 0) setActivePage(number)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    body.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => {
      body.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [pdf, pageSize])

  const scrollToPage = (pageNumber: number) => {
    const body = scroller()
    const page = containerRef.current?.querySelector<HTMLElement>(
      `[data-pdf-page="${pageNumber}"]`,
    )
    if (!body || !page) return
    const box = body.getBoundingClientRect()
    const top = page.getBoundingClientRect().top - box.top
    const max = Math.max(0, body.scrollHeight - body.clientHeight)
    body.scrollTop = Math.min(max, Math.max(0, body.scrollTop + top))
    setActivePage(pageNumber)
  }

  const updateThumbRange = (scrollTop: number, viewportHeight: number) => {
    const next = pdfThumbWindow(scrollTop, viewportHeight, rowHeight, pageCount)
    setThumbRange((current) =>
      current.start === next.start && current.end === next.end ? current : next,
    )
  }

  useEffect(() => {
    const aside = thumbsRef.current
    if (!aside) return
    updateThumbRange(aside.scrollTop, aside.clientHeight)
  }, [rowHeight, pageCount, thumbHeight, thumbnails])

  useEffect(() => {
    if (!thumbnails) return
    const aside = thumbsRef.current
    if (!aside) return
    const next = pdfThumbRevealScroll(
      aside.scrollTop,
      aside.clientHeight,
      rowHeight,
      activePage - 1,
    )
    if (next === null || Math.abs(aside.scrollTop - next) < 1) return
    aside.scrollTop = next
  }, [activePage, thumbnails, rowHeight, pageCount])

  useLayoutEffect(() => {
    if (!pageSize || restoredRef.current || initialScrollRatio <= 0) return
    restoredRef.current = true
    const body = scroller()
    if (!body) return
    requestAnimationFrame(() => {
      const max = body.scrollHeight - body.clientHeight
      if (max > 0) {
        body.scrollTop = scrollTopAtRatio(initialScrollRatio, body.scrollHeight, body.clientHeight)
      }
    })
  }, [pageSize, initialScrollRatio])

  const ensureTextIndex = async (document: PDFDocumentProxy): Promise<string[]> => {
    if (textIndexRef.current) return textIndexRef.current
    if (textIndexPromiseRef.current) return textIndexPromiseRef.current
    const promise = (async () => {
      const pages: string[] = []
      for (let number = 1; number <= document.numPages; number += 1) {
        try {
          const page = await document.getPage(number)
          const content = await page.getTextContent()
          pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
        } catch {
          pages.push('')
        }
      }
      if (pdfRef.current === document) textIndexRef.current = pages
      return pages
    })()
    textIndexPromiseRef.current = promise
    try {
      return await promise
    } finally {
      if (textIndexPromiseRef.current === promise) textIndexPromiseRef.current = null
    }
  }

  const clearFindHit = () => {
    containerRef.current?.querySelectorAll('.pdf-find-hit').forEach((node) => node.remove())
  }

  const applyMatch = (match: PdfTextMatch) => {
    if (!findOpenRef.current) return
    const page = containerRef.current?.querySelector<HTMLElement>(
      `[data-pdf-page="${match.page}"]`,
    )
    if (!page) return
    const layer = page.querySelector<HTMLElement>('.pdf-text-layer')
    if (!layer || !layer.childElementCount) return
    const range = textOccurrenceRange(
      layer,
      findQueryRef.current,
      findCaseSensitiveRef.current,
      match.ordinal,
    )
    if (!range) return
    const rect = range.getBoundingClientRect()
    if (!rect.width && !rect.height) return
    const pageRect = page.getBoundingClientRect()
    clearFindHit()
    const hit = document.createElement('div')
    hit.className = 'pdf-find-hit'
    hit.style.left = `${rect.left - pageRect.left}px`
    hit.style.top = `${rect.top - pageRect.top}px`
    hit.style.width = `${rect.width}px`
    hit.style.height = `${rect.height}px`
    page.appendChild(hit)
    const body = containerRef.current?.closest<HTMLElement>('.main-body')
    if (!body) return
    const box = body.getBoundingClientRect()
    body.scrollTop = Math.max(
      0,
      body.scrollTop + rect.top - box.top - body.clientHeight / 2 + rect.height / 2,
    )
  }
  applyMatchRef.current = applyMatch

  const activateMatch = (index: number) => {
    const matches = matchesRef.current
    if (!matches.length) {
      onFindResultRef.current(0, 0)
      return
    }
    const next = ((index % matches.length) + matches.length) % matches.length
    activeMatchRef.current = next
    onFindResultRef.current(matches.length, next)
    const match = matches[next]!
    const page = containerRef.current?.querySelector<HTMLElement>(
      `[data-pdf-page="${match.page}"]`,
    )
    if (!page) return
    page.scrollIntoView({ block: 'start', inline: 'nearest' })
    applyMatch(match)
  }

  const handleTextRendered = useCallback((pageNumber: number) => {
    const match = matchesRef.current[activeMatchRef.current]
    if (!match || match.page !== pageNumber) return
    applyMatchRef.current(match)
  }, [])

  useEffect(() => {
    const token = ++searchTokenRef.current
    if (!findOpen) {
      clearFindHit()
      matchesRef.current = []
      activeMatchRef.current = 0
      return
    }
    const query = findQuery.trim()
    if (!query || !pdf) {
      clearFindHit()
      matchesRef.current = []
      activeMatchRef.current = 0
      onFindResultRef.current(0, 0)
      return
    }
    let cancelled = false
    void (async () => {
      const pages = await ensureTextIndex(pdf)
      if (cancelled || token !== searchTokenRef.current) return
      const matches = findPdfMatches(pages, query, findCaseSensitive)
      if (cancelled || token !== searchTokenRef.current) return
      matchesRef.current = matches
      activeMatchRef.current = 0
      if (matches.length) {
        activateMatch(0)
      } else {
        clearFindHit()
        onFindResultRef.current(0, 0)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [findOpen, findQuery, findCaseSensitive, pdf])

  const fitWidth = pdfFitWidth(width, twoPage)
  const fit = pageSize && fitWidth > 0 ? fitPdfScale(fitWidth, pageSize.width) : 0
  const pageFit =
    pageSize && fitPage
      ? fitPageScale(width, thumbHeight, pageSize.width, pageSize.height, twoPage)
      : 0
  const scale = fitPage && pageFit > 0 ? pageFit : fit > 0 ? fit * zoom : 0
  const rows = pdfRows(pageCount, { twoPage, cover: coverPage, reverse: reversePairs })
  fitRef.current = fit
  scaleRef.current = scale
  fitPageRef.current = fitPage

  const jumpBy = (direction: 1 | -1) => {
    const row = pdfRowStep(rows, activePage, direction)
    if (!row?.length) return
    setActivePage(row[0])
    scrollToPage(row[0])
  }
  const jumpByRef = useRef(jumpBy)
  jumpByRef.current = jumpBy

  useImperativeHandle(ref, () => ({
    stepFind: (direction) => {
      const matches = matchesRef.current
      if (!matches.length) return
      activateMatch(activeMatchRef.current + direction)
    },
    clearFind: () => {
      clearFindHit()
      matchesRef.current = []
      activeMatchRef.current = 0
    },
    stepPage: (direction) => jumpByRef.current(direction),
    zoomBy: (direction) => {
      const base = fitRef.current > 0 ? scaleRef.current / fitRef.current : zoomRef.current
      changeZoom(stepMainZoom(base, direction))
    },
    fit: () => fitToViewport(),
  }))

  const openMenu = (event: React.MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('.pdf-thumbs, .pdf-thumb, .context-menu, a, .pdf-text-layer span')) {
      return
    }
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  const menuItems: ContextMenuItem[] = [
    {
      key: 'rail',
      label: t('Show thumbnails'),
      icon: railOpen ? 'check' : 'view_sidebar',
      action: () => setRailOpen((value) => !value),
    },
    {
      key: 'two',
      label: t('Two pages'),
      icon: twoPage ? 'check' : 'splitscreen',
      action: () => setTwoPage((value) => !value),
    },
    {
      key: 'cover',
      label: t('Cover page alone'),
      icon: coverPage ? 'check' : 'menu_book',
      disabled: !twoPage,
      action: () => setCoverPage((value) => !value),
    },
    {
      key: 'reverse',
      label: t('Reverse pairs'),
      icon: reversePairs ? 'check' : 'swap_horiz',
      disabled: !twoPage,
      action: () => setReversePairs((value) => !value),
    },
    {
      key: 'fit',
      label: t('Fit page'),
      icon: fitPage ? 'check' : 'fit_screen',
      action: () => fitToViewport(),
    },
  ]
  const placeholder = pageSize && scale > 0 ? pdfDisplaySize(pageSize, scale) : { width: 0, height: 0 }
  // Fit page fills the pane edge to edge; other modes keep their margins.
  const fitPadY = fitPage ? 0 : PDF_PAGE_MARGIN

  return (
    <div
      ref={containerRef}
      className="pdf-view"
      tabIndex={0}
      aria-label={name}
      onContextMenu={openMenu}
    >
      {!error && pdf && pageSize && scale > 0 && railOpen ? (
        <aside
          ref={thumbsRef}
          className="pdf-thumbs"
          style={thumbHeight > 0 ? { height: `${thumbHeight}px` } : undefined}
          aria-label={t('Page thumbnails')}
          onScroll={(event) =>
            updateThumbRange(event.currentTarget.scrollTop, event.currentTarget.clientHeight)
          }
        >
          <ol className="pdf-thumb-list">
            {Array.from({ length: pageCount }, (_, index) => {
              const pageNumber = index + 1
              const drawn = index >= thumbRange.start && index < thumbRange.end
              return (
                <li key={pageNumber} className="pdf-thumb-row" style={{ height: `${rowHeight}px` }}>
                  <button
                    type="button"
                    className={`pdf-thumb${pageNumber === activePage ? ' active' : ''}`}
                    aria-label={t('Page {number}', { number: pageNumber })}
                    aria-current={pageNumber === activePage ? 'page' : undefined}
                    onClick={() => scrollToPage(pageNumber)}
                  >
                    <span
                      className="pdf-thumb-frame"
                      style={{ width: `${PDF_THUMB_WIDTH}px`, height: `${frameHeight}px` }}
                    >
                      {drawn ? (
                        <PdfThumbnail
                          pdf={pdf}
                          pageNumber={pageNumber}
                          width={PDF_THUMB_WIDTH}
                          height={frameHeight}
                        />
                      ) : null}
                    </span>
                    <span className="pdf-thumb-number">{pageNumber}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </aside>
      ) : null}
      <div ref={pagesRef} className="pdf-pages">
        {error ? (
          <div className="pdf-message">
            <span className="material-symbols-rounded pdf-message-icon">picture_as_pdf</span>
            <p>{error}</p>
            <p className="muted">{t('The PDF could not be displayed.')}</p>
          </div>
        ) : !pdf || !pageSize || !(scale > 0) ? (
          <div className="pdf-message muted">{t('Loading PDF…')}</div>
        ) : (
          <div
            ref={stackRef}
            className="pdf-stack"
            style={{ gap: `${PDF_PAGE_GAP}px`, padding: `${fitPadY}px 0` }}
          >
            {rows.map((row, index) => (
              <div
                key={index}
                className="pdf-row"
                data-pdf-row={index}
                style={{ gap: `${PDF_PAGE_GAP}px` }}
              >
                {row.map((pageNumber) => (
                  <PdfPage
                    key={pageNumber}
                    pdf={pdf}
                    pageNumber={pageNumber}
                    scale={scale}
                    placeholder={placeholder}
                    onTextRendered={handleTextRendered}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onSelect={(item) => {
            setMenu(null)
            item.action()
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
    </div>
  )
})

export default PdfView
