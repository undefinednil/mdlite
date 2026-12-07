import { t } from '../lib/i18n'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RelPath } from '../../shared/types'
import { isDialogOpen } from '../lib/dialogs'
import { HTML_SCROLL_EVENT } from '../lib/htmlDocument'
import { loadOverlay, saveOverlay } from '../lib/overlayStore'
import {
  PEN_DEFAULT_COLOR,
  PEN_ERASER_RADIUS,
  PEN_SELECT_RADIUS,
  PEN_STROKE_WIDTH,
  PEN_TEXT_LINE_HEIGHT,
  PEN_TEXT_SIZE,
  canRedoPen,
  canUndoPen,
  commitPen,
  createPenHistory,
  emptyPenScene,
  eraseAt,
  penContentPoint,
  penPoint,
  penScene,
  redoPen,
  undoPen,
  type PenHistory,
  type PenPoint,
  type PenScene,
  type PenStroke,
  type PenText,
  type PenTool,
} from '../lib/pen'
import {
  PEN_SELECTION_COLOR,
  emptySelection,
  hitScene,
  moveSelection,
  rectFromPoints,
  selectionHas,
  selectionInRect,
  selectionIsEmpty,
  singleSelection,
  strokeRect,
  textRect,
  type PenRect,
  type PenSelection,
} from '../lib/penSelect'

interface Props {
  rootId: string
  path: RelPath
  scrollRef: { current: HTMLDivElement | null }
  zoom: number
  contentScrollTop: () => number
  contentScrollBy: (left: number, top: number) => void
  active: boolean
  onClose: () => void
}

interface PenActions {
  undo: () => void
  redo: () => void
  clear: () => void
}

interface TextEditor {
  id: string | null
  x: number
  y: number
  left: number
  top: number
  color: string
  size: number
  value: string
}

const TEXT_FONT = 'Inter, system-ui, sans-serif'
const SAVE_DELAY = 350
const leadingCache = new Map<number, number>()

// Distance from the top of a CSS line box to the top of its text. The canvas
// draws label text from its glyph top, while a textarea centres each line in a
// line box, so the editor is shifted up by this half-leading to match.
function halfLineLeading(fontSize: number): number {
  if (!Number.isFinite(fontSize) || fontSize <= 0) return 0
  const cached = leadingCache.get(fontSize)
  if (cached !== undefined) return cached
  const probe = document.createElement('span')
  probe.textContent = 'Mg'
  probe.style.cssText = `position:absolute;left:-10000px;top:0;visibility:hidden;white-space:pre;font-family:${TEXT_FONT};font-size:${fontSize}px;line-height:normal;padding:0;border:0;margin:0`
  document.body.appendChild(probe)
  const contentHeight = probe.getBoundingClientRect().height
  probe.remove()
  const leading = Math.max(0, (fontSize * PEN_TEXT_LINE_HEIGHT - contentHeight) / 2)
  leadingCache.set(fontSize, leading)
  return leading
}

