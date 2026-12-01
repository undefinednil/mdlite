import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PEN_DEFAULT_COLOR,
  PEN_ERASER_RADIUS,
  PEN_HISTORY_LIMIT,
  PEN_STROKE_WIDTH,
  PEN_TEXT_SIZE,
  canRedoPen,
  canUndoPen,
  commitPen,
  createPenHistory,
  distanceToSegment,
  eraseAt,
  penAvailable,
  penContentPoint,
  penPoint,
  penScene,
  redoPen,
  sanitizePenScene,
  strokeHit,
  undoPen,
  type PenScene,
  type PenStroke,
  type PenText,
} from './pen'

const view = {
  hasDocument: true,
  mode: 'view' as const,
  kind: 'markdown',
  showSettings: false,
  showTrash: false,
}

const stroke = (points: [number, number][]): PenStroke => ({
  points: points.map(([x, y]) => ({ x, y })),
  color: '#000000',
  width: PEN_STROKE_WIDTH,
})

const text = (value: string): PenText => ({
  id: 'text-1',
  x: 10,
  y: 20,
  text: value,
  color: PEN_DEFAULT_COLOR,
  size: PEN_TEXT_SIZE,
})

const scene = (strokes: PenStroke[] = [], texts: PenText[] = []): PenScene => ({ strokes, texts })

test('the pen is offered for every document in view mode except excalidraw', () => {
  assert.equal(penAvailable(view), true)
  assert.equal(penAvailable({ ...view, kind: 'image' }), true)
  assert.equal(penAvailable({ ...view, kind: 'text' }), true)
  assert.equal(penAvailable({ ...view, kind: 'html' }), true)
  assert.equal(penAvailable({ ...view, kind: 'excalidraw' }), false)
  assert.equal(penAvailable({ ...view, mode: 'edit' }), false)
  assert.equal(penAvailable({ ...view, hasDocument: false }), false)
  assert.equal(penAvailable({ ...view, showSettings: true }), false)
  assert.equal(penAvailable({ ...view, showTrash: true }), false)
})

test('pen points map from client coordinates to canvas coordinates', () => {
  const rect = { left: 40, top: 60 }
  assert.deepEqual(penPoint(rect, 140, 160), { x: 100, y: 100 })
  assert.deepEqual(penPoint(rect, 0, 0), { x: -40, y: -60 })
})

test('content points undo the zoom scale', () => {
  const rect = { left: 40, top: 60 }
  assert.deepEqual(penContentPoint(rect, 2, 140, 160), { x: 50, y: 50 })
  assert.deepEqual(penContentPoint(rect, 0, 140, 160), { x: 100, y: 100 })
  assert.deepEqual(penContentPoint(rect, 2, 140, 160, 100), { x: 50, y: 150 })
  assert.deepEqual(penContentPoint(rect, 1, 140, 160, 100), { x: 100, y: 200 })
})

test('undo and redo walk the committed scenes', () => {
  let history = createPenHistory()
  assert.equal(canUndoPen(history), false)
  assert.equal(canRedoPen(history), false)
  assert.deepEqual(penScene(history), scene())

  const first = stroke([[0, 0], [10, 10]])
  const second = stroke([[20, 20], [30, 30]])
  history = commitPen(history, scene([first]))
  history = commitPen(history, scene([first, second]))
  assert.deepEqual(penScene(history).strokes, [first, second])
  assert.equal(canUndoPen(history), true)

  history = undoPen(history)
  assert.deepEqual(penScene(history).strokes, [first])
  assert.equal(canRedoPen(history), true)

  history = undoPen(history)
  assert.deepEqual(penScene(history).strokes, [])
  assert.deepEqual(undoPen(history), history)

  history = redoPen(history)
  assert.deepEqual(penScene(history).strokes, [first])
  history = redoPen(history)
  assert.deepEqual(penScene(history).strokes, [first, second])
  assert.deepEqual(redoPen(history), history)
})

test('text and strokes share one history', () => {
  let history = createPenHistory()
  const label = text('hello')
  history = commitPen(history, scene([], [label]))
  history = commitPen(history, scene([stroke([[0, 0]])], [label]))

  assert.equal(penScene(history).strokes.length, 1)
  assert.deepEqual(penScene(history).texts, [label])

  history = undoPen(history)
  assert.equal(penScene(history).strokes.length, 0)
  assert.deepEqual(penScene(history).texts, [label])
})

test('a new stroke after undo drops the redo states', () => {
  let history = createPenHistory()
  const first = stroke([[0, 0]])
  const second = stroke([[5, 5]])
  history = commitPen(history, scene([first]))
  history = undoPen(history)
  history = commitPen(history, scene([second]))
  assert.deepEqual(penScene(history).strokes, [second])
  assert.equal(canRedoPen(history), false)
})

test('the history keeps a bounded number of states', () => {
  let history = createPenHistory()
  for (let index = 0; index < PEN_HISTORY_LIMIT + 10; index++) {
    history = commitPen(
      history,
      scene(Array.from({ length: index + 1 }, () => stroke([[0, 0]]))),
    )
  }
  assert.equal(history.states.length, PEN_HISTORY_LIMIT)
  assert.equal(canRedoPen(history), false)
  assert.equal(penScene(history).strokes.length, PEN_HISTORY_LIMIT + 10)
})

test('the eraser removes whole strokes that it touches', () => {
  const line = stroke([[0, 0], [100, 0]])
  const dot = stroke([[50, 50]])
  assert.equal(strokeHit(line, { x: 50, y: 2 }, PEN_ERASER_RADIUS), true)
  assert.equal(strokeHit(line, { x: 50, y: 30 }, PEN_ERASER_RADIUS), false)
  assert.equal(strokeHit(dot, { x: 55, y: 55 }, PEN_ERASER_RADIUS), true)

  const remaining = eraseAt([line, dot], { x: 50, y: 1 }, PEN_ERASER_RADIUS)
  assert.deepEqual(remaining, [dot])

  const cleared = eraseAt([line, dot], { x: 50, y: 50 }, PEN_ERASER_RADIUS)
  assert.deepEqual(cleared, [line])
})

test('a stored scene keeps only the parts that still make sense', () => {
  assert.equal(sanitizePenScene(null), null)
  assert.deepEqual(sanitizePenScene({}), scene())

  const cleaned = sanitizePenScene({
    strokes: [
      { points: [{ x: 1, y: 2 }], color: '#000000', width: 3 },
      { points: [{ x: 'bad', y: 2 }], color: '#000000', width: 3 },
      { points: [{ x: 1, y: 2 }], color: 7, width: 3 },
    ],
    texts: [
      { id: 'ok', x: 1, y: 2, text: 'fine', color: '#000000', size: 16 },
      { id: '', x: 1, y: 2, text: 'no id', color: '#000000', size: 16 },
      { id: 'bad', x: 1, y: 2, text: 'no size', color: '#000000' },
    ],
  })

  assert.equal(cleaned?.strokes.length, 1)
  assert.equal(cleaned?.texts.length, 1)
  assert.equal(cleaned?.texts[0]?.id, 'ok')
})

test('segment distance clamps to the ends', () => {
  assert.equal(distanceToSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 }), 10)
  assert.equal(distanceToSegment({ x: -10, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }), 10)
  assert.equal(distanceToSegment({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 0, y: 0 }), Math.hypot(5, 5))
})

test('the stroke is sized for handwriting', () => {
  assert.equal(PEN_STROKE_WIDTH, 3)
  assert.match(PEN_DEFAULT_COLOR, /^#[0-9a-f]{6}$/)
})
