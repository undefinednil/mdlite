import assert from 'node:assert/strict'
import test from 'node:test'
import {
  emptySelection,
  hitScene,
  moveSelection,
  pointInRect,
  rectFromPoints,
  rectsIntersect,
  selectionHas,
  selectionInRect,
  selectionIsEmpty,
  singleSelection,
  strokeIntersectsRect,
  strokeRect,
  textRect,
  type PenTextMeasureFn,
} from './penSelect'
import type { PenScene } from './pen'

const measure: PenTextMeasureFn = (text) => ({
  width: text.text.length * 8,
  height: 20,
})

const scene: PenScene = {
  strokes: [
    { points: [{ x: 10, y: 10 }, { x: 100, y: 10 }], color: '#000', width: 4 },
    { points: [{ x: 200, y: 200 }, { x: 260, y: 260 }], color: '#000', width: 4 },
  ],
  texts: [
    { id: 'a', x: 20, y: 40, text: 'hello', color: '#000', size: 16 },
    { id: 'b', x: 300, y: 300, text: 'world', color: '#000', size: 16 },
  ],
}

test('rect helpers normalize and test overlap', () => {
  assert.deepEqual(rectFromPoints({ x: 30, y: 20 }, { x: 10, y: 50 }), {
    x: 10,
    y: 20,
    width: 20,
    height: 30,
  })
  assert.equal(rectsIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }), true)
  assert.equal(rectsIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 }), false)
  assert.equal(pointInRect({ x: 5, y: 5 }, { x: 0, y: 0, width: 10, height: 10 }), true)
  assert.equal(pointInRect({ x: 11, y: 5 }, { x: 0, y: 0, width: 10, height: 10 }), false)
})

test('a stroke box is padded by half the stroke width', () => {
  assert.deepEqual(strokeRect(scene.strokes[0]!), { x: 8, y: 8, width: 94, height: 4 })
})

test('a marquee touches a stroke through a point or a crossing segment', () => {
  const stroke = scene.strokes[0]!
  assert.equal(strokeIntersectsRect(stroke, { x: 50, y: 0, width: 10, height: 20 }), true)
  assert.equal(strokeIntersectsRect(stroke, { x: 0, y: 0, width: 5, height: 5 }), false)
  assert.equal(strokeIntersectsRect(stroke, { x: 150, y: 0, width: 10, height: 20 }), false)
  const diagonal = { points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], color: '#000', width: 2 }
  assert.equal(strokeIntersectsRect(diagonal, { x: 40, y: 30, width: 20, height: 10 }), true)
})

test('the topmost text wins a click, then a stroke', () => {
  assert.deepEqual(hitScene(scene, { x: 24, y: 46 }, 4, measure), { kind: 'text', index: 0 })
  assert.deepEqual(hitScene(scene, { x: 50, y: 11 }, 3, measure), { kind: 'stroke', index: 0 })
  assert.equal(hitScene(scene, { x: 150, y: 150 }, 3, measure), null)
})

test('a selection box includes partial items and leaves the rest', () => {
  const selection = selectionInRect(scene, { x: 0, y: 0, width: 80, height: 60 }, measure)
  assert.deepEqual(selection, { strokes: [0], texts: [0] })
  assert.equal(selectionIsEmpty(selection), false)
  assert.equal(selectionHas(selection, { kind: 'text', index: 0 }), true)
  assert.equal(selectionHas(selection, { kind: 'text', index: 1 }), false)
})

test('moving a selection shifts only the chosen items', () => {
  const selection = singleSelection('stroke', 0)
  const moved = moveSelection(scene, selection, 5, -3)
  assert.deepEqual(moved.strokes[0]?.points, [{ x: 15, y: 7 }, { x: 105, y: 7 }])
  assert.deepEqual(moved.strokes[1], scene.strokes[1])
  assert.deepEqual(moved.texts, scene.texts)
  assert.deepEqual(emptySelection(), { strokes: [], texts: [] })
})

test('a text selection uses the measured size for its box', () => {
  assert.deepEqual(textRect(scene.texts[0]!, measure(scene.texts[0]!)), {
    x: 20,
    y: 40,
    width: 40,
    height: 20,
  })
})