export function PenOverlay({
  rootId,
  path,
  scrollRef,
  zoom,
  contentScrollTop,
  contentScrollBy,
  active,
  onClose,
}: Props) {
  const layerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const initialScene = useMemo(() => {
    try {
      return loadOverlay(localStorage, rootId, path) ?? emptyPenScene()
    } catch {
      return emptyPenScene()
    }
  }, [rootId, path])
  const historyRef = useRef<PenHistory | null>(null)
  if (historyRef.current === null) historyRef.current = createPenHistory(initialScene)
  const actionsRef = useRef<PenActions | null>(null)
  const redrawRef = useRef<() => void>(() => {})
  const zoomRef = useRef(zoom)
  const contentScrollTopRef = useRef(contentScrollTop)
  const contentScrollByRef = useRef(contentScrollBy)
  const activeRef = useRef(active)
  const onCloseRef = useRef(onClose)
  const toolRef = useRef<PenTool>('pen')
  const colorRef = useRef(PEN_DEFAULT_COLOR)
  const [tool, setTool] = useState<PenTool>('pen')
  const [color, setColor] = useState(PEN_DEFAULT_COLOR)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [editor, setEditor] = useState<TextEditor | null>(null)
  const editorRef = useRef<TextEditor | null>(null)
  editorRef.current = editor
  const editingIdRef = useRef<string | null>(null)
  editingIdRef.current = editor?.id ?? null
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const saveTimerRef = useRef<number | null>(null)
  const wasActiveRef = useRef(false)
  const dirtyRef = useRef(false)
  const selectionRef = useRef<PenSelection>(emptySelection())
  const marqueeRef = useRef<PenRect | null>(null)

  toolRef.current = tool
  colorRef.current = color
  zoomRef.current = zoom
  contentScrollTopRef.current = contentScrollTop
  contentScrollByRef.current = contentScrollBy
  activeRef.current = active
  onCloseRef.current = onClose

  const saveNow = useCallback(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (!dirtyRef.current) return
    const history = historyRef.current
    if (!history) return
    try {
      if (saveOverlay(localStorage, rootId, path, penScene(history))) dirtyRef.current = false
    } catch {
      // ignore unavailable storage
    }
  }, [rootId, path])

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      saveNow()
    }, SAVE_DELAY)
  }, [saveNow])

  const applyScene = useCallback(
    (scene: PenScene) => {
      const history = historyRef.current
      if (!history) return
      historyRef.current = commitPen(history, scene)
      setCanUndo(canUndoPen(historyRef.current))
      setCanRedo(canRedoPen(historyRef.current))
      redrawRef.current()
      dirtyRef.current = true
      scheduleSave()
    },
    [scheduleSave],
  )

  const commitEditor = useCallback(
    (keep: boolean) => {
      const current = editorRef.current
      editorRef.current = null
      setEditor(null)
      if (!current || !keep) return
      const scene = penScene(historyRef.current!)
      let texts = scene.texts
      const value = current.value.trim()
      if (current.id) {
        texts = value
          ? texts.map((text) => (text.id === current.id ? { ...text, text: value } : text))
          : texts.filter((text) => text.id !== current.id)
      } else {
        if (!value) return
        texts = [
          ...texts,
          {
            id: crypto.randomUUID(),
            x: current.x,
            y: current.y,
            text: value,
            color: current.color,
            size: current.size,
          },
        ]
      }
      applyScene({ strokes: scene.strokes, texts })
    },
    [applyScene],
  )

  useEffect(() => {
    redrawRef.current()
  }, [zoom])

  useEffect(() => {
    if (active) redrawRef.current()
  }, [active])

  useEffect(() => {
    if (tool === 'select') return
    selectionRef.current = emptySelection()
    marqueeRef.current = null
    redrawRef.current()
  }, [tool])

  useEffect(() => {
    redrawRef.current()
  }, [editor?.id])

  useLayoutEffect(() => {
    const field = textareaRef.current
    if (!field) return
    field.style.width = '1px'
    field.style.height = 'auto'
    const width = Math.max(80, field.scrollWidth + 2)
    const height = Math.max(field.scrollHeight, field.offsetHeight)
    field.style.width = `${width}px`
    field.style.height = `${height}px`
    const fontSize = parseFloat(getComputedStyle(field).fontSize)
    field.style.transform = `translateY(${-halfLineLeading(fontSize)}px)`
  }, [editor, zoom])

  useEffect(() => {
    if (active) {
      wasActiveRef.current = true
      return
    }
    if (wasActiveRef.current) {
      wasActiveRef.current = false
      saveNow()
    }
  }, [active, saveNow])

  useEffect(() => {
    return () => saveNow()
  }, [saveNow])

  useEffect(() => {
    const layer = layerRef.current
    const canvas = canvasRef.current
    if (!layer || !canvas) return

    let activeStroke: PenStroke | null = null
    let erasing = false
    let eraseWorking: PenScene = emptyPenScene()
    let selectDrag:
      | { kind: 'move'; start: PenPoint; scene: PenScene; selection: PenSelection; moved: boolean }
      | { kind: 'box'; start: PenPoint }
      | null = null

    const context = () => canvas.getContext('2d')

    const drawStroke = (stroke: PenStroke) => {
      const ctx = context()
      const first = stroke.points[0]
      if (!ctx || !first) return
      ctx.strokeStyle = stroke.color
      ctx.fillStyle = stroke.color
      ctx.lineWidth = stroke.width
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (stroke.points.length === 1) {
        ctx.beginPath()
        ctx.arc(first.x, first.y, stroke.width / 2, 0, Math.PI * 2)
        ctx.fill()
        return
      }
      ctx.beginPath()
      ctx.moveTo(first.x, first.y)
      for (const point of stroke.points.slice(1)) ctx.lineTo(point.x, point.y)
      ctx.stroke()
    }

    const drawText = (text: PenText) => {
      const ctx = context()
      if (!ctx) return
      ctx.fillStyle = text.color
      ctx.font = `${text.size}px ${TEXT_FONT}`
      ctx.textBaseline = 'top'
      const lines = text.text.split('\n')
      lines.forEach((line, index) => {
        ctx.fillText(line, text.x, text.y + index * text.size * PEN_TEXT_LINE_HEIGHT)
      })
    }

    const textBounds = (text: PenText) => {
      const ctx = context()
      if (!ctx) return null
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.font = `${text.size}px ${TEXT_FONT}`
      const lines = text.text.split('\n')
      let width = 1
      for (const line of lines) width = Math.max(width, ctx.measureText(line).width)
      ctx.restore()
      return {
        x: text.x,
        y: text.y,
        width,
        height: Math.max(1, lines.length) * text.size * PEN_TEXT_LINE_HEIGHT,
      }
    }

    const textHit = (text: PenText, point: PenPoint, radius: number): boolean => {
      const bounds = textBounds(text)
      if (!bounds) return false
      return (
        point.x >= bounds.x - radius &&
        point.x <= bounds.x + bounds.width + radius &&
        point.y >= bounds.y - radius &&
        point.y <= bounds.y + bounds.height + radius
      )
    }

    const eraseScene = (scene: PenScene, point: PenPoint): PenScene => ({
      strokes: eraseAt(scene.strokes, point, PEN_ERASER_RADIUS),
      texts: scene.texts.filter((text) => !textHit(text, point, PEN_ERASER_RADIUS)),
    })

    const textSize = (text: PenText): { width: number; height: number } => {
      const bounds = textBounds(text)
      return bounds ? { width: bounds.width, height: bounds.height } : { width: 1, height: 1 }
    }

    const drawSelection = (ctx: CanvasRenderingContext2D, scene: PenScene) => {
      const selection = selectionRef.current
      const marquee = marqueeRef.current
      if (selectionIsEmpty(selection) && !marquee) return
      ctx.save()
      ctx.strokeStyle = PEN_SELECTION_COLOR
      ctx.lineWidth = 1
      ctx.setLineDash([5, 4])
      const outline = (rect: PenRect) => {
        ctx.strokeRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6)
      }
      for (const index of selection.strokes) {
        const stroke = scene.strokes[index]
        if (stroke) outline(strokeRect(stroke))
      }
      for (const index of selection.texts) {
        const text = scene.texts[index]
        if (text) outline(textRect(text, textSize(text)))
      }
      if (marquee) {
        ctx.fillStyle = 'rgba(37, 99, 235, 0.10)'
        ctx.fillRect(marquee.x, marquee.y, marquee.width, marquee.height)
        ctx.strokeRect(marquee.x, marquee.y, marquee.width, marquee.height)
      }
      ctx.restore()
    }

    const redraw = (scene: PenScene = penScene(historyRef.current!)) => {
      const ctx = context()
      if (!ctx) return
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.restore()
      const texts = scene.texts.filter((text) => text.id !== editingIdRef.current)
      const content = scrollRef.current?.querySelector<HTMLElement>('.main-zoom')
      if (!content) {
        for (const stroke of scene.strokes) drawStroke(stroke)
        for (const text of texts) drawText(text)
        if (activeStroke) drawStroke(activeStroke)
        drawSelection(ctx, scene)
        return
      }
      const contentRect = content.getBoundingClientRect()
      const canvasRect = canvas.getBoundingClientRect()
      const scale = zoomRef.current > 0 ? zoomRef.current : 1
      ctx.save()
      ctx.translate(contentRect.left - canvasRect.left, contentRect.top - canvasRect.top)
      ctx.scale(scale, scale)
      ctx.translate(0, -contentScrollTopRef.current())
      for (const stroke of scene.strokes) drawStroke(stroke)
      for (const text of texts) drawText(text)
      if (activeStroke) drawStroke(activeStroke)
      drawSelection(ctx, scene)
      ctx.restore()
    }
    redrawRef.current = redraw

    const commit = (scene: PenScene) => {
      applyScene(scene)
    }

    const resetSelection = () => {
      selectionRef.current = emptySelection()
      marqueeRef.current = null
      selectDrag = null
    }

    const undo = () => {
      if (activeStroke) return
      resetSelection()
      historyRef.current = undoPen(historyRef.current!)
      setCanUndo(canUndoPen(historyRef.current))
      setCanRedo(canRedoPen(historyRef.current))
      redraw()
      dirtyRef.current = true
      scheduleSave()
    }

    const redo = () => {
      if (activeStroke) return
      resetSelection()
      historyRef.current = redoPen(historyRef.current!)
      setCanUndo(canUndoPen(historyRef.current))
      setCanRedo(canRedoPen(historyRef.current))
      redraw()
      dirtyRef.current = true
      scheduleSave()
    }

    const clear = () => {
      if (activeStroke) return
      resetSelection()
      commit(emptyPenScene())
    }

    actionsRef.current = { undo, redo, clear }

    const resize = () => {
      const rect = layer.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      const width = Math.max(1, Math.round(rect.width * dpr))
      const height = Math.max(1, Math.round(rect.height * dpr))
      if (canvas.width === width && canvas.height === height) return
      canvas.width = width
      canvas.height = height
      const ctx = context()
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      redraw()
    }

    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(layer)

    const content = scrollRef.current?.querySelector<HTMLElement>('.main-zoom')
    const contentObserver = content ? new ResizeObserver(() => redraw()) : null
    if (content && contentObserver) contentObserver.observe(content)

    const body = scrollRef.current
    let scrollFrame = 0
    const onScroll = () => {
      if (scrollFrame) return
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0
        redraw()
      })
    }
    body?.addEventListener('scroll', onScroll, { passive: true })
    const scroller = scrollRef.current?.querySelector<HTMLElement>('.cm-scroller')
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    const onHtmlScroll = () => redraw()
    window.addEventListener(HTML_SCROLL_EVENT, onHtmlScroll)

    const position = (event: PointerEvent): PenPoint => {
      const content = scrollRef.current?.querySelector<HTMLElement>('.main-zoom')
      if (!content) return penPoint(canvas.getBoundingClientRect(), event.clientX, event.clientY)
      const rect = content.getBoundingClientRect()
      return penContentPoint(
        rect,
        zoomRef.current > 0 ? zoomRef.current : 1,
        event.clientX,
        event.clientY,
        contentScrollTopRef.current(),
      )
    }

    const openEditor = (event: PointerEvent, point: PenPoint) => {
      const scene = penScene(historyRef.current!)
      let hit: PenText | null = null
      for (let index = scene.texts.length - 1; index >= 0; index--) {
        const text = scene.texts[index]!
        if (textHit(text, point, 0)) {
          hit = text
          break
        }
      }
      const content = scrollRef.current?.querySelector<HTMLElement>('.main-zoom')
      const canvasRect = canvas.getBoundingClientRect()
      const contentRect = content?.getBoundingClientRect()
      const scale = zoomRef.current > 0 ? zoomRef.current : 1
      const scrollTop = contentScrollTopRef.current()
      const x = hit ? hit.x : point.x
      const y = hit ? hit.y : point.y
      setEditor({
        id: hit?.id ?? null,
        x,
        y,
        left: contentRect ? contentRect.left - canvasRect.left + x * scale : event.clientX - canvasRect.left,
        top: contentRect ? contentRect.top - canvasRect.top + (y - scrollTop) * scale : event.clientY - canvasRect.top,
        color: hit ? hit.color : colorRef.current,
        size: hit ? hit.size : PEN_TEXT_SIZE,
        value: hit ? hit.text : '',
      })
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      if (editorRef.current) {
        commitEditor(true)
        return
      }
      if (toolRef.current === 'text') {
        openEditor(event, position(event))
        return
      }
      if (toolRef.current === 'select') {
        const point = position(event)
        const scene = penScene(historyRef.current!)
        const hit = hitScene(scene, point, PEN_SELECT_RADIUS, textSize)
        if (hit) {
          if (!selectionHas(selectionRef.current, hit)) {
            selectionRef.current = singleSelection(hit.kind, hit.index)
          }
          selectDrag = {
            kind: 'move',
            start: point,
            scene,
            selection: selectionRef.current,
            moved: false,
          }
        } else {
          selectionRef.current = emptySelection()
          marqueeRef.current = rectFromPoints(point, point)
          selectDrag = { kind: 'box', start: point }
        }
        canvas.setPointerCapture(event.pointerId)
        redraw()
        return
      }
      canvas.setPointerCapture(event.pointerId)
      const point = position(event)
      if (toolRef.current === 'eraser') {
        erasing = true
        eraseWorking = eraseScene(penScene(historyRef.current!), point)
        redraw(eraseWorking)
        return
      }
      activeStroke = { points: [point], color: colorRef.current, width: PEN_STROKE_WIDTH }
      redraw()
    }

    const onPointerMove = (event: PointerEvent) => {
      if (selectDrag) {
        const point = position(event)
        if (selectDrag.kind === 'box') {
          marqueeRef.current = rectFromPoints(selectDrag.start, point)
          redraw()
          return
        }
        const dx = point.x - selectDrag.start.x
        const dy = point.y - selectDrag.start.y
        if (!selectDrag.moved && Math.abs(dx) + Math.abs(dy) >= 1) selectDrag.moved = true
        if (selectDrag.moved) redraw(moveSelection(selectDrag.scene, selectDrag.selection, dx, dy))
        return
      }
      if (!erasing && !activeStroke) return
      const point = position(event)
      if (erasing) {
        const next = eraseScene(eraseWorking, point)
        if (next.strokes.length !== eraseWorking.strokes.length || next.texts.length !== eraseWorking.texts.length) {
          eraseWorking = next
          redraw(eraseWorking)
        }
        return
      }
      const stroke = activeStroke
      if (!stroke) return
      const previous = stroke.points[stroke.points.length - 1]
      stroke.points.push(point)
      const ctx = context()
      if (!ctx || !previous) return
      const content = scrollRef.current?.querySelector<HTMLElement>('.main-zoom')
      ctx.save()
      if (content) {
        const contentRect = content.getBoundingClientRect()
        const canvasRect = canvas.getBoundingClientRect()
        const scale = zoomRef.current > 0 ? zoomRef.current : 1
        ctx.translate(contentRect.left - canvasRect.left, contentRect.top - canvasRect.top)
        ctx.scale(scale, scale)
        ctx.translate(0, -contentScrollTopRef.current())
      }
      ctx.strokeStyle = stroke.color
      ctx.lineWidth = stroke.width
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(previous.x, previous.y)
      ctx.lineTo(point.x, point.y)
      ctx.stroke()
      ctx.restore()
    }

    const onPointerUp = (event: PointerEvent) => {
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
      if (selectDrag) {
        const drag = selectDrag
        selectDrag = null
        const point = position(event)
        if (drag.kind === 'box') {
          const box = marqueeRef.current
          marqueeRef.current = null
          if (box && box.width > 2 && box.height > 2) {
            selectionRef.current = selectionInRect(penScene(historyRef.current!), box, textSize)
          }
        } else if (drag.moved) {
          commit(
            moveSelection(
              drag.scene,
              drag.selection,
              point.x - drag.start.x,
              point.y - drag.start.y,
            ),
          )
        }
        redraw()
        return
      }
      if (erasing) {
        erasing = false
        const before = penScene(historyRef.current!)
        const changed =
          eraseWorking.strokes.length !== before.strokes.length ||
          eraseWorking.texts.length !== before.texts.length
        const next = eraseWorking
        eraseWorking = emptyPenScene()
        if (changed) commit(next)
        else redraw()
        return
      }
      const stroke = activeStroke
      if (!stroke) return
      activeStroke = null
      commit({ strokes: [...penScene(historyRef.current!).strokes, stroke], texts: penScene(historyRef.current!).texts })
    }

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return
      const body = scrollRef.current
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? (body?.clientHeight ?? 800) : 1
      event.preventDefault()
      contentScrollByRef.current(event.deltaX * unit, event.deltaY * unit)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!activeRef.current || isDialogOpen()) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!selectionIsEmpty(selectionRef.current) || marqueeRef.current) {
          selectionRef.current = emptySelection()
          marqueeRef.current = null
          selectDrag = null
          redraw()
          return
        }
        if (activeStroke) {
          activeStroke = null
          redraw()
        }
        if (erasing) {
          erasing = false
          eraseWorking = emptyPenScene()
          redraw()
        }
        onCloseRef.current()
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.key === 'z' || event.key === 'Z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (event.key === 'y' || event.key === 'Y') {
        event.preventDefault()
        redo()
      }
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      observer.disconnect()
      contentObserver?.disconnect()
      if (scrollFrame) cancelAnimationFrame(scrollFrame)
      body?.removeEventListener('scroll', onScroll)
      scroller?.removeEventListener('scroll', onScroll)
      window.removeEventListener(HTML_SCROLL_EVENT, onHtmlScroll)
      redrawRef.current = () => {}
      actionsRef.current = null
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [applyScene, commitEditor, scheduleSave, scrollRef])

  return (
    <div className={`pen-layer ${active ? 'active' : ''}`} ref={layerRef}>
      <canvas
        ref={canvasRef}
        className={`pen-canvas ${tool === 'select' ? 'selecting' : ''}`}
        aria-label={t('Drawing overlay')}
      />
      {editor && (
        <textarea
          ref={textareaRef}
          className="pen-text-editor"
          autoFocus
          rows={1}
          wrap="off"
          value={editor.value}
          style={{
            left: editor.left,
            top: editor.top,
            color: editor.color,
            fontSize: `${editor.size * (zoom > 0 ? zoom : 1)}px`,
            lineHeight: PEN_TEXT_LINE_HEIGHT,
          }}
          onChange={(event) => setEditor({ ...editor, value: event.target.value })}
          onBlur={() => commitEditor(true)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              event.preventDefault()
              commitEditor(false)
            }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              commitEditor(true)
            }
          }}
        />
      )}
      <div className="pen-toolbar">
        <button
          type="button"
          className={`icon-btn ${tool === 'select' ? 'active' : ''}`}
          title={t('Select: click an item or drag a box, then drag to move')}
          aria-label={t('Select')}
          aria-pressed={tool === 'select'}
          onClick={() => setTool('select')}
        >
          <span className="material-symbols-rounded">highlight_alt</span>
        </button>
        <button
          type="button"
          className={`icon-btn ${tool === 'pen' ? 'active' : ''}`}
          title={t('Pen')}
          aria-label={t('Pen')}
          aria-pressed={tool === 'pen'}
          onClick={() => setTool('pen')}
        >
          <span className="material-symbols-rounded">stylus</span>
        </button>
        <button
          type="button"
          className={`icon-btn ${tool === 'text' ? 'active' : ''}`}
          title={t('Text: click the page to add a label')}
          aria-label={t('Text')}
          aria-pressed={tool === 'text'}
          onClick={() => setTool('text')}
        >
          <span className="material-symbols-rounded">text_fields</span>
        </button>
        <button
          type="button"
          className={`icon-btn ${tool === 'eraser' ? 'active' : ''}`}
          title={t('Eraser: removes whole strokes and text')}
          aria-label={t('Eraser')}
          aria-pressed={tool === 'eraser'}
          onClick={() => setTool('eraser')}
        >
          <span className="material-symbols-rounded">ink_eraser</span>
        </button>
        <span className="pen-divider" />
        <input
          type="color"
          className="pen-color"
          value={color}
          title={t('Pen colour')}
          aria-label={t('Pen colour')}
          onChange={(event) => setColor(event.target.value)}
        />
        <span className="pen-divider" />
        <button
          type="button"
          className="icon-btn"
          title={t('Undo (Ctrl+Z)')}
          aria-label={t('Undo')}
          disabled={!canUndo}
          onClick={() => actionsRef.current?.undo()}
        >
          <span className="material-symbols-rounded">undo</span>
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('Redo (Ctrl+Shift+Z)')}
          aria-label={t('Redo')}
          disabled={!canRedo}
          onClick={() => actionsRef.current?.redo()}
        >
          <span className="material-symbols-rounded">redo</span>
        </button>
        <span className="pen-divider" />
        <button
          type="button"
          className="icon-btn"
          title={t('Clear drawing')}
          aria-label={t('Clear drawing')}
          onClick={() => actionsRef.current?.clear()}
        >
          <span className="material-symbols-rounded">delete_sweep</span>
        </button>
        <button type="button" className="icon-btn" title={t('Close pen')} aria-label={t('Close pen')} onClick={onClose}>
          <span className="material-symbols-rounded">close</span>
        </button>
      </div>
    </div>
  )
}
