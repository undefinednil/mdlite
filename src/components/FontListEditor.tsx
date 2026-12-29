import { t } from '../lib/i18n'
import { MAX_FONT_FAMILIES, moveFont } from '../lib/textFont'

interface Props {
  label: string
  value: string[]
  fonts: string[]
  onChange: (next: string[]) => void
}

/**
 * An ordered list of font families. The first row wins, the next rows fill
 * characters the earlier ones miss, and the built-in stack sits where the
 * Default row is, or last when no row is Default. The first row starts as
 * Default; the plus adds a fallback row.
 */
export function FontListEditor({ label, value, fonts, onChange }: Props) {
  const rows = value.length > 0 ? value : ['']
  const emit = (next: string[]) => {
    onChange(next.length === 1 && next[0] === '' ? [] : next)
  }
  const setAt = (index: number, name: string) => {
    const next = rows.map((entry, position) => (position === index ? name : entry))
    // An empty fallback row is dropped; the first row keeps Default.
    emit(next.filter((entry, position) => position === 0 || entry !== ''))
  }
  const add = () => {
    if (rows.length >= MAX_FONT_FAMILIES) return
    emit([...rows, ''])
  }

  return (
    <div className={`font-list ${rows.length > 1 ? 'multiple' : ''}`}>
      {rows.map((name, index) => (
        <div className="font-row" key={index}>
          <select
            className="text-input"
            aria-label={`${label} ${index + 1}`}
            value={name}
            onChange={(event) => setAt(index, event.target.value)}
          >
            <option value="">{index === 0 ? t('Default') : t('Choose a font')}</option>
            {name && !fonts.includes(name) ? <option value={name}>{name}</option> : null}
            {fonts.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
          {index === 0 ? (
            <div className="font-actions">
              <button
                type="button"
                className="icon-btn"
                title={t('Add font')}
                aria-label={t('Add font')}
                disabled={rows.length >= MAX_FONT_FAMILIES}
                onClick={add}
              >
                <span className="material-symbols-rounded">add</span>
              </button>
            </div>
          ) : (
            <div className="font-actions">
              <button
                type="button"
                className="icon-btn"
                title={t('Move up')}
                aria-label={t('Move up')}
                onClick={() => emit(moveFont(rows, index, index - 1))}
              >
                <span className="material-symbols-rounded">arrow_upward</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                title={t('Move down')}
                aria-label={t('Move down')}
                disabled={index === rows.length - 1}
                onClick={() => emit(moveFont(rows, index, index + 1))}
              >
                <span className="material-symbols-rounded">arrow_downward</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                title={t('Remove')}
                aria-label={t('Remove')}
                onClick={() => emit(rows.filter((_, position) => position !== index))}
              >
                <span className="material-symbols-rounded">close</span>
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
