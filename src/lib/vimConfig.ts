import type { AppSettings } from '../../shared/types'
import { compileRemaps } from './vimKeys'

export interface VimMapping {
  lhs: string
  rhs: string
  ctx?: string
  recursive: boolean
}

export interface VimSettings {
  source: string
  sourceKey: string
  exists: boolean
  leader: string
  options: Record<string, string | number | boolean>
  mappings: VimMapping[]
  skipped: string[]
  applied: number
  tabstop: number
  shiftwidth: number
  expandtab: boolean
  number: boolean
  relativeNumber: boolean
  scrolloff: number
  deleteToBlackhole: boolean
  useSystemClipboard: boolean
  keepVisualSelection: boolean
}

// The editor is rebuilt from this signature. It covers the values the view
// reads once at creation: indentation, line numbers and search behaviour.
export function vimSourceKey(settings: AppSettings): string {
  return [
    settings.lineNumbers,
    settings.showLineNumbers,
    settings.tabSize,
    settings.indentWidth,
    settings.insertSpaces,
  ].join('|')
}

export function editorSettingsFromApp(settings: AppSettings): VimSettings {
  const active = settings.vimEnabled
  const number = settings.showLineNumbers && settings.lineNumbers !== 'off'
  const relativeNumber = number && settings.lineNumbers === 'relative'
  const mappings = active ? compileRemaps(settings.vimRemaps, settings.vimLeader) : []
  return {
    source: 'Settings → Vim',
    sourceKey: vimSourceKey(settings),
    exists: true,
    leader: settings.vimLeader === 'Space' ? ' ' : settings.vimLeader,
    options: {
      number,
      relativenumber: relativeNumber,
      tabstop: settings.tabSize,
      shiftwidth: settings.indentWidth,
      expandtab: settings.insertSpaces,
    },
    mappings,
    skipped: [],
    applied: mappings.length,
    tabstop: settings.tabSize,
    shiftwidth: settings.indentWidth,
    expandtab: settings.insertSpaces,
    number,
    relativeNumber,
    scrolloff: active ? settings.scrollOff : 0,
    deleteToBlackhole: active ? settings.vimDeleteToBlackhole : false,
    useSystemClipboard: active ? settings.vimUseSystemClipboard : false,
    keepVisualSelection: active ? settings.vimKeepSelection : false,
  }
}
