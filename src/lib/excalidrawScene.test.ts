import assert from 'node:assert/strict'
import test from 'node:test'
import { sameScene, sceneSnapshot } from './excalidrawScene'

const files = { image: { id: 'image' } }
const appState = { viewBackgroundColor: '#ffffff', gridSize: null }
const scene = [
  { id: 'a', version: 2, versionNonce: 10 },
  { id: 'b', version: 1, versionNonce: 20 },
]

test('treats a viewport or selection change as the same scene', () => {
  const snapshot = sceneSnapshot(scene, appState, files)

  assert.equal(
    sameScene(snapshot, scene, { viewBackgroundColor: '#ffffff', gridSize: null }, files),
    true,
  )
  const viewport = {
    viewBackgroundColor: '#ffffff',
    gridSize: null,
    scrollX: 400,
    scrollY: 120,
    zoom: { value: 2 },
  }
  assert.equal(sameScene(snapshot, scene, viewport, files), true)
})

test('notices an element that changed in place', () => {
  const snapshot = sceneSnapshot(scene, appState, files)
  const moved = [
    { id: 'a', version: 3, versionNonce: 11 },
    { id: 'b', version: 1, versionNonce: 20 },
  ]

  assert.equal(sameScene(snapshot, moved, appState, files), false)
})

test('notices added, removed or reordered elements', () => {
  const snapshot = sceneSnapshot(scene, appState, files)

  assert.equal(sameScene(snapshot, [...scene, { id: 'c', version: 1, versionNonce: 30 }], appState, files), false)
  assert.equal(sameScene(snapshot, [scene[0]!], appState, files), false)
  assert.equal(sameScene(snapshot, [scene[1]!, scene[0]!], appState, files), false)
})

test('notices a background, grid or file change', () => {
  const snapshot = sceneSnapshot(scene, appState, files)

  assert.equal(sameScene(snapshot, scene, { viewBackgroundColor: '#000000', gridSize: null }, files), false)
  assert.equal(sameScene(snapshot, scene, { viewBackgroundColor: '#ffffff', gridSize: 20 }, files), false)
  assert.equal(sameScene(snapshot, scene, appState, { image: { id: 'image' }, extra: {} }), false)
})
