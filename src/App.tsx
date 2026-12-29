import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { AbsPath, AppSettings, BundleFile, RelPath, RootEntry, RootedPath, TreeNode } from '../shared/types'
import { ApiError, api } from './api'
import { BundleExportDialog } from './components/BundleExportDialog'
import { Editor } from './components/Editor'
import { FileTree, type FileTreeHandle } from './components/FileTree'
import { FolderView } from './components/FolderView'
import { HtmlView, type HtmlViewHandle } from './components/HtmlView'
import type { PdfViewHandle } from './components/PdfView'
import { MarkdownView } from './components/MarkdownView'
import { PdfExportDialog } from './components/PdfExportDialog'
import { printPageCss, type PrintOrientation, type PrintPageSize } from './lib/print'
import { MediaView } from './components/MediaView'
import { Palette, type PaletteMode } from './components/Palette'
import { SettingsView } from './components/SettingsView'
import { TrashView } from './components/TrashView'
import { DialogHost } from './components/DialogHost'
import { FindBar } from './components/FindBar'
import { PenOverlay } from './components/PenOverlay'
import { defaultAppSettings } from './lib/settings'
import { clampTextSize, DEFAULT_VIEW_TEXT_SIZE, fontFamilyListValue, MONO_FONT_STACK, TEXT_FONT_STACK, uiTextVars } from './lib/textFont'
import { setLocale, t } from './lib/i18n'
import { onClipboardFailure, readClipboardText, setClipboardPlatform, writeClipboardHtml, writeClipboardText } from './lib/clipboard'
import { askConfirm, askFolder, askPrompt, askSave, isDialogOpen } from './lib/dialogs'
import { createFileOperations, type FileOperations } from './lib/fileOperations'
import { createSession, type SessionDialogs, type SessionSnapshot } from './lib/session'
import type { EditorHistoryMap } from './lib/editorHistory'
import { useSessionSnapshot } from './lib/useSession'
import logoUrl from './assets/logo.png'
import { fileType, isImagePath, isPdfPath } from './lib/fileType'
import { formatRelativeTime } from './lib/format'
import { absPath, ancestors, baseName, dirname, fileName, isSameOrInside, relPath, relativeInside, remapPath, rootedKey, rootedPath } from './lib/paths'
import { cssDropPoint, dropFolderFor, type DropFolder } from './lib/treeDrop'
import { activateTab as promoteTab, overflowTab, placeTab, removeTab, TAB_LIMIT } from './lib/tabs'
import { searchableRoots } from './lib/searchRoots'
import { adoptRoots, moveRootData, removeRootData, sweepRoot } from './lib/localStore'
import { collectBundleData, restoreBundleData } from './lib/bundleData'
import { editorSettingsFromApp } from './lib/vimConfig'
import { SHORTCUT_COMMANDS, isMacPlatform, isRecordingShortcut, matchesCommand } from './lib/shortcuts'
import { appShortcutAllowed } from './lib/keyboard'
import { isClearInputKey, isTextControl } from './lib/inputKeys'
import {
  insertTextAt,
  isTextSelectionControl,
  selectedText,
  singleLineText,
  textShortcutSurface,
  type InsertedText,
} from './lib/textClipboard'
import { jumpAppliesToDoc, type JumpTarget } from './lib/jump'
import { createSmoothScroller, halfPageDelta, scrollRatio, scrollTopAtRatio } from './lib/scroll'
import { cycleKeyAction, cycleNavAction, cycleStartIndex } from './lib/cycle'
import { droppedFileAction } from './lib/drop'
import { showsOpenFolderScreen } from './lib/firstScreen'
import { activateFindHit, clearFindHits, findCaseSensitive, markFindHits } from './lib/findInView'
import { mainZoomCap, mainZoomLayout, scrollForZoom, stepMainZoom, usesFullMainWidth, wheelMainZoom, zoomAnchor, type ZoomAnchor } from './lib/mainZoom'
import { mainBodyClassName } from './lib/mainBody'
import { openedSurface } from './lib/modalSurface'
import { resetMaximizedDiagramZoom, stepMaximizedDiagramZoom, wheelMaximizedDiagramZoom } from './lib/markdown'
import { rootToRefreshAfterSave } from './lib/saveRefresh'
import { pageMaxWidth } from './lib/pageWidth'
import { penAvailable } from './lib/pen'
import {
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  clampSidebarWidth,
  resolveSidebarWidth,
  toggleSidebar,
  visibleSidebarWidth,
} from './lib/sidebar'
import { collectFiles, collectFolders, collectPaths, filterIgnored, findNode } from './lib/tree'
import { applyVimSettings } from './lib/vim'

const ExcalidrawView = lazy(() => import('./components/ExcalidrawView'))
const PdfView = lazy(() => import('./components/PdfView'))

const PRINT_PAGE_STYLE_ID = 'mdlite-print-page'

function installPrintPage(size: PrintPageSize, orientation: PrintOrientation): void {
  let style = document.getElementById(PRINT_PAGE_STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = PRINT_PAGE_STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = printPageCss(size, orientation)
}

async function waitForPrintView(path: string): Promise<boolean> {
  const deadline = Date.now() + 6000
  while (Date.now() < deadline) {
    const node = document.querySelector<HTMLElement>('.markdown')
    if (node?.dataset.path === path && node.dataset.rendered === '1') return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/** A newly opened note can print before its pictures decode; wait, but not forever. */
async function waitForPrintImages(): Promise<void> {
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('.markdown img'))
  if (!images.length) return
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000))
  await Promise.race([
    Promise.all(images.map((image) => image.decode().catch(() => undefined))),
    timeout,
  ])
}

const MAX_SCRATCH_BYTES = 4_000_000
const MAX_UPLOAD_BYTES = 60 * 1024 * 1024

// Wry reports AppKit points on macOS and Linux but device pixels on Windows.
const DROP_POSITIONS_ARE_PHYSICAL =
  typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)

function dropRowData(row: HTMLElement): { rootId: string; path: string; dir: boolean } {
  return {
    rootId: row.dataset.rootId ?? '',
    path: row.dataset.path ?? '',
    dir: row.dataset.type === 'dir',
  }
}

// The Rust side reports std::env::consts::OS. Anything else counts as macOS, so
// an unexpected value never turns on Windows line endings.
function clipboardPlatform(value: string): 'macos' | 'windows' | 'linux' {
  return value === 'windows' || value === 'linux' ? value : 'macos'
}

/** Write a pasted value through the native setter so React sees the input event. */
function applyFieldValue(control: HTMLInputElement | HTMLTextAreaElement, next: InsertedText): void {
  const prototype =
    control.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  setter?.call(control, next.value)
  try {
    control.setSelectionRange(next.caret, next.caret)
  } catch {}
  control.dispatchEvent(new Event('input', { bubbles: true }))
}

const sessionDialogs: SessionDialogs = {
  askSave,
  chooseSavePath: async (defaultName) => {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const target = await save({ defaultPath: defaultName })
    return typeof target === 'string' ? target : null
  },
}

interface OpenTab {
  id: string
  rootId: string
  path: RelPath
  scratch: boolean
  name: string
  snapshot: SessionSnapshot
}

interface BundleExportState {
  rootId: string
  path: RelPath
  name: string
  files: BundleFile[]
  selected: Set<string>
}

