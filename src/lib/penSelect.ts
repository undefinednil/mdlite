import { strokeHit, type PenPoint, type PenScene, type PenStroke, type PenText } from './pen'

export const PEN_SELECTION_COLOR = '#2563eb'

export interface PenRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PenSelection {
  strokes: number[]
  texts: number[]
}

export interface PenTextMeasure {
  width: number
  height: number
}

export type PenTextMeasureFn = (text: PenText) => PenTextMeasure

export type PenItemKind = 'stroke' | 'text'

export interface PenHit {
  kind: PenItemKind
  index: number
}

export function emptySelection(): PenSelection {
  return { strokes: [], texts: [] }
}

export function selectionIsEmpty(selection: PenSelection): boolean {
  return selection.strokes.length === 0 && selection.texts.length === 0
}

export function singleSelection(kind: PenItemKind, index: number): PenSelection {
  return kind === 'stroke' ? { strokes: [index], texts: [] } : { strokes: [], texts: [index] }
}

export function selectionHas(selection: PenSelection, hit: PenHit): boolean {
  const list = hit.kind === 'stroke' ? selection.strokes : selection.texts
  return list.includes(hit.index)
}

export function rectFromPoints(a: PenPoint, b: PenPoint): PenRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  }
}

export function pointInRect(point: PenPoint, rect: PenRect): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  )
}

export function rectsIntersect(a: PenRect, b: PenRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

/** Point bounds of a stroke, padded by half its width. */
export function strokeRect(stroke: PenStroke): PenRect {
  const first = stroke.points[0]
  if (!first) return { x: 0, y: 0, width: 0, height: 0 }
  let minX = first.x
  let minY = first.y
  let maxX = first.x
  let maxY = first.y
  for (const point of stroke.points.slice(1)) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const pad = stroke.width / 2
  return {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + stroke.width,
    height: maxY - minY + stroke.width,
  }
}

export function textRect(text: PenText, measure: PenTextMeasure): PenRect {
  return { x: text.x, y: text.y, width: measure.width, height: measure.height }
}

function orientation(a: PenPoint, b: PenPoint, c: PenPoint): number {
  const value = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y)
  return value > 0 ? 1 : value < 0 ? -1 : 0
}

function onSegment(a: PenPoint, b: PenPoint, c: PenPoint): boolean {
  return (
    b.x <= Math.max(a.x, c.x) &&
    b.x >= Math.min(a.x, c.x) &&
    b.y <= Math.max(a.y, c.y) &&
    b.y >= Math.min(a.y, c.y)
  )
}

function segmentsIntersect(a: PenPoint, b: PenPoint, c: PenPoint, d: PenPoint): boolean {
  const first = orientation(a, b, c)
  const second = orientation(a, b, d)
  const third = orientation(c, d, a)
  const fourth = orientation(c, d, b)
  if (first !== second && third !== fourth) return true
  if (first === 0 && onSegment(a, c, b)) return true
  if (second === 0 && onSegment(a, d, b)) return true
  if (third === 0 && onSegment(c, a, d)) return true
  if (fourth === 0 && onSegment(c, b, d)) return true
  return false
}

function rectEdges(rect: PenRect): [PenPoint, PenPoint][] {
  const topLeft = { x: rect.x, y: rect.y }
  const topRight = { x: rect.x + rect.width, y: rect.y }
  const bottomRight = { x: rect.x + rect.width, y: rect.y + rect.height }
  const bottomLeft = { x: rect.x, y: rect.y + rect.height }
  return [
    [topLeft, topRight],
    [topRight, bottomRight],
    [bottomRight, bottomLeft],
    [bottomLeft, topLeft],
  ]
}

/** A stroke is in a marquee when a point is inside it or a segment crosses it. */
export function strokeIntersectsRect(stroke: PenStroke, rect: PenRect): boolean {
  if (!stroke.points.length) return false
  if (stroke.points.some((point) => pointInRect(point, rect))) return true
  if (stroke.points.length === 1) return false
  const edges = rectEdges(rect)
  for (let index = 1; index < stroke.points.length; index += 1) {
    const start = stroke.points[index - 1]!
    const end = stroke.points[index]!
    for (const [edgeStart, edgeEnd] of edges) {
      if (segmentsIntersect(start, end, edgeStart, edgeEnd)) return true
    }
  }
  return false
}

/** Topmost item under a point: text is drawn above strokes. */
export function hitScene(
  scene: PenScene,
  point: PenPoint,
  radius: number,
  measure: PenTextMeasureFn,
): PenHit | null {
  for (let index = scene.texts.length - 1; index >= 0; index -= 1) {
    const text = scene.texts[index]!
    const rect = textRect(text, measure(text))
    const padded = {
      x: rect.x - radius,
      y: rect.y - radius,
      width: rect.width + radius * 2,
      height: rect.height + radius * 2,
    }
    if (pointInRect(point, padded)) return { kind: 'text', index }
  }
  for (let index = scene.strokes.length - 1; index >= 0; index -= 1) {
    if (strokeHit(scene.strokes[index]!, point, radius)) return { kind: 'stroke', index }
  }
  return null
}

/** Every item the box touches, partial overlap included. */
export function selectionInRect(
  scene: PenScene,
  rect: PenRect,
  measure: PenTextMeasureFn,
): PenSelection {
  const selection = emptySelection()
  scene.strokes.forEach((stroke, index) => {
    if (strokeIntersectsRect(stroke, rect)) selection.strokes.push(index)
  })
  scene.texts.forEach((text, index) => {
    if (rectsIntersect(textRect(text, measure(text)), rect)) selection.texts.push(index)
  })
  return selection
}

export function moveSelection(
  scene: PenScene,
  selection: PenSelection,
  dx: number,
  dy: number,
): PenScene {
  const strokes = scene.strokes.map((stroke, index) =>
    selection.strokes.includes(index)
      ? { ...stroke, points: stroke.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) }
      : stroke,
  )
  const texts = scene.texts.map((text, index) =>
    selection.texts.includes(index) ? { ...text, x: text.x + dx, y: text.y + dy } : text,
  )
  return { strokes, texts }
}
