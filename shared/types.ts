declare const relativePathBrand: unique symbol
declare const absolutePathBrand: unique symbol

export type RelPath = string & { readonly [relativePathBrand]: 'relative' }
export type AbsPath = string & { readonly [absolutePathBrand]: 'absolute' }

type NodeType = 'dir' | 'file'

export interface TreeNode {
  name: string
  path: RelPath
  type: NodeType
  size: number
  mtime: number
  children?: TreeNode[]
  /** Set when a `.gitignore` rule covers this entry or a parent folder. */
  ignored?: boolean
}

export interface FileDoc {
  path: RelPath
  content: string
  mtime: number
  size: number
}

export interface SaveResult {
  path: RelPath
  mtime: number
  size: number
}

interface GrepMatch {
  line: number
  text: string
}

export interface GrepFile {
  path: RelPath
  matches: GrepMatch[]
}

export interface GrepResponse {
  files: GrepFile[]
  truncated: boolean
  tookMs: number
}

export interface RootEntry {
  id: string
  name: string
  path: AbsPath
  search: boolean
}

export interface RootedPath {
  rootId: string
  path: RelPath
}

export interface InfoResponse {
  roots: RootEntry[]
  active: string[]
  /** Root ids whose folder is missing or is no longer a directory. */
  unavailable: string[]
  recent: RootedPath[]
}

export interface SelfTestGate {
  allowed: boolean
  reason: string
}

export type LineNumberMode = 'off' | 'absolute' | 'relative'
export type Locale = 'en' | 'zh' | 'ja'
export type VimRemapMode = 'normal' | 'visual' | 'insert' | 'operator'

export interface VimRemap {
  mode: VimRemapMode
  lhs: string
  rhs: string
}

/** An installed font family and whether any of its faces is fixed-pitch. */
export interface FontInfo {
  family: string
  monospaced: boolean
}

export interface AppSettings {
  vimEnabled: boolean
  vimLeader: string
  vimDeleteToBlackhole: boolean
  vimUseSystemClipboard: boolean
  vimKeepSelection: boolean
  vimRemaps: VimRemap[]
  scrollOff: number
  lineNumbers: LineNumberMode
  showLineNumbers: boolean
  tabSize: number
  indentWidth: number
  insertSpaces: boolean
  ignoreCase: boolean
  smartCase: boolean
  wordWrap: boolean
  mainWidth: number
  sidebarWidth: number
  sidebarVisible: boolean
  diagramMaxHeight: number
  showModeToggle: boolean
  showPenButton: boolean
  hideDsStore: boolean
  treeUseGitignore: boolean
  searchUseGitignore: boolean
  pdfThumbnails: boolean
  language: Locale
  viewFontFamily: string[]
  editFontFamily: string[]
  codeFontFamily: string[]
  viewFontSize: number
  editFontSize: number
  uiFontFamily: string[]
  uiFontSize: number
  tabsEnabled: boolean
  tabLimit: boolean
  shortcuts: Record<string, string>
}

export interface SettingsResponse {
  settings: AppSettings
  path: AbsPath
  /** The OS the Rust side reports ("macos" | "windows" | "linux" at runtime). */
  platform: string
}

export interface TrashEntry {
  path: RelPath
  name: string
  original: RelPath
  originalKnown: boolean
  deletedAt: number
  kind: NodeType
  size: number
}

export interface BundleFile {
  /** Path inside the root, used to read the file and its stored UI data. */
  path: RelPath
  /** Path inside the bundle, shown in the export dialog and written into the zip. */
  rel: string
  size: number
}

export interface ImportedBundle {
  path: RelPath
  kind: NodeType
  data: unknown
}
