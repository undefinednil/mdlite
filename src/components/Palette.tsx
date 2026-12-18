import { t } from '../lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { rankFuzzy } from '../../shared/fuzzy'
import type { GrepFile, RelPath, RootEntry, RootedPath } from '../../shared/types'
import { api } from '../api'
import type { JumpTarget } from '../lib/jump'
import { interleaveGroups } from '../lib/palette'
import { highlightSegments, rootedPath } from '../lib/paths'
import { rowClassName, rowLeading, rowMoveIndex, rowView } from '../lib/row'
import { createSelection } from '../lib/selection'
import { matchesBinding } from '../lib/shortcuts'
import { useSelectionSnapshot } from '../lib/useSelection'

export type PaletteMode = 'files' | 'content'

export interface PaletteRoot {
  root: RootEntry
  files: RelPath[]
  truncated: boolean
}

interface Props {
  mode: PaletteMode
  roots: PaletteRoot[]
  onClose: () => void
  onOpenFile: (target: RootedPath, jump?: JumpTarget) => void
}

type Entry =
  | { kind: 'file'; key: string; rootId: string; path: RelPath; label: string; indices: number[] }
  | {
      kind: 'match'
      key: string
      rootId: string
      path: RelPath
      label: string
      line: number
      text: string
    }

function matchKey(rootId: string, path: RelPath, line: number, text: string): string {
  return `match:${rootId}:${path}:${line}:${text}`
}

function labelFor(root: RootEntry, path: RelPath): string {
  return `${root.name}/${path}`
}

