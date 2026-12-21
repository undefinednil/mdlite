import { t } from '../lib/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RelPath } from '../../shared/types'
import { markDialogOpen, setDialogListener, type DialogRequest, type FolderChoice } from '../lib/dialogs'
import { dialogButtonIndex, savePromptChoice } from '../lib/dialogKeys'
import { rowLeading, rowMoveIndex, rowView } from '../lib/row'

const NO_FOLDERS: FolderChoice[] = []

interface DialogHostProps {
  /** Called when a new dialog takes over, so other transient surfaces can close. */
  onOpen?: () => void
}

export function DialogHost({ onOpen }: DialogHostProps) {
  const [request, setRequest] = useState<DialogRequest | null>(null)
  const [value, setValue] = useState('')
  const [folderIndex, setFolderIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const restoreTokenRef = useRef(0)
  const valueRef = useRef(value)
  valueRef.current = value
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen

  const restoreFocus = useCallback(() => {
    const target = previousFocusRef.current
    previousFocusRef.current = null
    if (!target) return
    const token = ++restoreTokenRef.current
    requestAnimationFrame(() => {
      if (token !== restoreTokenRef.current) return
      if (target.isConnected) {
        target.focus({ preventScroll: true })
        return
      }
      document.querySelector<HTMLElement>('.settings-nav-item')?.focus()
    })
  }, [])

  useEffect(() => {
    setDialogListener((next) => {
      restoreTokenRef.current += 1
      onOpenRef.current?.()
      markDialogOpen(true)
      if (!previousFocusRef.current) {
        const active = document.activeElement
        if (active instanceof HTMLElement && active !== document.body) {
          const tree = active.closest('.tree-scroll')
          previousFocusRef.current = tree instanceof HTMLElement ? tree : active
        }
      }
      setRequest((current) => {
        if (current) {
          if (current.kind === 'confirm') current.resolve(false)
          else if (current.kind === 'save') current.resolve('cancel')
          else current.resolve(null)
        }
        return next
      })
      setValue(next.kind === 'prompt' ? next.value : '')
      const initial =
        next.kind === 'folder'
          ? next.folders.findIndex((folder) => folder.path === (next.defaultPath ?? ''))
          : 0
      setFolderIndex(Math.max(0, initial))
    })
    return () => {
      setDialogListener(null)
      markDialogOpen(false)
    }
  }, [])

  const folders = request?.kind === 'folder' ? request.folders : NO_FOLDERS
  const filtered = useMemo(() => {
    const needle = value.trim().toLowerCase()
    if (!needle) return folders
    return folders.filter(
      (folder) =>
        folder.path.toLowerCase().includes(needle) || folder.label.toLowerCase().includes(needle),
    )
  }, [folders, value])

  useEffect(() => {
    if (!request) return
    if (request.kind === 'prompt') {
      inputRef.current?.focus()
      inputRef.current?.select()
    } else if (request.kind === 'folder') {
      inputRef.current?.focus()
    } else {
      primaryRef.current?.focus()
    }
  }, [request])

  useEffect(() => {
    const row = listRef.current?.children[folderIndex] as HTMLElement | undefined
    row?.scrollIntoView({ block: 'nearest' })
  }, [folderIndex, value])

  const cancel = useCallback(() => {
    setRequest((current) => {
      if (!current) return null
      if (current.kind === 'confirm') current.resolve(false)
      else if (current.kind === 'save') current.resolve('cancel')
      else current.resolve(null)
      return null
    })
    markDialogOpen(false)
    restoreFocus()
  }, [restoreFocus])

  const accept = useCallback(() => {
    setRequest((current) => {
      if (!current) return null
      if (current.kind === 'confirm') current.resolve(true)
      else if (current.kind === 'save') current.resolve('save')
      else if (current.kind === 'prompt') current.resolve(valueRef.current)
      else current.resolve(filtered[folderIndex]?.path ?? null)
      return null
    })
    markDialogOpen(false)
    restoreFocus()
  }, [filtered, folderIndex, restoreFocus])

  const discard = useCallback(() => {
    setRequest((current) => {
      if (!current) return null
      if (current.kind === 'save') current.resolve('discard')
      else if (current.kind === 'confirm') current.resolve(false)
      else current.resolve(null)
      return null
    })
    markDialogOpen(false)
    restoreFocus()
  }, [restoreFocus])

  const choose = useCallback((path: RelPath) => {
    setRequest((current) => {
      if (current?.kind === 'folder') current.resolve(path)
      return null
    })
    markDialogOpen(false)
    restoreFocus()
  }, [restoreFocus])

  useEffect(() => {
    if (!request) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Tab') {
        const dialog = dialogRef.current
        if (!dialog) return
        const focusables = Array.from(
          dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea, [tabindex]:not([tabindex="-1"])'),
        ).filter((element) => element.getClientRects().length > 0)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!dialog.contains(document.activeElement)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        cancel()
        return
      }
      if (request.kind === 'save') {
        const choice = savePromptChoice(event.key)
        if (choice) {
          event.preventDefault()
          event.stopPropagation()
          if (choice === 'save') accept()
          else discard()
          return
        }
      }
      {
        const dialog = dialogRef.current
        const buttons = dialog
          ? Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
          : []
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = dialogButtonIndex(event.key, current, buttons.length)
        if (next !== null) {
          event.preventDefault()
          event.stopPropagation()
          buttons[next]?.focus()
          return
        }
      }
      if (
        event.key === 'Enter' &&
        document.activeElement instanceof HTMLButtonElement &&
        !document.activeElement.closest('.folder-picker')
      ) {
        return
      }
      if (request.kind === 'folder') {
        if (!filtered.length) return
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          event.stopPropagation()
          setFolderIndex((index) => rowMoveIndex('down', index, filtered.length))
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          setFolderIndex((index) => rowMoveIndex('up', index, filtered.length))
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          const chosen = filtered[folderIndex]
          if (chosen) choose(chosen.path)
          return
        }
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        accept()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [request, filtered, folderIndex, cancel, accept, choose, discard])

  if (!request) return null

  const isFolder = request.kind === 'folder'

  return (
    <div
      className="overlay dialog-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) cancel()
      }}
    >
      <div ref={dialogRef} className={`dialog ${isFolder ? 'folder-dialog' : ''}`} role="dialog" aria-modal="true" aria-labelledby="dialog-message">
        <div className="dialog-message" id="dialog-message">{request.message}</div>
        {request.kind === 'prompt' && (
          <input
            ref={inputRef}
            className="text-input"
            aria-labelledby="dialog-message"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            spellCheck={false}
          />
        )}
        {isFolder && (
          <>
            <input
              ref={inputRef}
              className="text-input"
              aria-label={t('Filter folders')}
              aria-controls="dialog-folder-list"
              aria-activedescendant={
                filtered.length ? `dialog-folder-${folderIndex}` : undefined
              }
              placeholder={t('Filter folders')}
              value={value}
              onChange={(event) => {
                setValue(event.target.value)
                setFolderIndex(0)
              }}
              spellCheck={false}
            />
            <div
              className="folder-picker"
              role="listbox"
              aria-label={t('Move target')}
              ref={listRef}
              id="dialog-folder-list"
            >
              {filtered.length === 0 ? (
                <div className="folder-picker-empty">{t('No folders match')}</div>
              ) : (
                filtered.map((folder, index) => {
                  const view = rowView({
                    base: 'folder-choice',
                    path: folder.path,
                    type: 'dir',
                    icon: folder.path ? undefined : 'home',
                    state: { active: index === folderIndex },
                    trailing: folder.path ? [folder.path] : [],
                  })
                  const { icon } = rowLeading(view)
                  return (
                    <button
                      key={folder.path || '/'}
                      id={`dialog-folder-${index}`}
                      type="button"
                      role="option"
                      aria-selected={index === folderIndex}
                      className={view.className}
                      style={{ paddingLeft: 12 + folder.depth * 14 }}
                      title={folder.path || 'Root'}
                      onMouseEnter={() => setFolderIndex(index)}
                      onFocus={() => setFolderIndex(index)}
                      onClick={() => choose(folder.path)}
                    >
                      {icon?.kind === 'icon' && (
                        <span className="material-symbols-rounded folder-choice-icon row-icon">{icon.icon}</span>
                      )}
                      <span className="folder-choice-name row-label">{folder.label}</span>
                      {view.trailing.map((text) => (
                        <span key={text} className="folder-choice-path">
                          {text}
                        </span>
                      ))}
                    </button>
                  )
                })
              )}
            </div>
          </>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={cancel}>
            {t('Cancel')}
          </button>
          {request.kind === 'save' ? (
            <>
              <button type="button" className="btn danger" onClick={discard}>
                {t('Don’t save')}
              </button>
              <button ref={primaryRef} type="button" className="btn primary" onClick={accept}>
                {t('Save')}
              </button>
            </>
          ) : (
            <button
              ref={primaryRef}
              type="button"
              className="btn primary"
              disabled={isFolder && filtered.length === 0}
              onClick={() => {
                if (request.kind === 'folder') {
                  const chosen = filtered[folderIndex]
                  if (chosen) choose(chosen.path)
                } else {
                  accept()
                }
              }}
            >
              {request.kind === 'confirm' ? t('OK') : request.kind === 'prompt' ? t('Save') : t('Move here')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
