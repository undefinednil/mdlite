import { emit } from '@tauri-apps/api/event'
import { api } from '../api'
import { flushClipboard } from './clipboard'
import { contentHash, relPath } from './paths'
import { isWindowsPlatform } from './platform'
import { toggleEditPress } from './shortcuts'
import { physicalDropPoint } from './treeDrop'

export interface ShortcutCheck {
  id: string
  pass: boolean
  detail: string
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function waitFor<T extends Element>(selector: string, timeout = 3000): Promise<T> {
  const start = performance.now()
  while (performance.now() - start < timeout) {
    const element = document.querySelector<T>(selector)
    if (element) return element
    await wait(25)
  }
  throw new Error(`timed out waiting for ${selector}`)
}

async function waitGone(selector: string, timeout = 2000): Promise<void> {
  const start = performance.now()
  while (performance.now() - start < timeout) {
    if (!document.querySelector(selector)) return
    await wait(25)
  }
  throw new Error(`timed out waiting for ${selector} to close`)
}

function press(
  target: EventTarget | null,
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  if (!target) throw new Error('no keyboard target')
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  target.dispatchEvent(
    new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true, ...init }),
  )
  return event
}

function pressToggleEdit(target: EventTarget | null): KeyboardEvent {
  const { key, ctrlKey, shiftKey } = toggleEditPress()
  return press(target, key, { ctrlKey, shiftKey })
}

function treeRow(name: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>('.tree-row')].find((row) =>
      row.textContent?.includes(name),
    ) ?? null
  )
}

async function waitRow(name: string, timeout = 3000): Promise<HTMLElement> {
  const start = performance.now()
  while (performance.now() - start < timeout) {
    const row = treeRow(name)
    if (row) return row
    await wait(25)
  }
  throw new Error(`timed out waiting for tree row ${name}`)
}

function treeScroll(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.tree-scroll')
  if (!element) throw new Error('tree is not rendered')
  element.focus()
  return element
}

function editorContent(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.cm-content')
  if (!element) throw new Error('editor is not rendered')
  element.focus()
  return element
}

function scroller(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.cm-scroller')
  if (!element) throw new Error('editor scroller is not rendered')
  return element
}

function activeRowText(): string {
  const row = document.querySelector<HTMLElement>('.tree-scroll .tree-row.active')
  return row?.textContent?.trim() ?? ''
}

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

async function openFile(name: string): Promise<void> {
  const row = await waitRow(name)
  row.click()
  for (let index = 0; index < 60; index += 1) {
    const crumb = document.querySelector('.crumb')?.textContent ?? ''
    const tab = document.querySelector('.main-tab.active .main-tab-name')?.textContent ?? ''
    if (`${crumb} ${tab}`.includes(name)) {
      // The header changes before the document read settles.
      await wait(150)
      return
    }
    await wait(50)
  }
  throw new Error(`did not open ${name}`)
}

async function ensureEditMode(): Promise<HTMLElement> {
  if (!document.querySelector('.cm-editor')) {
    pressToggleEdit(document.querySelector('.markdown') ?? document.body)
    await waitFor('.cm-editor')
  }
  return editorContent()
}

async function ensureViewMode(): Promise<void> {
  if (document.querySelector('.cm-editor')) {
    pressToggleEdit(document.querySelector('.cm-editor') ?? document.body)
    for (let index = 0; index < 40 && document.querySelector('.cm-editor'); index += 1) {
      await wait(50)
    }
  }
  for (let index = 0; index < 60; index += 1) {
    if (document.querySelector('.markdown')) return
    await wait(50)
  }
  throw new Error(`view mode did not render: ${bodyDiagnostics()}`)
}

function bodyDiagnostics(): string {
  const active = document.querySelector('.main-tab.active .main-tab-name')?.textContent ?? ''
  const body = document.querySelector<HTMLElement>('.main-body')?.className ?? ''
  return JSON.stringify({
    tab: active,
    body,
    editor: Boolean(document.querySelector('.cm-editor')),
    markdown: Boolean(document.querySelector('.markdown')),
    folder: Boolean(document.querySelector('.folder-view')),
    notFound: Boolean(document.querySelector('.not-found')),
    settings: Boolean(document.querySelector('.settings')),
    trash: Boolean(document.querySelector('.trash-view')),
  })
}

async function waitForFileBody(): Promise<void> {
  for (let index = 0; index < 100; index += 1) {
    if (document.querySelector('.markdown, .cm-editor')) return
    await wait(50)
  }
  throw new Error(`file body did not render: ${bodyDiagnostics()}`)
}

function dirtyMark(): Element | null {
  return document.querySelector('.dirty-dot, .main-tab-dirty')
}

async function openPrompt(): Promise<{ dialog: HTMLElement; input: HTMLInputElement }> {
  const dialog = await waitFor<HTMLElement>('.dialog')
  const input = dialog.querySelector<HTMLInputElement>('input.text-input')
  if (!input) throw new Error('prompt input is missing')
  return { dialog, input }
}