export default function App() {
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({})
  const [truncatedTrees, setTruncatedTrees] = useState<Record<string, boolean>>({})
  const [treeTick, setTreeTick] = useState(0)
  const [expanded, setExpanded] = useState<Record<string, Set<RelPath>>>({})
  const [selected, setSelected] = useState<RootedPath | null>(null)
  const [currentDirs, setCurrentDirs] = useState<Record<string, RelPath>>({})
  const [error, setError] = useState<string | null>(null)
  const [palette, setPalette] = useState<PaletteMode | null>(null)
  const [jump, setJump] = useState<JumpTarget | null>(null)
  const [savedFlash, setSavedFlash] = useState(false)
  const [copiedAt, setCopiedAt] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [recents, setRecents] = useState<RootedPath[]>([])
  const [cycle, setCycle] = useState<{ items: RootedPath[]; index: number } | null>(null)
  const [roots, setRoots] = useState<RootEntry[]>([])
  const [activeRootIds, setActiveRootIds] = useState<string[]>([])
  const [unavailableRootIds, setUnavailableRootIds] = useState<Set<string>>(() => new Set())
  const [focusedRootId, setFocusedRootId] = useState('')
  const [infoReady, setInfoReady] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showTrash, setShowTrash] = useState(false)
  const [settings, setSettings] = useState<AppSettings>(defaultAppSettings)
  const [settingsPath, setSettingsPath] = useState<AbsPath>(() => absPath(''))
  const vim = useMemo(() => editorSettingsFromApp(settings), [settings])
  const [dragging, setDragging] = useState(false)
  const [bundleDrag, setBundleDrag] = useState(false)
  const [nativeDropTarget, setNativeDropTarget] = useState<string | null>(null)
  const [mainZoom, setMainZoom] = useState(1)
  const [paneWidth, setPaneWidth] = useState(0)
  const [sidebarWidth, setSidebarWidth] = useState(() => defaultAppSettings.sidebarWidth)
  const [sidebarResizing, setSidebarResizing] = useState(false)
  const [pageCap, setPageCap] = useState(0)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findIndex, setFindIndex] = useState(0)
  const [findTotal, setFindTotal] = useState(0)
  const [findFocusTick, setFindFocusTick] = useState(0)
  const [penOpen, setPenOpen] = useState(false)
  const [bundleExport, setBundleExport] = useState<BundleExportState | null>(null)
  const [bundleBusy, setBundleBusy] = useState(false)
  const [tabs, setTabs] = useState<OpenTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [folderView, setFolderView] = useState(false)
  const findIndexRef = useRef(0)
  const findOpenRef = useRef(findOpen)
  findOpenRef.current = findOpen

  const treeFocusRef = useRef<(() => void) | null>(null)
  const fileTreeRef = useRef<FileTreeHandle>(null)
  const mainFocusRef = useRef<(() => void) | null>(null)
  const insertTextRef = useRef<((text: string) => void) | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)

  const focusOnReadyRef = useRef(false)
  const scrollRatios = useRef(new Map<string, number>())
  const scrollRef = useRef<HTMLDivElement>(null)
  const htmlViewRef = useRef<HtmlViewHandle>(null)
  const pdfViewRef = useRef<PdfViewHandle>(null)
  const [pdfExport, setPdfExport] = useState<{
    rootId: string
    path: RelPath
    name: string
  } | null>(null)
  const [pdfExportSize, setPdfExportSize] = useState<PrintPageSize>('A4')
  const [pdfExportOrientation, setPdfExportOrientation] =
    useState<PrintOrientation>('portrait')
  const [pdfExportBusy, setPdfExportBusy] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const zoomRef = useRef<HTMLDivElement>(null)
  const zoomPathRef = useRef<string | null>(null)
  const mainZoomRef = useRef(mainZoom)
  mainZoomRef.current = mainZoom
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null)
  const fullMainWidthRef = useRef(false)
  const findHitsRef = useRef<HTMLElement[]>([])
  const editorFindRef = useRef<(() => void) | null>(null)
  // Per-file undo history, shared by every editor instance in this session.
  const editorHistories = useRef<EditorHistoryMap>(new Map())
  const smoothScrollRef = useRef(createSmoothScroller())
  const topArmedRef = useRef(0)
  const scrollRestoreRef = useRef(0)
  const sidebarWidthRef = useRef(sidebarWidth)
  sidebarWidthRef.current = sidebarWidth
  const sidebarDragRef = useRef<{ startX: number; startWidth: number } | null>(null)

  const recentsRef = useRef(recents)
  recentsRef.current = recents
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const activeTabIdRef = useRef(activeTabId)
  activeTabIdRef.current = activeTabId
  const folderViewRef = useRef(folderView)
  folderViewRef.current = folderView
  const bundleDragRef = useRef(false)
  const tabSeqRef = useRef(0)
  const recentsSavedRef = useRef('')
  const recentsReadyRef = useRef(false)
  const recentsSaveRef = useRef<Promise<void>>(Promise.resolve())

  const cycleRef = useRef(cycle)
  cycleRef.current = cycle

  // The sidebar and every tree-shaped view hide gitignored entries when the
  // tree setting is on. The file finder filters separately because it can keep
  // showing them while the tree hides them, or the other way round.
  const visibleTrees = useMemo(() => {
    if (!settings.treeUseGitignore) return trees
    const next: Record<string, TreeNode[]> = {}
    for (const [rootId, nodes] of Object.entries(trees)) {
      next[rootId] = filterIgnored(nodes)
    }
    return next
  }, [trees, settings.treeUseGitignore])

  const treesRef = useRef(visibleTrees)
  treesRef.current = visibleTrees

  const selectedRef = useRef<RootedPath | null>(selected)
  selectedRef.current = selected

  const focusedRootIdRef = useRef(focusedRootId)
  focusedRootIdRef.current = focusedRootId

  const currentDirsRef = useRef(currentDirs)
  currentDirsRef.current = currentDirs

  const activeRootIdsRef = useRef(activeRootIds)
  activeRootIdsRef.current = activeRootIds
  const unavailableRootIdsRef = useRef(unavailableRootIds)
  unavailableRootIdsRef.current = unavailableRootIds
  const rootsRef = useRef(roots)
  rootsRef.current = roots
  const externalOpenChainRef = useRef<Promise<void>>(Promise.resolve())

  const lookupNode = useCallback((path: RelPath, rootId?: string) => {
    const node = findNode(treesRef.current[rootId ?? focusedRootIdRef.current] ?? [], path)
    return node ? { mtime: node.mtime, size: node.size } : null
  }, [])

  const session = useMemo(
    () =>
      createSession({
        api,
        dialogs: sessionDialogs,
        lookup: lookupNode,
      }),
    [lookupNode],
  )
  const sessionState = useSessionSnapshot(session)
  const { document: doc, draft, mode, status, conflict, scratch, loadError, dirty, savedAt, changeTick } =
    sessionState

  const activePath = folderView ? selected?.path ?? null : scratch ? scratch.name : doc?.path ?? null
  const activeType = activePath ? fileType(activePath) : null
  const kind = activeType?.kind ?? null
  const docRootId = doc ? doc.rootId || focusedRootId : null
  const docApi = useMemo(() => (docRootId ? api.forRoot(docRootId) : null), [docRootId])
  const penEnabled = penAvailable({
    hasDocument: doc !== null && !folderView,
    mode,
    kind,
    showSettings,
    showTrash,
  })

  const activeJump = useMemo(
    () => (jumpAppliesToDoc(jump, doc) ? jump : null),
    [jump, doc],
  )

  const jumpQuery = useMemo(
    () => (activeJump ? [activeJump.text, activeJump.query].filter(Boolean) : undefined),
    [activeJump],
  )

  const jumpRef = useRef<JumpTarget | null>(null)
  jumpRef.current = jump

  const saveChainRef = useRef<Promise<void>>(Promise.resolve())
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const settingsSeqRef = useRef(0)
  const settingsFlushRef = useRef<(() => void) | null>(null)

  // The interface scale and font sit on the document root so portaled menus
  // read them too.
  useEffect(() => {
    const root = document.documentElement
    const vars = uiTextVars(settings.uiFontFamily ?? [], settings.uiFontSize ?? 0)
    for (const [name, value] of Object.entries(vars)) {
      if (value) root.style.setProperty(name, value)
      else root.style.removeProperty(name)
    }
  }, [settings.uiFontFamily, settings.uiFontSize])

  const availableRootIds = useMemo(
    () => activeRootIds.filter((id) => !unavailableRootIds.has(id)),
    [activeRootIds, unavailableRootIds],
  )
  const activeRoots = useMemo(
    () => roots.filter((root) => availableRootIds.includes(root.id)),
    [roots, availableRootIds],
  )
  const searchRoots = useMemo(
    () => searchableRoots(roots, availableRootIds),
    [roots, availableRootIds],
  )
  const rootApis = useMemo(
    () => new Map(roots.map((root) => [root.id, api.forRoot(root.id)])),
    [roots],
  )
  const treeRoots = useMemo(
    () =>
      activeRoots.map((root) => ({
        root,
        nodes: visibleTrees[root.id] ?? [],
        truncated: truncatedTrees[root.id] ?? false,
      })),
    [activeRoots, visibleTrees, truncatedTrees],
  )
  const paletteRoots = useMemo(
    () =>
      searchRoots.map((root) => {
        const nodes = trees[root.id] ?? []
        return {
          root,
          files: collectFiles(settings.searchUseGitignore ? filterIgnored(nodes) : nodes),
          truncated: truncatedTrees[root.id] ?? false,
        }
      }),
    [searchRoots, trees, truncatedTrees, settings.searchUseGitignore],
  )
  const focusedRoot = activeRoots.find((root) => root.id === focusedRootId) ?? activeRoots[0] ?? null
  const currentDir = focusedRoot ? currentDirs[focusedRoot.id] ?? relPath('') : relPath('')
  const visibleRecents = recents.filter((item) => availableRootIds.includes(item.rootId))

  const refreshInfo = useCallback(async () => {
    try {
      const info = await api.info()
      try {
        adoptRoots(
          localStorage,
          info.roots.map((root) => ({ id: root.id, path: root.path })),
        )
      } catch {
        // ignore unavailable storage
      }
      setRoots(info.roots)
      setActiveRootIds(info.active)
      setUnavailableRootIds(new Set(info.unavailable))
      recentsReadyRef.current = true
      recentsSavedRef.current = info.recent.map(rootedKey).join('\u0000')
      setRecents(info.recent)
    } catch {
      return
    } finally {
      setInfoReady(true)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const data = await api.settings()
        setSettings(data.settings)
        setSettingsPath(data.path)
        setClipboardPlatform(clipboardPlatform(data.platform))
      } catch {
        setSettings(defaultAppSettings)
      }
    })()
    void refreshInfo()
  }, [refreshInfo])

  useEffect(() => {
    applyVimSettings(editorSettingsFromApp(settings), settings.vimEnabled)
  }, [settings])

  useEffect(() => {
    setSidebarWidth(visibleSidebarWidth(settings))
  }, [settings])

  useEffect(() => {
    if (!availableRootIds.includes(focusedRootId)) {
      setFocusedRootId(availableRootIds[0] ?? '')
    }
  }, [availableRootIds, focusedRootId])

  useEffect(() => {
    if (!infoReady) return
    if (!activeRootIds.length) {
      setTrees({})
      setTruncatedTrees({})
      return
    }
    let alive = true
    void (async () => {
      const results = await Promise.all(
        activeRootIds.map(async (id) => {
          try {
            const tree = await api.forRoot(id).tree()
            return { id, nodes: tree.nodes, truncated: tree.truncated }
          } catch (error) {
            return { id, error: error instanceof Error ? error : new Error(String(error)) }
          }
        }),
      )
      if (!alive) return
      const next: Record<string, TreeNode[]> = {}
      const cut: Record<string, boolean> = {}
      let otherError: Error | null = null
      for (const result of results) {
        if (result.nodes) {
          next[result.id] = result.nodes
          cut[result.id] = Boolean(result.truncated)
          continue
        }
        if (!(result.error instanceof ApiError) || result.error.kind !== 'not_found') {
          otherError ??= result.error
        }
      }
      setTrees(next)
      setTruncatedTrees(cut)
      setUnavailableRootIds((prev) => {
        const merged = new Set(prev)
        for (const result of results) {
          if (result.nodes) merged.delete(result.id)
          else merged.add(result.id)
        }
        return merged
      })
      for (const [rootId, nodes] of Object.entries(next)) {
        // A cut-off tree cannot prove that a missing file was deleted, so keep
        // its stored data.
        if (cut[rootId]) continue
        try {
          sweepRoot(localStorage, rootId, new Set(collectFiles(nodes)))
        } catch {
          // ignore unavailable storage
        }
      }
      if (otherError) setError(otherError.message)
    })()
    return () => {
      alive = false
    }
  }, [treeTick, infoReady, activeRootIds.join('\u0000')])

  useEffect(() => {
    const title = showTrash
      ? `${t('Trash')} — mdlite`
      : showSettings
        ? `${t('Settings')} — mdlite`
        : activePath
          ? `${baseName(activePath)} — mdlite`
          : 'mdlite'
    void getCurrentWindow().setTitle(title)
  }, [activePath, showSettings, showTrash])

  const activeScroller = useCallback((): HTMLElement | null => {
    const body = scrollRef.current
    if (!body) return null
    return (body.querySelector('.cm-scroller') as HTMLElement | null) ?? body
  }, [])

  const setZoom = useCallback(
    (next: number) => {
      if (fullMainWidthRef.current || next === mainZoomRef.current) return
      const current = session.getSnapshot().document
      if (current && fileType(current.path).kind === 'pdf') return
      if (!zoomAnchorRef.current) {
        const element = activeScroller()
        if (element) {
          zoomAnchorRef.current = zoomAnchor(
            element.scrollLeft,
            element.scrollTop,
            element.clientWidth,
            element.clientHeight,
            element.scrollWidth,
            element.scrollHeight,
          )
        }
      }
      mainZoomRef.current = next
      setMainZoom(next)
    },
    [activeScroller, session],
  )

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current
    if (!anchor) return
    zoomAnchorRef.current = null
    const element = activeScroller()
    if (!element) return
    const next = scrollForZoom(
      anchor,
      element.clientWidth,
      element.clientHeight,
      element.scrollWidth,
      element.scrollHeight,
    )
    element.scrollLeft = next.left
    element.scrollTop = next.top
  }, [mainZoom, activeScroller])

  const readScrollRatio = useCallback(() => {
    const snapshot = session.getSnapshot()
    const current = snapshot.document
    if (current && snapshot.mode === 'view' && fileType(current.path).kind === 'html') {
      return htmlViewRef.current?.scrollRatio() ?? 0
    }
    const element = activeScroller()
    if (!element) return 0
    return scrollRatio(element.scrollTop, element.scrollHeight, element.clientHeight)
  }, [activeScroller, session])

  const applyScrollRatio = useCallback(
    (ratio: number, attempt = 0, token = ++scrollRestoreRef.current) => {
      const snapshot = session.getSnapshot()
      const current = snapshot.document
      if (current && snapshot.mode === 'view' && fileType(current.path).kind === 'html') return
      requestAnimationFrame(() => {
        if (scrollRestoreRef.current !== token) return
        const element = activeScroller()
        if (!element) return
        const max = element.scrollHeight - element.clientHeight
        if (max <= 0 && attempt < 12) {
          setTimeout(() => applyScrollRatio(ratio, attempt + 1, token), 60)
          return
        }
        element.scrollTop = scrollTopAtRatio(ratio, element.scrollHeight, element.clientHeight)
      })
    },
    [activeScroller, session],
  )

  const cancelScrollRestore = useCallback(() => {
    scrollRestoreRef.current += 1
  }, [])

  const rememberScroll = useCallback(() => {
    const current = session.getSnapshot().document
    const target = current ? rootedPath(current.rootId, current.path) : selectedRef.current
    if (target) scrollRatios.current.set(rootedKey(target), readScrollRatio())
  }, [session, readScrollRatio])

  const penContentScrollTop = useCallback(() => {
    const scroller = scrollRef.current?.querySelector<HTMLElement>('.cm-scroller')
    if (scroller) return scroller.scrollTop
    const snapshot = session.getSnapshot()
    if (
      snapshot.document &&
      snapshot.mode === 'view' &&
      fileType(snapshot.document.path).kind === 'html'
    ) {
      return htmlViewRef.current?.scrollTop() ?? 0
    }
    return 0
  }, [session])

  const penContentScrollBy = useCallback((left: number, top: number) => {
    const scroller = scrollRef.current?.querySelector<HTMLElement>('.cm-scroller')
    if (scroller) {
      scroller.scrollLeft += left
      scroller.scrollTop += top
      return
    }
    const snapshot = session.getSnapshot()
    if (
      snapshot.document &&
      snapshot.mode === 'view' &&
      fileType(snapshot.document.path).kind === 'html'
    ) {
      htmlViewRef.current?.scrollBy(top)
      return
    }
    const body = scrollRef.current
    if (!body) return
    body.scrollLeft += left
    body.scrollTop += top
  }, [session])

  useEffect(() => {
    if (status !== 'ready' || !doc) return
    // A content-search jump owns the scroll for this open; the remembered
    // ratio would pull the view back before the jump can land.
    if (jumpAppliesToDoc(jumpRef.current, doc)) return
    applyScrollRatio(scrollRatios.current.get(rootedKey({ rootId: doc.rootId, path: doc.path })) ?? 0)
  }, [status, doc?.path, doc?.rootId, applyScrollRatio])

  const save = useCallback(
    async (force = false): Promise<boolean> => {
      try {
        return await session.save(force)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [session],
  )

  const confirmSave = useCallback(async (): Promise<boolean> => session.settle(), [session])

  const nextTabId = useCallback(() => {
    tabSeqRef.current += 1
    return `tab-${tabSeqRef.current}`
  }, [])

  const captureActiveTab = useCallback(() => {
    const id = activeTabIdRef.current
    if (!id) return
    const snapshot = session.getSnapshot()
    setTabs((prev) => prev.map((tab) => (tab.id === id ? { ...tab, snapshot } : tab)))
  }, [session])

  const restoreTab = useCallback(
    (tab: OpenTab) => {
      session.restore(tab.snapshot)
      setActiveTabId(tab.id)
      activeTabIdRef.current = tab.id
      setFolderView(false)
      folderViewRef.current = false
      setShowSettings(false)
      setShowTrash(false)
      setPenOpen(false)
      setJump(null)
      const current = tab.snapshot.document
      if (tab.scratch || !current) {
        setSelected(null)
        return
      }
      setSelected(rootedPath(current.rootId, current.path))
      setFocusedRootId(current.rootId)
      setCurrentDirs((prev) => ({ ...prev, [current.rootId]: dirname(current.path) }))
      setExpanded((prev) => {
        const next = new Set(prev[current.rootId] ?? [])
        next.add(relPath(''))
        for (const ancestor of ancestors(current.path)) next.add(ancestor)
        return { ...prev, [current.rootId]: next }
      })
      const meta = lookupNode(current.path, current.rootId)
      if (meta && (meta.mtime !== current.mtime || meta.size !== current.size)) {
        void session.reconcileDisk([current.path])
      }
    },
    [lookupNode, session],
  )

  const activateTabById = useCallback(
    (id: string) => {
      if (id !== activeTabIdRef.current) {
        captureActiveTab()
        rememberScroll()
        const target = tabsRef.current.find((tab) => tab.id === id)
        if (!target) return
        restoreTab(target)
      } else {
        setFolderView(false)
        folderViewRef.current = false
        setShowSettings(false)
        setShowTrash(false)
      }
      if (settingsRef.current.tabLimit) {
        setTabs((prev) => promoteTab(prev, id, true))
      }
    },
    [captureActiveTab, rememberScroll, restoreTab],
  )

  const settleTab = useCallback(
    async (tab: OpenTab): Promise<boolean> => {
      if (tab.id === activeTabIdRef.current) {
        const ok = await confirmSave()
        if (ok) {
          const settled = session.getSnapshot()
          setTabs((prev) =>
            prev.map((entry) => (entry.id === tab.id ? { ...entry, snapshot: settled } : entry)),
          )
        }
        return ok
      }
      if (!tab.snapshot.dirty) return true
      captureActiveTab()
      const previous = session.getSnapshot()
      session.restore(tab.snapshot)
      const ok = await confirmSave()
      if (ok) {
        const settled = session.getSnapshot()
        setTabs((prev) =>
          prev.map((entry) => (entry.id === tab.id ? { ...entry, snapshot: settled } : entry)),
        )
      }
      session.restore(previous)
      return ok
    },
    [captureActiveTab, confirmSave, session],
  )

  const makeRoom = useCallback(async (): Promise<boolean> => {
    if (!settingsRef.current.tabLimit) return true
    let victim = overflowTab(tabsRef.current, TAB_LIMIT)
    while (victim) {
      if (!(await settleTab(victim))) return false
      const removed = removeTab(tabsRef.current, victim.id)
      setTabs(removed.tabs)
      tabsRef.current = removed.tabs
      victim = overflowTab(removed.tabs, TAB_LIMIT)
    }
    return true
  }, [settleTab])

  const closeActiveTab = useCallback(async (): Promise<void> => {
    const id = activeTabIdRef.current
    if (!id) return
    const tab = tabsRef.current.find((entry) => entry.id === id)
    if (!tab) return
    if (!(await confirmSave())) return
    captureActiveTab()
    rememberScroll()
    if (!tab.scratch && tab.rootId) {
      setCurrentDirs((prev) => ({ ...prev, [tab.rootId]: dirname(tab.path) }))
    }
    const { tabs: nextTabs, next } = removeTab(tabsRef.current, id)
    setTabs(nextTabs)
    tabsRef.current = nextTabs
    if (next) {
      restoreTab(next)
      return
    }
    void session.close()
    setActiveTabId(null)
    activeTabIdRef.current = null
    setFolderView(true)
    folderViewRef.current = true
    setSelected(null)
    setJump(null)
  }, [captureActiveTab, confirmSave, rememberScroll, restoreTab, session])

  const closeTabById = useCallback(
    async (id: string): Promise<void> => {
      if (id === activeTabIdRef.current) {
        await closeActiveTab()
        return
      }
      const tab = tabsRef.current.find((entry) => entry.id === id)
      if (!tab) return
      if (!(await settleTab(tab))) return
      const removed = removeTab(tabsRef.current, id)
      setTabs(removed.tabs)
      tabsRef.current = removed.tabs
    },
    [closeActiveTab, settleTab],
  )

  useEffect(() => {
    const onMiddleClick = (event: MouseEvent) => {
      if (event.button !== 1) return
      const target = event.target instanceof Element ? event.target : null
      const tab = target?.closest<HTMLElement>('.main-tab')
      const id = tab?.dataset.tabId
      if (!tab || !id) return
      event.preventDefault()
      void closeTabById(id)
    }
    const onMiddlePointer = (event: Event) => {
      const pointer = event as unknown as PointerEvent
      if (pointer.button !== 1 || pointer.pointerType !== 'mouse') return
      const target = pointer.target instanceof Element ? pointer.target : null
      const tab = target?.closest<HTMLElement>('.main-tab')
      const id = tab?.dataset.tabId
      if (!tab || !id) return
      pointer.preventDefault()
      void closeTabById(id)
    }
    document.addEventListener('mousedown', onMiddleClick)
    document.addEventListener('pointerdown', onMiddlePointer)
    return () => {
      document.removeEventListener('mousedown', onMiddleClick)
      document.removeEventListener('pointerdown', onMiddlePointer)
    }
  }, [closeTabById])

  const openFileTab = useCallback(
    async (target: RootedPath, jumpTarget?: JumpTarget, focusMain = true) => {
      const recentFirst = settingsRef.current.tabLimit
      const existing = tabsRef.current.find(
        (tab) => !tab.scratch && tab.rootId === target.rootId && tab.path === target.path,
      )
      if (existing) {
        setShowSettings(false)
        setShowTrash(false)
        setFolderView(false)
        folderViewRef.current = false
        activateTabById(existing.id)
        setJump(jumpTarget ?? null)
        if (focusMain) {
          requestAnimationFrame(() => {
            const pdf = scrollRef.current?.querySelector<HTMLElement>('.pdf-view')
            if (pdf) {
              pdf.focus()
              return
            }
            const frame = scrollRef.current?.querySelector<HTMLIFrameElement>('.html-frame')
            if (frame) frame.focus()
            else if (mainFocusRef.current) mainFocusRef.current()
            else scrollRef.current?.focus()
          })
        }
        return
      }
      if (!(await makeRoom())) return
      captureActiveTab()
      rememberScroll()
      setPenOpen(false)
      focusOnReadyRef.current = focusMain
      setShowSettings(false)
      setShowTrash(false)
      setFolderView(false)
      folderViewRef.current = false
      setFocusedRootId(target.rootId)
      setSelected(target)
      setCurrentDirs((prev) => ({ ...prev, [target.rootId]: dirname(target.path) }))
      setJump(jumpTarget ?? null)
      setExpanded((prev) => {
        const next = new Set(prev[target.rootId] ?? [])
        next.add(relPath(''))
        for (const ancestor of ancestors(target.path)) next.add(ancestor)
        return { ...prev, [target.rootId]: next }
      })
      if (!(await session.open(target.path, target.rootId))) return
      const snapshot = session.getSnapshot()
      const tab: OpenTab = {
        id: nextTabId(),
        rootId: target.rootId,
        path: target.path,
        scratch: false,
        name: baseName(target.path),
        snapshot,
      }
      const nextTabs = placeTab(tabsRef.current, tab, recentFirst)
      setTabs(nextTabs)
      tabsRef.current = nextTabs
      setActiveTabId(tab.id)
      activeTabIdRef.current = tab.id
    },
    [activateTabById, captureActiveTab, makeRoom, nextTabId, rememberScroll, session],
  )

  const retryActive = useCallback(async () => {
    if (settingsRef.current.tabsEnabled) {
      const tab = tabsRef.current.find((entry) => entry.id === activeTabIdRef.current)
      if (!tab) return
      if (!(await session.open(tab.path, tab.rootId))) return
      const snapshot = session.getSnapshot()
      setTabs((prev) =>
        prev.map((entry) => (entry.id === tab.id ? { ...entry, snapshot } : entry)),
      )
      return
    }
    const target = selectedRef.current
    if (target) await session.open(target.path, target.rootId)
  }, [session])

  const operationsRef = useRef(new Map<string, FileOperations>())
  const operationsFor = useCallback(
    (rootId: string) => {
      let operations = operationsRef.current.get(rootId)
      if (!operations) {
        operations = createFileOperations({
          api: api.forRoot(rootId),
          dialogs: { askConfirm, askPrompt, askFolder },
          session: {
            rename: (from, to) => session.rename(from, to, rootId),
            remove: (path) => session.remove(path, rootId),
          },
          rootId: () => rootId,
          settle: confirmSave,
          folders: () => collectFolders(treesRef.current[rootId] ?? []),
          exists: (path) => collectPaths(treesRef.current[rootId] ?? []).has(path),
        })
        operationsRef.current.set(rootId, operations)
      }
      return operations
    },
    [session, confirmSave],
  )

  const selectFile = useCallback(
    async (target: RootedPath, jumpTarget?: JumpTarget, focusMain = true) => {
      if (settingsRef.current.tabsEnabled) {
        await openFileTab(target, jumpTarget, focusMain)
        return
      }
      if (!(await confirmSave())) return
      rememberScroll()
      const current = session.getSnapshot().document
      if (current?.rootId === target.rootId && current.path === target.path) {
        setShowSettings(false)
        setShowTrash(false)
        setFolderView(false)
        folderViewRef.current = false
        session.setMode('view')
        setJump(jumpTarget ?? null)
        if (focusMain) {
          requestAnimationFrame(() => {
            const pdf = scrollRef.current?.querySelector<HTMLElement>('.pdf-view')
            if (pdf) {
              pdf.focus()
              return
            }
            const frame = scrollRef.current?.querySelector<HTMLIFrameElement>('.html-frame')
            if (frame) frame.focus()
            else if (mainFocusRef.current) mainFocusRef.current()
            else scrollRef.current?.focus()
          })
        }
        return
      }
      setPenOpen(false)
      focusOnReadyRef.current = focusMain
      setShowSettings(false)
      setShowTrash(false)
      setFolderView(false)
      folderViewRef.current = false
      setFocusedRootId(target.rootId)
      setSelected(target)
      setCurrentDirs((prev) => ({ ...prev, [target.rootId]: dirname(target.path) }))
      setJump(jumpTarget ?? null)
      setExpanded((prev) => {
        const next = new Set(prev[target.rootId] ?? [])
        next.add(relPath(''))
        for (const ancestor of ancestors(target.path)) next.add(ancestor)
        return { ...prev, [target.rootId]: next }
      })
      await session.open(target.path, target.rootId)
    },
    [confirmSave, openFileTab, session, rememberScroll],
  )

  const exportPdf = useCallback(async () => {
    const target = pdfExport
    if (!target) return
    setPdfExportBusy(true)
    try {
      const snapshot = session.getSnapshot()
      const same =
        snapshot.document?.rootId === target.rootId && snapshot.document?.path === target.path
      if (!same) {
        if (!(await confirmSave())) return
        await selectFile(rootedPath(target.rootId, target.path))
      } else if (!(await confirmSave())) {
        return
      }
      if (session.getSnapshot().mode === 'edit') session.setMode('view')
      if (!(await waitForPrintView(target.path))) {
        throw new Error(t('The note did not finish rendering.'))
      }
      await waitForPrintImages()
      const stem = baseName(target.path).replace(/\.[^./\\]+$/, '') || baseName(target.path)
      const jobTitle = `${stem}.pdf`
      const previousDocumentTitle = document.title
      const previousWindowTitle = showTrash
        ? `${t('Trash')} — mdlite`
        : showSettings
          ? `${t('Settings')} — mdlite`
          : activePath
            ? `${baseName(activePath)} — mdlite`
            : 'mdlite'
      document.title = jobTitle
      void getCurrentWindow().setTitle(jobTitle).catch(() => undefined)
      try {
        installPrintPage(pdfExportSize, pdfExportOrientation)
        await api.printWindow()
      } finally {
        document.title = previousDocumentTitle
        void getCurrentWindow().setTitle(previousWindowTitle).catch(() => undefined)
      }
      setPdfExport(null)
      setNotice(t('Choose Save as PDF in the print dialog.'))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setPdfExportBusy(false)
    }
  }, [pdfExport, pdfExportSize, pdfExportOrientation, confirmSave, selectFile, session])

  const selectFileFromTree = useCallback(
    (rootId: string, path: RelPath, focusMain = true) => {
      void selectFile(rootedPath(rootId, path), undefined, focusMain)
    },
    [selectFile],
  )

  const openDir = useCallback(
    async (rootId: string, dir: RelPath) => {
      if (!settingsRef.current.tabsEnabled && !(await confirmSave())) return
      rememberScroll()
      setPenOpen(false)
      focusOnReadyRef.current = false
      setShowSettings(false)
      setShowTrash(false)
      setFolderView(true)
      folderViewRef.current = true
      if (!settingsRef.current.tabsEnabled) void session.close()
      setSelected(null)
      setFocusedRootId(rootId)
      setCurrentDirs((prev) => ({ ...prev, [rootId]: dir }))
      setJump(null)
      setExpanded((prev) => {
        const next = new Set(prev[rootId] ?? [])
        next.add(relPath(''))
        if (dir) {
          next.add(dir)
          for (const ancestor of ancestors(dir)) next.add(ancestor)
        }
        return { ...prev, [rootId]: next }
      })
    },
    [confirmSave, session, rememberScroll],
  )

  const closeFile = useCallback(async () => {
    if (settingsRef.current.tabsEnabled) {
      await closeActiveTab()
      requestAnimationFrame(() => scrollRef.current?.focus())
      return
    }
    const snapshot = session.getSnapshot()
    const openPath = snapshot.document
      ? rootedPath(snapshot.document.rootId, snapshot.document.path)
      : selectedRef.current
    if (!openPath) return
    if (!(await confirmSave())) return
    rememberScroll()
    setPenOpen(false)
    const folder = snapshot.scratch ? null : dirname(openPath.path)
    const rootId = openPath.rootId
    await session.close()
    setSelected(null)
    if (folder !== null && rootId) {
      setCurrentDirs((prev) => ({ ...prev, [rootId]: folder }))
    }
    setJump(null)
    requestAnimationFrame(() => scrollRef.current?.focus())
  }, [closeActiveTab, confirmSave, session, rememberScroll])

  const insertMedia = useCallback(async (file: File): Promise<string | null> => {
    const current = session.getSnapshot().document
    if (!current) return null
    try {
      const rootId = current.rootId || focusedRootIdRef.current
      if (!rootId) throw new Error('open a folder before inserting media')
      const result = await api.forRoot(rootId).upload(dirname(current.path), file)
      const isVideo = /\.(mp4|webm|mov|m4v|ogv)$/i.test(result.path)
      return isVideo
        ? `\n<video controls src="${result.path}"></video>\n`
        : `\n![${baseName(result.path)}](${result.path})\n`
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
      return null
    }
  }, [session])

  const copyContent = useCallback(async () => {
    const state = session.getSnapshot()
    const current = state.document
    if (!current) return
    const type = fileType(current.path)
    const raw = state.mode === 'edit' || type.kind === 'text' || type.kind === 'svg'
    const element = raw ? null : scrollRef.current?.querySelector<HTMLElement>('.markdown')
    const result = element
      ? await writeClipboardHtml(element.innerHTML, element.innerText)
      : (await writeClipboardText(state.draft))
        ? 'text'
        : null
    if (!result) {
      return
    }
    setCopiedAt(Date.now())
    setNotice(
      element && result === 'html'
        ? t('Copied styled text')
        : raw
          ? t('Copied raw text')
          : t('Copied text'),
    )
  }, [session])

  /**
   * Copies a real text selection: the caret range of a text field, or the
   * reading view and PDF selection. The tree keeps Ctrl+C for a file row and
   * the editor keeps its own copy, so both surfaces decline here.
   */
  const copySelectedText = useCallback((target: EventTarget | null): boolean => {
    const element = target instanceof Element ? target : null
    const surface = textShortcutSurface(element)
    if (surface === 'tree' || surface === 'editor') return false
    if (surface === 'control') {
      const control = element as HTMLInputElement | HTMLTextAreaElement
      const text = selectedText(control.value, control.selectionStart, control.selectionEnd)
      if (text === null) return false
      void writeClipboardText(text)
      return true
    }
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return false
    const text = selection.toString()
    if (!text) return false
    void writeClipboardText(text)
    return true
  }, [])

  /** Pastes into the focused text field; every other surface keeps its own keys. */
  const pasteClipboardText = useCallback((target: EventTarget | null): boolean => {
    const element = target instanceof Element ? target : null
    if (!isTextSelectionControl(element)) return false
    const control = element as HTMLInputElement | HTMLTextAreaElement
    if (control.selectionStart === null || control.selectionEnd === null) return false
    void (async () => {
      const text = await readClipboardText()
      if (text === null) return
      if (!control.isConnected) return
      // A background window reports no focus, so only enforce this while focused.
      if (document.hasFocus() && document.activeElement !== control) return
      const payload = control.tagName === 'INPUT' ? singleLineText(text) : text
      applyFieldValue(
        control,
        insertTextAt(control.value, control.selectionStart, control.selectionEnd, payload),
      )
    })()
    return true
  }, [])

  useEffect(() => {
    return onClipboardFailure(() => {
      setError(t('Could not copy to the system clipboard.'))
    })
  }, [])

  const toggleMode = useCallback(async () => {
    const path = selectedRef.current
    const state = session.getSnapshot()
    const ratio = readScrollRatio()
    const next = state.mode === 'view' ? 'edit' : 'view'
    if (next === 'view' && !settingsRef.current.tabsEnabled && !(await confirmSave())) return
    if (path) scrollRatios.current.set(rootedKey(path), ratio)
    session.setMode(next)
    applyScrollRatio(ratio)
    requestAnimationFrame(() => {
      if (next === 'edit') mainFocusRef.current?.()
      else scrollRef.current?.focus()
    })
  }, [readScrollRatio, applyScrollRatio, confirmSave, session])

  const resetWorkspace = useCallback(() => {
    focusOnReadyRef.current = false
    void session.reset()
    setPenOpen(false)
    setRecents([])
    setCycle(null)
    scrollRatios.current.clear()
    setSelected(null)
    setCurrentDirs({})
    setShowSettings(false)
    setShowTrash(false)
    setExpanded({})
    setJump(null)
    setTreeTick((value) => value + 1)
  }, [session])

  const setRootActive = useCallback(
    async (id: string, active: boolean) => {
      if (!settingsRef.current.tabsEnabled) {
        const current = session.getSnapshot().document
        const closesOpen = !active && current?.rootId === id
        if (closesOpen && !(await confirmSave())) return
        await api.setRootActive(id, active)
        if (closesOpen) {
          await session.close()
          setSelected(null)
        }
      } else {
        await api.setRootActive(id, active)
      }
      await refreshInfo()
      setTreeTick((value) => value + 1)
    },
    [refreshInfo, confirmSave, session],
  )

  const setRootSearch = useCallback(
    async (id: string, search: boolean) => {
      await api.setRootSearch(id, search)
      await refreshInfo()
    },
    [refreshInfo],
  )

  const addRootFolder = useCallback(
    async (path: AbsPath, name?: string) => {
      await api.addRoot(path, name)
      await refreshInfo()
      setTreeTick((value) => value + 1)
    },
    [refreshInfo],
  )

  const chooseRootFolder = useCallback(async () => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({ directory: true, multiple: false, title: t('Choose a folder') })
    if (typeof picked !== 'string') return
    try {
      await addRootFolder(absPath(picked))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [addRootFolder])

  const removeRootFolder = useCallback(
    async (id: string) => {
      if (settingsRef.current.tabsEnabled) {
        const affected = tabsRef.current.filter((tab) => tab.rootId === id)
        for (const tab of affected) {
          if (!(await settleTab(tab))) return
        }
        const nextTabs = tabsRef.current.filter((tab) => tab.rootId !== id)
        setTabs(nextTabs)
        tabsRef.current = nextTabs
        if (!nextTabs.some((tab) => tab.id === activeTabIdRef.current)) {
          const next = nextTabs[0] ?? null
          if (next) {
            restoreTab(next)
          } else {
            void session.close()
            setActiveTabId(null)
            activeTabIdRef.current = null
            setFolderView(true)
            folderViewRef.current = true
            setSelected(null)
          }
        }
      } else {
        if (!(await confirmSave())) return
        const current = session.getSnapshot().document
        if (current?.rootId === id) {
          await session.close()
          setSelected(null)
        }
      }
      await api.removeRoot(id)
      operationsRef.current.delete(id)
      setTrees((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setTruncatedTrees((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setExpanded((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setCurrentDirs((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      await refreshInfo()
      setTreeTick((value) => value + 1)
    },
    [refreshInfo, confirmSave, restoreTab, session, settleTab],
  )

  const openSettings = useCallback(async () => {
    if (!settingsRef.current.tabsEnabled && !(await confirmSave())) return
    setShowTrash(false)
    setShowSettings(true)
    // Availability is checked on the native side, so refresh it on every open;
    // an inactive root can go missing without a tree request noticing.
    void refreshInfo()
  }, [confirmSave, refreshInfo])

  const closeTrash = useCallback(() => {
    setShowTrash(false)
    requestAnimationFrame(() => {
      if (mainFocusRef.current) mainFocusRef.current()
      else scrollRef.current?.focus()
    })
  }, [])

  const openTrash = useCallback(async () => {
    if (showTrash) {
      closeTrash()
      return
    }
    if (!focusedRoot) return
    if (!settingsRef.current.tabsEnabled && !(await confirmSave())) return
    setShowSettings(false)
    setShowTrash(true)
  }, [focusedRoot, confirmSave, showTrash, closeTrash])

  const closeSettings = useCallback(() => {
    setShowSettings(false)
    requestAnimationFrame(() => {
      if (settingsRef.current.sidebarWidth > 0) settingsButtonRef.current?.focus()
      else scrollRef.current?.focus()
    })
  }, [])

  const updateSettings = useCallback((next: AppSettings) => {
    const treeChanged =
      settingsRef.current.hideDsStore !== next.hideDsStore ||
      settingsRef.current.treeUseGitignore !== next.treeUseGitignore ||
      settingsRef.current.searchUseGitignore !== next.searchUseGitignore
    settingsRef.current = next
    setSettings(next)
    const seq = ++settingsSeqRef.current
    saveChainRef.current = saveChainRef.current
      .catch(() => undefined)
      .then(async () => {
        const data = await api.saveSettings(next)
        setSettingsPath(data.path)
        setClipboardPlatform(clipboardPlatform(data.platform))
        if (seq !== settingsSeqRef.current) return
        settingsRef.current = data.settings
        setSettings(data.settings)
        if (treeChanged) setTreeTick((value) => value + 1)
      })
      .catch(async (err: Error) => {
        if (seq !== settingsSeqRef.current) return
        setError(err.message)
        try {
          const data = await api.settings()
          settingsRef.current = data.settings
          setSettings(data.settings)
          setSettingsPath(data.path)
          setClipboardPlatform(clipboardPlatform(data.platform))
        } catch {
          return
        }
      })
  }, [])

  const toggleSidebarVisible = useCallback(() => {
    const current = settingsRef.current
    updateSettings({ ...current, ...toggleSidebar(current) })
  }, [updateSettings])

  useEffect(() => {
    if (settings.tabsEnabled || tabsRef.current.length <= 1) return
    let cancelled = false
    void (async () => {
      for (const tab of [...tabsRef.current]) {
        if (tab.id === activeTabIdRef.current || !tab.snapshot.dirty) continue
        if (!(await settleTab(tab))) {
          if (!cancelled) updateSettings({ ...settingsRef.current, tabsEnabled: true })
          return
        }
      }
      if (cancelled) return
      const active = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)
      const nextTabs = active ? [active] : []
      setTabs(nextTabs)
      tabsRef.current = nextTabs
    })()
    return () => {
      cancelled = true
    }
  }, [settings.tabsEnabled, settleTab, updateSettings])

  useEffect(() => {
    if (!settings.tabsEnabled) return
    const snapshot = session.getSnapshot()
    const current = snapshot.document
    if (!current) {
      if (tabsRef.current.length) {
        setTabs([])
        setActiveTabId(null)
        activeTabIdRef.current = null
      }
      return
    }
    const existing = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)
    if (
      existing &&
      snapshot.scratch &&
      existing.scratch
    ) {
      setTabs((prev) =>
        prev.map((tab) => (tab.id === existing.id ? { ...tab, snapshot } : tab)),
      )
      return
    }
    if (existing && existing.rootId === current.rootId && existing.path === current.path) {
      setTabs((prev) =>
        prev.map((tab) => (tab.id === existing.id ? { ...tab, snapshot } : tab)),
      )
      return
    }
    const tab: OpenTab = {
      id: nextTabId(),
      rootId: current.rootId,
      path: current.path,
      scratch: Boolean(snapshot.scratch),
      name: snapshot.scratch?.name ?? baseName(current.path),
      snapshot,
    }
    setTabs([tab])
    setActiveTabId(tab.id)
    activeTabIdRef.current = tab.id
  }, [settings.tabsEnabled, session, nextTabId])

  const persistSidebarWidth = useCallback(
    (width: number) => {
      const current = settingsRef.current
      const next = {
        ...current,
        sidebarWidth: width,
        sidebarVisible: width > 0 ? true : current.sidebarVisible,
      }
      if (next.sidebarWidth === current.sidebarWidth && next.sidebarVisible === current.sidebarVisible) {
        return
      }
      updateSettings(next)
    },
    [updateSettings],
  )

  const startSidebarDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    sidebarDragRef.current = {
      startX: event.clientX,
      startWidth: sidebarWidth > 0 ? sidebarWidth : SIDEBAR_DEFAULT,
    }
    setSidebarResizing(true)
  }

  const moveSidebarDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = sidebarDragRef.current
    if (!drag) return
    setSidebarWidth(clampSidebarWidth(drag.startWidth + event.clientX - drag.startX))
  }

  const finishSidebarDrag = (event: PointerEvent<HTMLDivElement>, persist: boolean) => {
    const drag = sidebarDragRef.current
    if (!drag) return
    sidebarDragRef.current = null
    setSidebarResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const width = persist
      ? clampSidebarWidth(drag.startWidth + event.clientX - drag.startX)
      : sidebarWidthRef.current
    setSidebarWidth(width)
    persistSidebarWidth(width)
  }

  const focusMain = useCallback(() => {
    const folder = scrollRef.current?.querySelector<HTMLElement>('.folder-view')
    if (folder) {
      folder.focus()
      return
    }
    const pdf = scrollRef.current?.querySelector<HTMLElement>('.pdf-view')
    if (pdf) {
      pdf.focus()
      return
    }
    const frame = scrollRef.current?.querySelector<HTMLIFrameElement>('.html-frame')
    if (frame) {
      frame.focus()
      return
    }
    if (mainFocusRef.current) {
      mainFocusRef.current()
      return
    }
    scrollRef.current?.focus()
  }, [])

  useEffect(() => {
    if (status !== 'ready' || !focusOnReadyRef.current) return
    focusOnReadyRef.current = false
    requestAnimationFrame(() => focusMain())
  }, [status, doc?.path, focusMain])

  useEffect(() => {
    topArmedRef.current = 0
    smoothScrollRef.current.cancel()
  }, [selected, mode])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const cancel = () => {
      smoothScrollRef.current.cancel()
      cancelScrollRestore()
    }
    element.addEventListener('wheel', cancel, { passive: true })
    element.addEventListener('touchstart', cancel, { passive: true })
    element.addEventListener('pointerdown', cancel, { passive: true })
    return () => {
      smoothScrollRef.current.cancel()
      element.removeEventListener('wheel', cancel)
      element.removeEventListener('touchstart', cancel)
      element.removeEventListener('pointerdown', cancel)
    }
  }, [cancelScrollRestore])

  useEffect(() => {
    const cancel = () => cancelScrollRestore()
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [cancelScrollRestore])

  const closePalette = useCallback(() => setPalette(null), [])
  const clearJump = useCallback(() => setJump(null), [])

  const openPalette = useCallback((mode: PaletteMode) => {
    const visible = openedSurface('palette')
    if (!visible.cycle) setCycle(null)
    setPalette(visible.palette ? mode : null)
  }, [])

  const closeTransientSurfaces = useCallback(() => {
    const visible = openedSurface('dialog')
    if (!visible.palette) setPalette(null)
    if (!visible.cycle) setCycle(null)
  }, [])

  const openRecentFiles = useCallback(() => {
    const items = recentsRef.current.filter(
      (item) =>
        activeRootIdsRef.current.includes(item.rootId) &&
        !unavailableRootIdsRef.current.has(item.rootId),
    )
    if (!items.length) return
    const visible = openedSurface('cycle')
    if (!visible.palette) setPalette(null)
    setCycle(visible.cycle ? { items, index: 0 } : null)
  }, [])

  const closePen = useCallback(() => setPenOpen(false), [])

  const runAppShortcut = useCallback((event: KeyboardEvent): boolean => {
    if (matchesCommand(settings.shortcuts, 'app.focusTree', event)) {
      event.preventDefault()
      event.stopPropagation()
      treeFocusRef.current?.()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.focusMain', event)) {
      event.preventDefault()
      event.stopPropagation()
      focusMain()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.toggleSidebar', event)) {
      event.preventDefault()
      event.stopPropagation()
      toggleSidebarVisible()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.toggleEdit', event)) {
      event.preventDefault()
      event.stopPropagation()
      if (session.getSnapshot().document) void toggleMode()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.togglePen', event)) {
      event.preventDefault()
      event.stopPropagation()
      if (penEnabled) setPenOpen((open) => !open)
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.findFile', event)) {
      event.preventDefault()
      event.stopPropagation()
      openPalette('files')
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.searchContent', event)) {
      event.preventDefault()
      event.stopPropagation()
      openPalette('content')
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.find', event)) {
      event.preventDefault()
      event.stopPropagation()
      const find = editorFindRef.current
      const snapshot = session.getSnapshot()
      if (find) find()
      else if (
        !showSettings &&
        !showTrash &&
        snapshot.document
      ) {
        setFindOpen(true)
        setFindFocusTick((tick) => tick + 1)
      }
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.closeFile', event)) {
      event.preventDefault()
      event.stopPropagation()
      if (showSettings) closeSettings()
      else if (showTrash) closeTrash()
      else void closeFile()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.save', event)) {
      event.preventDefault()
      event.stopPropagation()
      void save()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.copy', event)) {
      if (!copySelectedText(event.target)) return false
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    if (matchesCommand(settings.shortcuts, 'app.paste', event)) {
      if (!pasteClipboardText(event.target)) return false
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    return false
  }, [settings.shortcuts, toggleMode, focusMain, save, closeFile, closeSettings, closeTrash, showSettings, showTrash, penEnabled, toggleSidebarVisible, openPalette, copySelectedText, pasteClipboardText])

  const closeFind = useCallback(() => {
    htmlViewRef.current?.clearFind()
    pdfViewRef.current?.clearFind()
    setFindOpen(false)
    focusMain()
  }, [focusMain])

  const onViewFindResult = useCallback((total: number, index: number) => {
    if (!findOpenRef.current) return
    findIndexRef.current = index
    setFindIndex(index)
    setFindTotal(total)
  }, [])

  const findSensitive = findCaseSensitive(
    findQuery,
    settings.vimEnabled ? settings.ignoreCase : true,
    settings.vimEnabled ? settings.smartCase : false,
  )

  const stepFind = useCallback(
    (direction: 1 | -1) => {
      const current = session.getSnapshot().document
      const currentKind = current ? fileType(current.path).kind : null
      if (currentKind === 'html') {
        htmlViewRef.current?.stepFind(direction)
        return
      }
      if (currentKind === 'pdf') {
        pdfViewRef.current?.stepFind(direction)
        return
      }
      const hits = findHitsRef.current
      if (!hits.length) return
      const next = (findIndexRef.current + direction + hits.length) % hits.length
      findIndexRef.current = next
      setFindIndex(next)
      activateFindHit(hits, next)
    },
    [session],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isDialogOpen() || isRecordingShortcut()) return
      if (
        !appShortcutAllowed(event, {
          target: event.target instanceof Element ? event.target : null,
          mac: isMacPlatform(),
          paletteOpen: Boolean(palette),
          settingsOpen: showSettings,
          cycleOpen: Boolean(cycle),
          commands: SHORTCUT_COMMANDS.filter(
            (command) =>
              command.scope === 'app' && matchesCommand(settings.shortcuts, command.id, event),
          ).map((command) => command.id),
        })
      ) {
        return
      }
      runAppShortcut(event)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [runAppShortcut, settings.shortcuts, palette, showSettings, cycle])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isClearInputKey(event) || !isTextControl(event.target)) return
      const target = event.target as HTMLInputElement | HTMLTextAreaElement
      event.preventDefault()
      const prototype =
        target.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
      setter?.call(target, '')
      target.dispatchEvent(new Event('input', { bubbles: true }))
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isDialogOpen() || isRecordingShortcut() || event.isComposing || event.defaultPrevented) return
      if (palette || showSettings || cycle) return
      const target = event.target instanceof Element ? event.target : null
      const typing = Boolean(
        target?.closest(
          'input, textarea, select, [contenteditable="true"], .cm-editor, .excalidraw-host',
        ),
      )
      const mod = event.metaKey || event.ctrlKey
      const plain = !mod && !event.altKey

      if (plain && event.key === 'Escape') {
        topArmedRef.current = 0
        setPalette(null)
        setShowTrash(false)
        return
      }
      const snapshot = session.getSnapshot()
      if (!typing && snapshot.document && snapshot.mode === 'view') {
        const kind = fileType(snapshot.document.path).kind
        const html = kind === 'html'
        const pdf = kind === 'pdf'
        const element = html ? null : activeScroller()
        const by = (delta: number) => {
          if (html) htmlViewRef.current?.scrollBy(delta)
          else if (element) smoothScrollRef.current.by(element, delta)
        }
        const toTop = () => {
          if (html) htmlViewRef.current?.scrollToTop()
          else if (element) smoothScrollRef.current.to(element, 0)
        }
        const toBottom = () => {
          if (html) htmlViewRef.current?.scrollToBottom()
          else if (element) smoothScrollRef.current.to(element, element.scrollHeight)
        }
        if (pdf && plain && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
          event.preventDefault()
          topArmedRef.current = 0
          pdfViewRef.current?.stepPage(event.key === 'ArrowRight' ? 1 : -1)
          return
        }
        if (html || element) {
          const height = element?.clientHeight ?? scrollRef.current?.clientHeight ?? 0
          if (matchesCommand(settings.shortcuts, 'tree.top', event)) {
            event.preventDefault()
            const now = Date.now()
            if (now - topArmedRef.current < 1000) {
              topArmedRef.current = 0
              toTop()
            } else {
              topArmedRef.current = now
            }
            return
          }
          if (matchesCommand(settings.shortcuts, 'tree.bottom', event)) {
            event.preventDefault()
            topArmedRef.current = 0
            toBottom()
            return
          }
          if (matchesCommand(settings.shortcuts, 'editor.halfPageDown', event)) {
            event.preventDefault()
            topArmedRef.current = 0
            by(halfPageDelta(height))
            return
          }
          if (matchesCommand(settings.shortcuts, 'editor.halfPageUp', event)) {
            event.preventDefault()
            topArmedRef.current = 0
            by(-halfPageDelta(height))
            return
          }
          if (matchesCommand(settings.shortcuts, 'tree.down', event)) {
            event.preventDefault()
            topArmedRef.current = 0
            by(96)
            return
          }
          if (matchesCommand(settings.shortcuts, 'tree.up', event)) {
            event.preventDefault()
            topArmedRef.current = 0
            by(-96)
            return
          }
        }
        topArmedRef.current = 0
      }
      if (typing) return

      runAppShortcut(event)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [runAppShortcut, activeScroller, settings.shortcuts, palette, showSettings, cycle])

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const update = () => {
      const width = element.clientWidth
      setPaneWidth((current) => (current === width ? current : width))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const wrapper = zoomRef.current
    if (!wrapper) return
    const measure = () => setPageCap(pageMaxWidth(wrapper.firstElementChild))
    measure()
    const children = new MutationObserver(measure)
    children.observe(wrapper, { childList: true })
    return () => children.disconnect()
  }, [])

  useEffect(() => {
    const element = mainRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('.excalidraw-host')) return
      if (
        wheelMaximizedDiagramZoom(event.deltaY, event.deltaMode, {
          x: event.clientX,
          y: event.clientY,
        })
      ) {
        event.preventDefault()
        return
      }
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      setZoom(wheelMainZoom(mainZoomRef.current, event.deltaY, event.deltaMode))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [setZoom])

  useEffect(() => {
    const onZoomKey = (event: KeyboardEvent) => {
      if (isDialogOpen()) return
      if (event.target instanceof Element && event.target.closest('.excalidraw-host')) return
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const openDocument = session.getSnapshot().document
      if (openDocument && fileType(openDocument.path).kind === 'pdf') {
        if (event.key === '+' || event.key === '=') {
          event.preventDefault()
          pdfViewRef.current?.zoomBy(1)
          return
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault()
          pdfViewRef.current?.zoomBy(-1)
          return
        }
        if (event.key === '0') {
          event.preventDefault()
          pdfViewRef.current?.fit()
        }
        return
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        if (!stepMaximizedDiagramZoom(1)) setZoom(stepMainZoom(mainZoomRef.current, 1))
        return
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        if (!stepMaximizedDiagramZoom(-1)) setZoom(stepMainZoom(mainZoomRef.current, -1))
        return
      }
      if (event.key === '0') {
        event.preventDefault()
        if (!resetMaximizedDiagramZoom()) setZoom(1)
      }
    }
    window.addEventListener('keydown', onZoomKey)
    return () => window.removeEventListener('keydown', onZoomKey)
  }, [setZoom, session])

  useEffect(() => {
    const path = doc ? `${doc.rootId}:${doc.path}` : null
    if (zoomPathRef.current === path) return
    zoomPathRef.current = path
    mainZoomRef.current = 1
    zoomAnchorRef.current = null
    setMainZoom(1)
    setPenOpen(false)
  }, [doc?.path, doc?.rootId])

  useEffect(() => {
    if (penOpen && !penEnabled) setPenOpen(false)
  }, [penOpen, penEnabled])

  useEffect(() => {
    const root = scrollRef.current?.querySelector<HTMLElement>('.markdown') ?? null
    if (!findOpen) {
      findHitsRef.current = []
      findIndexRef.current = 0
      setFindTotal(0)
      setFindIndex(0)
      if (root) clearFindHits(root)
      return
    }
    const currentKind = doc ? fileType(doc.path).kind : null
    if (currentKind === 'html' || currentKind === 'pdf') return
    const hits = root
      ? markFindHits(root, findQuery, findSensitive)
      : []
    findHitsRef.current = hits
    findIndexRef.current = 0
    setFindIndex(0)
    setFindTotal(hits.length)
    if (hits.length) activateFindHit(hits, 0)
  }, [findOpen, findQuery, findSensitive, draft, doc?.path, mode])

  useEffect(() => {
    if (!findOpen) return
    if (mode === 'edit' || !doc || folderView || showSettings || showTrash) setFindOpen(false)
  }, [findOpen, mode, doc, showSettings, showTrash])

  useEffect(() => {
    const surface = mainRef.current
    if (!surface) return
    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 1) return
      const target = event.target instanceof Element ? event.target : null
      if (!target || !target.closest('.main-body, .pen-layer')) return
      if (target.closest('.excalidraw-host, .pen-toolbar')) return
      const scroller = scrollRef.current
      if (!scroller) return
      event.preventDefault()
      const startX = event.clientX
      const startY = event.clientY
      const startLeft = scroller.scrollLeft
      const startTop = scroller.scrollTop
      scroller.classList.add('panning')
      const move = (moveEvent: MouseEvent) => {
        scroller.scrollLeft = startLeft - (moveEvent.clientX - startX)
        scroller.scrollTop = startTop - (moveEvent.clientY - startY)
      }
      const stop = () => {
        scroller.classList.remove('panning')
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', stop)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', stop)
    }
    surface.addEventListener('mousedown', onMouseDown)
    return () => surface.removeEventListener('mousedown', onMouseDown)
  }, [])

  const openScratchDocument = useCallback(
    async (name: string, open: () => Promise<void>) => {
      rememberScroll()
      setPenOpen(false)
      focusOnReadyRef.current = false
      setShowSettings(false)
      setShowTrash(false)
      setFolderView(false)
      folderViewRef.current = false
      setSelected(null)
      if (settingsRef.current.tabsEnabled) captureActiveTab()
      await open()
      setJump(null)
      if (settingsRef.current.tabsEnabled) {
        const snapshot = session.getSnapshot()
        const tab: OpenTab = {
          id: nextTabId(),
          rootId: '',
          path: relPath(name),
          scratch: true,
          name,
          snapshot,
        }
        const nextTabs = placeTab(tabsRef.current, tab, settingsRef.current.tabLimit)
        setTabs(nextTabs)
        tabsRef.current = nextTabs
        setActiveTabId(tab.id)
        activeTabIdRef.current = tab.id
      }
    },
    [captureActiveTab, nextTabId, rememberScroll, session],
  )

  const openScratchFile = useCallback(async (file: File, filePath?: AbsPath) => {
    if (!settingsRef.current.tabsEnabled && !(await confirmSave())) return
    if (file.size > MAX_SCRATCH_BYTES) {
      setError(t('File is too large to open'))
      return
    }
    const type = fileType(file.name)
    if (!type.droppable) {
      setError(t('Unsupported file type'))
      return
    }
    if (settingsRef.current.tabsEnabled && !(await makeRoom())) return
    const hasExtension = /\.[^./\\]+$/.test(file.name)
    let content: string
    if (hasExtension) {
      content = await file.text()
    } else {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (bytes.includes(0)) {
        setError(t('Unsupported file type'))
        return
      }
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        setError(t('Unsupported file type'))
        return
      }
    }
    await openScratchDocument(
      file.name,
      () => session.openScratch(file.name, content, file.size, filePath),
    )
  }, [confirmSave, makeRoom, openScratchDocument, session])

  const openScratchAsset = useCallback(
    async (path: AbsPath) => {
      if (!settingsRef.current.tabsEnabled && !(await confirmSave())) return
      if (settingsRef.current.tabsEnabled && !(await makeRoom())) return
      const name = fileName(path)
      await openScratchDocument(name, () => session.openScratchAsset(name, api.assetUrl(path)))
    },
    [confirmSave, makeRoom, openScratchDocument, session],
  )

  const importBundleInto = useCallback(async (rootId: string, dir: RelPath, source: AbsPath) => {
    const result = await api.forRoot(rootId).importBundle(source, dir)
    const counts = restoreBundleData(localStorage, rootId, result.path, result.data, result.kind)
    setTreeTick((value) => value + 1)
    setExpanded((prev) => {
      const next = new Set(prev[rootId] ?? [relPath('')])
      next.add(relPath(''))
      for (const parent of ancestors(result.path)) next.add(parent)
      if (result.kind === 'dir') next.add(result.path)
      return { ...prev, [rootId]: next }
    })
    setFocusedRootId(rootId)
    setSelected(rootedPath(rootId, result.path))
    const extra = counts.overlays + counts.tables > 0 ? t(' with its drawing and layout data') : ''
    setNotice(t('Imported {name}{extra}', { name: baseName(result.path), extra }))
  }, [])

  const chooseBundleImport = useCallback(
    async (rootId: string, dir: RelPath) => {
      try {
        const { open } = await import('@tauri-apps/plugin-dialog')
        const picked = await open({
          multiple: true,
          title: t('Import .mdlite bundles'),
          filters: [{ name: 'mdlite bundle', extensions: ['mdlite'] }],
        })
        if (!picked) return
        const paths = Array.isArray(picked) ? picked : [picked]
        for (const path of paths) {
          await importBundleInto(rootId, dir, absPath(path))
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [importBundleInto],
  )

  const startBundleExport = useCallback(
    async (rootId: string, path: RelPath) => {
      if (!(await confirmSave())) return
      try {
        const files = await api.forRoot(rootId).bundleFiles(path)
        if (!files.length) {
          setError(t('There are no files to export'))
          return
        }
        const rootName = roots.find((root) => root.id === rootId)?.name ?? ''
        setBundleExport({
          rootId,
          path,
          name: baseName(path) || rootName || 'bundle',
          files,
          selected: new Set(files.map((file) => file.path)),
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [confirmSave, roots],
  )

  const runBundleExport = useCallback(async () => {
    const current = bundleExport
    if (!current || !current.selected.size || bundleBusy) return
    const entries = current.files.filter((file) => current.selected.has(file.path))
    setBundleBusy(true)
    try {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const picked = await save({
        defaultPath: `${baseName(current.path) || current.name}.mdlite`,
        filters: [{ name: 'mdlite bundle', extensions: ['mdlite'] }],
      })
      if (typeof picked !== 'string') return
      const target = /\.mdlite$/i.test(picked) ? picked : `${picked}.mdlite`
      const data = collectBundleData(
        localStorage,
        current.rootId,
        current.path,
        entries.map((file) => file.path),
      )
      await api
        .forRoot(current.rootId)
        .exportBundle(
          current.path,
          absPath(target),
          entries.map((file) => file.path),
          data,
        )
      setBundleExport(null)
      setNotice(
        entries.length === 1
          ? t('Exported {count} file', { count: entries.length })
          : t('Exported {count} files', { count: entries.length }),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBundleBusy(false)
    }
  }, [bundleBusy, bundleExport])

  const fileFromPath = useCallback(async (path: AbsPath, maxBytes: number): Promise<File | null> => {
    try {
      const response = await fetch(api.assetUrl(path))
      if (!response.ok) throw new Error(`cannot read ${fileName(path)}`)
      const length = Number(response.headers.get('content-length') ?? '0')
      if (length > maxBytes) {
        setError(t('File is too large to open'))
        return null
      }
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength > maxBytes) {
        setError(t('File is too large to open'))
        return null
      }
      return new File([bytes], fileName(path))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
      return null
    }
  }, [])

  /** Opens an OS path with no root: a PDF or image goes to its viewer, text to the scratch editor. */
  const openScratchPath = useCallback(
    async (path: AbsPath) => {
      if (isPdfPath(path) || isImagePath(path)) {
        await openScratchAsset(path)
        return
      }
      const file = await fileFromPath(path, MAX_SCRATCH_BYTES)
      if (file) await openScratchFile(file, path)
    },
    [fileFromPath, openScratchFile, openScratchAsset],
  )

  /**
   * Serializes OS-opened batches so a later one waits instead of being dropped:
   * `open_paths_take` already removed the paths from the Rust queue.
   */
  const openExternalFiles = useCallback(
    (paths: AbsPath[]): Promise<void> => {
      externalOpenChainRef.current = externalOpenChainRef.current
        .catch(() => undefined)
        .then(async () => {
          const limit = settingsRef.current.tabsEnabled ? 5 : 1
          for (const path of paths.slice(0, limit)) {
            const match = rootsRef.current
              .map((root) => ({ root, rel: relativeInside(root.path, path) }))
              .filter(
                (entry): entry is { root: RootEntry; rel: RelPath } => entry.rel !== null,
              )
              .sort((a, b) => b.root.path.length - a.root.path.length)[0]
            if (match) {
              if (!activeRootIdsRef.current.includes(match.root.id)) {
                await setRootActive(match.root.id, true)
              }
              await selectFile(rootedPath(match.root.id, match.rel))
              continue
            }
            await openScratchPath(path)
          }
        })
      return externalOpenChainRef.current
    },
    [openScratchPath, selectFile, setRootActive],
  )

  /** Drains the OS-opened path queue; the event is only a nudge, the queue is the delivery. */
  const takeExternalOpenFiles = useCallback(async () => {
    try {
      const paths = await api.openPaths()
      if (paths.length) await openExternalFiles(paths)
    } catch {
      // a failed drain leaves the paths queued for the next take
    }
  }, [openExternalFiles])

  useEffect(() => {
    if (!infoReady) return
    let cancelled = false
    let off: (() => void) | null = null
    void api
      .subscribeOpenFiles(() => {
        if (!cancelled) void takeExternalOpenFiles()
      })
      .then((unlisten) => {
        if (cancelled) unlisten()
        else off = unlisten
      })
      .catch(() => undefined)
    void takeExternalOpenFiles()
    return () => {
      cancelled = true
      off?.()
    }
  }, [infoReady, takeExternalOpenFiles])

  const dropFolderAt = useCallback(
    (position: { x: number; y: number } | undefined): DropFolder | null => {
      if (!position) return null
      const point = cssDropPoint(
        position,
        window.devicePixelRatio || 1,
        DROP_POSITIONS_ARE_PHYSICAL,
      )
      const element = document.elementFromPoint(point.x, point.y)
      if (!element) return null
      const row = element.closest<HTMLElement>('.tree-row[data-root-id]')
      if (row) return dropFolderFor(dropRowData(row))
      if (!element.closest('.tree-scroll')) return null
      let above: HTMLElement | null = null
      for (const candidate of document.querySelectorAll<HTMLElement>(
        '.tree-row[data-root-id]',
      )) {
        if (candidate.getBoundingClientRect().bottom <= point.y) above = candidate
        else break
      }
      return above ? dropFolderFor(dropRowData(above)) : null
    },
    [],
  )

  const handleDroppedPaths = useCallback(
    async (paths: string[], target: DropFolder | null) => {
      const bundles = paths.filter((path) => /\.mdlite$/i.test(path))
      if (bundles.length) {
        const rootId = target?.rootId ?? focusedRootIdRef.current
        if (!rootId) {
          setError(t('Open a folder before importing a bundle'))
          return
        }
        const dir = target ? target.dir : currentDirsRef.current[rootId] ?? relPath('')
        for (const path of bundles) {
          try {
            await importBundleInto(rootId, dir, absPath(path))
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            return
          }
        }
        return
      }
      const current = session.getSnapshot()
      const action = droppedFileAction(paths, Boolean(current.document && current.mode === 'edit'))
      if (!action) return
      if (action.kind === 'media') {
        for (const path of action.paths) {
          const file = await fileFromPath(absPath(path), MAX_UPLOAD_BYTES)
          if (!file) continue
          const text = await insertMedia(file)
          if (text) insertTextRef.current?.(text)
        }
        return
      }
      await openScratchPath(absPath(action.path))
    },
    [fileFromPath, importBundleInto, insertMedia, openScratchPath, session],
  )

  useEffect(() => {
    let unlisten: (() => void) | null = null
    let disposed = false
    const clearDrag = () => {
      bundleDragRef.current = false
      setBundleDrag(false)
      setDragging(false)
      setNativeDropTarget(null)
    }
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload
        if (payload.type === 'enter') {
          const bundles = payload.paths.some((path) => /\.mdlite$/i.test(path))
          bundleDragRef.current = bundles
          setBundleDrag(bundles)
          setDragging(true)
          const folder = bundles ? dropFolderAt(payload.position) : null
          setNativeDropTarget(folder ? rootedKey(rootedPath(folder.rootId, folder.dir)) : null)
          return
        }
        if (payload.type === 'over') {
          setDragging(true)
          if (!bundleDragRef.current) return
          const folder = dropFolderAt(payload.position)
          setNativeDropTarget(folder ? rootedKey(rootedPath(folder.rootId, folder.dir)) : null)
          return
        }
        if (payload.type === 'leave') {
          clearDrag()
          return
        }
        if (payload.type === 'drop') {
          const target = dropFolderAt(payload.position)
          clearDrag()
          void handleDroppedPaths(payload.paths, target)
        }
      })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [dropFolderAt, handleDroppedPaths])

  useEffect(() => {
    const prevent = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isDialogOpen() || isRecordingShortcut() || event.isComposing) return
      const current = cycleRef.current
      const nav = current ? cycleNavAction(event) : null
      const action = cycleKeyAction({
        key: event.key,
        isOpen: Boolean(current),
        next: nav === 'next' || matchesCommand(settings.shortcuts, 'app.recentFiles', event),
        previous: nav === 'previous',
      })
      if (!action) return

      event.preventDefault()
      event.stopPropagation()

      if (action === 'cancel') {
        setCycle(null)
        return
      }
      if (action === 'open') {
        const path = current?.items[current.index]
        setCycle(null)
        if (path) void selectFile(path)
        return
      }

      const items = (current?.items ?? recentsRef.current).filter(
        (item) =>
          activeRootIdsRef.current.includes(item.rootId) &&
          !unavailableRootIdsRef.current.has(item.rootId),
      )
      if (items.length === 0) return
      const direction = action === 'previous' ? -1 : 1
      if (!current) {
        const visible = openedSurface('cycle')
        if (!visible.palette) setPalette(null)
      }

      const snapshot = session.getSnapshot()
      const currentKey =
        snapshot.document && !snapshot.scratch
          ? rootedKey(rootedPath(snapshot.document.rootId, snapshot.document.path))
          : null
      setCycle((active) => {
        if (!active) {
          return { items, index: cycleStartIndex(items.map(rootedKey), currentKey) }
        }
        const next = (active.index + direction + items.length) % items.length
        return { ...active, index: next }
      })
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [selectFile, session, settings.shortcuts])

  useEffect(() => {
    let unlisten: (() => void) | null = null
    let closing = false
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (closing) {
          event.preventDefault()
          return
        }
        closing = true
        event.preventDefault()
        settingsFlushRef.current?.()
        if (settingsRef.current.tabsEnabled) {
          const original = activeTabIdRef.current
          for (const tab of [...tabsRef.current]) {
            if (tab.id !== activeTabIdRef.current && !tab.snapshot.dirty) continue
            if (!(await settleTab(tab))) {
              closing = false
              if (original) {
                const back = tabsRef.current.find((entry) => entry.id === original)
                if (back) restoreTab(back)
              }
              return
            }
          }
        } else if (!(await confirmSave())) {
          closing = false
          return
        }
        await saveChainRef.current.catch(() => undefined)
        await getCurrentWindow().destroy()
      })
      .then((fn) => {
        unlisten = fn
      })
    return () => unlisten?.()
  }, [confirmSave, restoreTab, settleTab])

  const refreshTree = useCallback(async (rootId: string) => {
    try {
      const result = await api.forRoot(rootId).tree()
      setTrees((prev) => ({ ...prev, [rootId]: result.nodes }))
      setTruncatedTrees((prev) => ({ ...prev, [rootId]: result.truncated }))
      setUnavailableRootIds((prev) => {
        if (!prev.has(rootId)) return prev
        const next = new Set(prev)
        next.delete(rootId)
        return next
      })
    } catch (error) {
      setUnavailableRootIds((prev) => {
        if (prev.has(rootId)) return prev
        const next = new Set(prev)
        next.add(rootId)
        return next
      })
      if (!(error instanceof ApiError) || error.kind !== 'not_found') {
        setError(error instanceof Error ? error.message : String(error))
      }
    }
  }, [])

  useEffect(() => {
    const unsubscribe = api.subscribeChanges(({ rootId, paths }) => {
      void refreshTree(rootId)
      const current = session.getSnapshot().document
      if (current?.rootId === rootId) void session.reconcileDisk(paths)
    })
    return unsubscribe
  }, [session, refreshTree])

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => setError(null), 5000)
    return () => clearTimeout(timer)
  }, [error])

  useEffect(() => {
    if (!savedAt) return
    setSavedFlash(true)
    const savedRootId = rootToRefreshAfterSave(session.getSnapshot())
    if (savedRootId) void refreshTree(savedRootId)
    const timer = setTimeout(() => setSavedFlash(false), 2000)
    return () => clearTimeout(timer)
  }, [savedAt, session, refreshTree])

  useEffect(() => {
    if (!doc || scratch || doc.binary) return
    if (fileType(doc.path).media) return
    const entry = rootedPath(doc.rootId, doc.path)
    const key = rootedKey(entry)
    setRecents((prev) => [entry, ...prev.filter((item) => rootedKey(item) !== key)].slice(0, 5))
  }, [doc, scratch])

  useEffect(() => {
    if (!recentsReadyRef.current) return
    const key = recents.map(rootedKey).join('\u0000')
    if (key === recentsSavedRef.current) return
    recentsSavedRef.current = key
    const next = recents
    recentsSaveRef.current = recentsSaveRef.current
      .catch(() => undefined)
      .then(() => api.saveRecents(next))
      .then(() => undefined)
      .catch(() => {
        recentsSavedRef.current = ''
      })
  }, [recents])

  useEffect(() => {
    if (!copiedAt) return
    const timer = setTimeout(() => setCopiedAt(0), 1600)
    return () => clearTimeout(timer)
  }, [copiedAt])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 1600)
    return () => clearTimeout(timer)
  }, [notice])

  const remapOpenPath = useCallback((rootId: string, from: RelPath, to: RelPath) => {
    if (!from || from === to) return
    try {
      moveRootData(localStorage, rootId, from, to)
    } catch {
      // ignore unavailable storage
    }
    const current = selectedRef.current
    if (current?.rootId === rootId) {
      const next = rootedPath(
        rootId,
        isSameOrInside(current.path, from) ? remapPath(current.path, from, to) : current.path,
      )
      selectedRef.current = next
      setSelected(next)
    }
    setCurrentDirs((prev) => {
      const dir = prev[rootId]
      if (!dir || !isSameOrInside(dir, from)) return prev
      return { ...prev, [rootId]: remapPath(dir, from, to) }
    })
    setExpanded((prev) => {
      const set = prev[rootId]
      if (!set) return prev
      const next = new Set<RelPath>()
      for (const path of set) next.add(remapPath(path, from, to))
      return { ...prev, [rootId]: next }
    })
    setRecents((prev) =>
      prev.map((entry) =>
        entry.rootId === rootId ? rootedPath(rootId, remapPath(entry.path, from, to)) : entry,
      ),
    )
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.scratch || tab.rootId !== rootId || !isSameOrInside(tab.path, from)) return tab
        const path = remapPath(tab.path, from, to)
        const document = tab.snapshot.document
        return {
          ...tab,
          path,
          name: baseName(path),
          snapshot: document
            ? { ...tab.snapshot, document: { ...document, path: remapPath(document.path, from, to) } }
            : tab.snapshot,
        }
      }),
    )
    scrollRatios.current = new Map(
      [...scrollRatios.current].map(([key, ratio]) => {
        const [id, path = ''] = key.split('\u0000')
        if (id !== rootId) return [key, ratio]
        return [`${rootId}\u0000${remapPath(relPath(path), from, to)}`, ratio]
      }),
    )
  }, [])

  const removeOpenPath = useCallback((rootId: string, path: RelPath) => {
    try {
      removeRootData(localStorage, rootId, path)
    } catch {
      // ignore unavailable storage
    }
    setCurrentDirs((prev) => {
      const dir = prev[rootId]
      if (!dir || !isSameOrInside(dir, path)) return prev
      return { ...prev, [rootId]: dirname(path) }
    })
    const current = selectedRef.current
    if (current?.rootId === rootId && isSameOrInside(current.path, path)) {
      selectedRef.current = null
      setSelected(null)
    }
    setRecents((prev) =>
      prev.filter((entry) => entry.rootId !== rootId || !isSameOrInside(entry.path, path)),
    )
    const nextTabs = tabsRef.current.filter(
      (tab) => tab.scratch || tab.rootId !== rootId || !isSameOrInside(tab.path, path),
    )
    if (nextTabs.length !== tabsRef.current.length) {
      setTabs(nextTabs)
      tabsRef.current = nextTabs
      if (!nextTabs.some((tab) => tab.id === activeTabIdRef.current)) {
        setActiveTabId(null)
        activeTabIdRef.current = null
        setFolderView(true)
        folderViewRef.current = true
      }
    }
    for (const key of [...scrollRatios.current.keys()]) {
      const [id, rest = ''] = key.split('\u0000')
      if (id === rootId && isSameOrInside(relPath(rest), path)) scrollRatios.current.delete(key)
    }
  }, [])

  const onToggle = useCallback((rootId: string, path: RelPath) => {
    setExpanded((prev) => {
      const current = prev[rootId]
      if (path === '' && !current) {
        return { ...prev, [rootId]: new Set<RelPath>() }
      }
      const next = new Set(current ?? (path === '' ? [] : [relPath('')]))
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return { ...prev, [rootId]: next }
    })
  }, [])

  const conflictBanner = conflict ? (
    <div className="conflict">
      <span>{t('This file changed on disk while you were editing.')}</span>
      <div className="conflict-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            void session.reload().catch((err: unknown) => {
              setError(err instanceof Error ? err.message : String(err))
            })
          }}
        >
          {t('Reload')}
        </button>
        <button
          type="button"
          className="btn danger"
          onClick={() => {
            void (async () => {
              try {
                await session.overwrite()
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err))
              }
            })()
          }}
        >
          {t('Overwrite')}
        </button>
      </div>
    </div>
  ) : null

  const showEditor =
    doc !== null &&
    !folderView &&
    !doc.binary &&
    (kind === 'text' ||
      (mode === 'edit' && (kind === 'markdown' || kind === 'svg' || kind === 'html')))
  const showFloating =
    !showSettings &&
    !showTrash &&
    !folderView &&
    doc !== null &&
    !doc.binary &&
    (kind === 'markdown' || kind === 'svg' || kind === 'html')
  const showModeButton = showFloating && settings.showModeToggle
  const showPen = penEnabled && settings.showPenButton
  const tabsShown = settings.tabsEnabled && tabs.length > 0

  const viewFont = fontFamilyListValue(settings.viewFontFamily ?? [], TEXT_FONT_STACK)
  const editFont = fontFamilyListValue(settings.editFontFamily ?? [], MONO_FONT_STACK)
  const codeFont = fontFamilyListValue(settings.codeFontFamily ?? [], MONO_FONT_STACK)
  const viewSize = clampTextSize(settings.viewFontSize ?? 0)
  const editSize = clampTextSize(settings.editFontSize ?? 0)
  // The HTML preview has no stylesheet of ours, so it needs the resolved stack.
  const htmlFont = {
    family: viewFont || TEXT_FONT_STACK,
    size: `${viewSize || DEFAULT_VIEW_TEXT_SIZE}px`,
  }

  const body = (() => {
    if (showTrash) {
      return (
        <TrashView
          rootId={focusedRoot?.id ?? ''}
          onChanged={() => setTreeTick((value) => value + 1)}
          onError={setError}
        />
      )
    }
        if (status === 'loading') return <div className="centered muted">{t('Loading…')}</div>
        if (status === 'error') {
          const missing = /not found/i.test(loadError ?? '')
          return (
            <div className="not-found">
              <span className="not-found-badge material-symbols-rounded">{missing ? 'file_off' : 'error'}</span>
              <h1>{missing ? t('File not found') : t('Could not open this file')}</h1>
              <p className="muted">
                {missing ? t('This file is no longer in the folder.') : (loadError ?? t('The file could not be opened.'))}
              </p>
              {activePath && <p className="not-found-path">{activePath}</p>}
              <div className="not-found-actions">
                <button type="button" className="btn primary" onClick={() => void retryActive()}>
                  {t('Try again')}
                </button>
                <button type="button" className="btn" onClick={() => void closeFile()}>
                  {t('Close')}
                </button>
              </div>
            </div>
          )
        }

        if (!infoReady) return <div className="centered muted">{t('Loading…')}</div>

        if (showsOpenFolderScreen(roots.length, doc !== null)) {
          return (
            <div className="welcome">
              <img className="welcome-icon" src={logoUrl} alt="" />
              <h1>{t('Open a folder')}</h1>
              <p className="muted">{t('mdlite works on a folder of Markdown notes. Choose one to get started.')}</p>
              <div className="welcome-actions">
                <button type="button" className="btn primary" onClick={() => void chooseRootFolder()}>
                  {t('Choose folder…')}
                </button>
                <button type="button" className="btn" onClick={() => void openSettings()}>
                  {t('Settings')}
                </button>
              </div>
            </div>
          )
        }

    if (!doc || folderView) {
      if (!focusedRoot) return <div className="centered muted">{t('No active folders')}</div>
      return (
        <FolderView
          nodes={visibleTrees[focusedRoot.id] ?? []}
          shortcuts={settings.shortcuts}
          dir={currentDirs[focusedRoot.id] ?? relPath('')}
          rootName={focusedRoot.name}
          openFile={selected?.rootId === focusedRoot.id ? selected.path : null}
          onOpenDir={(dir) => void openDir(focusedRoot.id, dir)}
          onSelect={(path) => void selectFile(rootedPath(focusedRoot.id, path))}
          onContextMenu={(path, type, x, y) =>
            fileTreeRef.current?.openContextMenu(
              rootedPath(focusedRoot.id, path),
              type,
              x,
              y,
              focusMain,
            )
          }
        />
      )
    }

    if (activeType?.media || doc.binary) {
      if (kind === 'pdf') {
        return (
          <Suspense fallback={<div className="centered muted">{t('Loading PDF…')}</div>}>
            <PdfView
              ref={pdfViewRef}
              url={scratch?.url ?? docApi!.rawUrl(doc.path)}
              name={baseName(doc.path)}
              initialScrollRatio={
                scrollRatios.current.get(rootedKey({ rootId: doc.rootId, path: doc.path })) ?? 0
              }
              findOpen={findOpen}
              findQuery={findQuery}
              findCaseSensitive={findSensitive}
              onFindResult={onViewFindResult}
              thumbnails={settings.pdfThumbnails}
            />
          </Suspense>
        )
      }
      return <MediaView path={doc.path} rootApi={docApi!} size={doc.size} url={scratch?.url} />
    }

    if (kind === 'excalidraw') {
      return (
        <Suspense fallback={<div className="centered muted">{t('Loading Excalidraw…')}</div>}>
          <ExcalidrawView
            key={`${doc.rootId}:${doc.path}:${changeTick}`}
            path={doc.path}
            content={draft}
            editing
            onChange={session.setDraft}
          />
        </Suspense>
      )
    }

    if (showEditor) {
      return (
        <Editor
          key={settings.vimEnabled ? 'vim' : 'plain'}
          value={draft}
          filePath={doc.path}
          documentKey={`${doc.rootId}:${doc.path}`}
          histories={editorHistories.current}
          settings={vim}
          vimEnabled={settings.vimEnabled}
          wordWrap={settings.wordWrap}
          shortcuts={settings.shortcuts}
          focusRef={mainFocusRef}
          insertRef={insertTextRef}
          findRef={editorFindRef}
          jump={activeJump}
          onJumpDone={clearJump}
          onMedia={insertMedia}
          onChange={session.setDraft}
          onSave={() => void save()}
        />
      )
    }

    if (kind === 'html') {
      return (
        <HtmlView
          ref={htmlViewRef}
          path={doc.path}
          rootApi={docApi!}
          content={draft}
          changeTick={changeTick}
          fontFamily={htmlFont.family}
          fontSize={htmlFont.size}
          initialScrollRatio={
            scrollRatios.current.get(rootedKey({ rootId: doc.rootId, path: doc.path })) ?? 0
          }
          findOpen={findOpen}
          findQuery={findQuery}
          findCaseSensitive={findSensitive}
          onFindResult={onViewFindResult}
          onNavigate={(target) => void selectFile(rootedPath(doc.rootId, target))}
        />
      )
    }

    if (kind === 'markdown') {
      return (
        <MarkdownView
          content={draft}
          path={doc.path}
          rootApi={docApi!}
          query={jumpQuery}
          onJumpDone={clearJump}
          onNavigate={(path) => void selectFile(rootedPath(doc.rootId, path))}
          onSourceChange={session.setDraft}
        />
      )
    }

    return (
      <MediaView
        path={doc.path}
        rootApi={docApi!}
        size={doc.size}
        url={scratch?.url ?? (scratch?.filePath ? api.assetUrl(scratch.filePath) : undefined)}
      />
    )
  })()

  const fullMainWidth = !showSettings && !showTrash && !folderView && usesFullMainWidth(kind, mode)
  fullMainWidthRef.current = fullMainWidth
  const zoom = fullMainWidth ? 1 : mainZoom
  const reclaimedSidebar =
    settings.sidebarVisible === false ? Math.max(0, settings.sidebarWidth) : 0
  const layout = mainZoomLayout(
    paneWidth,
    fullMainWidth ? 100 : (settings.mainWidth ?? 80),
    zoom,
    mainZoomCap(pageCap, reclaimedSidebar),
  )
  const zoomStyle: CSSProperties = paneWidth > 0 ? { width: layout.width, zoom } : {}
  const mainBodyStyle: CSSProperties =
    paneWidth > 0 ? { paddingLeft: layout.padding, paddingRight: layout.padding } : {}

  setLocale(settings.language)

  return (
    <div
      className={`app ${dragging ? 'dragging' : ''}${sidebarResizing ? ' resizing' : ''}`}
      style={
        {
          '--main-width': `${settings.mainWidth ?? 80}%`,
          '--sidebar-width': `${sidebarWidth}px`,
          '--diagram-max-height': `${settings.diagramMaxHeight ?? 80}vh`,
          ...(viewFont ? { '--view-font': viewFont } : {}),
          ...(editFont ? { '--edit-font': editFont } : {}),
          ...(codeFont ? { '--code-font': codeFont } : {}),
          ...(viewSize ? { '--view-size': `${viewSize}px` } : {}),
          ...(editSize ? { '--edit-size': `${editSize}px` } : {}),
        } as CSSProperties
      }
    >
      <aside className="sidebar">
        <div className="sidebar-head">
          <span className="brand">
            <img className="brand-icon" src={logoUrl} alt="" />
            mdlite
          </span>
          <div className="sidebar-actions">
            <button type="button" className="icon-btn" title={t('Find file (⌃E)')} onClick={() => openPalette('files')}>
              <span className="material-symbols-rounded">search</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              title={t('Recent files')}
              aria-label={t('Recent files')}
              disabled={visibleRecents.length === 0}
              onClick={openRecentFiles}
            >
              <span className="material-symbols-rounded">history</span>
            </button>
            <button type="button" className="icon-btn" title={t('Search content (⌃G)')} onClick={() => openPalette('content')}>
              <span className="material-symbols-rounded">manage_search</span>
            </button>
            <button
              type="button"
              className={`icon-btn ${showTrash ? 'active' : ''}`}
              title={t('Trash')}
              disabled={!focusedRoot}
              onClick={() => void openTrash()}
            >
              <span className="material-symbols-rounded">delete</span>
            </button>
            <button
              ref={settingsButtonRef}
              type="button"
              className="icon-btn"
              title={t('Settings')}
              onClick={() => void openSettings()}
            >
              <span className="material-symbols-rounded">settings</span>
            </button>
          </div>
        </div>

        {activeRoots.length === 0 ? (
          <div className="tree-placeholder muted">
            {roots.length === 0 ? 'No folder open' : 'No active folders'}
          </div>
        ) : (
          <FileTree
            ref={fileTreeRef}
            roots={treeRoots}
            rootApis={rootApis}
            operationsFor={operationsFor}
            focusedRootId={focusedRootId}
            shortcuts={settings.shortcuts}
            onRemapPath={remapOpenPath}
            onPathRemoved={removeOpenPath}
            focusRef={treeFocusRef}
            selected={selected}
            currentDirs={currentDirs}
            expanded={expanded}
            onToggle={onToggle}
            onSelect={(target, focusMain) => void selectFile(target, undefined, focusMain)}
            onOpenDir={(target) => void openDir(target.rootId, target.path)}
            onChanged={refreshTree}
            onError={setError}
            onCollapseAll={() =>
              setExpanded(
                Object.fromEntries(activeRoots.map((root) => [root.id, new Set<RelPath>()])),
              )
            }
            onFocusRoot={setFocusedRootId}
            onExportBundle={(rootId, path) => void startBundleExport(rootId, path)}
            onImportBundle={(rootId, dir) => void chooseBundleImport(rootId, dir)}
            onExportPdf={(rootId, path) => setPdfExport({ rootId, path, name: baseName(path) })}
            nativeDropTarget={nativeDropTarget}
          />
        )}
      </aside>

      <div
        className={`sidebar-resize ${sidebarResizing ? 'active' : ''}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('Resize sidebar')}
        aria-valuemin={0}
        aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={sidebarWidth}
        onPointerDown={startSidebarDrag}
        onPointerMove={moveSidebarDrag}
        onPointerUp={(event) => finishSidebarDrag(event, true)}
        onPointerCancel={(event) => finishSidebarDrag(event, false)}
      />

      <main className="main" ref={mainRef}>
        <header className="main-head">
          {showTrash ? (
            <>
              <span className="material-symbols-rounded head-icon">delete</span>
              <span className="crumb">{t('Trash')}</span>
            </>
          ) : (
            <>
              {settings.tabsEnabled && tabs.length > 0 ? (
                <div
                  className="main-tabs"
                  role="tablist"
                  aria-label={t('Open files')}
                >
                  {tabs.map((tab) => {
                    const isActive = tab.id === activeTabId
                    const tabDirty = isActive ? dirty : tab.snapshot.dirty
                    const tabName = tab.scratch ? tab.name : baseName(tab.path)
                    return (
                      <div
                        key={tab.id}
                        className={`main-tab ${isActive ? 'active' : ''}`}
                        role="tab"
                        aria-selected={isActive}
                        data-tab-id={tab.id}
                      >
                        <button
                          type="button"
                          className="main-tab-label"
                          title={tab.scratch ? tab.name : tab.path}
                          onClick={() => activateTabById(tab.id)}
                        >
                          {tabDirty && (
                            <span className="main-tab-dirty" aria-label={t('Unsaved changes')} />
                          )}
                          <span className="main-tab-name">{tabName}</span>
                        </button>
                        <button
                          type="button"
                          className="main-tab-close"
                          title={t('Close tab')}
                          aria-label={t('Close {name}', { name: tabName })}
                          onClick={(event) => {
                            event.stopPropagation()
                            void closeTabById(tab.id)
                          }}
                        >
                          <span className="material-symbols-rounded">close</span>
                        </button>
                      </div>
                    )
                  })}
                </div>
              ) : activePath ? (
                <>
                  <span className="material-symbols-rounded head-icon">{activeType?.icon}</span>
                  <span className="crumb" title={activePath}>
                    {activePath}
                  </span>
                  {scratch && <span className="scratch-badge">{t('temporary')}</span>}
                  {dirty && <span className="dirty-dot" title={t('Unsaved changes')} />}
                </>
              ) : (
                <span className="crumb muted">mdlite</span>
              )}
              {activePath && (
                <>
                  {!tabsShown && <span className="spacer" />}
                  <div className={`main-head-actions ${tabsShown ? 'fixed' : ''}`}>
                    {scratch && tabsShown && <span className="scratch-badge">{t('temporary')}</span>}
                    {settings.vimEnabled && showEditor && (
                      <span
                        className="vim-badge"
                        title={[
                          'Vim keybindings',
                          `leader ${settings.vimLeader === 'Space' ? 'Space' : settings.vimLeader}`,
                          `${settings.vimRemaps.length} remaps · tab ${settings.tabSize} · indent ${settings.indentWidth} · ${settings.insertSpaces ? 'spaces' : 'tabs'}`,
                          [
                            settings.vimDeleteToBlackhole ? t('black hole on') : t('black hole off'),
                            settings.vimUseSystemClipboard
                              ? t('clipboard on')
                              : t('clipboard off'),
                          ].join(' · '),
                        ].join('\n')}
                      >
                        vim
                      </span>
                    )}
                    {showEditor && kind === 'markdown' && (
                      <>
                        <button
                          type="button"
                          className="icon-btn"
                          title={t('Insert image or video')}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <span className="material-symbols-rounded">add_photo_alternate</span>
                        </button>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*,video/*"
                          multiple
                          hidden
                          onChange={(event) => {
                            const files = Array.from(event.target.files ?? [])
                            event.target.value = ''
                            void (async () => {
                              for (const file of files) {
                                const text = await insertMedia(file)
                                if (text) insertTextRef.current?.(text)
                              }
                            })()
                          }}
                        />
                      </>
                    )}
                    {savedFlash && <span className="saved-flash">{t('Saved')}</span>}
                    {doc && doc.mtime > 0 && (
                      <span className="meta">{formatRelativeTime(doc.mtime)}</span>
                    )}
                    {doc &&
                      !doc.binary &&
                      !showSettings &&
                      !showTrash &&
                      !folderView &&
                      (kind === 'markdown' ||
                        kind === 'text' ||
                        (kind === 'html' && showEditor)) && (
                        <button
                          type="button"
                          className={`icon-btn copy-btn ${copiedAt > 0 ? 'copied' : ''}`}
                          title={showEditor ? t('Copy raw text') : t('Copy styled text')}
                          onClick={() => void copyContent()}
                        >
                          <span className="material-symbols-rounded">
                            {copiedAt > 0 ? 'check' : 'content_copy'}
                          </span>
                        </button>
                      )}
                    <button
                      type="button"
                      className="icon-btn"
                      title={settings.tabsEnabled ? t('Close tab (Ctrl+W)') : t('Close file (Ctrl+W)')}
                      aria-label={t('Close file')}
                      onClick={() => void closeFile()}
                    >
                      <span className="material-symbols-rounded">close</span>
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </header>

        {!showSettings && !showTrash && !folderView && conflictBanner}

        <div
          className={mainBodyClassName({
            showSettings,
            showTrash,
            showEditor,
            kind,
            fullMainWidth,
            findOpen,
          })}
          ref={scrollRef}
          style={mainBodyStyle}
          tabIndex={-1}
          onContextMenu={(event) => {
            if (showSettings || showTrash || (doc && !folderView) || roots.length === 0) return
            if ((event.target as HTMLElement).closest('.file-row')) return
            event.preventDefault()
            if (focusedRoot) {
              fileTreeRef.current?.openBackgroundMenu(
                focusedRoot.id,
                currentDir,
                event.clientX,
                event.clientY,
                focusMain,
              )
            }
          }}
        >
          <div className="main-zoom" ref={zoomRef} style={zoomStyle}>
            {showSettings ? (
              <SettingsView
                roots={roots}
                activeIds={activeRootIds}
                unavailableIds={unavailableRootIds}
                focusedPath={focusedRoot?.path ?? absPath('')}
                settings={settings}
                settingsPath={settingsPath}
                onSetActive={setRootActive}
                onSetSearch={setRootSearch}
                onAdd={addRootFolder}
                onRemove={removeRootFolder}
                onSettingsChange={updateSettings}
                flushRef={settingsFlushRef}
                onClose={closeSettings}
              />
            ) : (
              body
            )}
          </div>
        </div>

        {findOpen && !showSettings && !showTrash && !folderView && (
          <FindBar
            value={findQuery}
            index={findIndex}
            total={findTotal}
            focusTick={findFocusTick}
            onChange={setFindQuery}
            onNext={() => stepFind(1)}
            onPrevious={() => stepFind(-1)}
            onClose={closeFind}
          />
        )}

        {doc && !folderView && (
          <PenOverlay
            key={`${doc.rootId}:${doc.path}`}
            rootId={doc.rootId}
            path={doc.path}
            active={penOpen && penEnabled}
            scrollRef={scrollRef}
            zoom={zoom}
            contentScrollTop={penContentScrollTop}
            contentScrollBy={penContentScrollBy}
            onClose={closePen}
          />
        )}

        {(showModeButton || showPen) && (
          <div className="floating-actions">
            {showPen && (
              <button
                type="button"
                className={`floating-pen ${penOpen ? 'active' : ''}`}
                title={penOpen ? t('Close pen') : t('Presentation pen')}
                aria-label={penOpen ? t('Close pen') : t('Presentation pen')}
                aria-pressed={penOpen}
                onClick={() => setPenOpen((open) => !open)}
              >
                <span className="material-symbols-rounded">stylus</span>
              </button>
            )}
            {showModeButton && (
              <button
                type="button"
                className="floating-toggle"
                onClick={() => void toggleMode()}
                title={`${mode === 'view' ? t('Edit') : t('View')} (⌃⇧E)`}
              >
                <span className="material-symbols-rounded">{mode === 'view' ? 'edit' : 'visibility'}</span>
                {mode === 'view' ? t('Edit') : t('View')}
              </button>
            )}
          </div>
        )}
      </main>

      {dragging && (!bundleDrag || nativeDropTarget === null) && (
        <div className="drop-overlay">
          <div className="drop-card">
            <span className="material-symbols-rounded">upload_file</span>
            <span>{t('Drop a file to open it, or a .mdlite bundle to import it')}</span>
          </div>
        </div>
      )}

      <DialogHost onOpen={closeTransientSurfaces} />

      {bundleExport && (
        <BundleExportDialog
          name={bundleExport.name}
          files={bundleExport.files}
          selected={bundleExport.selected}
          busy={bundleBusy}
          onToggle={(path) =>
            setBundleExport((current) => {
              if (!current) return current
              const selected = new Set(current.selected)
              if (selected.has(path)) selected.delete(path)
              else selected.add(path)
              return { ...current, selected }
            })
          }
          onToggleAll={(checked) =>
            setBundleExport((current) =>
              current
                ? {
                    ...current,
                    selected: new Set(checked ? current.files.map((file) => file.path) : []),
                  }
                : current,
            )
          }
          onCancel={() => {
            if (!bundleBusy) setBundleExport(null)
          }}
          onExport={() => void runBundleExport()}
        />
      )}

      {cycle && (
        <div
          className="overlay cycle"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setCycle(null)
          }}
        >
          <div className="cycle-card">
            <div className="cycle-hint">
              {t('Recent files — click a file, ↑/↓ or ⌃N/⌃P to move, Enter to open, Esc to cancel')}
            </div>
            {cycle.items.map((item, index) => (
              <button
                key={rootedKey(item)}
                type="button"
                className={`cycle-item ${index === cycle.index ? 'active' : ''}`}
                onClick={() => {
                  setCycle(null)
                  void selectFile(item)
                }}
              >
                <span className="material-symbols-rounded cycle-icon">
                  {fileType(item.path).kind === 'markdown' ? 'description' : 'code'}
                </span>
                <span className="cycle-name">{baseName(item.path)}</span>
                <span className="cycle-dir">
                  {roots.find((root) => root.id === item.rootId)?.name ?? ''} /{' '}
                  {dirname(item.path) || '/'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {pdfExport && (
        <PdfExportDialog
          name={pdfExport.name}
          size={pdfExportSize}
          orientation={pdfExportOrientation}
          busy={pdfExportBusy}
          onChangeSize={setPdfExportSize}
          onChangeOrientation={setPdfExportOrientation}
          onCancel={() => {
            if (!pdfExportBusy) setPdfExport(null)
          }}
          onExport={() => void exportPdf()}
        />
      )}

      {notice && <div className="toast info">{notice}</div>}
      {error && <div className="toast">{error}</div>}

      {palette && (
        <Palette
          mode={palette}
          roots={paletteRoots}
          onClose={closePalette}
          onOpenFile={(target, jumpTarget) => {
            setPalette(null)
            void selectFile(target, jumpTarget)
          }}
        />
      )}
    </div>
  )
}
