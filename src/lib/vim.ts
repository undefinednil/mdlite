import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCM, Vim } from '@replit/codemirror-vim'
import type { EditorView } from '@codemirror/view'
import { onClipboardWritten, readClipboardText, writeClipboardText } from './clipboard'
import { registerShape, shouldBlackhole, shouldPublish } from './vimRegisters'
import { patchVimCharCoords } from './vimScroll'
import type { VimSettings } from './vimConfig'

/** The paste target is register-like, but a snapshot only carries a shape. */
interface PasteShape {
  text: string
  linewise: boolean
  blockwise: boolean
}

interface RegisterSnapshot {
  text: string
  linewise: boolean
  blockwise: boolean
}

interface PasteArgs {
  registerName?: string
  lineWise?: boolean
}

interface PasteThis {
  continuePaste(
    cm: unknown,
    args: PasteArgs,
    vim: unknown,
    text: string,
    register: PasteShape,
  ): void
}

const DEFAULT_SYNC_DEADLINE_MS = 2000
const PUSH_WRAPPED = Symbol.for('mdlite.vim.pushText')

let syncDeadlineMs = DEFAULT_SYNC_DEADLINE_MS
let saveHandler: (() => void) | null = null
let commandsReady = false
let bridgeReady = false
let appliedSignature = ''
let appliedOptions: Record<string, string | number | boolean> = {}
let keepVisualSelection = false

let enabled = false
let deleteToBlackhole = false
let useSystemClipboard = false
let starValid = false
let writeStamp = 0
let snapshot: RegisterSnapshot | null = null
let syncing = false
let syncAgain = false
let coalescing = false
let syncTimer: ReturnType<typeof setTimeout> | null = null
let coalesceDelay = 200
let activeView: EditorView | null = null

export function attachVim(view: EditorView, onSave: () => void): () => void {
  activeView = view
  saveHandler = onSave
  patchVimCharCoords(view)
  const frame = requestAnimationFrame(() => patchVimCharCoords(view))
  const record = () => recordBrowserCopy(view)
  view.contentDOM.addEventListener('copy', record)
  view.contentDOM.addEventListener('cut', record)
  const syncFromClipboard = () => {
    void syncFromSystem(true)
  }
  view.dom.addEventListener('focusin', syncFromClipboard)
  view.dom.addEventListener('pointerdown', syncFromClipboard)
  return () => {
    cancelAnimationFrame(frame)
    view.dom.removeEventListener('focusin', syncFromClipboard)
    view.dom.removeEventListener('pointerdown', syncFromClipboard)
    view.contentDOM.removeEventListener('copy', record)
    view.contentDOM.removeEventListener('cut', record)
    if (activeView === view) activeView = null
    if (saveHandler === onSave) saveHandler = null
  }
}

/** Test-only reset of the clipboard bridge state; triggers stay installed. */
export function resetVimClipboardBridge(): void {
  if (syncTimer !== null) clearTimeout(syncTimer)
  syncTimer = null
  coalescing = false
  syncing = false
  syncAgain = false
  enabled = false
  deleteToBlackhole = false
  useSystemClipboard = false
  writeStamp = 0
  snapshot = null
  coalesceDelay = 200
  syncDeadlineMs = DEFAULT_SYNC_DEADLINE_MS
}

/** Test-only handle on the focus/visibility import path. */
export function syncVimRegisterFromSystem(): Promise<void> {
  return syncFromSystem()
}

export function setSyncCoalesceDelay(ms: number): void {
  coalesceDelay = Math.max(0, ms)
}

/** Test-only override of the deadline a system read gets before it is abandoned. */
export function setSyncDeadline(ms: number): void {
  syncDeadlineMs = Math.max(0, ms)
}

/**
 * The `+` register holds what this app last put on the system clipboard. It is
 * written synchronously so a paste never waits on the OS, and it is refreshed
 * from the OS only when nothing local has been published since the read began.
 */
function setPlus(text: string, linewise: boolean, blockwise: boolean): void {
  const register = Vim.getRegisterController().getRegister('+')
  if (
    register.toString() === text &&
    register.linewise === linewise &&
    register.blockwise === blockwise
  ) {
    return
  }
  register.setText(text, linewise, blockwise)
}

function applySnapshot(text: string, own: boolean): void {
  const shape = registerShape(text)
  if (own && snapshot !== null && snapshot.text === shape.text) return
  snapshot = { ...shape, blockwise: false }
  setPlus(shape.text, shape.linewise, false)
}

function publish(text: string, linewise: boolean, blockwise: boolean): void {
  writeStamp += 1
  snapshot = { text, linewise, blockwise }
  setPlus(text, linewise, blockwise)
  void writeClipboardText(text).then((written) => {
    if (!written) scheduleSync()
  })
}

function withDeadline<T>(task: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(null)
    }, ms)
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    task.then(finish, () => finish(null))
  })
}

