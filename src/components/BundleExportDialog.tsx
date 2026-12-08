import { t } from '../lib/i18n'
import { useEffect, useMemo, useRef } from 'react'
import type { BundleFile } from '../../shared/types'
import { markDialogOpen } from '../lib/dialogs'
import { dialogButtonIndex } from '../lib/dialogKeys'
import { formatSize } from '../lib/format'

interface Props {
  name: string
  files: BundleFile[]
  selected: ReadonlySet<string>
  busy: boolean
  onToggle: (path: string) => void
  onToggleAll: (checked: boolean) => void
  onCancel: () => void
  onExport: () => void
}

export function BundleExportDialog({
  name,
  files,
  selected,
  busy,
  onToggle,
  onToggleAll,
  onCancel,
  onExport,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const selectedSize = useMemo(
    () => files.reduce((sum, file) => (selected.has(file.path) ? sum + file.size : sum), 0),
    [files, selected],
  )
  const allChecked = files.length > 0 && selected.size === files.length

  useEffect(() => {
    primaryRef.current?.focus()
  }, [])

  useEffect(() => {
    markDialogOpen(true)
    return () => markDialogOpen(false)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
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
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'),
      )
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onCancel])

  return (
    <div
      className="overlay dialog-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        ref={dialogRef}
        className="dialog bundle-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bundle-title"
      >
        <div className="bundle-head">
          <div className="bundle-heading">
            <div className="dialog-message" id="bundle-title">
              {t('Export “{name}”', { name })}
            </div>
            <p className="bundle-sub">
              {t('{selected} of {total} files · {size}', {
                selected: selected.size,
                total: files.length,
                size: formatSize(selectedSize),
              })}
            </p>
          </div>
          <label className="bundle-all">
            <input
              type="checkbox"
              checked={allChecked}
              disabled={busy}
              onChange={(event) => onToggleAll(event.target.checked)}
            />
            {t('Select all')}
          </label>
        </div>

        <div className="bundle-list" role="group" aria-label={t('Files to export')}>
          {files.map((file) => (
            <label key={file.path} className="bundle-row">
              <input
                type="checkbox"
                checked={selected.has(file.path)}
                disabled={busy}
                onChange={() => onToggle(file.path)}
              />
              <span className="bundle-name" title={file.rel}>
                {file.rel}
              </span>
              <span className="bundle-size">{formatSize(file.size)}</span>
            </label>
          ))}
        </div>

        <p className="bundle-note">
          {t('The bundle keeps drawings, table widths and dot files. You choose where to save it next.')}
        </p>

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </button>
          <button
            ref={primaryRef}
            type="button"
            className="btn primary"
            disabled={busy || selected.size === 0}
            onClick={onExport}
          >
            {busy ? t('Exporting…') : t('Export…')}
          </button>
        </div>
      </div>
    </div>
  )
}
