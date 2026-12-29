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
 * characters the earlier ones miss, and the built-in stack is always last.
 */
export function FontListEditor({ label, value, fonts, onChange }: Props) {
  const setAt = (index: number, name: string) => {
    onChange(value.map((entry, position) => (position === index ? name : entry)))
  }

  return (
    <div className="font-list">
      {value.map((name, index) => (
        <div className="font-row" key={index}>
          <span className="font-rank" aria-hidden="true">
            {index + 1}
          </span>
          <select
            className="text-input"
            aria-label={`${label} ${index + 1}`}
            value={name}
            onChange={(event) => setAt(index, event.target.value)}
          >
            <option value="">{t('Choose a font')}</option>
            {name && !fonts.includes(name) ? <option value={name}>{name}</option> : null}
            {fonts.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn"
            title={t('Move up')}
            aria-label={t('Move up')}
            disabled={index === 0}
            onClick={() => onChange(moveFont(value, index, index - 1))}
          >
            <span className="material-symbols-rounded">arrow_upward</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t('Move down')}
            aria-label={t('Move down')}
            disabled={index === value.length - 1}
            onClick={() => onChange(moveFont(value, index, index + 1))}
          >
            <span className="material-symbols-rounded">arrow_downward</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t('Remove')}
            aria-label={t('Remove')}
            onClick={() =>
              onChange(value.filter((_, position) => position !== index))
            }
          >
            <span className="material-symbols-rounded">close</span>
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn small font-add"
        disabled={value.length >= MAX_FONT_FAMILIES}
        onClick={() => onChange([...value, ''])}
      >
        {t('Add font')}
      </button>
    </div>
  )
}
