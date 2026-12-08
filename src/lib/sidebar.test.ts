import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  clampSidebarWidth,
  resolveSidebarWidth,
  toggleSidebar,
  visibleSidebarWidth,
} from './sidebar'

test('dragging stays inside the usable sidebar range', () => {
  assert.equal(clampSidebarWidth(0), SIDEBAR_MIN)
  assert.equal(clampSidebarWidth(150), SIDEBAR_MIN)
  assert.equal(clampSidebarWidth(320), 320)
  assert.equal(clampSidebarWidth(999), SIDEBAR_MAX)
  assert.equal(clampSidebarWidth(Number.NaN), SIDEBAR_DEFAULT)
})

test('0 hides the sidebar and a missing value uses the default', () => {
  assert.equal(resolveSidebarWidth(0), 0)
  assert.equal(resolveSidebarWidth(-10), 0)
  assert.equal(resolveSidebarWidth(undefined), SIDEBAR_DEFAULT)
  assert.equal(resolveSidebarWidth(320), 320)
  assert.equal(resolveSidebarWidth(999), SIDEBAR_MAX)
})

test('the visibility switch hides the sidebar without changing the width', () => {
  assert.equal(visibleSidebarWidth({ sidebarVisible: true, sidebarWidth: 320 }), 320)
  assert.equal(visibleSidebarWidth({ sidebarVisible: false, sidebarWidth: 320 }), 0)
  assert.equal(visibleSidebarWidth({ sidebarWidth: 0 }), 0)
  assert.equal(visibleSidebarWidth({}), SIDEBAR_DEFAULT)

  assert.deepEqual(toggleSidebar({ sidebarVisible: true, sidebarWidth: 320 }), {
    sidebarVisible: false,
    sidebarWidth: 320,
  })
  assert.deepEqual(toggleSidebar({ sidebarVisible: false, sidebarWidth: 320 }), {
    sidebarVisible: true,
    sidebarWidth: 320,
  })
  assert.deepEqual(toggleSidebar({ sidebarVisible: false, sidebarWidth: 0 }), {
    sidebarVisible: true,
    sidebarWidth: SIDEBAR_DEFAULT,
  })
})
