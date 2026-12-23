import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appShortcutAllowed,
  CANVAS_APP_COMMANDS,
  EDITOR_APP_COMMANDS,
  FIELD_APP_COMMANDS,
  MODAL_APP_COMMANDS,
  PAGE_ONLY_APP_COMMANDS,
  SETTINGS_APP_COMMANDS,
  type AppShortcutContext,
} from './keyboard'
import { SHORTCUT_COMMANDS } from './shortcuts'

function event(init: Record<string, unknown> = {}) {
  return {
    key: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    repeat: false,
    ...init,
  } as unknown as KeyboardEvent
}

function target(selector: string | null): Element | null {
  if (!selector) return null
  return {
    closest: (query: string) => (query.includes(selector) ? ({} as Element) : null),
  } as unknown as Element
}

const input = target('input')
const editor = target('.cm-editor')
const canvas = target('.excalidraw-host')
const button = target('button')

const base: AppShortcutContext = {
  target: button,
  mac: false,
  paletteOpen: false,
  settingsOpen: false,
  cycleOpen: false,
  commands: [],
}

const appCommand = (id: string) => ({ ...base, commands: [id] })
const editorCommand = (id: string) => ({ ...appCommand(id), target: editor })
const fieldCommand = (id: string) => ({ ...appCommand(id), target: input })
const canvasCommand = (id: string) => ({ ...appCommand(id), target: canvas })

test('every app command is classified on a gated surface', () => {
  const surfaces = [
    FIELD_APP_COMMANDS,
    EDITOR_APP_COMMANDS,
    CANVAS_APP_COMMANDS,
    SETTINGS_APP_COMMANDS,
    MODAL_APP_COMMANDS,
    PAGE_ONLY_APP_COMMANDS,
  ]
  for (const command of SHORTCUT_COMMANDS) {
    if (command.scope !== 'app') continue
    assert.ok(
      surfaces.some((surface) => surface.has(command.id)),
      `${command.id} is missing from the app shortcut surface tables`,
    )
  }
})

test('the surface tables only name real app commands', () => {
  const catalogue = new Set(
    SHORTCUT_COMMANDS.filter((command) => command.scope === 'app').map((command) => command.id),
  )
  for (const surface of [
    FIELD_APP_COMMANDS,
    EDITOR_APP_COMMANDS,
    CANVAS_APP_COMMANDS,
    SETTINGS_APP_COMMANDS,
    MODAL_APP_COMMANDS,
    PAGE_ONLY_APP_COMMANDS,
  ]) {
    for (const id of surface) {
      assert.ok(catalogue.has(id), `${id} is not an app command`)
    }
  }
})

test('app shortcuts run for plain modifier key presses', () => {
  assert.equal(appShortcutAllowed(event({ key: 'e', ctrlKey: true }), base), true)
  assert.equal(appShortcutAllowed(event({ key: 'e' }), base), false)
})

test('app shortcuts ignore composition and key repeat', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'e', ctrlKey: true, isComposing: true }), base),
    false,
  )
  assert.equal(appShortcutAllowed(event({ key: 'e', ctrlKey: true, repeat: true }), base), false)
})

test('text fields keep their native keys except save and the text clipboard', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'e', ctrlKey: true }), fieldCommand('app.findFile')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'w', ctrlKey: true }), fieldCommand('app.closeFile')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 's', ctrlKey: true }), fieldCommand('app.save')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'c', ctrlKey: true }), fieldCommand('app.copy')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'v', ctrlKey: true }), fieldCommand('app.paste')),
    true,
  )
})

test('the editor and the canvas keep their own copy and paste keys', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'c', ctrlKey: true }), editorCommand('app.copy')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'v', ctrlKey: true }), editorCommand('app.paste')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'c', ctrlKey: true }), canvasCommand('app.copy')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'v', ctrlKey: true }), canvasCommand('app.paste')),
    false,
  )
})