export async function runShortcutChecks(): Promise<ShortcutCheck[]> {
  const checks: ShortcutCheck[] = []
  const record = async (id: string, run: () => Promise<unknown>) => {
    try {
      const detail = await run()
      checks.push({ id, pass: true, detail: detail ? String(detail) : 'ok' })
    } catch (error) {
      checks.push({ id, pass: false, detail: String(error) })
    }
  }

  const info = await api.info()
  const rootApi = api.forRoot(info.active[0] ?? info.roots[0]?.id ?? '')
  const long = Array.from({ length: 240 }, (_, index) => `line ${index}`).join('\n')
  const code = Array.from({ length: 240 }, (_, index) => `code line ${index}`).join('\n')
  await rootApi
    .save(relPath('long.md'), long, 0, 0, contentHash(''), true)
    .catch(() => undefined)
  await rootApi
    .save(relPath('code.txt'), code, 0, 0, contentHash(''), true)
    .catch(() => undefined)
  await rootApi
    .save(relPath('temp/keys/seed.md'), 'seed', 0, 0, contentHash(''), true)
    .catch(() => undefined)
  const diagram = ['```mermaid', 'graph LR', '  Alpha[node alpha] --> Beta[node beta]', '```', ''].join(
    '\n',
  )
  await rootApi
    .save(relPath('diagram.md'), diagram, 0, 0, contentHash(''), true)
    .catch(() => undefined)
  await rootApi
    .save(relPath('prompt.txt'), 'prompt one\n', 0, 0, contentHash(''), true)
    .catch(() => undefined)
  await rootApi
    .save(relPath('list.md'), '- list one\n- list two\n', 0, 0, contentHash(''), true)
    .catch(() => undefined)
  const internalLinks = `<!doctype html><html><head><meta charset="utf-8"></head><body><a id="internal" href="note.md">note</a><script>window.addEventListener('load', function () { setTimeout(function () { document.getElementById('internal').click() }, 250) })</script></body></html>`
  await rootApi
    .save(relPath('links-internal.html'), internalLinks, 0, 0, contentHash(''), true)
    .catch(() => undefined)
  const externalLinks = `<!doctype html><html><head><meta charset="utf-8"></head><body><a id="external" href="https://example.com/e2e-link">external</a><script>window.addEventListener('load', function () { setTimeout(function () { document.getElementById('external').click() }, 250) })</script></body></html>`
  await rootApi
    .save(relPath('links-external.html'), externalLinks, 0, 0, contentHash(''), true)
    .catch(() => undefined)
  await waitRow('long.md', 5000).catch(() => undefined)
  await waitRow('code.txt', 5000).catch(() => undefined)
  await waitRow('temp', 5000).catch(() => undefined)
  await waitRow('diagram.md', 5000).catch(() => undefined)
  await waitRow('prompt.txt', 5000).catch(() => undefined)
  await waitRow('list.md', 5000).catch(() => undefined)
  await waitRow('links-internal.html', 5000).catch(() => undefined)
  await waitRow('links-external.html', 5000).catch(() => undefined)

  await record('roots.multiple', async () => {
    const roots = [...document.querySelectorAll<HTMLElement>('.tree-row[data-path=""]')]
    if (roots.length < 2) throw new Error(`expected two root rows, found ${roots.length}`)
    const names = roots.map((row) => row.textContent?.trim() ?? '')
    if (!names.some((name) => name.includes('A')) || !names.some((name) => name.includes('B'))) {
      throw new Error(`unexpected root names: ${names.join(', ')}`)
    }
    await openFile('second.md')
    const crumb = document.querySelector('.crumb')?.textContent ?? ''
    const tab = document.querySelector('.main-tab.active .main-tab-name')?.textContent ?? ''
    if (!`${crumb} ${tab}`.includes('second.md')) {
      throw new Error('the second root file did not open')
    }
    return 'two roots are listed and the second root opens files'
  })

  await record('roots.edit', async () => {
    const root = [...document.querySelectorAll<HTMLElement>('.tree-row[data-path=""]')].find((item) =>
      item.textContent?.includes('B'),
    )
    if (!root) throw new Error('the second root row is missing')
    const rootId = root.dataset.rootId
    root.click()
    await wait(150)
    const tree = treeScroll()
    press(tree, 'a')
    const { dialog, input } = await openPrompt()
    setInput(input, 'second-created.md')
    dialog.querySelector<HTMLButtonElement>('.btn.primary')?.click()
    await waitGone('.dialog')
    const row = await waitRow('second-created.md')
    if (row.dataset.rootId !== rootId) throw new Error('the new file landed in the wrong root')
    return 'the second root creates files in its own vault'
  })

  await record('roots.toggle', async () => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    const toggle = await waitFor<HTMLInputElement>('input[aria-label="Show B in the file tree"]')
    if (!toggle.checked) throw new Error('the second root should start active')
    toggle.click()
    await wait(400)
    if (document.querySelectorAll('.tree-row[data-path=""]').length !== 0) {
      throw new Error('hiding the second root left a root row')
    }
    toggle.click()
    await wait(400)
    if (document.querySelectorAll('.tree-row[data-path=""]').length !== 2) {
      throw new Error('showing a root did not restore its rows')
    }
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'root visibility toggles the root rows'
  })

  await record('roots.search', async () => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    const toggle = await waitFor<HTMLInputElement>('input[aria-label="Include B in search"]')
    if (!toggle.checked) throw new Error('the second root should start searchable')
    toggle.click()
    await wait(400)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')

    press(treeScroll(), 'e', { ctrlKey: true })
    const palette = await waitFor<HTMLElement>('.palette')
    const input = palette.querySelector<HTMLInputElement>('.palette-input')
    if (!input) throw new Error('file palette did not open')
    setInput(input, 'second')
    await wait(150)
    if (palette.querySelectorAll('.palette-item').length !== 0) {
      throw new Error('search still lists a file from the excluded root')
    }
    press(input, 'Escape')
    await waitGone('.palette')

    gear.click()
    const reopened = await waitFor<HTMLElement>('.settings')
    const restore = await waitFor<HTMLInputElement>('input[aria-label="Include B in search"]')
    if (restore.checked) throw new Error('the search switch did not stay off')
    restore.click()
    await wait(400)
    press(reopened, 'w', { ctrlKey: true })
    await waitGone('.settings')

    press(treeScroll(), 'e', { ctrlKey: true })
    const again = await waitFor<HTMLElement>('.palette')
    const againInput = again.querySelector<HTMLInputElement>('.palette-input')
    if (!againInput) throw new Error('file palette did not open')
    setInput(againInput, 'second')
    await wait(150)
    if (again.querySelectorAll('.palette-item').length === 0) {
      throw new Error('search did not list the included root again')
    }
    press(againInput, 'Escape')
    await waitGone('.palette')
    return 'root search toggles the finder results'
  })

  await record('sidebar.focus', async () => {
    const tree = treeScroll()
    const row = await waitRow('note.md')
    row.click()
    await waitForFileBody()
    await wait(200)
    if (!document.activeElement?.classList.contains('tree-scroll')) {
      throw new Error(
        `a sidebar click left focus on ${document.activeElement?.className ?? 'nothing'}`,
      )
    }
    press(tree, 'e', { ctrlKey: true })
    const palette = await waitFor<HTMLElement>('.palette')
    const input = palette.querySelector<HTMLInputElement>('.palette-input')
    if (!input) throw new Error('file palette input is missing')
    setInput(input, 'long.md')
    await wait(150)
    press(input, 'Enter')
    await waitGone('.palette')
    await waitFor('.markdown[data-path="long.md"], .cm-editor')
    await wait(150)
    const active = document.activeElement
    if (!active || active.classList.contains('tree-scroll') || !active.closest('.main')) {
      throw new Error(
        `opening from the finder did not focus the main area: ${active?.className ?? 'nothing'}`,
      )
    }
    return 'sidebar clicks keep tree focus; the finder focuses the main area'
  })

  await record('app.focusTree', async () => {
    await openFile('note.md')
    const content = await ensureEditMode()
    press(content, 'h', { ctrlKey: true })
    await wait(80)
    if (!document.activeElement?.classList.contains('tree-scroll')) {
      throw new Error(`focus stayed on ${document.activeElement?.className ?? 'nothing'}`)
    }
    return 'editor -> tree'
  })

  await record('app.focusMain', async () => {
    const tree = treeScroll()
    press(tree, 'l', { ctrlKey: true })
    await wait(80)
    if (!document.activeElement?.closest('.cm-editor')) {
      throw new Error(`focus stayed on ${document.activeElement?.className ?? 'nothing'}`)
    }
    return 'tree -> editor'
  })

  await record('app.findFile', async () => {
    const tree = treeScroll()
    press(tree, 'e', { ctrlKey: true })
    const palette = await waitFor<HTMLElement>('.palette')
    const input = palette.querySelector<HTMLInputElement>('.palette-input')
    if (!input?.placeholder.includes('Fuzzy')) throw new Error('file palette did not open')
    setInput(input, 'note')
    await wait(80)
    press(input, 'u', { ctrlKey: true })
    await wait(80)
    if (input.value !== '') throw new Error('Ctrl+U did not clear the file finder')
    press(input, 'Escape')
    await waitGone('.palette')

    const content = await ensureEditMode()
    press(content, 'e', { ctrlKey: true })
    const editing = await waitFor<HTMLElement>('.palette')
    const editingInput = editing.querySelector<HTMLInputElement>('.palette-input')
    if (!editingInput?.placeholder.includes('Fuzzy')) {
      throw new Error('file palette did not open in edit mode')
    }
    press(editingInput, 'Escape')
    await waitGone('.palette')
    return 'file palette from tree and editor'
  })

  await record('app.searchContent', async () => {
    const tree = treeScroll()
    press(tree, 'g', { ctrlKey: true })
    const palette = await waitFor<HTMLElement>('.palette')
    const input = palette.querySelector<HTMLInputElement>('.palette-input')
    if (!input?.placeholder.includes('Search')) throw new Error('content palette did not open')
    setInput(input, 'line 42')
    await waitFor('.palette-match', 5000)
    const group = [...palette.querySelectorAll<HTMLElement>('.palette-file')].find((element) =>
      element.textContent?.includes('long.md'),
    )
    const row = group?.nextElementSibling as HTMLElement | null | undefined
    if (!row) throw new Error('no search result row for long.md')
    row.click()
    await waitFor('.markdown[data-path="long.md"] mark.jump-hit', 5000)
    await waitGone('.markdown mark.jump-hit', 6000)
    const view = document.querySelector<HTMLElement>('.markdown[data-path="long.md"]')
    if (!view?.textContent?.includes('line 42')) throw new Error('the jump lost the match text')

    const content = await ensureEditMode()
    const editorScroller = document.querySelector<HTMLElement>('.cm-scroller')
    if (!editorScroller) throw new Error('editor scroller is not rendered')
    editorScroller.scrollTop = 0
    press(content, 'g', { ctrlKey: true })
    const inEditor = await waitFor<HTMLElement>('.palette')
    const editorInput = inEditor.querySelector<HTMLInputElement>('.palette-input')
    if (!editorInput?.placeholder.includes('Search')) {
      throw new Error('content palette did not open in edit mode')
    }
    setInput(editorInput, 'line 200')
    await waitFor('.palette-match', 5000)
    const editorGroup = [...inEditor.querySelectorAll<HTMLElement>('.palette-file')].find((element) =>
      element.textContent?.includes('long.md'),
    )
    const editorRow = editorGroup?.nextElementSibling as HTMLElement | null | undefined
    if (!editorRow) throw new Error('no editor search result row for long.md')
    editorRow.click()
    for (let index = 0; index < 60; index += 1) {
      if (editorScroller.scrollTop > 500) break
      if (index === 59) {
        throw new Error(`the editor did not jump to the match (scrollTop ${Math.round(editorScroller.scrollTop)})`)
      }
      await wait(50)
    }
    await waitGone('.palette')

    // A file that is not open yet must land in view in the editor; the
    // remembered-scroll restore must not pull the view back to the top.
    press(document.querySelector('.cm-content') ?? document.body, 'g', { ctrlKey: true })
    const codePalette = await waitFor<HTMLElement>('.palette')
    const codeInput = codePalette.querySelector<HTMLInputElement>('.palette-input')
    if (!codeInput) throw new Error('content palette input is missing')
    setInput(codeInput, 'code line 200')
    await waitFor('.palette-match', 5000)
    const codeGroup = [...codePalette.querySelectorAll<HTMLElement>('.palette-file')].find((element) =>
      element.textContent?.includes('code.txt'),
    )
    const codeRow = codeGroup?.nextElementSibling as HTMLElement | null | undefined
    if (!codeRow) throw new Error('no search result row for code.txt')
    codeRow.click()
    let codeScroll = -1
    for (let index = 0; index < 80; index += 1) {
      codeScroll = document.querySelector<HTMLElement>('.cm-scroller')?.scrollTop ?? -1
      if (codeScroll > 500) break
      if (index === 79) {
        throw new Error(`code.txt did not scroll to the match (scrollTop ${Math.round(codeScroll)})`)
      }
      await wait(50)
    }
    await waitGone('.palette')

    // Leave the suite on the Markdown note in edit mode, the state the
    // following checks start from.
    await openFile('long.md')
    await ensureEditMode()
    return 'content palette, view highlight, editor line jump on a fresh file, highlight clear'
  })

  await record('app.find', async () => {
    if (!document.querySelector('.markdown')) {
      const content = await ensureEditMode()
      pressToggleEdit(content)
      await waitFor('.markdown')
    }
    press(document.querySelector('.markdown') ?? document.body, 'f', { ctrlKey: true })
    const bar = await waitFor<HTMLElement>('.find-bar')
    const input = bar.querySelector<HTMLInputElement>('.find-bar-input')
    if (!input) throw new Error('find bar input is missing')
    setInput(input, 'e')
    await wait(120)
    const count = bar.querySelector<HTMLElement>('.find-bar-count')?.textContent ?? ''
    press(input, 'Escape')
    await waitGone('.find-bar')
    return `count ${count}`
  })

  await record('find.bottom', async () => {
    await openFile('long.md')
    await ensureViewMode()
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('the main area is missing')
    body.scrollTop = body.scrollHeight
    await wait(250)
    const max = body.scrollHeight - body.clientHeight
    if (body.scrollTop < max - 5) throw new Error('could not scroll to the bottom')
    press(document.querySelector('.markdown') ?? document.body, 'f', { ctrlKey: true })
    const input = await waitFor<HTMLInputElement>('.find-bar-input')
    setInput(input, 'line 0')
    const samples: number[] = []
    for (let index = 0; index < 20; index += 1) {
      samples.push(Math.round(body.scrollTop))
      await wait(50)
    }
    const active = document.querySelector<HTMLElement>('.find-active')
    if (!active) throw new Error('find found no match')
    const box = body.getBoundingClientRect()
    const rect = active.getBoundingClientRect()
    if (rect.bottom < box.top || rect.top > box.bottom) {
      throw new Error(
        `the match stayed out of view: scroll ${samples.join(',')} max ${Math.round(max)}`,
      )
    }
    if (body.scrollTop > max - 100) {
      throw new Error(`find settled back at the bottom: ${Math.round(body.scrollTop)} / ${Math.round(max)}`)
    }
    press(input, 'Escape')
    await waitGone('.find-bar')
    return `find jumped from the bottom to its match (${samples[0]} -> ${Math.round(body.scrollTop)})`
  })

  await record('app.toggleEdit', async () => {
    const content = await ensureEditMode()
    pressToggleEdit(content)
    await waitGone('.cm-editor')
    await waitFor('.markdown')
    pressToggleEdit(document.querySelector('.markdown') ?? document.body)
    await waitFor('.cm-editor')
    return 'view <-> edit'
  })

  await record('app.save', async () => {
    const content = await ensureEditMode()
    press(content, 's', { ctrlKey: true })
    await wait(150)
    if (document.querySelector('.dialog')) throw new Error('save opened an unexpected dialog')
    return 'clean save'
  })

  await record('vim.editorFocusClipboard', async () => {
    const { readText, writeText } = await import('@tauri-apps/plugin-clipboard-manager')
    const saved = await readText().catch(() => '')
    try {
      await openFile('note.md')
      const content = await ensureEditMode()
      press(content, 'Escape')
      await wait(80)
      await writeText('old clipboard')
      content.blur()
      await wait(30)
      content.focus()
      await wait(200)
      await writeText('dialog-copied-name.md')
      document.querySelector<HTMLElement>('.tree-scroll')?.focus()
      await wait(40)
      content.focus()
      await wait(250)
      press(content, 'p')
      await wait(200)
      const text = document.querySelector('.cm-content')?.textContent ?? ''
      if (!text.includes('dialog-copied-name.md')) {
        throw new Error('p pasted the stale clipboard instead of the dialog copy')
      }
      press(content, 'u')
      await wait(120)
      return 'focusing the editor refreshed the clipboard before p'
    } finally {
      await writeText(saved).catch(() => undefined)
    }
  })

  await record('vim.paste', async () => {
    const { readText, writeText } = await import('@tauri-apps/plugin-clipboard-manager')
    const saved = await readText().catch(() => '')
    try {
      await openFile('note.md')
      const content = await ensureEditMode()
      press(content, 'Escape')
      await wait(50)
      const line = (document.querySelector('.cm-line')?.textContent ?? '').trim()
      if (!line) throw new Error('note.md is empty')
      press(content, 'y')
      press(content, 'y')
      await wait(300)
      const clipboard = (await readText().catch(() => '')) ?? ''
      if (!clipboard.includes(line)) throw new Error('the yank did not reach the system clipboard')
      press(content, 'p')
      await wait(250)
      const text = document.querySelector('.cm-content')?.textContent ?? ''
      if (text.split(line).length - 1 < 2) throw new Error('paste did not add the yanked line')
      press(content, 'u')
      await wait(150)
      const restored = document.querySelector('.cm-content')?.textContent ?? ''
      if (restored.split(line).length - 1 > 1) throw new Error('undo did not remove the paste')
      press(content, 'p')
      await wait(700)
      press(content, 'p')
      await wait(700)
      const twice = document.querySelector('.cm-content')?.textContent ?? ''
      if (twice.split(line).length - 1 < 3) throw new Error('two pastes did not both land')
      press(content, 'u')
      await wait(250)
      const once = document.querySelector('.cm-content')?.textContent ?? ''
      if (once.split(line).length - 1 !== 2) throw new Error('undo removed both pastes')
      press(content, 'g')
      press(content, 'g')
      await wait(100)
      press(content, '"')
      press(content, '*')
      press(content, 'd')
      press(content, 'd')
      await wait(300)
      const deleted = (await readText().catch(() => '')) ?? ''
      if (!deleted.includes(line)) {
        throw new Error('a delete to the clipboard did not reach the system clipboard')
      }
      press(content, 'u')
      await wait(150)
      return 'yy wrote the clipboard, p pasted from the register, undo took one paste and a delete kept its line'
    } finally {
      await writeText(saved).catch(() => undefined)
    }
  })

  await record('vim.leaderDelete', async () => {
    const { readText } = await import('@tauri-apps/plugin-clipboard-manager')
    await openFile('note.md')
    const content = await ensureEditMode()
    press(content, 'Escape')
    press(content, 'g')
    press(content, 'g')
    await wait(120)
    const line = (document.querySelector('.cm-activeLine')?.textContent ?? '').trim()
    if (!line) throw new Error('the active line is empty')
    press(content, ' ')
    await wait(80)
    press(content, 'd')
    await wait(400)
    const clip = (await readText().catch(() => '')) ?? ''
    if (!clip.includes(line)) {
      throw new Error(`leader-d did not copy the deleted line (clipboard: ${clip.slice(0, 40)})`)
    }
    press(content, 'u')
    await wait(150)
    return 'leader-d deleted the line and copied it to the system clipboard'
  })

  await record('vim.quotePaste', async () => {
    const { readText, writeText } = await import('@tauri-apps/plugin-clipboard-manager')
    const saved = await readText().catch(() => '')
    try {
      await openFile('note.md')
      const content = await ensureEditMode()
      press(content, 'Escape')
      press(content, 'g')
      press(content, 'g')
      await writeText('KNOWN')
      await wait(100)
      window.dispatchEvent(new Event('focus'))
      await wait(200)
      press(content, '"')
      press(content, '+')
      press(content, 'p')
      await wait(100)
      const pasted = document.querySelector('.cm-content')?.textContent ?? ''
      if ((pasted.match(/KNOWN/g) ?? []).length !== 1) {
        throw new Error('the + paste did not insert exactly once')
      }
      press(content, 'u')
      await wait(150)
      if ((document.querySelector('.cm-content')?.textContent ?? '').includes('KNOWN')) {
        throw new Error('undo did not remove the + paste')
      }
      return '+ pasted synchronously from the clipboard register'
    } finally {
      await writeText(saved).catch(() => undefined)
    }
  })

  await record('vim.write', async () => {
    await openFile('note.md')
    const content = await ensureEditMode()
    press(content, 'Escape')
    press(content, 'g')
    press(content, 'g')
    await wait(50)
    press(content, 'x')
    await wait(100)
    if (!dirtyMark()) throw new Error('edit did not mark the file dirty')
    press(content, ':')
    const input = await waitFor<HTMLInputElement>('.cm-vim-panel input')
    input.value = 'w'
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    Object.defineProperty(enter, 'keyCode', { value: 13 })
    input.dispatchEvent(enter)
    await wait(300)
    if (dirtyMark()) throw new Error(':w did not save the file')
    if (document.querySelector('.dialog')) throw new Error(':w opened a dialog')
    return ':w saved the open file'
  })

  await record('editor.listColor', async () => {
    await openFile('list.md')
    const content = await ensureEditMode()
    press(content, 'Escape')
    let colors: string[] = []
    for (let index = 0; index < 60; index += 1) {
      const line = [...document.querySelectorAll<HTMLElement>('.cm-line')].find((element) =>
        element.textContent?.includes('list one'),
      )
      if (line) {
        const nodes = [line, ...line.querySelectorAll<HTMLElement>('*')]
        colors = nodes.map((node) => getComputedStyle(node).color)
        if (colors.includes('rgb(217, 119, 6)')) break
      }
      await wait(50)
    }
    if (!colors.includes('rgb(217, 119, 6)')) {
      throw new Error(`list item is not yellow: ${colors.join(', ')}`)
    }
    return 'list items use the yellow markdown color'
  })

  await record('editor.find', async () => {
    await openFile('long.md')
    const content = await ensureEditMode()
    press(content, 'f', { ctrlKey: true })
    const panel = await waitFor<HTMLElement>('.cm-panel.cm-search')
    const input = panel.querySelector<HTMLInputElement>('input[name=search]')
    if (!input) throw new Error('search input is missing')
    setInput(input, 'line 1')
    await wait(150)
    const next = panel.querySelector<HTMLButtonElement>('button[name=next]')
    if (!next) throw new Error('next button is missing')
    next.click()
    await wait(200)
    if (!document.querySelector('.cm-searchMatch')) throw new Error('search did not highlight matches')
    if (document.querySelector('.cm-searchMatch-selected')) {
      throw new Error('search next left a range selection')
    }
    const panels = panel.closest('.cm-panels')
    if (!panels?.classList.contains('cm-panels-top')) {
      throw new Error('search panel is not in the top panel')
    }
    if (getComputedStyle(panels).position !== 'absolute') {
      throw new Error('search panel is not floating')
    }
    if (getComputedStyle(panel).borderRadius !== '8px') {
      throw new Error('search panel is not styled')
    }
    press(input, 'Escape')
    await wait(100)
    return 'editor search panel'
  })

  await record('vim.search', async () => {
    const content = editorContent()
    press(content, '/')
    const prompt = await waitFor<HTMLElement>('.cm-vim-panel')
    const panels = prompt.closest('.cm-panels')
    if (!panels?.classList.contains('cm-panels-bottom')) {
      throw new Error('vim search prompt moved out of the bottom panel')
    }
    const input = prompt.querySelector<HTMLInputElement>('input')
    press(input ?? content, 'Escape')
    await wait(100)
    return 'vim search prompt stays at the bottom'
  })

  await record('html.preview', async () => {
    await openFile('page.html')
    const frame = await waitFor<HTMLIFrameElement>('.html-view iframe')
    const srcdoc = frame.getAttribute('srcdoc') ?? ''
    if (frame.getAttribute('src')) throw new Error('the preview should use srcdoc')
    if (!srcdoc.includes('<base href=')) throw new Error('the preview has no base URL')
    if (!srcdoc.includes('data-mdlite-scroll')) throw new Error('the preview has no scroll bridge')
    if (!srcdoc.includes('mdlite-zoom')) throw new Error('the preview has no zoom')
    if (frame.title !== 'page.html') throw new Error(`unexpected iframe title ${frame.title}`)
    if (frame.getAttribute('sandbox')?.includes('allow-same-origin')) {
      throw new Error('the iframe must not be same-origin')
    }
    await waitFor('.html-frame.loaded')
    if (!document.querySelector('.main-body')?.classList.contains('full')) {
      throw new Error('HTML view did not use the full width')
    }
    if (!document.activeElement?.classList.contains('tree-scroll')) {
      throw new Error('a sidebar click opening an HTML file left the sidebar')
    }
    press(treeScroll(), 'l', { ctrlKey: true })
    await wait(100)
    if (document.activeElement !== frame) throw new Error('the preview did not take focus')
    const main = document.querySelector<HTMLElement>('.main-body')
    if (!main) throw new Error('the main area is not rendered')
    main.focus()
    const ratio = () => Number(frame.dataset.scrollRatio ?? '0')
    // The preview scrolls smoothly unless reduced motion is on, so poll for the
    // target instead of guessing how long the animation takes on this machine.
    const waitRatio = async (reached: (value: number) => boolean) => {
      for (let index = 0; index < 60 && !reached(ratio()); index += 1) await wait(50)
    }
    press(main, 'j')
    await waitRatio((value) => value > 0)
    if (!(ratio() > 0)) {
      throw new Error(`j did not scroll the preview (${frame.dataset.scrollRatio ?? 'none'})`)
    }
    press(main, 'G', { shiftKey: true })
    await waitRatio((value) => value >= 0.99)
    if (ratio() < 0.99) {
      throw new Error(`G did not reach the bottom (${frame.dataset.scrollRatio ?? 'none'})`)
    }
    press(main, 'g')
    press(main, 'g')
    await waitRatio((value) => value <= 0.01)
    if (ratio() > 0.01) {
      throw new Error(`gg did not reach the top (${frame.dataset.scrollRatio ?? 'none'})`)
    }
    return 'sandboxed srcdoc preview scrolls with j, G and gg'
  })

  await record('html.find', async () => {
    await openFile('page.html')
    await waitFor('.html-frame.loaded')
    const main = document.querySelector<HTMLElement>('.main-body')
    if (!main) throw new Error('the main area is not rendered')
    main.focus()
    press(main, 'f', { ctrlKey: true })
    const input = await waitFor<HTMLInputElement>('.find-bar-input')
    setInput(input, 'line 42')
    let count = ''
    for (let index = 0; index < 80; index += 1) {
      count = document.querySelector<HTMLElement>('.find-bar-count')?.textContent ?? ''
      if (count === '1 / 1') break
      await wait(50)
    }
    if (count !== '1 / 1') throw new Error(`unexpected HTML match count: ${count}`)
    const frame = document.querySelector<HTMLIFrameElement>('.html-frame')
    const ratio = () => Number(frame?.dataset.scrollRatio ?? '0')
    for (let index = 0; index < 40 && ratio() <= 0; index += 1) await wait(50)
    if (!(ratio() > 0)) {
      throw new Error(`the preview did not scroll to the match (${frame?.dataset.scrollRatio})`)
    }
    press(input, 'Escape')
    await wait(200)
    if (document.querySelector('.find-bar')) throw new Error('the find bar did not close')
    const cleared = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMessage)
        reject(new Error('the preview did not answer the find state request'))
      }, 2000)
      const onMessage = (event: MessageEvent) => {
        const data = event.data as { source?: string; type?: string; total?: unknown } | null
        if (!data || data.source !== 'mdlite-html' || data.type !== 'find-state') return
        clearTimeout(timer)
        window.removeEventListener('message', onMessage)
        resolve(Number(data.total) === 0)
      }
      window.addEventListener('message', onMessage)
      frame?.contentWindow?.postMessage({ source: 'mdlite', type: 'find-state' }, '*')
    })
    if (!cleared) throw new Error('the preview kept its find highlight')
    return `rendered HTML search found ${count}, scrolled and cleared`
  })

  await record('html.links', async () => {
    await openFile('links-internal.html')
    await waitFor('.html-frame.loaded')
    let opened = ''
    for (let index = 0; index < 80; index += 1) {
      const tab = document.querySelector('.main-tab.active .main-tab-name')?.textContent ?? ''
      const crumb = document.querySelector('.crumb')?.textContent ?? ''
      if (`${crumb} ${tab}`.includes('note.md')) {
        opened = 'note.md'
        break
      }
      await wait(50)
    }
    if (opened !== 'note.md') {
      throw new Error(`an internal HTML link did not open the note (got ${opened || 'nothing'})`)
    }

    const originalOpenUrl = api.openUrl
    const urls: string[] = []
    api.openUrl = async (url: string) => {
      urls.push(url)
    }
    try {
      await openFile('links-external.html')
      await waitFor('.html-frame.loaded')
      for (let index = 0; index < 80 && !urls.length; index += 1) await wait(50)
      if (!urls.includes('https://example.com/e2e-link')) {
        throw new Error(`an external HTML link did not reach the browser (${urls.join(', ')})`)
      }
    } finally {
      api.openUrl = originalOpenUrl
    }
    return 'HTML links open files in mdlite and send http links to the browser'
  })

  await record('pdf.view', async () => {
    await openFile('sample.pdf')
    const view = await waitFor<HTMLElement>('.pdf-view', 8000)
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('the main area is missing')
    if (!body.classList.contains('full')) {
      throw new Error('the PDF view should use the full main area width')
    }
    const pages = await waitFor<HTMLElement>('.pdf-pages', 8000)
    const page = await waitFor<HTMLElement>('.pdf-page', 8000)
    const canvas = await waitFor<HTMLCanvasElement>('.pdf-canvas', 8000)
    for (let index = 0; index < 100 && canvas.width < 100; index += 1) await wait(50)
    if (canvas.width < 100) throw new Error(`the PDF canvas stayed ${canvas.width}px wide`)
    let text = ''
    for (let index = 0; index < 100; index += 1) {
      text = page.querySelector<HTMLElement>('.pdf-text-layer')?.textContent ?? ''
      if (text.includes('Hello PDF')) break
      await wait(50)
    }
    if (!text.includes('Hello PDF')) throw new Error('the PDF text layer is empty')
    const thumbnails = await waitFor<HTMLElement>('.pdf-thumbs', 4000)
    const rows = thumbnails.querySelectorAll<HTMLElement>('.pdf-thumb')
    if (rows.length !== 2) throw new Error(`expected 2 page thumbnails, found ${rows.length}`)
    for (let index = 0; index < 60 && !thumbnails.querySelector('.pdf-thumb-canvas'); index += 1) {
      await wait(50)
    }
    if (!thumbnails.querySelector('.pdf-thumb-canvas')) {
      throw new Error('the thumbnails did not render')
    }
    const active = () =>
      document.querySelector('.pdf-thumb.active')?.getAttribute('aria-label') ?? ''
    if (active() !== 'Page 1') throw new Error(`unexpected active thumbnail: ${active()}`)
    const before = page.getBoundingClientRect().width
    const available = pages.clientWidth - 48
    if (Math.abs(before - available) > 2) {
      throw new Error(`the PDF page is ${Math.round(before)}px in a ${available}px column`)
    }
    rows[1]?.click()
    for (let index = 0; index < 40 && active() !== 'Page 2'; index += 1) await wait(50)
    if (active() !== 'Page 2') throw new Error(`clicking a thumbnail left ${active()} active`)
    if (!(body.scrollTop > 100)) throw new Error('clicking a thumbnail did not scroll the PDF')
    const railTop = thumbnails.getBoundingClientRect().top
    const bodyTop = body.getBoundingClientRect().top
    if (Math.abs(railTop - bodyTop) > 2) {
      throw new Error(`the thumbnail rail did not stay pinned: ${railTop} vs ${bodyTop}`)
    }
    if (Math.abs(thumbnails.clientHeight - body.clientHeight) > 1) {
      throw new Error('the thumbnail rail does not match the main area height')
    }
    press(view, '=', { ctrlKey: true })
    await wait(300)
    const after = page.getBoundingClientRect().width
    if (!(after > before + 1)) throw new Error(`PDF zoom did not grow the page: ${before} -> ${after}`)
    press(view, '0', { ctrlKey: true })
    await wait(200)
    return `PDF filled the width with ${rows.length} thumbnails, jumped to page 2 and zoomed`
  })

  await record('pdf.viewMenu', async () => {
    await openFile('sample.pdf')
    await waitFor('.pdf-page', 8000)
    const view = document.querySelector<HTMLElement>('.pdf-view')
    if (!view) throw new Error('the PDF view is missing')
    const openMenu = async () => {
      view.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 240,
          clientY: 200,
        }),
      )
      return waitFor<HTMLElement>('.context-menu')
    }
    const choose = async (label: string) => {
      const menu = await openMenu()
      const item = [...menu.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
        button.textContent?.includes(label),
      )
      if (!item) throw new Error(`the PDF menu item "${label}" is missing`)
      item.click()
      await wait(300)
    }
    const pageOf = (number: number) =>
      document.querySelector<HTMLElement>(`.pdf-page[data-pdf-page="${number}"]`)
    const top = (node: HTMLElement) => Math.round(node.getBoundingClientRect().top)
    const left = (node: HTMLElement) => Math.round(node.getBoundingClientRect().left)
    const body = document.querySelector<HTMLElement>('.main-body')

    await choose('Two pages')
    const one = pageOf(1)
    const two = pageOf(2)
    if (!one || !two) throw new Error('two pages are not rendered')
    if (Math.abs(top(one) - top(two)) > 2 || left(two) <= left(one)) {
      throw new Error('the pages are not side by side')
    }
    if (body && body.scrollWidth > body.clientWidth + 1) {
      throw new Error(
        `two-page view overflows horizontally: ${body.scrollWidth} in ${body.clientWidth}`,
      )
    }

    await choose('Cover page alone')
    const coverOne = pageOf(1)
    const coverTwo = pageOf(2)
    if (!coverOne || !coverTwo || !(top(coverTwo) > top(coverOne) + 50)) {
      throw new Error('the cover page is not alone on its row')
    }

    await choose('Cover page alone')
    await choose('Reverse pairs')
    const reverseOne = pageOf(1)
    const reverseTwo = pageOf(2)
    if (!reverseOne || !reverseTwo || !(left(reverseTwo) < left(reverseOne))) {
      throw new Error('the pair is not reversed')
    }

    await choose('Reverse pairs')
    await choose('Two pages')
    const stackedOne = pageOf(1)
    const stackedTwo = pageOf(2)
    if (!stackedOne || !stackedTwo || Math.abs(top(stackedOne) - top(stackedTwo)) <= 2) {
      throw new Error('the pages stayed side by side')
    }

    await choose('Show thumbnails')
    if (document.querySelector('.pdf-thumbs')) throw new Error('the thumbnail rail did not hide')
    await choose('Show thumbnails')
    if (!document.querySelector('.pdf-thumbs')) throw new Error('the thumbnail rail did not show')

    // The shortcuts must work without clicking into the PDF first.
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    press(document.body, 'ArrowRight')
    await wait(400)
    const nextPage = document.querySelector('.pdf-thumb.active')?.getAttribute('aria-label') ?? ''
    if (nextPage !== 'Page 2') throw new Error(`ArrowRight left ${nextPage} active`)
    press(document.body, 'ArrowLeft')
    await wait(400)
    const previousPage = document.querySelector('.pdf-thumb.active')?.getAttribute('aria-label') ?? ''
    if (previousPage !== 'Page 1') throw new Error(`ArrowLeft left ${previousPage} active`)

    press(document.body, '=', { ctrlKey: true })
    await wait(300)
    await choose('Fit page')
    const fitted = pageOf(1)?.getBoundingClientRect()
    if (
      !body ||
      !fitted ||
      fitted.height > body.clientHeight + 1 ||
      fitted.width > body.clientWidth + 1
    ) {
      throw new Error('Fit page did not fit the page inside the viewport')
    }

    // A tall page makes the height the tight edge: Fit page must touch both.
    await openFile('tall.pdf')
    let tallView: HTMLElement | null = null
    for (let index = 0; index < 80; index += 1) {
      const candidate = document.querySelector<HTMLElement>('.pdf-view')
      if (candidate?.getAttribute('aria-label') === 'tall.pdf') {
        tallView = candidate
        break
      }
      await wait(50)
    }
    if (!tallView) throw new Error('the tall PDF did not open')
    await waitFor('.pdf-page', 8000)
    tallView.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 240, clientY: 200 }),
    )
    const tallMenu = await waitFor<HTMLElement>('.context-menu')
    const fitItem = [...tallMenu.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Fit page'),
    )
    if (!fitItem) throw new Error('the tall PDF menu has no Fit page item')
    fitItem.click()
    for (let index = 0; index < 120; index += 1) {
      const box = pageOf(1)?.getBoundingClientRect()
      if (box && box.height > 0 && box.height > box.width) break
      await wait(50)
    }
    let gapTop = Number.POSITIVE_INFINITY
    let gapBottom = Number.POSITIVE_INFINITY
    for (let index = 0; index < 40; index += 1) {
      const box = pageOf(1)?.getBoundingClientRect()
      const area = document.querySelector<HTMLElement>('.main-body')?.getBoundingClientRect()
      if (box && area && box.height > 0) {
        gapTop = Math.round(box.top - area.top)
        gapBottom = Math.round(area.bottom - box.bottom)
        if (Math.abs(gapTop) <= 1 && Math.abs(gapBottom) <= 1) break
      }
      await wait(50)
    }
    if (Math.abs(gapTop) > 1 || Math.abs(gapBottom) > 1) {
      throw new Error(`Fit page left ${gapTop}px above and ${gapBottom}px below the page`)
    }
    return 'the PDF menu controls the layout, the rail, arrows and a full-height fit'
  })

  await record('pdf.find', async () => {
    await openFile('sample.pdf')
    await waitFor('.pdf-page', 8000)
    const view = document.querySelector<HTMLElement>('.pdf-view')
    if (!view) throw new Error('the PDF view is missing')
    view.focus()
    press(view, 'f', { ctrlKey: true })
    const input = await waitFor<HTMLInputElement>('.find-bar-input')
    setInput(input, 'Hello')
    let count = ''
    for (let index = 0; index < 80; index += 1) {
      count = document.querySelector<HTMLElement>('.find-bar-count')?.textContent ?? ''
      if (count === '1 / 1') break
      await wait(50)
    }
    if (count !== '1 / 1') throw new Error(`unexpected PDF match count: ${count}`)
    const highlighted = () => document.querySelector('.pdf-find-hit') !== null
    for (let index = 0; index < 80 && !highlighted(); index += 1) await wait(50)
    if (!highlighted()) throw new Error('the PDF match was not highlighted')
    if (document.activeElement !== input) throw new Error('the PDF search lost focus')
    press(input, 'Escape')
    await wait(300)
    if (highlighted()) throw new Error('the PDF highlight was not cleared')
    if (document.querySelector('.find-bar')) throw new Error('the find bar did not close')
    return 'PDF text search highlighted the match, kept focus and cleared on close'
  })

  await record('pen.editorZoom', async () => {
    await openFile('code.txt')
    const body = document.querySelector<HTMLElement>('.main-body')
    const content = document.querySelector<HTMLElement>('.main-zoom')
    const scroller = document.querySelector<HTMLElement>('.cm-scroller')
    if (!body || !content || !scroller) throw new Error('editor is missing')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const canvas = await waitFor<HTMLCanvasElement>('.pen-canvas')
    canvas.setPointerCapture = () => {}
    canvas.hasPointerCapture = () => false
    canvas.releasePointerCapture = () => {}
    scroller.scrollTop = 300
    await wait(120)
    const rect1 = content.getBoundingClientRect()
    const zoom1 = parseFloat(content.style.zoom || '1')
    const scroll1 = scroller.scrollTop
    const canvasRect = canvas.getBoundingClientRect()
    const startX = rect1.left + 200
    const startY = canvasRect.top + 200
    const endX = startX + 80
    const endY = startY
    const pointer = (type: string, x: number, y: number) => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      )
    }
    pointer('pointerdown', startX, startY)
    pointer('pointermove', endX, endY)
    pointer('pointerup', endX, endY)
    await wait(120)
    const pixel = (x: number, y: number) => {
      const ctx = canvas.getContext('2d')
      const dpr = window.devicePixelRatio || 1
      const px = Math.round((x - canvasRect.left) * dpr)
      const py = Math.round((y - canvasRect.top) * dpr)
      if (!ctx) return -1
      let max = 0
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dy = -2; dy <= 2; dy += 1) {
          const data = ctx.getImageData(px + dx, py + dy, 1, 1).data
          max = Math.max(max, data[3])
        }
      }
      return max
    }
    const beforeAlpha = pixel(endX, endY)
    press(body, '-', { ctrlKey: true })
    await wait(150)
    press(body, '-', { ctrlKey: true })
    await wait(400)
    const rect2 = content.getBoundingClientRect()
    const zoom2 = parseFloat(content.style.zoom || '1')
    const scroll2 = scroller.scrollTop
    const cx = (endX - rect1.left) / zoom1
    const cy = (endY - rect1.top) / zoom1 + scroll1
    const expectedX = rect2.left + cx * zoom2
    const expectedY = rect2.top + (cy - scroll2) * zoom2
    const expectedAlpha = pixel(expectedX, expectedY)
    const oldAlpha = pixel(endX, endY)
    press(body, '0', { ctrlKey: true })
    await wait(200)
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')
    return `editor zoom ${zoom1}->${zoom2}; scroll ${scroll1}->${scroll2}; stroke ${beforeAlpha}; expected ${expectedX.toFixed(1)},${expectedY.toFixed(1)} alpha ${expectedAlpha}; old ${oldAlpha}`
  })

  await record('pen.followScroll', async () => {
    await openFile('long.md')
    await ensureViewMode()
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('main body is missing')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const canvas = await waitFor<HTMLCanvasElement>('.pen-canvas')
    body.scrollTop = 120
    await wait(150)
    if (!canvas.width || !canvas.height) throw new Error('pen canvas was not sized')
    press(body, 'Escape')
    await waitGone('.pen-layer.active')
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const reopened = await waitFor<HTMLCanvasElement>('.pen-canvas')
    if (reopened !== canvas) throw new Error('pen remounted and lost the drawing')
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')
    await openFile('note.md')
    const changed = document.querySelector<HTMLCanvasElement>('.pen-canvas')
    if (changed === canvas) throw new Error('pen canvas did not remount for the new file')
    return 'pen persisted across toggles, closed with Escape and reloaded per file'
  })

  await record('pen.storage', async () => {
    await openFile('code.txt')
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('main body is missing')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const canvas = await waitFor<HTMLCanvasElement>('.pen-canvas')
    canvas.setPointerCapture = () => {}
    canvas.hasPointerCapture = () => false
    canvas.releasePointerCapture = () => {}
    const rect = canvas.getBoundingClientRect()
    const x = rect.left + 120
    const y = rect.top + 120
    const pointer = (type: string, px: number, py: number) => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: px,
          clientY: py,
        }),
      )
    }
    pointer('pointerdown', x, y)
    pointer('pointermove', x + 70, y + 30)
    pointer('pointerup', x + 70, y + 30)
    await wait(500)
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')

    const raw = localStorage.getItem('mdlite:v1:overlay:root-a:code.txt')
    if (!raw) throw new Error('the drawing was not stored')
    const value = JSON.parse(raw)?.value
    if (!value?.strokes?.length) throw new Error('the stored drawing has no strokes')

    await openFile('note.md')
    await openFile('code.txt')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const reopened = await waitFor<HTMLCanvasElement>('.pen-canvas')
    await wait(200)
    const ctx = reopened.getContext('2d')
    let ink = false
    if (ctx) {
      const data = ctx.getImageData(0, 0, reopened.width, reopened.height).data
      for (let index = 3; index < data.length; index += 32) {
        if (data[index]! > 0) {
          ink = true
          break
        }
      }
    }
    if (!ink) throw new Error('the stored drawing was not restored')
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')
    return 'the pen stores a drawing and restores it after a file switch'
  })

  await record('pen.text', async () => {
    await openFile('code.txt')
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('main body is missing')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const textButton = document.querySelector<HTMLButtonElement>('.pen-toolbar [aria-label="Text"]')
    if (!textButton) throw new Error('the text tool is missing')
    textButton.click()
    const canvas = await waitFor<HTMLCanvasElement>('.pen-canvas')
    canvas.setPointerCapture = () => {}
    canvas.hasPointerCapture = () => false
    canvas.releasePointerCapture = () => {}
    const rect = canvas.getBoundingClientRect()
    const point = (type: string, x: number, y: number, pointerId: number) => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      )
    }
    const x = rect.left + 180
    const y = rect.top + 180
    point('pointerdown', x, y, 1)
    point('pointerup', x, y, 1)
    const field = await waitFor<HTMLTextAreaElement>('.pen-text-editor')
    const background = getComputedStyle(field).backgroundColor
    if (background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') {
      throw new Error(`text editor has a background: ${background}`)
    }
    const setValue = (value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setValue('a much longer label that should widen the box')
    await wait(100)
    if (parseFloat(field.style.width) < 150) {
      throw new Error(`text editor did not grow horizontally: ${field.style.width}`)
    }
    setValue('line one\nline two\nline three')
    await wait(100)
    if (parseFloat(field.style.height) < 40) {
      throw new Error(`text editor did not grow vertically: ${field.style.height}`)
    }
    setValue('hello label')
    await wait(80)
    const layerRect = document.querySelector('.pen-layer')?.getBoundingClientRect()
    const fieldRect = field.getBoundingClientRect()
    const fontSize = parseFloat(getComputedStyle(field).fontSize)
    const probe = document.createElement('span')
    probe.textContent = 'Mg'
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-family:Inter, system-ui, sans-serif;font-size:${fontSize}px;line-height:normal`
    document.body.appendChild(probe)
    const contentHeight = probe.getBoundingClientRect().height
    probe.remove()
    const leading = (fontSize * 1.3 - contentHeight) / 2
    const glyphTop = fieldRect.top + leading
    const anchorTop = (layerRect?.top ?? 0) + parseFloat(field.style.top)
    if (Math.abs(glyphTop - anchorTop) > 0.25) {
      throw new Error(`the editor text is ${(glyphTop - anchorTop).toFixed(2)}px below the label anchor`)
    }
    point('pointerdown', rect.left + 30, rect.top + 30, 2)
    await wait(600)
    if (document.querySelector('.pen-text-editor')) throw new Error('the text editor stayed open')
    const raw = localStorage.getItem('mdlite:v1:overlay:root-a:code.txt')
    const value = raw ? JSON.parse(raw)?.value : null
    if (!value?.texts?.some((text: { text?: string }) => text.text === 'hello label')) {
      throw new Error('clicking outside did not save the label')
    }
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')
    return 'text grows, has no background and commits on an outside click'
  })

  await record('pen.select', async () => {
    await openFile('long.md')
    await ensureViewMode()
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('main body is missing')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const canvas = await waitFor<HTMLCanvasElement>('.pen-canvas')
    canvas.setPointerCapture = () => {}
    canvas.hasPointerCapture = () => false
    canvas.releasePointerCapture = () => {}
    const rect = canvas.getBoundingClientRect()
    const pointer = (type: string, x: number, y: number, pointerId: number) => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      )
    }
    const draw = (y: number, pointerId: number) => {
      pointer('pointerdown', rect.left + 180, y, pointerId)
      pointer('pointermove', rect.left + 340, y, pointerId)
      pointer('pointerup', rect.left + 340, y, pointerId)
    }
    draw(rect.top + 180, 1)
    draw(rect.top + 320, 2)
    await wait(600)
    const stored = () => {
      const raw = localStorage.getItem('mdlite:v1:overlay:root-a:long.md')
      return raw ? JSON.parse(raw)?.value : null
    }
    const before = stored()
    if (before?.strokes?.length !== 2) throw new Error('the two strokes were not stored')
    const firstBefore = before.strokes[0].points[0]
    const secondBefore = before.strokes[1].points[0]

    const selectButton = document.querySelector<HTMLButtonElement>(
      '.pen-toolbar [aria-label="Select"]',
    )
    if (!selectButton) throw new Error('the select tool is missing')
    selectButton.click()
    await wait(80)

    pointer('pointerdown', rect.left + 140, rect.top + 140, 3)
    pointer('pointermove', rect.left + 380, rect.top + 230, 3)
    pointer('pointerup', rect.left + 380, rect.top + 230, 3)
    await wait(100)

    pointer('pointerdown', rect.left + 220, rect.top + 180, 4)
    pointer('pointermove', rect.left + 250, rect.top + 210, 4)
    pointer('pointerup', rect.left + 250, rect.top + 210, 4)
    await wait(600)

    const after = stored()
    if (after?.strokes?.length !== 2) throw new Error('the strokes disappeared after the move')
    const firstAfter = after.strokes[0].points[0]
    const secondAfter = after.strokes[1].points[0]
    if (
      Math.abs(firstAfter.x - firstBefore.x - 30) > 1 ||
      Math.abs(firstAfter.y - firstBefore.y - 30) > 1
    ) {
      throw new Error(
        `the selected stroke did not move: ${JSON.stringify(firstBefore)} -> ${JSON.stringify(firstAfter)}`,
      )
    }
    if (secondAfter.x !== secondBefore.x || secondAfter.y !== secondBefore.y) {
      throw new Error('an unselected stroke moved')
    }
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')
    return 'box selection moved one stroke and left the other in place'
  })

  await record('mermaid.pan', async () => {
    await openFile('diagram.md')
    const host = await waitFor<HTMLElement>('.mermaid', 15000)
    try {
      await waitFor('.mermaid svg', 15000)
    } catch {
      throw new Error(`the diagram did not render: ${host.className} ${(host.textContent ?? '').slice(0, 120)}`)
    }
    const zoomIn = await waitFor<HTMLButtonElement>('[aria-label="Zoom in"]', 15000)
    if (!zoomIn.closest('.mermaid-block')?.contains(host)) {
      throw new Error('the zoom control belongs to another diagram')
    }
    const svg = host.querySelector('svg')
    if (!svg) throw new Error('the diagram has no svg')
    const native = Number((svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/)[2])
    const zoomValue = host.parentElement?.querySelector('.mermaid-zoom-value')?.textContent
    if (zoomValue !== '100%') throw new Error(`the diagram started at ${zoomValue}`)
    if (Number.isFinite(native) && native > 0 && Math.abs(parseFloat(svg.style.width) - native) > 1) {
      throw new Error(`100% is not the native size: ${svg.style.width} for a ${native}px viewBox`)
    }
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    await wait(40)
    const wheeledWidth = parseFloat(svg.style.width)
    if (!(wheeledWidth > native)) {
      throw new Error(`the mouse wheel did not zoom the diagram: ${svg.style.width} for a ${native}px viewBox`)
    }
    if (host.parentElement?.querySelector('.mermaid-zoom-value')?.textContent === '100%') {
      throw new Error('the mouse wheel did not update the percentage')
    }
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }))
    await wait(40)
    const cap = Number.parseFloat(
      getComputedStyle(document.querySelector('.app') ?? document.documentElement).getPropertyValue(
        '--diagram-max-height',
      ),
    )
    const capHeight = (Number.isFinite(cap) ? cap : 80) / 100 * window.innerHeight
    const cursor = host.querySelector('foreignObject, svg text')
    const cursorStyle = cursor ? getComputedStyle(cursor).cursor : 'text'
    if (cursorStyle !== 'text' && cursorStyle !== 'auto') {
      throw new Error(`diagram labels do not show a select cursor: ${cursorStyle}`)
    }
    for (let index = 0; index < 12 && host.scrollWidth <= host.clientWidth; index += 1) {
      zoomIn.click()
      await wait(30)
    }
    if (host.scrollWidth <= host.clientWidth) {
      throw new Error(`the diagram does not overflow: ${host.scrollWidth} <= ${host.clientWidth}`)
    }
    if (host.getBoundingClientRect().height > capHeight + 1) {
      throw new Error(
        `the diagram box is taller than its cap: ${host.getBoundingClientRect().height} > ${capHeight}`,
      )
    }
    const hostBox = host.getBoundingClientRect()
    const cursorX = hostBox.left + hostBox.width / 2
    const cursorY = hostBox.top + hostBox.height / 2
    const svgBefore = svg.getBoundingClientRect()
    const anchorX = (cursorX - svgBefore.left) / svgBefore.width
    host.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -100,
        clientX: cursorX,
        clientY: cursorY,
        bubbles: true,
        cancelable: true,
      }),
    )
    await wait(60)
    const svgAfter = svg.getBoundingClientRect()
    const anchoredX = svgAfter.left + anchorX * svgAfter.width
    if (Math.abs(anchoredX - cursorX) > 2) {
      throw new Error(
        `the diagram zoomed away from the cursor: ${anchoredX} vs ${cursorX}`,
      )
    }
    host.setPointerCapture = () => {}
    host.hasPointerCapture = () => false
    host.releasePointerCapture = () => {}
    const shape = host.querySelector('rect, path')
    if (!shape) throw new Error('the diagram has no shape to grab')
    const pointer = (type: string, target: Element, x: number, y: number) => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      )
    }
    window.getSelection()?.removeAllRanges()
    const box = host.getBoundingClientRect()
    const x = box.left + 40
    const y = box.top + 40
    const before = host.scrollLeft
    pointer('pointerdown', shape, x, y)
    pointer('pointermove', shape, x - 90, y)
    const moved = host.scrollLeft
    pointer('pointerup', shape, x - 90, y)
    if (moved <= before) throw new Error(`dragging did not pan the diagram: ${before} -> ${moved}`)
    const label = host.querySelector('text, tspan, foreignObject')
    if (label) {
      const start = host.scrollLeft
      pointer('pointerdown', label, x, y)
      pointer('pointermove', label, x - 90, y)
      pointer('pointerup', label, x - 90, y)
      if (host.scrollLeft !== start) {
        throw new Error('dragging a label panned the diagram instead of selecting text')
      }
    }
    return `diagram panned ${before} -> ${moved} at its native ${native}px size and kept label drags for selection`
  })

  await record('mermaid.max', async () => {
    await openFile('diagram.md')
    const host = await waitFor<HTMLElement>('.mermaid', 15000)
    await waitFor('.mermaid svg', 15000)
    const maximize = await waitFor<HTMLButtonElement>('[aria-label="Maximize diagram"]', 5000)
    maximize.click()
    const overlay = await waitFor<HTMLElement>('.diagram-max', 3000)
    if (!overlay.contains(host)) throw new Error('the diagram did not move into the max surface')
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('the main area is missing')
    const box = overlay.getBoundingClientRect()
    const bodyBox = body.getBoundingClientRect()
    if (
      Math.abs(box.top - bodyBox.top) > 1 ||
      Math.abs(box.height - bodyBox.height) > 1 ||
      Math.abs(box.width - bodyBox.width) > 1
    ) {
      throw new Error(
        `the max surface does not cover the main area: ${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.top)} vs ${Math.round(bodyBox.width)}x${Math.round(bodyBox.height)} at ${Math.round(bodyBox.top)}`,
      )
    }
    if (document.querySelector('.markdown .mermaid')) {
      throw new Error('the diagram was left behind in the note')
    }
    const minimize = overlay.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (!minimize || minimize.getAttribute('aria-label') !== 'Minimize diagram') {
      throw new Error('the button did not switch to minimize')
    }
    const penLayer = document.querySelector<HTMLElement>('.pen-layer')
    if (!penLayer) throw new Error('the pen layer is missing')
    if (Number(getComputedStyle(penLayer).zIndex) <= Number(getComputedStyle(overlay).zIndex)) {
      throw new Error('the pen layer is not above the maximized diagram')
    }

    const svg = overlay.querySelector('svg')
    const zoomValue = () => overlay.querySelector('.mermaid-zoom-value')?.textContent ?? ''
    const resetZoom = overlay.querySelector<HTMLButtonElement>('.mermaid-zoom-value')
    const zoomInButton = overlay.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')
    if (!svg || !resetZoom || !zoomInButton) {
      throw new Error('the maximized diagram is missing its zoom controls')
    }
    resetZoom.click()
    await wait(40)
    const startWidth = parseFloat(svg.style.width)
    if (zoomValue() !== '100%') throw new Error(`the diagram zoom did not reset: ${zoomValue()}`)
    zoomInButton.click()
    await wait(40)
    if (!(parseFloat(svg.style.width) > startWidth)) {
      throw new Error(`zoom in did not grow the maximized diagram: ${svg.style.width}`)
    }
    if (zoomValue() !== '125%') throw new Error(`zoom in showed ${zoomValue()}`)
    press(overlay, '0', { ctrlKey: true })
    await wait(40)
    if (Math.abs(parseFloat(svg.style.width) - startWidth) > 1) {
      throw new Error(`Ctrl+0 did not reset the maximized diagram: ${svg.style.width}`)
    }
    press(overlay, '=', { ctrlKey: true })
    await wait(40)
    if (!(parseFloat(svg.style.width) > startWidth)) {
      throw new Error(`Ctrl+= did not zoom the maximized diagram: ${svg.style.width}`)
    }
    press(overlay, '0', { ctrlKey: true })
    await wait(40)
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    await wait(40)
    const wheeled = parseFloat(svg.style.width)
    if (!(wheeled > startWidth)) {
      throw new Error(`the mouse wheel did not zoom the maximized diagram: ${svg.style.width}`)
    }
    host.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true }),
    )
    await wait(40)
    if (!(parseFloat(svg.style.width) > wheeled)) {
      throw new Error(`Ctrl+wheel did not zoom the maximized diagram: ${svg.style.width}`)
    }
    for (let index = 0; index < 20; index += 1) zoomInButton.click()
    await wait(40)
    const styleWidth = parseFloat(svg.style.width)
    const rectWidth = svg.getBoundingClientRect().width
    if (styleWidth > host.clientWidth + 1 && Math.abs(rectWidth - styleWidth) > 1) {
      throw new Error(`the maximized diagram shrank to its box: ${rectWidth} for ${styleWidth}`)
    }
    resetZoom.click()
    await wait(40)

    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    const canvas = await waitFor<HTMLCanvasElement>('.pen-canvas')
    canvas.setPointerCapture = () => {}
    canvas.hasPointerCapture = () => false
    canvas.releasePointerCapture = () => {}
    const canvasRect = canvas.getBoundingClientRect()
    const pointer = (type: string, x: number, y: number) => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      )
    }
    const x1 = canvasRect.left + canvasRect.width / 2
    const y1 = canvasRect.top + 180
    const x2 = x1 + 90
    pointer('pointerdown', x1, y1)
    pointer('pointermove', x2, y1)
    pointer('pointerup', x2, y1)
    await wait(150)
    const context = canvas.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    const px = Math.round((x2 - canvasRect.left) * dpr)
    const py = Math.round((y1 - canvasRect.top) * dpr)
    let alpha = 0
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dy = -2; dy <= 2; dy += 1) {
        alpha = Math.max(alpha, context?.getImageData(px + dx, py + dy, 1, 1).data[3] ?? 0)
      }
    }
    if (alpha < 40) throw new Error(`the pen did not draw over the diagram (alpha ${alpha})`)

    press(document.body, 'Escape')
    await waitGone('.pen-layer.active')
    if (!document.querySelector('.diagram-max')) throw new Error('closing the pen closed the diagram')
    press(document.body, 'Escape')
    await waitGone('.diagram-max')
    if (!document.querySelector('.markdown .mermaid-block .mermaid')) {
      throw new Error('the diagram did not return to the note')
    }
    const again = await waitFor<HTMLButtonElement>('[aria-label="Maximize diagram"]', 3000)
    again.click()
    await waitFor('.diagram-max', 3000)
    const back = await waitFor<HTMLButtonElement>('[aria-label="Minimize diagram"]', 3000)
    back.click()
    await waitGone('.diagram-max')
    if (!document.querySelector('.markdown .mermaid-block .mermaid')) {
      throw new Error('the minimize button did not restore the diagram')
    }
    return 'the diagram filled the main area, kept the pen drawing above it and restored'
  })

  await record('editor.halfPageDown', async () => {
    await openFile('long.md')
    const content = await ensureEditMode()
    press(content, 'Escape')
    press(content, 'g')
    press(content, 'g')
    await wait(80)
    const area = scroller()
    area.scrollTop = 0
    const active = document.querySelector('.cm-activeLine')?.textContent ?? ''
    const event = press(content, 'd', { ctrlKey: true })
    await wait(120)
    const first = area.scrollTop
    if (first <= 0) {
      throw new Error(
        `Ctrl+D did not scroll down (scrollTop ${first}, max ${area.scrollHeight - area.clientHeight}, prevented ${event.defaultPrevented}, active ${active})`,
      )
    }
    if (first >= area.scrollHeight - area.clientHeight) throw new Error('Ctrl+D reached the bottom')
    press(content, 'd', { ctrlKey: true })
    await wait(120)
    if (area.scrollTop === 0) throw new Error('second Ctrl+D jumped to the top')
    if (area.scrollTop < first) throw new Error('second Ctrl+D scrolled up')
    return `scrollTop ${first} -> ${area.scrollTop}`
  })

  await record('editor.halfPageUp', async () => {
    const content = editorContent()
    press(content, 'Escape')
    press(content, 'G')
    await wait(80)
    const area = scroller()
    area.scrollTop = area.scrollHeight
    press(content, 'u', { ctrlKey: true })
    await wait(120)
    if (area.scrollTop <= 0) throw new Error('Ctrl+U did not scroll up')
    if (area.scrollTop >= area.scrollHeight - area.clientHeight) {
      throw new Error('Ctrl+U stayed at the bottom')
    }
    return `scrollTop ${area.scrollTop}`
  })

  await record('editor.jumpBottom', async () => {
    const content = editorContent()
    const area = scroller()
    area.scrollTop = 100
    const before = area.scrollTop
    const event = press(content, 'ArrowDown', { altKey: true, shiftKey: true })
    await wait(80)
    if (!event.defaultPrevented) throw new Error('Alt+Shift+ArrowDown was not handled')
    if (area.scrollTop !== before) throw new Error('the screen-edge jump scrolled the view')
    return 'cursor moved without scrolling'
  })

  await record('editor.jumpTop', async () => {
    const content = editorContent()
    const area = scroller()
    area.scrollTop = 100
    const before = area.scrollTop
    const event = press(content, 'ArrowUp', { altKey: true, shiftKey: true })
    await wait(80)
    if (!event.defaultPrevented) throw new Error('Alt+Shift+ArrowUp was not handled')
    if (area.scrollTop !== before) throw new Error('the screen-edge jump scrolled the view')
    return 'cursor moved without scrolling'
  })

  await record('editor.pageDown', async () => {
    const content = editorContent()
    const area = scroller()
    area.scrollTop = 0
    press(content, 'ArrowDown', { altKey: true })
    await wait(120)
    if (area.scrollTop <= 0) throw new Error('Alt+ArrowDown did not scroll down')
    return `scrollTop ${area.scrollTop}`
  })

  await record('editor.pageUp', async () => {
    const content = editorContent()
    const area = scroller()
    area.scrollTop = area.scrollHeight
    press(content, 'ArrowUp', { altKey: true })
    await wait(120)
    if (area.scrollTop >= area.scrollHeight - area.clientHeight) {
      throw new Error('Alt+ArrowUp did not scroll up')
    }
    return `scrollTop ${area.scrollTop}`
  })

  await record('tree.down', async () => {
    const tree = treeScroll()
    press(tree, 'g')
    await wait(50)
    const before = activeRowText()
    press(tree, 'j')
    await wait(50)
    if (activeRowText() === before) throw new Error('cursor did not move down')
    return `${before} -> ${activeRowText()}`
  })

  await record('tree.up', async () => {
    const tree = treeScroll()
    const before = activeRowText()
    press(tree, 'k')
    await wait(50)
    if (activeRowText() === before) throw new Error('cursor did not move up')
    return `${before} -> ${activeRowText()}`
  })

  await record('tree.top', async () => {
    const tree = treeScroll()
    press(tree, 'g')
    await wait(50)
    const first = tree.querySelector<HTMLElement>('.tree-row')
    if (!first || activeRowText() !== first.textContent?.trim()) {
      throw new Error(`active row is ${activeRowText()}`)
    }
    return activeRowText()
  })

  await record('tree.bottom', async () => {
    const tree = treeScroll()
    press(tree, 'G', { shiftKey: true })
    await wait(50)
    const rows = tree.querySelectorAll<HTMLElement>('.tree-row')
    const last = rows[rows.length - 1]
    if (!last || activeRowText() !== last.textContent?.trim()) {
      throw new Error(`active row is ${activeRowText()}`)
    }
    return activeRowText()
  })

  await record('tree.expand', async () => {
    const tree = treeScroll()
    const folder = treeRow('temp')
    if (!folder) throw new Error('temp folder is missing')
    folder.click()
    await wait(80)
    press(tree, 'l')
    await wait(80)
    const twisty = treeRow('temp')?.querySelector<HTMLElement>('.tree-twisty')
    if (twisty?.title !== 'Collapse') throw new Error('temp folder did not expand')
    return 'temp expanded'
  })

  await record('tree.collapse', async () => {
    const tree = treeScroll()
    press(tree, 'h')
    await wait(80)
    const twisty = treeRow('temp')?.querySelector<HTMLElement>('.tree-twisty')
    if (twisty?.title !== 'Expand') throw new Error('temp folder did not collapse')
    return 'temp collapsed'
  })

  await record('tree.filterFold', async () => {
    const tree = treeScroll()
    const input = document.querySelector<HTMLInputElement>('.tree-filter-input')
    if (!input) throw new Error('tree filter is missing')
    input.focus()
    setInput(input, 'seed')
    await wait(120)
    const twisty = () => treeRow('temp')?.querySelector<HTMLElement>('.tree-twisty')
    if (twisty()?.title !== 'Collapse') throw new Error('filtered folder did not open')
    try {
      tree.focus()
      press(tree, 'ArrowLeft', { ctrlKey: true })
      await wait(120)
      const root = [...document.querySelectorAll<HTMLElement>('.tree-row[data-path=""]')].find(
        (row) => row.textContent?.includes('A'),
      )
      const folded = root?.querySelector<HTMLElement>('.tree-twisty') ?? twisty()
      if (folded?.title !== 'Expand') throw new Error('Ctrl+Left did not fold the filtered tree')
    } finally {
      input.focus()
      setInput(input, '')
      await wait(120)
      const root = [...document.querySelectorAll<HTMLElement>('.tree-row[data-path=""]')].find(
        (row) => row.textContent?.includes('A'),
      )
      root?.click()
      await wait(120)
    }
    return 'filtered tree folded'
  })

  await record('asset.text', async () => {
    const response = await fetch(rootApi.rawUrl(relPath('note.md')))
    if (!response.ok) throw new Error(`asset read failed: ${response.status}`)
    const text = await response.text()
    if (!text.includes('e2e note')) {
      throw new Error(`asset read returned the wrong file: ${JSON.stringify(text.slice(0, 120))}`)
    }
    return 'asset protocol read a dropped-file path'
  })

  await record('tree.dragMove', async () => {
    const source = treeRow('note.md')
    const target = treeRow('temp')
    const tree = document.querySelector<HTMLElement>('.tree-scroll')
    if (!source || !target || !tree) throw new Error('drag rows are missing')
    for (const element of [source, target, tree]) {
      element.setPointerCapture = () => {}
      element.releasePointerCapture = () => {}
      element.hasPointerCapture = () => false
    }
    const pointer = (target: HTMLElement, type: string, x: number, y: number, buttons: number) => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          button: 0,
          buttons,
          clientX: x,
          clientY: y,
        }),
      )
    }
    const drag = async (from: HTMLElement, to: HTMLElement, endY: number) => {
      const fromRect = from.getBoundingClientRect()
      const toRect = to.getBoundingClientRect()
      const startX = fromRect.left + 24
      const startY = fromRect.top + fromRect.height / 2
      pointer(from, 'pointerdown', startX, startY, 1)
      pointer(from, 'pointermove', startX + 8, startY + 8, 1)
      await wait(60)
      const endX = toRect.left + 24
      pointer(from, 'pointermove', endX, endY, 1)
      await wait(80)
      pointer(from, 'pointerup', endX, endY, 0)
      await wait(600)
    }
    const targetRect = target.getBoundingClientRect()
    await drag(source, target, targetRect.top + targetRect.height / 2)
    const moved = treeRow('note.md')
    if (moved?.title !== 'temp/note.md') {
      throw new Error(`drag move left ${moved?.title ?? 'nothing'}`)
    }
    const rootA = [...document.querySelectorAll<HTMLElement>('.tree-row[data-path=""]')].find(
      (item) => item.textContent?.includes('A'),
    )
    const treeRect = tree.getBoundingClientRect()
    await drag(
      moved,
      rootA ?? tree,
      rootA ? rootA.getBoundingClientRect().top + rootA.getBoundingClientRect().height / 2 : treeRect.bottom - 12,
    )
    const back = treeRow('note.md')
    if (back?.title !== 'note.md') {
      throw new Error(`drag back left ${back?.title ?? 'nothing'}`)
    }
    return 'dragged note.md into temp and back'
  })

  await record('tree.newFile', async () => {
    const tree = treeScroll()
    press(tree, 'g')
    await wait(50)
    press(tree, 'a')
    const { dialog, input } = await openPrompt()
    if (!dialog.textContent?.includes('New file name')) throw new Error('wrong prompt')
    setInput(input, 'e2e-created.md')
    dialog.querySelector<HTMLButtonElement>('.btn.primary')?.click()
    await waitGone('.dialog')
    await waitRow('e2e-created.md')
    return 'created e2e-created.md'
  })

  await record('tree.rename', async () => {
    const tree = treeScroll()
    treeRow('e2e-created.md')?.click()
    await wait(80)
    press(tree, 'r')
    const { dialog, input } = await openPrompt()
    if (!dialog.textContent?.includes('Rename to')) throw new Error('wrong prompt')
    setInput(input, 'e2e-renamed.md')
    dialog.querySelector<HTMLButtonElement>('.btn.primary')?.click()
    await waitGone('.dialog')
    await waitRow('e2e-renamed.md')
    return 'renamed to e2e-renamed.md'
  })

  await record('tree.undo', async () => {
    const tree = treeScroll()
    press(tree, 'u')
    await wait(120)
    if (treeRow('e2e-renamed.md')) throw new Error('undo did not remove the renamed file')
    return 'rename undone'
  })

  await record('tree.copy', async () => {
    const tree = treeScroll()
    treeRow('note.md')?.click()
    await wait(80)
    press(tree, 'y')
    await wait(50)
    const clip = document.querySelector<HTMLElement>('.tree-clip')
    if (!clip?.classList.contains('copy')) throw new Error('copy did not set the clipboard')
    if (!clip.classList.contains('tree-chip')) throw new Error('clipboard item is not a chip')
    if (!clip.querySelector('.tree-chip-icon')) throw new Error('clipboard chip has no icon')
    if (!clip.textContent?.includes('note.md')) throw new Error('clipboard chip lost the file name')
    if (clip.textContent.includes(':')) throw new Error('clipboard chip still uses the raw colon text')
    const style = getComputedStyle(clip)
    // The footer is a flex row, so the browser blockifies the inline-flex chip to flex.
    if (!style.display.includes('flex')) {
      throw new Error(`clipboard chip display is ${style.display}`)
    }
    if (parseFloat(style.borderTopLeftRadius) < 100) {
      throw new Error(`clipboard chip is not pill shaped: ${style.borderTopLeftRadius}`)
    }
    return clip.textContent.trim()
  })

  await record('tree.cut', async () => {
    const tree = treeScroll()
    treeRow('note.md')?.click()
    await wait(80)
    press(tree, 'x')
    await wait(50)
    const clip = document.querySelector<HTMLElement>('.tree-clip')
    if (!clip?.classList.contains('cut')) throw new Error('cut did not set the clipboard')
    if (!clip.textContent?.includes('Cut')) throw new Error('cut chip label is missing')
    return clip.textContent.trim()
  })

  await record('tree.ctrlShortcuts', async () => {
    const tree = treeScroll()
    treeRow('note.md')?.click()
    await wait(80)
    press(tree, 'c', { ctrlKey: true })
    await wait(80)
    if (!document.querySelector('.tree-clip.copy')?.textContent?.includes('note.md')) {
      throw new Error('Ctrl+C did not copy the tree row')
    }
    treeRow('temp')?.click()
    await wait(80)
    press(tree, 'v', { ctrlKey: true })
    await wait(200)
    const status = document.querySelector<HTMLElement>('.tree-status')
    if (!status?.textContent?.includes('pasted')) {
      throw new Error(`Ctrl+V did not paste the row (${status?.textContent ?? 'no status'})`)
    }
    press(tree, 'u')
    await wait(250)
    return 'Ctrl+C and Ctrl+V copy and paste a file in the tree'
  })

  await record('app.copy', async () => {
    const { readText, writeText } = await import('@tauri-apps/plugin-clipboard-manager')
    const saved = await readText().catch(() => '')
    try {
      await openFile('note.md')
      await ensureViewMode()
      const body = document.querySelector<HTMLElement>('.main-body')
      const markdown = document.querySelector<HTMLElement>('.markdown')
      if (!body || !markdown) throw new Error('the reading view is missing')
      const walker = document.createTreeWalker(markdown, NodeFilter.SHOW_TEXT)
      let textNode = walker.nextNode()
      while (textNode && !textNode.textContent?.trim()) textNode = walker.nextNode()
      const text = textNode?.textContent?.trim() ?? ''
      if (!textNode || !text) throw new Error('the note has no text to select')
      const range = document.createRange()
      range.selectNodeContents(textNode)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      body.focus()
      press(body, 'c', { ctrlKey: true })
      await flushClipboard()
      await wait(150)
      const clip = (await readText().catch(() => '')) ?? ''
      if (!clip.includes(text)) {
        throw new Error(`Ctrl+C copied ${JSON.stringify(clip.slice(0, 40))} instead of the selection`)
      }
      return `copied ${JSON.stringify(text.slice(0, 30))}`
    } finally {
      window.getSelection()?.removeAllRanges()
      await writeText(saved).catch(() => undefined)
    }
  })

  await record('app.paste', async () => {
    const { readText, writeText } = await import('@tauri-apps/plugin-clipboard-manager')
    const saved = await readText().catch(() => '')
    const filter = document.querySelector<HTMLInputElement>('.tree-filter-input')
    if (!filter) throw new Error('the search input is missing')
    const token = 'mdlite-paste-token'
    try {
      await writeText(token)
      filter.focus()
      setInput(filter, 'seed')
      await wait(80)
      filter.focus()
      filter.setSelectionRange(filter.value.length, filter.value.length)
      press(filter, 'v', { ctrlKey: true })
      await flushClipboard()
      await wait(150)
      if (!filter.value.endsWith(token)) {
        throw new Error(`Ctrl+V left ${JSON.stringify(filter.value)} in the field`)
      }
      return filter.value
    } finally {
      setInput(filter, '')
      filter.blur()
      await writeText(saved).catch(() => undefined)
      await wait(100)
    }
  })

  await record('tree.paste', async () => {
    const tree = treeScroll()
    treeRow('note.md')?.click()
    await wait(80)
    press(tree, 'y')
    await wait(50)
    treeRow('temp')?.click()
    await wait(80)
    press(tree, 'p')
    await wait(150)
    const status = document.querySelector<HTMLElement>('.tree-status')
    if (!status?.textContent?.includes('pasted')) throw new Error(`status: ${status?.textContent}`)
    return status.textContent.trim()
  })

  await record('tree.trash', async () => {
    const tree = treeScroll()
    treeRow('note.md')?.click()
    await wait(80)
    press(tree, 'd')
    const dialog = await waitFor<HTMLElement>('.dialog')
    if (!dialog.textContent?.includes('Move')) throw new Error('wrong confirm dialog')
    dialog.querySelector<HTMLButtonElement>('.btn')?.click()
    await waitGone('.dialog')
    return 'trash confirm opened'
  })

  await record('tree.move', async () => {
    const tree = treeScroll()
    treeRow('note.md')?.click()
    await wait(80)
    press(tree, 'm')
    const dialog = await waitFor<HTMLElement>('.dialog.folder-dialog')
    if (!dialog.textContent?.includes('Move')) throw new Error('wrong folder dialog')
    dialog.querySelector<HTMLButtonElement>('.btn')?.click()
    await waitGone('.dialog')
    return 'move dialog opened'
  })

  await record('zoom.center', async () => {
    await openFile('long.md')
    await ensureViewMode()
    const area = document.querySelector<HTMLElement>('.main-body')
    if (!area) throw new Error('main area is missing')
    area.scrollTop = Math.max(0, area.scrollHeight / 2)
    await wait(80)
    const center = () => ({
      x: (area.scrollLeft + area.clientWidth / 2) / Math.max(1, area.scrollWidth),
      y: (area.scrollTop + area.clientHeight / 2) / Math.max(1, area.scrollHeight),
    })
    const before = center()
    press(area, '=', { ctrlKey: true })
    await wait(250)
    const zoomed = center()
    if (Math.abs(zoomed.x - before.x) > 0.03 || Math.abs(zoomed.y - before.y) > 0.03) {
      throw new Error(`zoom moved the centre: ${JSON.stringify({ before, zoomed })}`)
    }
    press(area, '-', { ctrlKey: true })
    await wait(250)
    const back = center()
    if (Math.abs(back.x - before.x) > 0.03 || Math.abs(back.y - before.y) > 0.03) {
      throw new Error(`zoom out moved the centre: ${JSON.stringify({ before, back })}`)
    }
    press(area, '0', { ctrlKey: true })
    await wait(250)
    return 'zoom kept the main-area centre'
  })

  await record('Ctrl+Tab', async () => {
    await openFile('note.md')
    await openFile('long.md')
    document.body.focus()
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true, bubbles: true, cancelable: true }),
    )
    await waitFor('.cycle')
    const activeIndex = [...document.querySelectorAll<HTMLElement>('.cycle-item')].findIndex((row) =>
      row.classList.contains('active'),
    )
    if (activeIndex !== 1) throw new Error('Ctrl+Tab did not start on the previous file')
    document.body.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'Control', bubbles: true, cancelable: true }),
    )
    await wait(80)
    if (!document.querySelector('.cycle')) throw new Error('the menu closed when Ctrl was released')
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await waitGone('.cycle')
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await wait(80)
    if (document.querySelector('.cycle')) throw new Error('Ctrl+Shift+Tab opened the recent-file menu')
    return 'recent-file cycle opens on Enter'
  })

  await record('recent.button', async () => {
    await openFile('note.md')
    await openFile('long.md')
    const button = document.querySelector<HTMLButtonElement>(
      '.sidebar-actions button[title="Recent files"]',
    )
    if (!button) throw new Error('recent files button is missing')
    button.click()
    await waitFor('.cycle')
    const rows = document.querySelectorAll<HTMLButtonElement>('.cycle-item')
    if (rows.length < 2) throw new Error('recent files are missing')
    rows[0]?.click()
    await waitGone('.cycle')
    return 'recent files opened from the button'
  })

  await record('recent.keys', async () => {
    await openFile('note.md')
    await openFile('long.md')
    const button = document.querySelector<HTMLButtonElement>(
      '.sidebar-actions button[title="Recent files"]',
    )
    if (!button) throw new Error('recent files button is missing')
    button.click()
    await waitFor('.cycle')
    const rows = document.querySelectorAll<HTMLButtonElement>('.cycle-item')
    if (rows.length < 2) throw new Error('recent files are missing')
    const activeIndex = () =>
      [...document.querySelectorAll<HTMLElement>('.cycle-item')].findIndex((row) =>
        row.classList.contains('active'),
      )
    if (activeIndex() !== 0) throw new Error('the recent-file menu did not start on the first row')
    press(document.body, 'n', { ctrlKey: true })
    await wait(80)
    if (activeIndex() !== 1) throw new Error('Ctrl+N did not move the recent-file highlight down')
    press(document.body, 'p', { ctrlKey: true })
    await wait(80)
    if (activeIndex() !== 0) throw new Error('Ctrl+P did not move the recent-file highlight up')
    press(document.body, 'Escape')
    await waitGone('.cycle')
    return 'Ctrl+N and Ctrl+P step the recent-file menu'
  })

  await record('Escape', async () => {
    const tree = treeScroll()
    press(tree, 'e', { ctrlKey: true })
    const palette = await waitFor<HTMLElement>('.palette')
    const input = palette.querySelector<HTMLInputElement>('.palette-input')
    press(input, 'Escape')
    await waitGone('.palette')
    return 'palette closed'
  })

  await record('dialog.single', async () => {
    await openFile('note.md')
    await openFile('long.md')
    press(treeScroll(), 'e', { ctrlKey: true })
    await waitFor('.palette')
    press(document.body, 'Tab', { ctrlKey: true })
    await waitFor('.cycle')
    await waitGone('.palette')
    if (document.querySelectorAll('.overlay').length !== 1) {
      throw new Error('two overlays are visible together')
    }
    press(document.body, 'Escape')
    await waitGone('.cycle')
    return 'the recent-file menu replaces the open finder'
  })

  await record('app.closeFile', async () => {
    await openFile('long.md')
    await waitForFileBody()
    const target =
      document.querySelector('.markdown') ?? document.querySelector('.cm-editor') ?? document.body
    const activeName = () =>
      document.querySelector('.main-tab.active .main-tab-name')?.textContent ?? ''
    press(target, 'w', { ctrlKey: true })
    for (let index = 0; index < 60; index += 1) {
      if (activeName() !== 'long.md') break
      await wait(50)
    }
    if (activeName() === 'long.md') throw new Error('Ctrl+W did not close the tab')
    return 'closed the active tab'
  })

  await record('savePrompt.keys', async () => {
    const promptDirty = () =>
      [...document.querySelectorAll<HTMLElement>('.main-tab')].some(
        (tab) =>
          (tab.textContent ?? '').includes('prompt.txt') &&
          Boolean(tab.querySelector('.main-tab-dirty')),
      )

    await openFile('prompt.txt')
    const content = await ensureEditMode()
    press(content, 'Escape')
    press(content, 'g')
    press(content, 'g')
    await wait(80)
    press(content, 'x')
    await wait(120)
    if (!promptDirty()) throw new Error('the edit did not mark the file dirty')

    press(document.activeElement ?? content, 'w', { ctrlKey: true })
    await waitFor<HTMLElement>('.dialog')
    const focused = () => document.activeElement?.textContent ?? ''
    for (let index = 0; index < 20 && !focused().includes('Save'); index += 1) await wait(25)
    if (!focused().includes('Save')) throw new Error(`the prompt did not focus Save: ${focused()}`)

    press(document.activeElement, 'ArrowLeft')
    await wait(60)
    if (!focused().includes('Don’t save')) {
      throw new Error(`ArrowLeft did not reach Don’t save: ${focused()}`)
    }
    press(document.activeElement, 'Escape')
    await waitGone('.dialog')
    if (!promptDirty()) throw new Error('Escape cleared the draft')

    press(document.activeElement ?? content, 'w', { ctrlKey: true })
    await waitFor<HTMLElement>('.dialog')
    press(document.body, 'n')
    await waitGone('.dialog')
    for (let index = 0; index < 40 && promptDirty(); index += 1) await wait(50)
    if (promptDirty()) throw new Error('n did not discard the draft')
    const kept = await rootApi.read(relPath('prompt.txt'))
    if (kept.content !== 'prompt one\n') {
      throw new Error(`n changed the file on disk: ${JSON.stringify(kept.content)}`)
    }

    await openFile('prompt.txt')
    const again = await ensureEditMode()
    press(again, 'Escape')
    press(again, 'g')
    press(again, 'g')
    await wait(80)
    press(again, 'x')
    await wait(120)
    if (!promptDirty()) throw new Error('the second edit did not mark the file dirty')
    press(again, 'w', { ctrlKey: true })
    await waitFor<HTMLElement>('.dialog')
    press(document.body, 'y')
    await waitGone('.dialog')
    let saved = await rootApi.read(relPath('prompt.txt'))
    for (let index = 0; index < 40 && saved.content !== 'rompt one\n'; index += 1) {
      await wait(50)
      saved = await rootApi.read(relPath('prompt.txt'))
    }
    if (saved.content !== 'rompt one\n') {
      throw new Error(`y wrote the wrong content: ${JSON.stringify(saved.content)}`)
    }
    for (let index = 0; index < 40 && promptDirty(); index += 1) await wait(50)
    if (promptDirty()) throw new Error('y left the file dirty')
    return 'the save prompt answers to the arrow keys, n and y'
  })

  await record('tabs.switch', async () => {
    await openFile('note.md')
    await waitFor('.main-tab.active')
    await openFile('long.md')
    const noteTab = [...document.querySelectorAll<HTMLButtonElement>('.main-tab-label')].find(
      (button) => button.textContent?.includes('note.md'),
    )
    if (!noteTab) throw new Error('the first file is not in the tab bar')
    noteTab.click()
    await wait(200)
    const active = document.querySelector('.main-tab.active .main-tab-name')?.textContent ?? ''
    if (!active.includes('note.md')) throw new Error('the tab did not become active')
    if (document.querySelector('.overlay .dialog')) {
      throw new Error('switching tabs asked to save')
    }
    const widths = [...document.querySelectorAll<HTMLElement>('.main-tab')].map((tab) =>
      tab.getBoundingClientRect().width,
    )
    if (widths.length < 2 || Math.max(...widths) - Math.min(...widths) > 1) {
      throw new Error(`tabs are not the same width: ${widths.map((width) => width.toFixed(1)).join(', ')}`)
    }
    const strip = document.querySelector<HTMLElement>('.main-tabs')
    if (strip && strip.scrollWidth > strip.clientWidth + 1) {
      throw new Error(`the tab bar scrolls: ${strip.scrollWidth} > ${strip.clientWidth}`)
    }
    if (document.querySelector('.main-head .kind-badge')) {
      throw new Error('the header still shows the file type')
    }
    const stripWidth = strip?.clientWidth ?? 0
    const actions = document.querySelector<HTMLElement>('.main-head-actions.fixed')
    if (!actions) throw new Error('the header actions area is not fixed')
    const actionsWidth = actions.getBoundingClientRect().width
    await openFile('image.png')
    await wait(200)
    const afterStrip = document.querySelector<HTMLElement>('.main-tabs')
    if (!afterStrip || Math.abs(afterStrip.clientWidth - stripWidth) > 1) {
      throw new Error(`the tab bar changed width with the file: ${stripWidth} -> ${afterStrip?.clientWidth}`)
    }
    const afterActions = document.querySelector<HTMLElement>('.main-head-actions.fixed')
    if (!afterActions || Math.abs(afterActions.getBoundingClientRect().width - actionsWidth) > 1) {
      throw new Error('the header actions area changed width with the file')
    }
    const backTab = [...document.querySelectorAll<HTMLButtonElement>('.main-tab-label')].find((button) =>
      button.textContent?.includes('note.md'),
    )
    backTab?.click()
    await wait(200)
    return 'tabs switch without a save prompt, share one width, never scroll and keep their place across file types'
  })

  await record('settings.close', async () => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'Settings closed with Ctrl+W'
  })

  await record('settings.background', async () => {
    await openFile('long.md')
    await ensureEditMode()
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body?.classList.contains('settings-body')) {
      throw new Error('Settings did not take the settings body')
    }
    if (body.classList.contains('editor-body')) {
      throw new Error('Settings kept the editor page surface while a file was in edit mode')
    }
    const zoom = body.querySelector<HTMLElement>('.main-zoom')
    if (zoom && getComputedStyle(zoom).backgroundColor === 'rgb(255, 255, 255)') {
      throw new Error('Settings still painted the white editor column')
    }
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'Settings keeps the plain background while a file is in edit mode'
  })

  await record('app.sidebarToggle', async () => {
    const width = () => {
      const app = document.querySelector<HTMLElement>('.app')
      return app ? getComputedStyle(app).getPropertyValue('--sidebar-width').trim() : ''
    }
    const pane = () => document.querySelector<HTMLElement>('.main-body')?.clientWidth ?? 0
    const content = () =>
      document.querySelector<HTMLElement>('.main-zoom')?.getBoundingClientRect().width ?? 0
    if (width() === '0px' || width() === '') {
      throw new Error('the sidebar is not visible at the start')
    }
    const visible = width()
    const beforePane = pane()
    const beforeContent = content()
    press(document.body, 'b', { ctrlKey: true })
    await wait(300)
    if (width() !== '0px') throw new Error(`Ctrl+B did not hide the sidebar: ${width()}`)
    const hiddenPane = pane()
    const hiddenContent = content()
    if (!(hiddenPane > beforePane)) {
      throw new Error('the main area did not take the sidebar width')
    }
    if (!(hiddenContent > beforeContent + 40)) {
      throw new Error(
        `the content did not grow with the main area: ${beforeContent} -> ${hiddenContent}`,
      )
    }
    press(document.body, 'b', { ctrlKey: true })
    await wait(300)
    if (width() === '0px' || width() === '') {
      throw new Error('Ctrl+B did not restore the sidebar')
    }
    return `Ctrl+B hid and restored the ${visible} sidebar; pane ${beforePane}->${hiddenPane}, content ${beforeContent}->${hiddenContent}`
  })

  await record('settings.sidebarWidth', async () => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    const editor = [...settings.querySelectorAll<HTMLButtonElement>('.settings-nav-item')].find((button) =>
      button.textContent?.includes('Editor'),
    )
    if (!editor) throw new Error('editor settings tab is missing')
    editor.click()
    const widthInput = () =>
      document.querySelector<HTMLInputElement>('input[aria-label="Sidebar width"]')
    const input = await waitFor<HTMLInputElement>('input[aria-label="Sidebar width"]')
    if (!input) throw new Error('sidebar width setting is missing')
    setInput(input, '320')
    await wait(1200)
    if (input.value !== '320') throw new Error(`sidebar width input is ${input.value}`)
    const app = document.querySelector<HTMLElement>('.app')
    if (app?.style.getPropertyValue('--sidebar-width') !== '320px') {
      throw new Error(`sidebar width is ${app?.style.getPropertyValue('--sidebar-width')}`)
    }
    const zero = widthInput()
    if (!zero) throw new Error('sidebar width setting disappeared')
    setInput(zero, '0')
    await wait(1200)
    if (app?.style.getPropertyValue('--sidebar-width') !== '0px') {
      throw new Error(`sidebar was not hidden: ${app?.style.getPropertyValue('--sidebar-width')}`)
    }
    const restore = widthInput()
    if (!restore) throw new Error('sidebar width setting disappeared')
    setInput(restore, '296')
    await wait(1200)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'sidebar width applied and persisted'
  })

  await record('settings.viewButtons', async () => {
    const gear = () => document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    const openEditor = async () => {
      const button = gear()
      if (!button) throw new Error('settings button is missing')
      button.click()
      const settings = await waitFor<HTMLElement>('.settings')
      const editor = [...settings.querySelectorAll<HTMLButtonElement>('.settings-nav-item')].find(
        (entry) => entry.textContent?.includes('Editor'),
      )
      if (!editor) throw new Error('editor settings tab is missing')
      editor.click()
      await waitFor('input[aria-label="View/edit button"]')
      return settings
    }
    let settings = await openEditor()
    const mode = document.querySelector<HTMLInputElement>('input[aria-label="View/edit button"]')
    const paint = document.querySelector<HTMLInputElement>('input[aria-label="Paint button"]')
    if (!mode || !paint) throw new Error('view control switches are missing')
    mode.click()
    paint.click()
    await wait(1200)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')

    await openFile('long.md')
    await ensureViewMode()
    if (document.querySelector('.floating-pen') || document.querySelector('.floating-toggle')) {
      throw new Error('floating buttons are still visible')
    }
    const body = document.querySelector<HTMLElement>('.main-body')
    if (!body) throw new Error('main body is missing')
    body.focus()
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitFor('.pen-layer.active')
    press(body, 'W', { ctrlKey: true, shiftKey: true })
    await waitGone('.pen-layer.active')

    settings = await openEditor()
    const modeAgain = document.querySelector<HTMLInputElement>('input[aria-label="View/edit button"]')
    const paintAgain = document.querySelector<HTMLInputElement>('input[aria-label="Paint button"]')
    if (!modeAgain || !paintAgain) throw new Error('view control switches are missing')
    if (modeAgain.checked || paintAgain.checked) throw new Error('buttons were not hidden')
    modeAgain.click()
    paintAgain.click()
    await wait(1200)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'view and paint buttons hidden and restored'
  })

  await record('trash.close', async () => {
    const button = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Trash"]')
    if (!button) throw new Error('trash button is missing')
    button.click()
    const trash = await waitFor<HTMLElement>('.trash-view')
    press(trash, 'w', { ctrlKey: true })
    await waitGone('.trash-view')
    return 'Trash closed with Ctrl+W'
  })

  await record('bundle.dropTarget', async () => {
    const bundle = rootApi.absolutePath(relPath('temp/drop-check.mdlite'))
    await rootApi.exportBundle(relPath('long.md'), bundle, [relPath('long.md')], {})
    const rootRow = document.querySelector<HTMLElement>('.tree-row[data-path=""]')
    if (!rootRow) throw new Error('the root row is missing')
    rootRow.click()
    await wait(200)
    const row = await waitRow('temp')
    row.scrollIntoView({ block: 'center' })
    await wait(100)
    const rect = row.getBoundingClientRect()
    // Wry reports the drag position in device pixels on Windows; the app scales
    // it back, so the synthetic event has to be scaled up the same way.
    const position = physicalDropPoint(
      { x: rect.left + 40, y: rect.top + rect.height / 2 },
      window.devicePixelRatio || 1,
      isWindowsPlatform(),
    )
    await emit('tauri://drag-enter', { paths: [bundle], position })
    let marked: Element | null = null
    for (let index = 0; index < 40; index += 1) {
      marked = document.querySelector('.tree-row.drop-target[data-path="temp"]')
      if (marked) break
      await wait(25)
    }
    if (!marked) throw new Error('the folder row under the drag was not marked')
    await emit('tauri://drag-drop', { paths: [bundle], position })
    let landed = false
    for (let index = 0; index < 100; index += 1) {
      try {
        const doc = await rootApi.read(relPath('temp/long.md'))
        landed = doc.content.includes('line 0')
      } catch {
        landed = false
      }
      if (landed) break
      await wait(50)
    }
    if (!landed) throw new Error('the bundle did not import under the row it was dropped on')
    if (document.querySelector('.tree-row.drop-target')) {
      throw new Error('the drop mark stayed after the drop')
    }
    return 'a .mdlite dropped on the temp row imported into temp, not the open folder'
  })

  await record('tabs.middleClick', async () => {
    await openFile('note.md')
    const noteContent =
      document.querySelector<HTMLElement>('.cm-content') ??
      document.querySelector<HTMLElement>('.markdown') ??
      document.body
    press(noteContent, 's', { ctrlKey: true })
    await wait(500)
    await openFile('long.md')
    const before = document.querySelectorAll('.main-tab').length
    if (before < 2) throw new Error(`expected two tabs, found ${before}`)
    const tabTitle = (tab: Element) =>
      tab.querySelector('.main-tab-label')?.getAttribute('title') ?? ''
    const note = [...document.querySelectorAll<HTMLElement>('.main-tab')].find(
      (tab) => tabTitle(tab) === 'note.md',
    )
    if (!note) throw new Error('the note.md tab is missing')
    note.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1 }))
    for (let index = 0; index < 80; index += 1) {
      const dialog = document.querySelector<HTMLElement>('.dialog')
      if (dialog) {
        const discard = [...dialog.querySelectorAll<HTMLButtonElement>('.btn')].find((button) =>
          (button.textContent ?? '').includes('Don’t save'),
        )
        if (discard) discard.click()
      }
      const left = [...document.querySelectorAll<HTMLElement>('.main-tab')]
      if (left.length === before - 1 && !left.some((tab) => tabTitle(tab) === 'note.md')) {
        return 'middle click closed the inactive tab'
      }
      await wait(50)
    }
    throw new Error(
      `middle click did not close the tab (${document.querySelectorAll('.main-tab').length} of ${before} tabs left)`,
    )
  })

  await record('settings.language', async () => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    const general = [...settings.querySelectorAll<HTMLButtonElement>('.settings-nav-item')].find(
      (entry) => entry.textContent?.includes('General'),
    )
    if (!general) throw new Error('the General settings tab is missing')
    general.click()
    const pick = (text: string) =>
      [...settings.querySelectorAll<HTMLButtonElement>('.segmented button')].find(
        (entry) => entry.textContent === text,
      )
    let chinese = pick('中文')
    for (let index = 0; index < 40 && !chinese; index += 1) {
      await wait(50)
      chinese = pick('中文')
    }
    if (!chinese) throw new Error('the Chinese option is missing')
    const chineseHeight = chinese.getBoundingClientRect().height
    if (chineseHeight > 32) {
      throw new Error(`the Chinese option wrapped onto two lines: ${chineseHeight}px`)
    }
    chinese.click()
    let switched = false
    for (let index = 0; index < 100 && !switched; index += 1) {
      switched = (document.querySelector('.settings-nav-title')?.textContent ?? '').includes('设置')
      if (!switched) await wait(50)
    }
    if (!switched) throw new Error('the interface did not switch to Chinese')
    const english = pick('English')
    if (!english) throw new Error('the English option is missing')
    english.click()
    let restored = false
    for (let index = 0; index < 100 && !restored; index += 1) {
      restored = (document.querySelector('.settings-nav-title')?.textContent ?? '').includes('Settings')
      if (!restored) await wait(50)
    }
    if (!restored) throw new Error('the interface did not switch back to English')
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'the interface switched to Chinese and back'
  })

  await record('settings.vimGap', async () => {
    const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
    if (!gear) throw new Error('settings button is missing')
    gear.click()
    const settings = await waitFor<HTMLElement>('.settings')
    const vim = [...settings.querySelectorAll<HTMLButtonElement>('.settings-nav-item')].find(
      (entry) => entry.textContent?.includes('Vim'),
    )
    if (!vim) throw new Error('the Vim settings tab is missing')
    vim.click()
    let leader: HTMLElement | undefined
    for (let index = 0; index < 40 && !leader; index += 1) {
      await wait(50)
      leader = [...settings.querySelectorAll<HTMLElement>('.settings-section-title')].find(
        (entry) => entry.textContent === 'Leader key',
      )
    }
    if (!leader) throw new Error('the Leader key title is missing')
    const toggle = settings.querySelector<HTMLElement>('.setting-row')
    if (!toggle) throw new Error('the Vim switch row is missing')
    const gap = leader.getBoundingClientRect().top - toggle.getBoundingClientRect().bottom
    if (gap < 20) throw new Error(`the Leader key title has no gap above it: ${gap}px`)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return `the Leader key title sits ${Math.round(gap)}px below the Vim switch`
  })

  await record('settings.lineNumbers', async () => {
    const openSettingsTab = async (label: string) => {
      const gear = document.querySelector<HTMLButtonElement>('.sidebar-actions button[title="Settings"]')
      if (!gear) throw new Error('settings button is missing')
      gear.click()
      const settings = await waitFor<HTMLElement>('.settings')
      const tab = [...settings.querySelectorAll<HTMLButtonElement>('.settings-nav-item')].find(
        (entry) => entry.textContent?.includes(label),
      )
      if (!tab) throw new Error(`${label} settings tab is missing`)
      tab.click()
      return settings
    }
    await openFile('long.md')
    let content = await ensureEditMode()
    press(content, 'Escape')
    if (!document.querySelector('.cm-lineNumbers')) throw new Error('line numbers are missing by default')

    let settings = await openSettingsTab('Vim')
    const vim = await waitFor<HTMLInputElement>('input[aria-label="Vim keybindings"]')
    if (!vim.checked) throw new Error('the e2e config should start with Vim on')
    vim.click()
    await wait(800)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')

    await openFile('long.md')
    content = await ensureEditMode()
    press(content, 'Escape')
    if (!document.querySelector('.cm-lineNumbers')) {
      throw new Error('line numbers disappeared when Vim was turned off')
    }

    settings = await openSettingsTab('Editor')
    const numbers = await waitFor<HTMLInputElement>('input[aria-label="Show line numbers"]')
    if (!numbers.checked) throw new Error('line numbers should start on')
    numbers.click()
    await wait(800)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    await openFile('long.md')
    content = await ensureEditMode()
    press(content, 'Escape')
    if (document.querySelector('.cm-lineNumbers')) throw new Error('line numbers stayed visible')

    settings = await openSettingsTab('Editor')
    const restoreNumbers = await waitFor<HTMLInputElement>('input[aria-label="Show line numbers"]')
    restoreNumbers.click()
    await wait(800)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    settings = await openSettingsTab('Vim')
    const restoreVim = await waitFor<HTMLInputElement>('input[aria-label="Vim keybindings"]')
    restoreVim.click()
    await wait(800)
    press(settings, 'w', { ctrlKey: true })
    await waitGone('.settings')
    return 'line numbers show without Vim and the switch hides them'
  })

  await record('settings.file', async () => {
    const probe = relPath('temp/settings-probe.json')
    const text = JSON.stringify({
      vimEnabled: false,
      language: 'ja',
      showLineNumbers: false,
      viewFontSize: 14,
      viewFontFamily: ['Georgia', 'Menlo'],
      editFontSize: 16,
      editFontFamily: ['Menlo'],
      codeFontFamily: ['Menlo'],
      uiFontSize: 15,
      uiFontFamily: ['Georgia'],
    })
    await rootApi.save(probe, text, 0, 0, contentHash(text), true)
    const imported = await api.importSettingsFile(rootApi.absolutePath(probe))
    if (imported.language !== 'ja') throw new Error(`language became ${imported.language}`)
    if (imported.viewFontSize !== 14) throw new Error(`reading size became ${imported.viewFontSize}`)
    if (imported.viewFontFamily.join(',') !== 'Georgia,Menlo') {
      throw new Error('reading font list did not survive')
    }
    if (imported.editFontSize !== 16) throw new Error(`editor size became ${imported.editFontSize}`)
    if (imported.editFontFamily.join(',') !== 'Menlo') {
      throw new Error('editor font list did not survive')
    }
    if (imported.codeFontFamily.join(',') !== 'Menlo') {
      throw new Error('code font list did not survive')
    }
    if (imported.uiFontSize !== 15) throw new Error(`interface size became ${imported.uiFontSize}`)
    if (imported.uiFontFamily.join(',') !== 'Georgia') {
      throw new Error('interface font list did not survive')
    }
    if (imported.showLineNumbers) throw new Error('show line numbers did not survive')
    return 'settings import read and validated a JSON file'
  })

  await record('drop.native', async () => {
    await openFile('note.md')
    const absolute = rootApi.absolutePath(relPath('note.md'))
    await emit('tauri://drag-drop', { paths: [absolute], position: { x: 0, y: 0 } })
    for (let index = 0; index < 60; index += 1) {
      if (document.querySelector('.scratch-badge')) {
        return 'native drop opened an absolute path as a temporary file'
      }
      await wait(50)
    }
    throw new Error('native drop did not open the file')
  })

  return checks
}
