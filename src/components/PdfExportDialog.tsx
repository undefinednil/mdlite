import { useEffect, useRef } from 'react'
import { markDialogOpen } from '../lib/dialogs'
import { dialogButtonIndex } from '../lib/dialogKeys'
import { t } from '../lib/i18n'
import { PRINT_PAGE_SIZES, type PrintOrientation, type PrintPageSize } from '../lib/print'

interface Props {
  name: string
  size: PrintPageSize
  orientation: PrintOrientation
  busy: boolean
  onChangeSize: (size: PrintPageSize) => void
  onChangeOrientation: (orientation: PrintOrientation) => void
  onCancel: () => void
  onExport: () => void
}

export function PdfExportDialog({
  name,
  size,
  orientation,
  busy,
  onChangeSize,
  onChangeOrientation,
  onCancel,
  onExport,
}: Props) {
  const exportRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    markDialogOpen(true)
    exportRef.current?.focus()
    return () => markDialogOpen(false)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      const dialog = dialogRef.current
      const buttons = dialog
        ? Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
        : []
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const next = dialogButtonIndex(event.key, current, buttons.length)
      if (next === null) return
      event.preventDefault()
      event.stopPropagation()
      buttons[next]?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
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
        className="dialog pdf-export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-export-title"
      >
        <div className="dialog-message" id="pdf-export-title">
          {t('Export as PDF')}
          <span className="pdf-export-name">{name}</span>
        </div>
        <div className="pdf-export-row">
          <span className="pdf-export-label">{t('Page size')}</span>
          <div className="segmented">
            {PRINT_PAGE_SIZES.map((value) => (
              <button
                key={value}
                type="button"
                className={size === value ? 'active' : ''}
                aria-pressed={size === value}
                onClick={() => onChangeSize(value)}
              >
                {value}
              </button>
            ))}
          </div>
        </div>
        <div className="pdf-export-row">
          <span className="pdf-export-label">{t('Orientation')}</span>
          <div className="segmented">
            <button
              type="button"
              className={orientation === 'portrait' ? 'active' : ''}
              aria-pressed={orientation === 'portrait'}
              onClick={() => onChangeOrientation('portrait')}
            >
              {t('Portrait')}
            </button>
            <button
              type="button"
              className={orientation === 'landscape' ? 'active' : ''}
              aria-pressed={orientation === 'landscape'}
              onClick={() => onChangeOrientation('landscape')}
            >
              {t('Landscape')}
            </button>
          </div>
        </div>
        <p className="pdf-export-hint">
          {t('In the print dialog, choose Save as PDF. The current main-area zoom is applied to the printout, so use 100% for the usual page size.')}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            {t('Cancel')}
          </button>
          <button
            ref={exportRef}
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={onExport}
          >
            {t('Export')}
          </button>
        </div>
      </div>
    </div>
  )
}