test('settings and the palette fields take the text clipboard', () => {
  for (const open of [{ settingsOpen: true }, { paletteOpen: true }]) {
    const context = { ...fieldCommand('app.copy'), ...open }
    assert.equal(appShortcutAllowed(event({ key: 'c', ctrlKey: true }), context), true)
    assert.equal(
      appShortcutAllowed(event({ key: 'v', ctrlKey: true }), { ...context, commands: ['app.paste'] }),
      true,
    )
  }
  assert.equal(
    appShortcutAllowed(event({ key: 'c', ctrlKey: true }), {
      ...appCommand('app.findFile'),
      paletteOpen: true,
    }),
    false,
  )
})

test('the editor keeps navigation keys but allows save, paste-safe toggle and dialogs', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'b', ctrlKey: true }), editorCommand('app.toggleSidebar')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 's', ctrlKey: true }), editorCommand('app.save')),
    true,
  )
  assert.equal(
    appShortcutAllowed(
      event({ key: 'e', ctrlKey: true, shiftKey: true }),
      editorCommand('app.toggleEdit'),
    ),
    true,
  )
})

test('find file, search content, find and close open from the editor', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'e', ctrlKey: true }), editorCommand('app.findFile')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'g', ctrlKey: true }), editorCommand('app.searchContent')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'f', ctrlKey: true }), editorCommand('app.find')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'w', ctrlKey: true }), editorCommand('app.closeFile')),
    true,
  )
})

test('plain paste is not replaced by the editor toggle on non-mac platforms', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'v', ctrlKey: true, shiftKey: true }), {
      ...editorCommand('app.toggleEdit'),
    }),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'v', ctrlKey: true, shiftKey: true }), {
      ...editorCommand('app.toggleEdit'),
      mac: true,
    }),
    true,
  )
})

test('focus shortcuts escape the editor and canvas', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'h', ctrlKey: true }), editorCommand('app.focusTree')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'l', ctrlKey: true }), canvasCommand('app.focusMain')),
    true,
  )
})

test('the Excalidraw canvas keeps its own shortcuts except save, close and focus', () => {
  assert.equal(
    appShortcutAllowed(
      event({ key: 'e', ctrlKey: true, shiftKey: true }),
      canvasCommand('app.toggleEdit'),
    ),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'e', ctrlKey: true }), canvasCommand('app.findFile')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'g', ctrlKey: true }), canvasCommand('app.searchContent')),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 's', ctrlKey: true }), canvasCommand('app.save')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'w', ctrlKey: true }), canvasCommand('app.closeFile')),
    true,
  )
})

test('settings keeps close and save; the palette and recent menu keep only save', () => {
  assert.equal(
    appShortcutAllowed(event({ key: 'f', ctrlKey: true }), {
      ...appCommand('app.find'),
      settingsOpen: true,
    }),
    false,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'w', ctrlKey: true }), {
      ...appCommand('app.closeFile'),
      settingsOpen: true,
    }),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 's', ctrlKey: true }), {
      ...appCommand('app.save'),
      settingsOpen: true,
    }),
    true,
  )
  for (const open of ['paletteOpen', 'cycleOpen'] as const) {
    assert.equal(
      appShortcutAllowed(event({ key: 'e', ctrlKey: true }), {
        ...appCommand('app.findFile'),
        [open]: true,
      }),
      false,
    )
    assert.equal(
      appShortcutAllowed(event({ key: 'w', ctrlKey: true }), {
        ...appCommand('app.closeFile'),
        [open]: true,
      }),
      false,
    )
    assert.equal(
      appShortcutAllowed(event({ key: 's', ctrlKey: true }), {
        ...appCommand('app.save'),
        [open]: true,
      }),
      true,
    )
  }
})

test('the trash page keeps its page shortcuts', () => {
  // TrashView has no text fields, so the plain-page fall-through covers it.
  assert.equal(
    appShortcutAllowed(event({ key: 'w', ctrlKey: true }), appCommand('app.closeFile')),
    true,
  )
  assert.equal(
    appShortcutAllowed(event({ key: 'e', ctrlKey: true }), appCommand('app.findFile')),
    true,
  )
})
