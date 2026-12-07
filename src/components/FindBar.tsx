import { t } from '../lib/i18n'
import { useEffect, useRef } from 'react'

interface Props {
  value: string
  index: number
  total: number
  focusTick: number
  onChange: (value: string) => void
  onNext: () => void
  onPrevious: () => void
  onClose: () => void
}

export function FindBar({ value, index, total, focusTick, onChange, onNext, onPrevious, onClose }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [focusTick])

  return (
    <div className="find-bar" role="search" aria-label={t('Find in file')}>
      <span className="material-symbols-rounded find-bar-icon">search</span>
      <input
        ref={inputRef}
        className="text-input find-bar-input"
        value={value}
        placeholder={t('Find in file')}
        aria-label={t('Find in file')}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            if (event.shiftKey) onPrevious()
            else onNext()
          }
        }}
      />
      <span className="find-bar-count">{total ? `${index + 1} / ${total}` : '0 / 0'}</span>
      <button
        type="button"
        className="icon-btn"
        title={t('Previous match')}
        aria-label={t('Previous match')}
        disabled={!total}
        onClick={onPrevious}
      >
        <span className="material-symbols-rounded">keyboard_arrow_up</span>
      </button>
      <button
        type="button"
        className="icon-btn"
        title={t('Next match')}
        aria-label={t('Next match')}
        disabled={!total}
        onClick={onNext}
      >
        <span className="material-symbols-rounded">keyboard_arrow_down</span>
      </button>
      <button type="button" className="icon-btn" title={t('Close find')} aria-label={t('Close find')} onClick={onClose}>
        <span className="material-symbols-rounded">close</span>
      </button>
    </div>
  )
}
