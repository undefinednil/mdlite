import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

interface TauriConfig {
  app?: {
    windows?: {
      dragDropEnabled?: boolean
      generalAutofillEnabled?: boolean
      browserAcceleratorKeys?: boolean
    }[]
  }
}

function windowConfig(): NonNullable<NonNullable<TauriConfig['app']>['windows']>[number] {
  const path = new URL('../../src-tauri/tauri.conf.json', import.meta.url)
  const config = JSON.parse(readFileSync(path, 'utf8')) as TauriConfig
  const window = config.app?.windows?.[0]
  assert.ok(window, 'the app declares a window')
  return window
}

test('the native handler stays on for files dropped from outside the app', () => {
  // Tauri's handler reports the OS paths of dropped files. The tree moves rows
  // with pointer events, so it does not need the webview's HTML5 drag events.
  assert.equal(windowConfig().dragDropEnabled, true)
})

test('WebView2 general autofill stays off so no native suggestion popup appears', () => {
  // WebView2 shows its "Suggestions" autofill dropdown over focused inputs.
  // It ignores autocomplete="off", flashes on every keystroke, and looks like
  // a native popup that does not belong to the app.
  assert.equal(windowConfig().generalAutofillEnabled, false)
})

test('WebView2 browser shortcuts stay off so its find bar and print dialog never leak', () => {
  // With accelerator keys on, WebView2 handles Ctrl+F (Find on Page) and
  // Ctrl+G (find next) itself when the app does not claim the key, which is
  // the native popup that appeared instead of the content search. The app
  // owns find, print and reload; disabling the set leaves them to the app.
  assert.equal(windowConfig().browserAcceleratorKeys, false)
})
