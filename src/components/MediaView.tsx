import { t } from '../lib/i18n'
import type { RelPath } from '../../shared/types'
import type { RootApi } from '../api'
import { fileType } from '../lib/fileType'
import { formatSize } from '../lib/format'
import { baseName } from '../lib/paths'

interface Props {
  path: RelPath
  rootApi: RootApi
  size: number
  url?: string
}

export function MediaView({ path, rootApi, size, url }: Props) {
  const kind = fileType(path).kind

  if (kind === 'image' || kind === 'svg') {
    return (
      <div className="media-view">
        <img src={url ?? rootApi.rawUrl(path)} alt={baseName(path)} />
      </div>
    )
  }

  return (
    <div className="media-view">
      <div className="binary-card">
        <span className="material-symbols-rounded binary-icon">draft</span>
        <div className="binary-name">{baseName(path)}</div>
        <div className="binary-meta">
          {t('{size} · no preview for this file type', { size: formatSize(size) })}
        </div>
        <button type="button" className="btn" onClick={() => void rootApi.open(path)}>
          {t('Open with default app')}
        </button>
      </div>
    </div>
  )
}
