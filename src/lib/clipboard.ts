import { readText, writeText, writeHtml } from '@tauri-apps/plugin-clipboard-manager'

/** One injectable seam so tests never need the desktop plugin. */
export interface ClipboardPort {
  readText(): Promise<string | null>
  writeText(text: string): Promise<void>
  writeHtml(html: string, text: string): Promise<void>
}

type Platform = 'macos' | 'windows' | 'linux'

const DEFAULT_RETRY_DELAYS = [50, 100, 200]

const defaultPort: ClipboardPort = {
  readText: () => readText(),
  writeText: (text) => writeText(text),
  writeHtml: (html, text) => writeHtml(html, text),
}

let port: ClipboardPort = defaultPort
let platform: Platform | null = null
let retryDelays = [...DEFAULT_RETRY_DELAYS]
let queue: Promise<void> = Promise.resolve()
let userAgentChecked = false
let userAgentIsWindows = false

const writtenListeners = new Set<(text: string) => void>()
const failureListeners = new Set<() => void>()

export function setClipboardPort(next: ClipboardPort): void {
  port = next
}

export function setClipboardPlatform(os: Platform): void {
  platform = os
}

export function setClipboardRetryDelays(delays: number[]): void {
  retryDelays = delays.map((delay) => Math.max(0, delay))
}

/** The clipboard holds CRLF or CR from other apps; the app keeps LF. */
export function normalizeClipboardText(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function isWindows(): boolean {
  if (platform !== null) return platform === 'windows'
  if (!userAgentChecked) {
    userAgentChecked = true
    try {
      userAgentIsWindows =
        typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent ?? '')
    } catch {
      userAgentIsWindows = false
    }
  }
  return userAgentIsWindows
}

/** Windows applications expect CRLF in CF_UNICODETEXT. */
function systemPayload(normalized: string): string {
  return isWindows() ? normalized.replace(/\n/g, '\r\n') : normalized
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task)
  queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Runs one write and retries only after a real rejection. `retryDelays` holds
 * the gaps between attempts, so an empty array means a single attempt.
 */
async function writeWithRetry(payload: string): Promise<boolean> {
  const delays = retryDelays
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      await port.writeText(payload)
      return true
    } catch {
      if (attempt < delays.length) await wait(delays[attempt])
    }
  }
  return false
}

function notifyWritten(text: string): void {
  for (const listener of [...writtenListeners]) {
    try {
      listener(text)
    } catch {}
  }
}

function notifyFailure(): void {
  for (const listener of [...failureListeners]) {
    try {
      listener()
    } catch {}
  }
}

export function onClipboardWritten(listener: (text: string) => void): () => void {
  writtenListeners.add(listener)
  return () => {
    writtenListeners.delete(listener)
  }
}

export function onClipboardFailure(listener: () => void): () => void {
  failureListeners.add(listener)
  return () => {
    failureListeners.delete(listener)
  }
}

export function writeClipboardText(text: string): Promise<boolean> {
  const normalized = normalizeClipboardText(text)
  return enqueue(async () => {
    if (await writeWithRetry(systemPayload(normalized))) {
      notifyWritten(normalized)
      return true
    }
    notifyFailure()
    return false
  })
}

export function writeClipboardHtml(html: string, text: string): Promise<'html' | 'text' | null> {
  const normalized = normalizeClipboardText(text)
  return enqueue(async () => {
    const payload = systemPayload(normalized)
    try {
      await port.writeHtml(html, payload)
      notifyWritten(normalized)
      return 'html' as const
    } catch {}
    // Fall back inline: enqueueing from inside the queue would wait on itself.
    if (await writeWithRetry(payload)) {
      notifyWritten(normalized)
      return 'text' as const
    }
    notifyFailure()
    return null
  })
}

export function readClipboardText(): Promise<string | null> {
  return enqueue(async () => {
    let raw: string | null
    try {
      raw = await port.readText()
    } catch {
      return null
    }
    if (raw === null) return null
    const text = normalizeClipboardText(raw)
    return text === '' ? null : text
  })
}

/** Resolves once every queued read and write, including retries, is done. */
export async function flushClipboard(): Promise<void> {
  await queue
}

/** Test-only reset of the queue, the retry delays and the platform. */
export function resetClipboard(): void {
  queue = Promise.resolve()
  retryDelays = [...DEFAULT_RETRY_DELAYS]
  platform = null
  userAgentChecked = false
  userAgentIsWindows = false
}
