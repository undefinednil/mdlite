import { useEffect, useRef } from 'react'
import { Compartment, EditorSelection, EditorState, Transaction, type Extension, type Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type ViewUpdate,
  ViewPlugin,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'
import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  syntaxTree,
} from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { loadLanguageExtension } from '../lib/languages'
import { editorKeyExtensions } from '../lib/editorKeys'
import {
  clearEditorHistory,
  createHistoryCompartment,
  editorHistoryExtension,
  restoreEditorHistory,
  saveEditorHistory,
  type EditorHistoryMap,
} from '../lib/editorHistory'
import { editorTheme } from '../lib/editorTheme'
import { jumpPosition, type JumpTarget } from '../lib/jump'
import { relativeLineNumbers } from '../lib/relativeLineNumbers'
import { scrollOffExtension } from '../lib/scrolloff'
import { collapseSearchSelection, shouldCollapseSearchSelection } from '../lib/searchSelection'
import { attachVim } from '../lib/vim'
import type { RelPath } from '../../shared/types'
import type { VimSettings } from '../lib/vimConfig'

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: '#6a737d', fontStyle: 'italic' },
  { tag: [tags.heading1, tags.heading2], color: '#1d4ed8', fontWeight: '700' },
  { tag: [tags.heading3, tags.heading4], color: '#2563eb', fontWeight: '650' },
  { tag: [tags.heading5, tags.heading6], color: '#3b82f6', fontWeight: '600' },
  { tag: tags.strong, fontWeight: '700', color: '#a16207' },
  { tag: tags.emphasis, fontStyle: 'italic', color: '#8b3d9e' },
  { tag: tags.strikethrough, color: '#94a3b8', textDecoration: 'line-through' },
  { tag: tags.monospace, color: '#a14d2f', fontFamily: "var(--code-font, 'SFMono-Regular', 'JetBrains Mono', Menlo, Consolas, monospace)" },
  { tag: tags.quote, color: '#3f7d44', fontStyle: 'italic' },
  { tag: tags.list, color: '#d97706' },
  { tag: tags.contentSeparator, color: '#3f7d44' },
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.bool, tags.null], color: '#b4532e' },
  { tag: [tags.string, tags.character], color: '#3f7d44' },
  { tag: tags.special(tags.string), color: '#a14d2f' },
  { tag: tags.escape, color: '#9a7014' },
  { tag: [tags.regexp, tags.invalid], color: '#b3363c' },
  { tag: [tags.number, tags.integer, tags.float], color: '#0e7490' },
  { tag: [tags.atom, tags.unit, tags.tagName, tags.special(tags.variableName)], color: '#9a7014' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName], color: '#1d6fbd' },
  { tag: tags.className, color: '#a16207' },
  { tag: [tags.typeName, tags.namespace], color: '#0f766e' },
  { tag: [tags.propertyName, tags.attributeName], color: '#8b3d9e' },
  { tag: tags.heading, color: '#1d4ed8', fontWeight: '600' },
  { tag: [tags.link, tags.url], color: '#0969da', textDecoration: 'underline' },
  { tag: tags.labelName, color: '#6b7280' },
  { tag: [tags.variableName, tags.operator], color: '#24292f' },
  { tag: [tags.punctuation, tags.bracket, tags.angleBracket, tags.squareBracket, tags.paren, tags.brace], color: '#4b5563' },
  { tag: [tags.meta], color: '#6a737d' },
  { tag: [tags.processingInstruction], color: '#3f7d44' },
  { tag: tags.inserted, color: '#3f7d44' },
  { tag: tags.deleted, color: '#b3363c' },
  { tag: tags.changed, color: '#9a7014' },
])

const appSearchKeymap = searchKeymap.filter((binding) => binding.key !== 'Mod-g')

function codeBlockDecorations(view: EditorView): DecorationSet {
  const decorations: Range<Decoration>[] = []
  const seen = new Set<number>()
  syntaxTree(view.state).iterate({
    from: view.viewport.from,
    to: view.viewport.to,
    enter: (node) => {
      if (node.name !== 'FencedCode' && node.name !== 'CodeBlock') return true
      const first = Math.max(
        view.state.doc.lineAt(node.from).number,
        view.state.doc.lineAt(view.viewport.from).number,
      )
      const last = Math.min(
        view.state.doc.lineAt(node.to).number,
        view.state.doc.lineAt(view.viewport.to).number,
      )
      for (let number = first; number <= last; number++) {
        const line = view.state.doc.line(number)
        if (seen.has(line.from)) continue
        seen.add(line.from)
        decorations.push(Decoration.line({ class: 'cm-code-block-line' }).range(line.from))
      }
      return false
    },
  })
  return Decoration.set(decorations, true)
}