async function syncFromSystem(requeue = false): Promise<void> {
  if (!enabled) return
  if (syncing) {
    if (requeue) syncAgain = true
    return
  }
  syncing = true
  const stamp = writeStamp
  try {
    const text = await withDeadline(readClipboardText(), syncDeadlineMs)
    if (text === null) return
    if (!enabled) return
    if (writeStamp !== stamp) return
    applySnapshot(text, false)
  } finally {
    syncing = false
    if (syncAgain) {
      syncAgain = false
      void syncFromSystem()
    }
  }
}

function scheduleSync(): void {
  if (!enabled || coalescing) return
  coalescing = true
  syncTimer = setTimeout(() => {
    syncTimer = null
    coalescing = false
    void syncFromSystem()
  }, coalesceDelay)
}

function recordBrowserCopy(view: EditorView): void {
  if (!enabled) return
  const state = view.state
  const ranges = state.selection.ranges
  if (ranges.length === 0) return
  const vim = getCM(view)?.state.vim
  const linewise = Boolean(vim?.visualLine)
  const blockwise = Boolean(vim?.visualBlock)
  const parts = ranges.map((range) => state.sliceDoc(range.from, range.to))
  const text = linewise ? `${parts.join('\n')}\n` : parts.join('\n')
  if (!text) return
  // The browser copies the selection itself; the app only mirrors it.
  writeStamp += 1
  snapshot = { text, linewise, blockwise }
  setPlus(text, linewise, blockwise)
}

function onSystemFocus(): void {
  // A focus is a deliberate moment to refresh, so read at once. The in-flight
  // guard collapses the extra focus/visibility/Tauri events that follow it.
  void syncFromSystem()
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') scheduleSync()
}

function onCompositionEnd(event: Event): void {
  if (!event.isTrusted) return
  const view = activeView
  if (!view) return
  const target = event.target
  if (!(target instanceof Node)) return
  if (!view.contentDOM.contains(target)) return
  scheduleSync()
}

export interface WindowFocusSource {
  onFocusChanged(handler: (event: { payload: boolean }) => void): Promise<unknown>
}

let windowFocusSource: WindowFocusSource | null = null

/** Test-only injection point for the Tauri window focus source. */
export function setWindowFocusSource(source: WindowFocusSource | null): void {
  windowFocusSource = source
}

function installTriggers(): void {
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onSystemFocus)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
      document.addEventListener('compositionend', onCompositionEnd, true)
    }
  }
  const source =
    windowFocusSource ??
    (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window ? getCurrentWindow() : null)
  if (!source) return
  try {
    void source
      .onFocusChanged(({ payload }) => {
        if (payload) scheduleSync()
      })
      .catch(() => {})
  } catch {}
}

function pasteFromRegister(self: PasteThis, cm: unknown, args: PasteArgs, vim: unknown): void {
  const controller = Vim.getRegisterController()
  const name = args.registerName
  const unnamed = !name || name === '"'
  let shape: PasteShape
  if (name === '+' || name === '*') {
    const plus = controller.getRegister('+')
    shape = { text: plus.toString(), linewise: plus.linewise, blockwise: plus.blockwise }
  } else if (unnamed && useSystemClipboard && snapshot) {
    shape = {
      text: snapshot.text,
      linewise: snapshot.linewise,
      blockwise: snapshot.blockwise,
    }
  } else {
    const stored = controller.getRegister(unnamed ? '"' : name)
    shape = { text: stored.toString(), linewise: stored.linewise, blockwise: stored.blockwise }
  }
  // `:put` means a linewise paste; the engine's flag is misspelled upstream.
  if (args.lineWise === true && !shape.linewise) {
    shape = {
      text: shape.text.endsWith('\n') ? shape.text : `${shape.text}\n`,
      linewise: true,
      blockwise: false,
    }
  }
  if (!shape.text) return
  const unnamedRegister = controller.unnamedRegister
  const before = unnamedRegister.toString()
  const beforeLinewise = unnamedRegister.linewise
  const beforeBlockwise = unnamedRegister.blockwise
  const visual = vim as { visualLine?: boolean; visualBlock?: boolean }
  const replacedLinewise = Boolean(visual.visualLine)
  const replacedBlockwise = Boolean(visual.visualBlock)
  self.continuePaste(cm, args, vim, shape.text, shape)
  if (unnamedRegister.toString() === before) return
  if (deleteToBlackhole) {
    unnamedRegister.setText(before, beforeLinewise)
    unnamedRegister.blockwise = beforeBlockwise
    return
  }
  if (!useSystemClipboard) return
  const replaced = controller.getRegister('"').toString()
  // A linewise register must carry its newline; the engine slices it on paste.
  const replacedText =
    replacedLinewise && replaced && !replaced.endsWith('\n') ? `${replaced}\n` : replaced
  publish(replacedText, replacedLinewise, replacedBlockwise)
}

