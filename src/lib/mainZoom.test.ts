import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAIN_ZOOM_MAX,
  MAIN_ZOOM_MIN,
  clampMainZoom,
  mainZoomCap,
  mainZoomLayout,
  scrollForZoom,
  scrollForZoomAt,
  stepMainZoom,
  usesFullMainWidth,
  wheelMainZoom,
  zoomAnchor,
  zoomAnchorAt,
} from './mainZoom'

test('excalidraw, pdf and html view use the full width', () => {
  assert.equal(usesFullMainWidth('excalidraw', 'view'), true)
  assert.equal(usesFullMainWidth('excalidraw', 'edit'), true)
  assert.equal(usesFullMainWidth('pdf', 'view'), true)
  assert.equal(usesFullMainWidth('pdf', 'edit'), true)
  assert.equal(usesFullMainWidth('html', 'view'), true)
  assert.equal(usesFullMainWidth('html', 'edit'), false)
  assert.equal(usesFullMainWidth('markdown', 'view'), false)
  assert.equal(usesFullMainWidth(null, 'view'), false)
})

test('the column is centred until it fills the pane, then the padding is zero', () => {
  assert.deepEqual(mainZoomLayout(1000, 60, 1), { width: 600, padding: 200 })
  assert.deepEqual(mainZoomLayout(1000, 60, 1.5), { width: 600, padding: 50 })
  assert.deepEqual(mainZoomLayout(1000, 60, 2), { width: 600, padding: 0 })
  assert.deepEqual(mainZoomLayout(1000, 60, 3), { width: 600, padding: 0 })
})

test('a full-width pane never gets side padding', () => {
  assert.deepEqual(mainZoomLayout(900, 100, 1), { width: 900, padding: 0 })
  assert.deepEqual(mainZoomLayout(900, 100, 1.2), { width: 900, padding: 0 })
})

test('a content max width caps the page so the left edge stays reachable', () => {
  assert.deepEqual(mainZoomLayout(1600, 100, 1, 1100), { width: 1100, padding: 250 })
  assert.deepEqual(mainZoomLayout(1600, 100, 1.2, 1100), { width: 1100, padding: 140 })
  assert.deepEqual(mainZoomLayout(1600, 100, 1.5, 1100), { width: 1100, padding: 0 })
  assert.deepEqual(mainZoomLayout(1600, 100, 2, 1100), { width: 1100, padding: 0 })
})

test('a hidden sidebar adds its reclaimed width to the content cap', () => {
  assert.equal(mainZoomCap(0, 296), 0)
  assert.equal(mainZoomCap(1100, 0), 1100)
  assert.equal(mainZoomCap(1100, 296), 1396)
  assert.equal(mainZoomCap(1100, -20), 1100)
  assert.deepEqual(mainZoomLayout(2000, 80, 1, mainZoomCap(1100, 296)), {
    width: 1396,
    padding: 302,
  })
})

test('zoom steps stay inside the limits', () => {
  assert.equal(stepMainZoom(1, 1), 1.1)
  assert.equal(stepMainZoom(1, -1), 0.9)
  assert.equal(stepMainZoom(MAIN_ZOOM_MAX, 1), MAIN_ZOOM_MAX)
  assert.equal(stepMainZoom(MAIN_ZOOM_MIN, -1), MAIN_ZOOM_MIN)
  assert.equal(clampMainZoom(Number.NaN), 1)
})

test('the wheel zooms gradually and clamps', () => {
  assert.equal(wheelMainZoom(1, 0), 1)
  assert.ok(wheelMainZoom(1, -100) > 1)
  assert.ok(wheelMainZoom(1, 100) < 1)
  assert.ok(wheelMainZoom(1, -6, 1) > 1)
  assert.equal(wheelMainZoom(1, -100000), MAIN_ZOOM_MAX)
  assert.equal(wheelMainZoom(1, 100000), MAIN_ZOOM_MIN)
})

test('a zoom keeps the point at the viewport centre', () => {
  const anchor = zoomAnchor(100, 200, 400, 300, 1000, 1200)
  assert.equal(anchor.x, 0.3)
  assert.equal(anchor.y, 350 / 1200)
  assert.deepEqual(scrollForZoom(anchor, 400, 300, 2000, 2400), { left: 400, top: 550 })
})

test('a zoom can keep the point under the cursor', () => {
  const anchor = zoomAnchorAt(100, 200, 50, 60, 1000, 1200)
  assert.equal(anchor.x, 0.15)
  assert.equal(anchor.y, 260 / 1200)
  assert.deepEqual(scrollForZoomAt(anchor, 50, 60, 2000, 2400), { left: 250, top: 460 })
})

test('the centre form matches an explicit centre offset', () => {
  const anchor = zoomAnchor(40, 90, 500, 400, 1600, 2000)
  assert.deepEqual(anchor, zoomAnchorAt(40, 90, 250, 200, 1600, 2000))
  assert.deepEqual(
    scrollForZoom(anchor, 500, 400, 2400, 4000),
    scrollForZoomAt(anchor, 250, 200, 2400, 4000),
  )
})

test('a page that fits stays centred when it starts to overflow', () => {
  const anchor = zoomAnchor(0, 0, 100, 100, 100, 100)
  assert.deepEqual(anchor, { x: 0.5, y: 0.5 })
  assert.deepEqual(scrollForZoom(anchor, 100, 100, 200, 200), { left: 50, top: 50 })
  assert.deepEqual(scrollForZoom(anchor, 100, 100, 100, 100), { left: 0, top: 0 })
})