const codeBlockBackground = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = codeBlockDecorations(view)
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.transactions.some((transaction) => transaction.reconfigured)
      ) {
        this.decorations = codeBlockDecorations(update.view)
      }
    }
  },
  {
    decorations: (value) => value.decorations,
  },
)

interface Props {
  value: string
  filePath: RelPath
  /** Root id plus path; the editor history resets when this changes. */
  documentKey: string
  /** Per-file undo history, owned by the session so it survives a remount. */
  histories: EditorHistoryMap
  settings: VimSettings
  vimEnabled: boolean
  wordWrap: boolean
  shortcuts: Record<string, string>
  onChange: (value: string) => void
  onSave: () => void
  focusRef?: { current: (() => void) | null }
  insertRef?: { current: ((text: string) => void) | null }
  findRef?: { current: (() => void) | null }
  jump?: JumpTarget | null
  onJumpDone?: () => void
  onMedia?: (file: File) => Promise<string | null>
}

function isMediaFile(file: File): boolean {
  return file.type.startsWith('image/') || file.type.startsWith('video/')
}

const relativeNumbers = relativeLineNumbers()

function indentFor(settings: VimSettings): string {
  const width = settings.shiftwidth > 0 ? settings.shiftwidth : settings.tabstop
  return settings.expandtab ? ' '.repeat(Math.max(1, width)) : '\t'
}

function gutterExtensions(settings: VimSettings): Extension {
  if (!settings.number) return []
  return [
    ...(settings.relativeNumber ? relativeNumbers : [lineNumbers()]),
    highlightActiveLineGutter(),
  ]
}

function indentationExtensions(settings: VimSettings): Extension {
  return [EditorState.tabSize.of(settings.tabstop), indentUnit.of(indentFor(settings))]
}