function ensureEngine(): void {
  if (bridgeReady) return
  bridgeReady = true
  const controller = Vim.getRegisterController()
  const plus = controller.getRegister('+')
  try {
    Vim.defineRegister('*', plus)
  } catch {}
  starValid = controller.isValidRegister('*')

  // The engine reads the OS asynchronously for '+'. One synchronous read from
  // the register keeps every paste inside the vim operation.
  try {
    const paste = function (this: PasteThis, cm: unknown, args: PasteArgs, vim: unknown) {
      pasteFromRegister(this, cm, args, vim)
    } as never
    Vim.defineAction('paste', paste)
  } catch (error) {
    console.warn('[mdlite] paste action replacement failed', error)
  }

  if (!(controller.pushText as unknown as Record<symbol, boolean>)[PUSH_WRAPPED]) {
    const original = controller.pushText.bind(controller)
    const wrapped = (
      registerName: string | null | undefined,
      operator: string,
      text: string,
      linewise: boolean,
      blockwise: boolean,
    ) => {
      const unnamed =
        !registerName || registerName === '"' || (operator === 'yank' && registerName === '0')
      if (shouldBlackhole({ operator, unnamed, deleteToBlackhole })) return
      const explicitPlus = registerName === '+' || registerName === '*'
      const target = explicitPlus ? (starValid ? '*' : '+') : registerName
      original(target, operator, text, linewise, blockwise)
      // The engine copies a named register into the unnamed one without its
      // block shape; restore it so a block yank pastes as a block.
      if (blockwise && !unnamed) controller.unnamedRegister.blockwise = true
      if (!shouldPublish({ operator, registerName, unnamed, useSystemClipboard })) return
      if (explicitPlus && !starValid) {
        // The stock engine wrote the OS clipboard through navigator.
        writeStamp += 1
        const plus = controller.getRegister('+')
        snapshot = { text: plus.toString(), linewise: plus.linewise, blockwise: plus.blockwise }
        return
      }
      const register = explicitPlus ? controller.getRegister('*') : controller.getRegister('"')
      publish(register.toString(), register.linewise, register.blockwise)
    }
    ;(wrapped as unknown as Record<symbol, boolean>)[PUSH_WRAPPED] = true
    controller.pushText = wrapped
  }

  onClipboardWritten((text) => {
    writeStamp += 1
    applySnapshot(text, true)
  })

  installTriggers()
}

function ensureCommands() {
  if (commandsReady) return
  ensureEngine()
  const save = () => {
    saveHandler?.()
  }
  try {
    Vim.defineEx('write', 'w', save)
    Vim.defineEx('update', 'up', save)
    Vim.defineEx('wq', 'wq', save)
    Vim.defineEx('wa', 'wa', save)
  } catch {
    return
  }
  commandsReady = true
}

function applyOption(name: string, value: string | number | boolean) {
  const candidates = [name]
  if (typeof value === 'boolean') {
    try {
      const result = Vim.setOption(name, value)
      if (result instanceof Error) {
        for (const candidate of candidates) {
          try {
            Vim.setOption(candidate, value)
          } catch {
            continue
          }
        }
      }
    } catch {
      return
    }
    return
  }
  try {
    Vim.setOption(name, value)
  } catch {
    return
  }
}

function resetOption(name: string, value: string | number | boolean) {
  if (typeof value === 'boolean') {
    applyOption(name, name === 'number' || name === 'nu')
  } else if (typeof value === 'number') {
    applyOption(
      name,
      name === 'tabstop' || name === 'ts' || name === 'shiftwidth' || name === 'sw' ? 8 : 0,
    )
  } else {
    applyOption(name, '')
  }
}

export function applyVimSettings(settings: VimSettings, nextEnabled = true): VimSettings {
  if (!nextEnabled) {
    enabled = false
    deleteToBlackhole = false
    useSystemClipboard = false
    keepVisualSelection = false
    try {
      Vim.mapclear()
    } catch {
      return settings
    }
    appliedSignature = ''
    return settings
  }
  const wasEnabled = enabled
  const wasClipboard = useSystemClipboard
  enabled = true
  deleteToBlackhole = settings.deleteToBlackhole
  useSystemClipboard = settings.useSystemClipboard
  keepVisualSelection = settings.keepVisualSelection
  ensureCommands()
  if (!wasEnabled || (!wasClipboard && useSystemClipboard)) void syncFromSystem()
  const signature = [
    settings.sourceKey,
    JSON.stringify(settings.options),
    JSON.stringify(settings.mappings),
    settings.deleteToBlackhole,
    settings.useSystemClipboard,
    settings.keepVisualSelection,
  ].join('|')
  if (appliedSignature === signature) return settings
  try {
    Vim.mapclear()
  } catch {}

  for (const [name, value] of Object.entries(appliedOptions)) {
    if (!Object.prototype.hasOwnProperty.call(settings.options, name)) resetOption(name, value)
  }
  for (const [name, value] of Object.entries(settings.options)) {
    applyOption(name, value)
  }
  appliedOptions = { ...settings.options }

  if (keepVisualSelection) {
    try {
      Vim.noremap('y', 'ygv', 'visual')
    } catch (error) {
      console.warn('[mdlite] visual yank policy failed', error)
    }
  }

  for (const mapping of settings.mappings) {
    try {
      const ctx = mapping.ctx as string
      if (mapping.recursive) Vim.map(mapping.lhs, mapping.rhs, ctx)
      else Vim.noremap(mapping.lhs, mapping.rhs, ctx)
    } catch (error) {
      console.warn('[mdlite] mapping failed', mapping, error)
    }
  }

  appliedSignature = signature
  return settings
}
