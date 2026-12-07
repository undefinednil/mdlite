import test from 'node:test'
import assert from 'node:assert/strict'
import {
  flushClipboard,
  normalizeClipboardText,
  onClipboardFailure,
  onClipboardWritten,
  readClipboardText,
  resetClipboard,
  setClipboardPlatform,
  setClipboardPort,
  setClipboardRetryDelays,
  writeClipboardHtml,
  writeClipboardText,
} from './clipboard'

interface FakeClipboard {
  text: string
  writes: string[]
  htmlWrites: { html: string; text: string }[]
  writeAttempts: number
  failWrites: number
  failHtml: boolean
  rejectRead: boolean
}

function fake(initial = ''): FakeClipboard {
  const state: FakeClipboard = {
    text: initial,
    writes: [],
    htmlWrites: [],
    writeAttempts: 0,
    failWrites: 0,
    failHtml: false,
    rejectRead: false,
  }
  setClipboardPort({
    async readText() {
      if (state.rejectRead) throw new Error('clipboard holds no text')
      return state.text
    },
    async writeText(text) {
      state.writeAttempts += 1
      if (state.failWrites > 0) {
        state.failWrites -= 1
        throw new Error('denied')
      }
      state.writes.push(text)
      state.text = text
    },
    async writeHtml(html, text) {
      if (state.failHtml) throw new Error('rich clipboard unsupported')
      state.htmlWrites.push({ html, text })
      state.text = text
    },
  })
  resetClipboard()
  return state
}

/** Records the gaps the module waits between write attempts. */
function captureDelays(): { recorded: number[]; restore: () => void } {
  const original = globalThis.setTimeout
  const recorded: number[] = []
  globalThis.setTimeout = ((handler: () => void, ms?: number) => {
    recorded.push(ms ?? 0)
    return original(handler, 0)
  }) as unknown as typeof setTimeout
  return {
    recorded,
    restore() {
      globalThis.setTimeout = original
    },
  }
}

test('reads and writes run in one FIFO queue', async () => {
  const state = fake('start')
  const order: string[] = []
  const first = writeClipboardText('a').then(() => order.push('w1'))
  const second = readClipboardText().then((value) => {
    order.push('r1')
    return value
  })
  const third = writeClipboardText('b').then(() => order.push('w2'))
  const fourth = readClipboardText().then((value) => {
    order.push('r2')
    return value
  })

  const [, afterFirst, , afterSecond] = await Promise.all([first, second, third, fourth])
  assert.deepEqual(order, ['w1', 'r1', 'w2', 'r2'])
  assert.deepEqual(state.writes, ['a', 'b'])
  assert.equal(afterFirst, 'a')
  assert.equal(afterSecond, 'b')
})

test('Windows writes CRLF and keeps LF in memory', async () => {
  const state = fake('')
  setClipboardPlatform('windows')
  const seen: string[] = []
  const off = onClipboardWritten((text) => seen.push(text))
  try {
    assert.equal(await writeClipboardText('a\nb'), true)
  } finally {
    off()
  }
  assert.deepEqual(state.writes, ['a\r\nb'])
  assert.deepEqual(seen, ['a\nb'])
})

test('a non-Windows platform writes LF unchanged', async () => {
  const state = fake('')
  setClipboardPlatform('macos')
  assert.equal(await writeClipboardText('a\nb'), true)
  assert.deepEqual(state.writes, ['a\nb'])
})

test('the UA check is the only fallback while the platform is null', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  })
  try {
    const state = fake('')
    assert.equal(await writeClipboardText('a\nb'), true)
    assert.deepEqual(state.writes, ['a\r\nb'])

    setClipboardPlatform('linux')
    assert.equal(await writeClipboardText('c\nd'), true)
    assert.deepEqual(state.writes, ['a\r\nb', 'c\nd'])
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous)
    else delete (globalThis as { navigator?: unknown }).navigator
  }
})

test('reads normalize CRLF, CR and LF to LF', async () => {
  const state = fake('a\r\nb\rc\nd')
  assert.equal(await readClipboardText(), 'a\nb\nc\nd')
  state.text = 'plain'
  assert.equal(await readClipboardText(), 'plain')
})

test('an empty read returns null', async () => {
  const state = fake('')
  assert.equal(await readClipboardText(), null)
  assert.equal(normalizeClipboardText('\r\n'), '\n')
})

test('a rejected read returns null', async () => {
  const state = fake('hidden')
  state.rejectRead = true
  assert.equal(await readClipboardText(), null)
})

test('retries with the injected gaps, then reports one failure', async () => {
  const state = fake('')
  state.failWrites = Number.POSITIVE_INFINITY
  setClipboardRetryDelays([50, 100, 200])
  let failures = 0
  const off = onClipboardFailure(() => {
    failures += 1
  })
  const delays = captureDelays()
  let result = true
  try {
    result = await writeClipboardText('lost')
  } finally {
    delays.restore()
    off()
  }
  assert.equal(result, false)
  assert.equal(state.writeAttempts, 4)
  assert.deepEqual(delays.recorded, [50, 100, 200])
  assert.equal(failures, 1)
  assert.deepEqual(state.writes, [])
})