export function Editor({
  value,
  filePath,
  documentKey,
  histories,
  settings,
  vimEnabled,
  wordWrap,
  shortcuts,
  onChange,
  onSave,
  focusRef,
  insertRef,
  findRef,
  jump,
  onJumpDone,
  onMedia,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onMediaRef = useRef(onMedia)
  const shortcutsRef = useRef(shortcuts)
  const mappingsRef = useRef(settings.mappings)
  const docKeyRef = useRef(documentKey)
  const historyKeyRef = useRef(documentKey)
  const extensionsRef = useRef<readonly Extension[] | null>(null)
  const language = useRef(new Compartment())
  const historyCompartment = useRef(createHistoryCompartment())
  const gutter = useRef(new Compartment())
  const indentation = useRef(new Compartment())
  const wrap = useRef(new Compartment())
  const indentRef = useRef(indentFor(settings))
  const scrollOffRef = useRef(settings.scrolloff)
  const configured = useRef(false)

  valueRef.current = value
  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onMediaRef.current = onMedia
  shortcutsRef.current = shortcuts
  mappingsRef.current = settings.mappings
  docKeyRef.current = documentKey
  indentRef.current = indentFor(settings)
  scrollOffRef.current = settings.scrolloff

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const extensions = [
      gutter.current.of(gutterExtensions(settings)),
      highlightSpecialChars(),
      historyCompartment.current.of(editorHistoryExtension()),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(highlightStyle),
      codeBlockBackground,
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...appSearchKeymap,
        ...historyKeymap,
      ]),
      ...editorKeyExtensions({
        getIndent: () => indentRef.current,
        vimEnabled,
        getShortcuts: () => shortcutsRef.current,
        getMappings: () => mappingsRef.current,
        getDocKey: () => docKeyRef.current,
      }),
      editorTheme,
      scrollOffExtension(() => scrollOffRef.current),
      wrap.current.of(wordWrap ? EditorView.lineWrapping : []),
      indentation.current.of(indentationExtensions(settings)),
      language.current.of([]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChangeRef.current(update.state.doc.toString())
        for (const transaction of update.transactions) {
          if (!shouldCollapseSearchSelection(transaction.annotation(Transaction.userEvent))) continue
          const range = update.state.selection.main
          if (range.empty) continue
          const from = range.from
          const to = range.to
          queueMicrotask(() => {
            if (!update.view.dom.isConnected) return
            collapseSearchSelection(update.view, from, to)
          })
        }
      }),
      EditorView.domEventHandlers({
        paste: (event, view) => {
          const files = Array.from(event.clipboardData?.files ?? []).filter(isMediaFile)
          if (!files.length || !onMediaRef.current) return false
          event.preventDefault()
          void Promise.all(files.map((file) => onMediaRef.current?.(file))).then((parts) => {
            const text = parts.filter(Boolean).join('\n')
            if (!text) return
            const head = view.state.selection.main.head
            view.dispatch({
              changes: { from: head, insert: text },
              selection: { anchor: head + text.length },
              userEvent: 'input.paste',
            })
          })
          return true
        },
        drop: (event, view) => {
          const files = Array.from(event.dataTransfer?.files ?? []).filter(isMediaFile)
          if (!files.length || !onMediaRef.current) return false
          event.preventDefault()
          const position = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
          void Promise.all(files.map((file) => onMediaRef.current?.(file))).then((parts) => {
            const text = parts.filter(Boolean).join('\n')
            if (!text) return
            view.dispatch({
              changes: { from: position, insert: text },
              selection: { anchor: position + text.length },
              userEvent: 'input.paste',
            })
          })
          return true
        },
      }),
    ]
    extensionsRef.current = extensions

    const view = new EditorView({
      state: EditorState.create({
        doc: valueRef.current,
        selection: EditorSelection.cursor(0),
        extensions,
      }),
      parent: host,
    })

    restoreEditorHistory(histories, documentKey, valueRef.current, extensions, view)
    viewRef.current = view
    const detachVim = attachVim(view, () => onSaveRef.current())
    if (focusRef) focusRef.current = () => view.focus()
    if (findRef) {
      findRef.current = () => {
        view.focus()
        openSearchPanel(view)
      }
    }
    if (insertRef) {
      insertRef.current = (text: string) => {
        const head = view.state.selection.main.head
        view.dispatch({
          changes: { from: head, insert: text },
          selection: { anchor: head + text.length },
          userEvent: 'input.insert',
        })
        view.focus()
      }
    }

    return () => {
      // Keep the current file's undo stack when the editor goes away, so the
      // reading view, Settings, Trash and the Vim toggle do not drop it.
      saveEditorHistory(histories, historyKeyRef.current, view)
      detachVim()
      if (focusRef) focusRef.current = null
      if (findRef) findRef.current = null
      if (insertRef) insertRef.current = null
      view.destroy()
      viewRef.current = null
    }
  }, [focusRef, findRef, histories])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    let alive = true
    loadLanguageExtension(filePath)
      .then((extension) => {
        if (!alive) return
        view.dispatch({ effects: language.current.reconfigure(extension) })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [filePath])

  useEffect(() => {
    if (!configured.current) {
      configured.current = true
      return
    }
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: [
        gutter.current.reconfigure(gutterExtensions(settings)),
        indentation.current.reconfigure(indentationExtensions(settings)),
        wrap.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
      ],
    })
  }, [
    settings.number,
    settings.relativeNumber,
    settings.tabstop,
    settings.shiftwidth,
    settings.expandtab,
    wordWrap,
  ])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (historyKeyRef.current !== documentKey) {
      // Each file keeps its own history. Store the old one before swapping in
      // the new state, so switching back restores the other file's undo stack.
      saveEditorHistory(histories, historyKeyRef.current, view)
      historyKeyRef.current = documentKey
      const extensions = extensionsRef.current
      if (extensions) {
        restoreEditorHistory(histories, documentKey, value, extensions, view)
      }
      return
    }
    const current = view.state.doc.toString()
    if (value === current) return
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
      annotations: Transaction.addToHistory.of(false),
      userEvent: 'input.sync',
    })
    // This value came from outside the editor (a disk reload or a discard), so
    // its history must not undo into the previous version of the document.
    clearEditorHistory(view, historyCompartment.current)
    histories.delete(documentKey)
  }, [value, documentKey, histories])

  useEffect(() => {
    if (!jump) return
    const view = viewRef.current
    if (!view) return
    const position = jumpPosition(view.state.sliceDoc(), jump)
    view.dispatch({
      selection: EditorSelection.cursor(position),
      effects: EditorView.scrollIntoView(position, { y: 'center' }),
      userEvent: 'select.jump',
    })
    onJumpDone?.()
  }, [jump, onJumpDone])

  return (
    <div
      className="editor-host"
      ref={hostRef}
      onKeyUp={(event) => {
        if (event.key === 'Escape') viewRef.current?.focus()
      }}
    />
  )
}