export function Palette({ mode, roots, onClose, onOpenFile }: Props) {
  const [query, setQuery] = useState('')
  const [regex, setRegex] = useState(false)
  const [grepFiles, setGrepFiles] = useState<(GrepFile & { rootId: string })[]>([])
  const [grepLoading, setGrepLoading] = useState(false)
  const [grepError, setGrepError] = useState<string | null>(null)
  const [truncated, setTruncated] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const paletteRef = useRef<HTMLDivElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const skipRestoreRef = useRef(false)
  const selection = useMemo(() => createSelection(), [])
  const { cursor } = useSelectionSnapshot(selection)

  useEffect(() => {
    const previous = document.activeElement
    restoreFocusRef.current = previous instanceof HTMLElement ? previous : null
    inputRef.current?.focus()
    return () => {
      if (skipRestoreRef.current) return
      const target = restoreFocusRef.current
      requestAnimationFrame(() => target?.focus())
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const root = paletteRef.current
      if (!root) return
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'input, button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0)
      if (!focusables.length) return
      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      const active = document.activeElement
      if (!root.contains(active)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      } else if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  useEffect(() => {
    if (mode !== 'content') return
    const q = query.trim()
    if (!q) {
      setGrepFiles([])
      setGrepError(null)
      setTruncated(false)
      return
    }
    let cancelled = false
    setGrepLoading(true)
    const timer = setTimeout(() => {
      Promise.all(
        roots.map(({ root }) =>
          api
            .forRoot(root.id)
            .grep(q, { regex })
            .then((result) => ({
              rootId: root.id,
              files: result.files,
              truncated: result.truncated,
            })),
        ),
      )
        .then((results) => {
          if (cancelled) return
          setGrepFiles(
            results.flatMap((result) =>
              result.files.map((file) => ({ ...file, rootId: result.rootId })),
            ),
          )
          setTruncated(results.some((result) => result.truncated))
          setGrepError(null)
        })
        .catch((error: Error) => {
          if (cancelled) return
          setGrepFiles([])
          setGrepError(error.message)
        })
        .finally(() => {
          if (!cancelled) setGrepLoading(false)
        })
    }, 200)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, regex, mode, roots])

  const entries = useMemo<Entry[]>(() => {
    if (mode === 'files') {
      const groups = roots.map(({ root, files }) =>
        files.map((path) => ({ rootId: root.id, path, label: labelFor(root, path) })),
      )
      const ranked = query.trim()
        ? rankFuzzy(query, groups.flat(), (choice) => choice.label, 80)
        : interleaveGroups(groups, 80).map((choice) => ({
            item: choice,
            score: 0,
            indices: [] as number[],
          }))
      return ranked.map(({ item, indices }) => ({
        kind: 'file' as const,
        key: `file:${item.rootId}:${item.path}`,
        ...item,
        indices,
      }))
    }

    const out: Entry[] = []
    for (const file of grepFiles) {
      const root = roots.find((entry) => entry.root.id === file.rootId)?.root
      const label = root ? labelFor(root, file.path) : file.path
      for (const match of file.matches) {
        out.push({
          kind: 'match',
          key: matchKey(file.rootId, file.path, match.line, match.text),
          rootId: file.rootId,
          path: file.path,
          label,
          line: match.line,
          text: match.text,
        })
      }
    }
    return out
  }, [mode, query, roots, grepFiles])

  const entryKeys = useMemo(() => entries.map((entry) => entry.key), [entries])
  const cursorIndex = cursor === null ? -1 : entryKeys.indexOf(cursor)

  useEffect(() => {
    selection.sync(null, entryKeys)
  }, [selection, entryKeys])

  useEffect(() => {
    selection.select(entryKeys[0] ?? null)
  }, [selection, entryKeys])

  useEffect(() => {
    const container = listRef.current
    if (!container) return
    const node = container.querySelector<HTMLElement>(`[data-index="${cursorIndex}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [cursorIndex])

  const open = (entry: Entry | undefined) => {
    if (!entry) return
    skipRestoreRef.current = true
    const target = rootedPath(entry.rootId, entry.path)
    if (entry.kind === 'file') {
      onOpenFile(target)
      return
    }
    onOpenFile(target, {
      rootId: entry.rootId,
      path: entry.path,
      line: entry.line,
      text: entry.text.trim(),
      query: query.trim(),
    })
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || matchesBinding('mod+n', event) || matchesBinding('ctrl+n', event)) {
      event.preventDefault()
      selection.move(entryKeys, rowMoveIndex('down', cursorIndex, entryKeys.length))
      return
    }
    if (event.key === 'ArrowUp' || matchesBinding('mod+p', event) || matchesBinding('ctrl+p', event)) {
      event.preventDefault()
      selection.move(entryKeys, rowMoveIndex('up', cursorIndex, entryKeys.length))
      return
    }
    if (event.key === 'Enter' && document.activeElement === inputRef.current) {
      event.preventDefault()
      open(entries[cursorIndex])
    }
  }

  const title = mode === 'files' ? t('Find file') : t('Search content')

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={paletteRef}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={onKeyDown}
      >
        <div className="palette-head">
          <span className="palette-title">{title}</span>
          {mode === 'content' && (
            <button
              type="button"
              className={`chip small ${regex ? 'active' : ''}`}
              onClick={() => setRegex((value) => !value)}
            >
              regex
            </button>
          )}
        </div>

        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          placeholder={mode === 'files' ? t('Fuzzy match a path…') : t('Search file contents…')}
          onChange={(event) => setQuery(event.target.value)}
          spellCheck={false}
        />

        <div className="palette-results" ref={listRef} role="listbox" aria-label={title}>
          {mode === 'files' && entries.length === 0 && <div className="palette-empty">{t('No files')}</div>}
          {mode === 'files' && roots.some((entry) => entry.truncated) && (
            <div className="palette-note">{t('File list stops at 20,000 entries')}</div>
          )}

          {mode === 'files' &&
            entries.map((entry, index) => {
              if (entry.kind !== 'file') return null
              const segments = highlightSegments(entry.label, entry.indices)
              const view = rowView({
                base: 'palette-item',
                path: entry.path,
                type: 'file',
                state: { active: entry.key === cursor },
              })
              const { icon } = rowLeading(view)
              return (
                <div
                  key={entry.key}
                  data-index={index}
                  className={view.className}
                  onMouseMove={() => selection.select(entry.key)}
                  onClick={() => open(entry)}
                >
                  {icon?.kind === 'icon' && (
                    <span className={`material-symbols-rounded palette-icon row-icon ${icon.tone}`}>{icon.icon}</span>
                  )}
                  <span className="palette-path row-label">
                    {segments.map((segment, i) =>
                      segment.hit ? <b key={i}>{segment.text}</b> : <span key={i}>{segment.text}</span>,
                    )}
                  </span>
                </div>
              )
            })}

          {mode === 'content' && (
            <>
              {grepLoading && <div className="palette-empty">{t('Searching…')}</div>}
              {!grepLoading && grepError && <div className="palette-empty error">{grepError}</div>}
              {!grepLoading && !grepError && query.trim() && entries.length === 0 && (
                <div className="palette-empty">{t('No matches')}</div>
              )}
              {entries.map((entry, index) => {
                if (entry.kind !== 'match') return null
                const fileKey = `${entry.rootId}:${entry.path}`
                const previousKey =
                  index > 0
                    ? `${entries[index - 1]!.rootId}:${entries[index - 1]!.path}`
                    : ''
                const isFirstOfFile = index === 0 || previousKey !== fileKey
                return (
                  <div key={entry.key}>
                    {isFirstOfFile && <div className="palette-file">{entry.label}</div>}
                    <div
                      data-index={index}
                      className={rowClassName('palette-match', { active: entry.key === cursor })}
                      onMouseMove={() => selection.select(entry.key)}
                      onClick={() => open(entry)}
                    >
                      <span className="palette-line">{entry.line}</span>
                      <span className="palette-text">{entry.text}</span>
                    </div>
                  </div>
                )
              })}
              {truncated && <div className="palette-note">{t('Showing the first results only')}</div>}
            </>
          )}
        </div>

        <div className="palette-foot">
          <span>{t('⌃N/⌃P navigate')}</span>
          <span>{t('↵ open')}</span>
          <span>{t('esc close')}</span>
        </div>
      </div>
    </div>
  )
}