test('an empty delay list means one attempt', async () => {
  const state = fake('')
  state.failWrites = Number.POSITIVE_INFINITY
  setClipboardRetryDelays([])
  assert.equal(await writeClipboardText('lost'), false)
  assert.equal(state.writeAttempts, 1)
})

test('the queue keeps working after a failure', async () => {
  const state = fake('old')
  setClipboardRetryDelays([])
  state.failWrites = 1
  assert.equal(await writeClipboardText('lost'), false)
  assert.equal(await writeClipboardText('kept'), true)
  assert.deepEqual(state.writes, ['kept'])
  assert.equal(state.text, 'kept')
  assert.equal(await readClipboardText(), 'kept')
})

test('a rich write reports html', async () => {
  const state = fake('')
  const seen: string[] = []
  const off = onClipboardWritten((text) => seen.push(text))
  let result: 'html' | 'text' | null = null
  try {
    result = await writeClipboardHtml('<b>x</b>', 'x\r\ny')
  } finally {
    off()
  }
  assert.equal(result, 'html')
  assert.deepEqual(state.htmlWrites, [{ html: '<b>x</b>', text: 'x\ny' }])
  assert.deepEqual(seen, ['x\ny'])
})

test('a rejected rich write falls back to plain text inline', async () => {
  const state = fake('')
  state.failHtml = true
  assert.equal(await writeClipboardHtml('<b>x</b>', 'x\ny'), 'text')
  assert.deepEqual(state.htmlWrites, [])
  assert.deepEqual(state.writes, ['x\ny'])
})

test('a rich write fallback notifies the plain text once', async () => {
  const state = fake('')
  state.failHtml = true
  const seen: string[] = []
  const off = onClipboardWritten((text) => seen.push(text))
  try {
    assert.equal(await writeClipboardHtml('<b>x</b>', 'x\ny'), 'text')
  } finally {
    off()
  }
  assert.deepEqual(seen, ['x\ny'])
})

test('a rich write returns null when both paths fail', async () => {
  const state = fake('')
  state.failHtml = true
  state.failWrites = Number.POSITIVE_INFINITY
  setClipboardRetryDelays([])
  let failures = 0
  const off = onClipboardFailure(() => {
    failures += 1
  })
  let result: 'html' | 'text' | null = 'text'
  try {
    result = await writeClipboardHtml('<b>x</b>', 'x')
  } finally {
    off()
  }
  assert.equal(result, null)
  assert.equal(failures, 1)
})

test('a Windows rich write passes CRLF in the alt text', async () => {
  const state = fake('')
  setClipboardPlatform('windows')
  assert.equal(await writeClipboardHtml('<b>x</b>', 'a\nb'), 'html')
  assert.deepEqual(state.htmlWrites, [{ html: '<b>x</b>', text: 'a\r\nb' }])
})

test('a write reports the normalized text exactly once', async () => {
  const state = fake('')
  const seen: string[] = []
  const off = onClipboardWritten((text) => seen.push(text))
  try {
    assert.equal(await writeClipboardText('one\r\ntwo\rthree'), true)
    assert.equal(await writeClipboardText('four'), true)
  } finally {
    off()
  }
  assert.deepEqual(seen, ['one\ntwo\nthree', 'four'])
  assert.deepEqual(state.writes, ['one\ntwo\nthree', 'four'])
})

test('unsubscribing stops notifications', async () => {
  const state = fake('')
  setClipboardRetryDelays([])
  let written = 0
  let failures = 0
  const offWritten = onClipboardWritten(() => {
    written += 1
  })
  const offFailure = onClipboardFailure(() => {
    failures += 1
  })
  assert.equal(await writeClipboardText('a'), true)
  offWritten()
  offFailure()
  state.failWrites = Number.POSITIVE_INFINITY
  assert.equal(await writeClipboardText('b'), false)
  assert.equal(written, 1)
  assert.equal(failures, 0)
})

test('flush resolves once the queue drains', async () => {
  const state = fake('')
  const done: string[] = []
  const first = writeClipboardText('a')
  const second = writeClipboardText('b')
  void first.then(() => done.push('a'))
  void second.then(() => done.push('b'))
  await flushClipboard()
  assert.deepEqual(done, ['a', 'b'])
  assert.deepEqual(state.writes, ['a', 'b'])
  assert.equal(await first, true)
  assert.equal(await second, true)
})

test('flush waits for retries inside the queued write', async () => {
  const state = fake('')
  state.failWrites = 1
  setClipboardRetryDelays([1])
  const pending = writeClipboardText('late')
  await flushClipboard()
  assert.deepEqual(state.writes, ['late'])
  assert.equal(await pending, true)
})

test('reset restores the delays and the platform', async () => {
  const state = fake('')
  setClipboardPlatform('windows')
  setClipboardRetryDelays([])
  resetClipboard()
  assert.equal(await writeClipboardText('a\nb'), true)
  assert.deepEqual(state.writes, ['a\nb'])
})
