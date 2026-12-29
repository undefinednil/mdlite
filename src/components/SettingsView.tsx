import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import type { AbsPath, AppSettings, FontInfo, RootEntry, VimRemap } from '../../shared/types'
import { api } from '../api'
import { FontListEditor } from './FontListEditor'
import { askConfirm, isDialogOpen } from '../lib/dialogs'
import { LOCALES, t } from '../lib/i18n'
import { clampTextSize, clampUiTextSize, monospaceFontNames } from '../lib/textFont'
import {
  SHORTCUT_BY_ID,
  SHORTCUT_COMMANDS,
  SHORTCUT_SCOPES,
  bindingFromEvent,
  bindingSlots,
  canonicalKeys,
  composeBinding,
  conflictsById,
  effectiveBinding,
  findConflict,
  formatBinding,
  isCustomized,
  isReservedBinding,
  setShortcutRecording,
} from '../lib/shortcuts'
import { absPath } from '../lib/paths'
import { hasRegisterPrefix } from '../lib/vimKeys'

type Tab = 'general' | 'roots' | 'editor' | 'vim' | 'shortcuts' | 'about'

interface Props {
  roots: RootEntry[]
  activeIds: string[]
  unavailableIds: ReadonlySet<string>
  focusedPath: AbsPath
  settings: AppSettings
  settingsPath: AbsPath
  onSetActive: (id: string, active: boolean) => Promise<void>
  onSetSearch: (id: string, search: boolean) => Promise<void>
  onAdd: (path: AbsPath, name?: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  onSettingsChange: (settings: AppSettings) => void
  flushRef?: { current: (() => void) | null }
  onClose: () => void
}

const TABS: { key: Tab; label: string; icon: string; title: string; subtitle: string }[] = [
  {
    key: 'general',
    label: 'General',
    icon: 'palette',
    title: 'General',
    subtitle: 'Language, the interface, reading and editor text, and your settings file.',
  },
  {
    key: 'roots',
    label: 'Root folders',
    icon: 'folder',
    title: 'Root folders',
    subtitle: 'Choose which folders mdlite works with.',
  },
  {
    key: 'editor',
    label: 'Editor',
    icon: 'edit_note',
    title: 'Editor',
    subtitle: 'Word wrap, layout, view controls and search.',
  },
  {
    key: 'vim',
    label: 'Vim',
    icon: 'terminal',
    title: 'Vim',
    subtitle: 'Leader, clipboard and remaps for Vim mode.',
  },
  {
    key: 'shortcuts',
    label: 'Shortcuts',
    icon: 'keyboard',
    title: 'Shortcuts',
    subtitle: 'Click a key and press the combination you want to use.',
  },
  {
    key: 'about',
    label: 'About',
    icon: 'info',
    title: 'About',
    subtitle: 'Version, files and keys that cannot be changed.',
  },
]

const LINE_NUMBER_MODES = [
  { key: 'absolute', label: 'Absolute' },
  { key: 'relative', label: 'Relative' },
] as const

const TEXT_SIZES = [8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32, 36, 40, 48]
const UI_TEXT_SIZES = [11, 12, 13, 14, 15, 16, 17, 18]

const REMAP_PLACEHOLDER = 'dd'

const REMAP_MODES: { key: VimRemap['mode']; label: string }[] = [
  { key: 'normal', label: 'Normal' },
  { key: 'visual', label: 'Visual' },
  { key: 'insert', label: 'Insert' },
  { key: 'operator', label: 'Operator' },
]

export function SettingsView({
  roots,
  activeIds,
  unavailableIds,
  focusedPath,
  settings,
  settingsPath,
  onSetActive,
  onSetSearch,
  onAdd,
  onRemove,
  onSettingsChange,
  flushRef,
  onClose,
}: Props) {
  const [tab, setTab] = useState<Tab>('roots')
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [widthInput, setWidthInput] = useState(String(settings.mainWidth ?? 80))
  const [sidebarWidthInput, setSidebarWidthInput] = useState(String(settings.sidebarWidth ?? 296))
  const [diagramHeightInput, setDiagramHeightInput] = useState(String(settings.diagramMaxHeight ?? 80))
  const [tabInput, setTabInput] = useState(String(settings.tabSize ?? 2))
  const [indentInput, setIndentInput] = useState(String(settings.indentWidth ?? 2))
  const [scrollOffInput, setScrollOffInput] = useState(String(settings.scrollOff ?? 10))
  const [recording, setRecording] = useState<{ id: string; slot: number } | null>(null)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  const [fonts, setFonts] = useState<FontInfo[]>([])
  const [fileBusy, setFileBusy] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const navRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (tab !== 'general' || fonts.length) return
    let cancelled = false
    void api
      .listFonts()
      .then((names) => {
        if (!cancelled) setFonts(names)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [tab, fonts.length])

  const fontFamilies = fonts.map((font) => font.family)
  const monoFamilies = useMemo(() => monospaceFontNames(fonts), [fonts])

  const draftRef = useRef(draft)
  draftRef.current = draft
  const pendingRef = useRef(false)
  const propRef = useRef(settings)
  const sentRef = useRef<AppSettings | null>(null)

  useEffect(() => {
    if (settings === propRef.current) return
    propRef.current = settings
    if (settings === sentRef.current || pendingRef.current) return
    setDraft(settings)
  }, [settings])

  useEffect(() => {
    setWidthInput(String(draft.mainWidth ?? 80))
  }, [draft.mainWidth])

  useEffect(() => {
    setSidebarWidthInput(String(draft.sidebarWidth ?? 296))
  }, [draft.sidebarWidth])

  useEffect(() => {
    setDiagramHeightInput(String(draft.diagramMaxHeight ?? 80))
  }, [draft.diagramMaxHeight])

  useEffect(() => {
    setTabInput(String(draft.tabSize ?? 2))
  }, [draft.tabSize])

  useEffect(() => {
    setIndentInput(String(draft.indentWidth ?? 2))
  }, [draft.indentWidth])

  useEffect(() => {
    setScrollOffInput(String(draft.scrollOff ?? 10))
  }, [draft.scrollOff])

  const update = useCallback((producer: (current: AppSettings) => AppSettings) => {
    pendingRef.current = true
    setDraft(producer)
  }, [])

  const exportSettingsFile = async () => {
    if (fileBusy) return
    setFileBusy(true)
    setError(null)
    try {
      flushRef?.current?.()
      const { save } = await import('@tauri-apps/plugin-dialog')
      const picked = await save({
        defaultPath: 'mdlite-settings.json',
        filters: [{ name: t('Settings file'), extensions: ['json'] }],
      })
      if (typeof picked !== 'string') return
      const target = /\.json$/i.test(picked) ? picked : `${picked}.json`
      await api.saveText(absPath(target), JSON.stringify(draft, null, 2))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFileBusy(false)
    }
  }

  const importSettingsFile = async () => {
    if (fileBusy) return
    setFileBusy(true)
    setError(null)
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const picked = await open({
        multiple: false,
        title: t('Import settings'),
        filters: [{ name: t('Settings file'), extensions: ['json'] }],
      })
      if (typeof picked !== 'string') return
      const imported = await api.importSettingsFile(absPath(picked))
      const agreed = await askConfirm(
        t('Replace every setting with the values in this file? Roots and recent files are not changed.'),
      )
      if (!agreed) return
      pendingRef.current = false
      sentRef.current = imported
      setDraft(imported)
      onSettingsChange(imported)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFileBusy(false)
    }
  }

  useEffect(() => {
    if (!pendingRef.current) return
    const timer = setTimeout(() => {
      pendingRef.current = false
      sentRef.current = draft
      onSettingsChange(draft)
    }, 450)
    return () => clearTimeout(timer)
  }, [draft, onSettingsChange])

  useEffect(() => {
    return () => {
      if (!pendingRef.current) return
      pendingRef.current = false
      onSettingsChange(draftRef.current)
    }
  }, [onSettingsChange])

  useEffect(() => {
    if (!flushRef) return
    flushRef.current = () => {
      if (!pendingRef.current) return
      pendingRef.current = false
      sentRef.current = draftRef.current
      onSettingsChange(draftRef.current)
    }
    return () => {
      flushRef.current = null
    }
  }, [flushRef, onSettingsChange])

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key !== 'Escape' || isDialogOpen()) return
      if (document.querySelector('.palette, .cycle')) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    let alive = true
    void getVersion()
      .then((value) => {
        if (alive) setVersion(value)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    setRecording(null)
    setRecordError(null)
    setError(null)
  }, [tab])

  useEffect(() => {
    if (!recording) return
    setShortcutRecording(true)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setRecording(null)
        setRecordError(null)
        return
      }
      if (event.key === 'Backspace') {
        update((current) => {
          const slots = bindingSlots(effectiveBinding(current.shortcuts, recording.id))
          slots[recording.slot] = ''
          return {
            ...current,
            shortcuts: { ...current.shortcuts, [recording.id]: composeBinding(slots) },
          }
        })
        setRecording(null)
        setRecordError(null)
        return
      }
      const binding = bindingFromEvent(event)
      if (!binding) return
      if (isReservedBinding(binding)) {
        setRecordError(`${formatBinding(binding)} is reserved by the app or the window. Pick another key.`)
        return
      }
      const slots = bindingSlots(effectiveBinding(draftRef.current.shortcuts, recording.id))
      const other = slots[recording.slot === 0 ? 1 : 0]
      if (other && canonicalKeys(other).some((key) => canonicalKeys(binding).includes(key))) {
        setRecordError(`${formatBinding(binding)} is already the other key for this command.`)
        return
      }
      const conflict = findConflict(draftRef.current.shortcuts, recording.id, binding)
      if (conflict) {
        setRecordError(`${conflict.label} already uses ${formatBinding(binding)}`)
        return
      }
      update((current) => {
        const next = bindingSlots(effectiveBinding(current.shortcuts, recording.id))
        next[recording.slot] = binding
        return {
          ...current,
          shortcuts: { ...current.shortcuts, [recording.id]: composeBinding(next) },
        }
      })
      setRecording(null)
      setRecordError(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      setShortcutRecording(false)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [recording, update])

  const resetShortcut = (id: string) => {
    update((current) => {
      const shortcuts = { ...current.shortcuts }
      delete shortcuts[id]
      return { ...current, shortcuts }
    })
  }

  const addRemap = () => {
    update((current) => ({
      ...current,
      vimRemaps: [...current.vimRemaps, { mode: 'normal', lhs: '', rhs: '' }],
    }))
  }

  const patchRemap = (index: number, patch: Partial<VimRemap>) => {
    update((current) => ({
      ...current,
      vimRemaps: current.vimRemaps.map((remap, position) =>
        position === index ? { ...remap, ...patch } : remap,
      ),
    }))
  }

  const removeRemap = (index: number) => {
    update((current) => ({
      ...current,
      vimRemaps: current.vimRemaps.filter((_, position) => position !== index),
    }))
  }

  const conflicts = useMemo(() => conflictsById(draft.shortcuts), [draft.shortcuts])
  const customizedCount = Object.keys(draft.shortcuts).filter((id) => SHORTCUT_BY_ID.has(id)).length
  const activeTab = TABS.find((entry) => entry.key === tab) ?? TABS[0]!

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return
        navRef.current?.querySelector<HTMLElement>('.settings-nav-item.active')?.focus()
      })
    }
  }

  const add = async () => {
    if (!path.trim()) return
    await run(async () => {
      await onAdd(absPath(path.trim()), name.trim() || undefined)
      setPath('')
      setName('')
    })
  }

  const browseRoot = async () => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({ directory: true, multiple: false, title: 'Choose a folder' })
    if (typeof picked === 'string') setPath(picked)
  }

  return (
    <div
      className="settings"
      onPointerDown={(event) => {
        if (!recording) return
        if ((event.target as HTMLElement).closest('.key-button')) return
        setRecording(null)
        setRecordError(null)
      }}
    >
      <nav className="settings-nav" ref={navRef}>
        <div className="settings-nav-title">{t('Settings')}</div>
        {TABS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className={`settings-nav-item ${tab === entry.key ? 'active' : ''}`}
            aria-current={tab === entry.key ? 'page' : undefined}
            onClick={() => setTab(entry.key)}
          >
            <span className="material-symbols-rounded">{entry.icon}</span>
            {t(entry.label)}
            {entry.key === 'shortcuts' && customizedCount > 0 && (
              <span className="settings-nav-count">{customizedCount}</span>
            )}
          </button>
        ))}
      </nav>

      <div className="settings-panel">
        <header className="settings-head">
          <div>
            <h1>{t(activeTab.title)}</h1>
            <p className="settings-sub">{t(activeTab.subtitle)}</p>
          </div>
          <button ref={closeRef} type="button" className="btn" onClick={onClose}>
            {t('Close')}
          </button>
        </header>

        {tab === 'general' && (
          <>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Language')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Interface language')}</div>
                  <p className="setting-help">
                    {t('Menus, dialogs and settings switch immediately. Document content is not translated.')}
                  </p>
                </div>
                <div className="segmented">
                  {LOCALES.map((locale) => (
                    <button
                      key={locale.value}
                      type="button"
                      className={draft.language === locale.value ? 'active' : ''}
                      aria-pressed={draft.language === locale.value}
                      onClick={() => update((current) => ({ ...current, language: locale.value }))}
                    >
                      {locale.label}
                    </button>
                  ))}
                </div>
              </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Interface text')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Interface font')}</div>
                  <p className="setting-help">
                    {t('Used by the sidebar, menus, dialogs and settings. The first font wins; the next ones fill missing characters. Only fonts installed on this machine are listed.')}
                  </p>
                </div>
                <FontListEditor
                  label={t('Interface font')}
                  value={draft.uiFontFamily ?? []}
                  fonts={fontFamilies}
                  onChange={(uiFontFamily) =>
                    update((current) => ({ ...current, uiFontFamily }))
                  }
                />
              </div>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Interface text size')}</div>
                  <p className="setting-help">
                    {t('Scales the sidebar, menus, dialogs and settings. The reading view and the editor keep their own sizes.')}
                  </p>
                </div>
                <select
                  className="text-input setting-select"
                  aria-label={t('Interface text size')}
                  value={clampUiTextSize(draft.uiFontSize ?? 0) || ''}
                  onChange={(event) =>
                    update((current) => ({
                      ...current,
                      uiFontSize: clampUiTextSize(Number(event.target.value)),
                    }))
                  }
                >
                  <option value="">{t('Default')}</option>
                  {UI_TEXT_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}px
                    </option>
                  ))}
                </select>
              </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Reading view')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Reading font')}</div>
                  <p className="setting-help">
                    {t('Used by the reading view and the HTML preview. The first font wins; the next ones fill missing characters. Only fonts installed on this machine are listed.')}
                  </p>
                </div>
                <FontListEditor
                  label={t('Reading font')}
                  value={draft.viewFontFamily ?? []}
                  fonts={fontFamilies}
                  onChange={(viewFontFamily) =>
                    update((current) => ({ ...current, viewFontFamily }))
                  }
                />
              </div>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Reading text size')}</div>
                  <p className="setting-help">
                    {t('Default keeps the reading view’s built-in size.')}
                  </p>
                </div>
                <select
                  className="text-input setting-select"
                  aria-label={t('Reading text size')}
                  value={clampTextSize(draft.viewFontSize ?? 0) || ''}
                  onChange={(event) =>
                    update((current) => ({
                      ...current,
                      viewFontSize: clampTextSize(Number(event.target.value)),
                    }))
                  }
                >
                  <option value="">{t('Default')}</option>
                  {TEXT_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}px
                    </option>
                  ))}
                </select>
              </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Editor')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Editor font')}</div>
                  <p className="setting-help">
                    {t('Used by the editor. The built-in monospace font is the default. Only fonts installed on this machine are listed.')}
                  </p>
                </div>
                <FontListEditor
                  label={t('Editor font')}
                  value={draft.editFontFamily ?? []}
                  fonts={fontFamilies}
                  onChange={(editFontFamily) =>
                    update((current) => ({ ...current, editFontFamily }))
                  }
                />
              </div>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Editor text size')}</div>
                  <p className="setting-help">{t('Default keeps the editor’s built-in size.')}</p>
                </div>
                <select
                  className="text-input setting-select"
                  aria-label={t('Editor text size')}
                  value={clampTextSize(draft.editFontSize ?? 0) || ''}
                  onChange={(event) =>
                    update((current) => ({
                      ...current,
                      editFontSize: clampTextSize(Number(event.target.value)),
                    }))
                  }
                >
                  <option value="">{t('Default')}</option>
                  {TEXT_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}px
                    </option>
                  ))}
                </select>
              </div>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Code font')}</div>
                  <p className="setting-help">
                    {t('Used by code blocks in the reading view and the editor. Only monospace fonts installed on this machine are listed.')}
                  </p>
                </div>
                <FontListEditor
                  label={t('Code font')}
                  value={draft.codeFontFamily ?? []}
                  fonts={monoFamilies}
                  onChange={(codeFontFamily) =>
                    update((current) => ({ ...current, codeFontFamily }))
                  }
                />
              </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Settings file')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Import and export')}</div>
                  <p className="setting-help">
                    {t('Export every setting to a JSON file, or replace them from one. Roots, open tabs and recent files are not part of it.')}
                  </p>
                </div>
                <div className="setting-buttons">
                  <button
                    type="button"
                    className="btn"
                    disabled={fileBusy}
                    onClick={() => void exportSettingsFile()}
                  >
                    {t('Export…')}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={fileBusy}
                    onClick={() => void importSettingsFile()}
                  >
                    {t('Import…')}
                  </button>
                </div>
              </div>
              {error && (
                <div className="settings-error" role="alert">
                  {error}
                </div>
              )}
              </div>
            </section>
          </>
        )}

        {tab === 'roots' && (
          <>
            {error && (
              <div className="settings-error" role="alert">
                {error}
              </div>
            )}
            <ul className="root-list">
              {roots.map((root) => {
                const active = activeIds.includes(root.id)
                const unavailable = unavailableIds.has(root.id)
                const searchable = active && !unavailable
                return (
                  <li
                    key={root.id}
                    className={`root-item${active ? ' active' : ''}${unavailable ? ' unavailable' : ''}`}
                  >
                    <span className={`material-symbols-rounded root-icon ${active ? 'tone-folder' : ''}`}>
                      {unavailable ? 'folder_off' : active ? 'folder_open' : 'folder'}
                    </span>
                    <div className="root-body">
                      <div className="root-name">
                        <span className="root-name-text">{root.name}</span>
                        {active && <span className="root-active-badge">{t('active')}</span>}
                        {unavailable && (
                          <span className="root-unavailable-badge">{t('Unavailable')}</span>
                        )}
                      </div>
                      <div className="root-path" title={root.path}>
                        {root.path}
                      </div>
                      {unavailable && (
                        <div className="root-warning" role="alert">
                          <span className="material-symbols-rounded">error</span>
                          {t(
                            'This folder is not available on this computer, so it is hidden from the file tree.',
                          )}
                        </div>
                      )}
                    </div>
                    <div className="root-actions">
                      <label className="root-toggle" title={t('Show this folder in the file tree')}>
                        <span className="root-toggle-label">{t('Tree')}</span>
                        <span className="switch">
                          <input
                            type="checkbox"
                            aria-label={t('Show {name} in the file tree', { name: root.name })}
                            checked={active}
                            disabled={busy}
                            onChange={() => void run(() => onSetActive(root.id, !active))}
                          />
                          <span className="switch-track" />
                        </span>
                      </label>
                      <label
                        className={`root-toggle ${searchable ? '' : 'disabled'}`}
                        title={
                          unavailable
                            ? t('This folder is not available on this computer')
                            : active
                              ? 'Include this folder in the file finder and content search'
                              : 'Turn on the Tree switch to search this folder'
                        }
                      >
                        <span className="root-toggle-label">{t('Search')}</span>
                        <span className="switch">
                          <input
                            type="checkbox"
                            aria-label={t('Include {name} in search', { name: root.name })}
                            checked={root.search}
                            disabled={busy || !searchable}
                            onChange={() => void run(() => onSetSearch(root.id, !root.search))}
                          />
                          <span className="switch-track" />
                        </span>
                      </label>
                      <button
                        type="button"
                        className="btn danger"
                        disabled={busy}
                        onClick={() => {
                          void (async () => {
                            const confirmed = await askConfirm(
                              t('Remove {name} from the list? The folder itself is not deleted.', {
                                name: root.name,
                              }),
                            )
                            if (!confirmed) return
                            await run(() => onRemove(root.id))
                          })()
                        }}
                      >
                        {t('Remove')}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Add a folder')}</h2>
              <div className="settings-form">
                <input
                  className="text-input"
                  aria-label={t('Folder path')}
                  placeholder={t('/absolute/path/to/folder')}
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void add()
                  }}
                  spellCheck={false}
                />
                <input
                  className="text-input narrow"
                  aria-label={t('Folder name (optional)')}
                  placeholder={t('Name (optional)')}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void add()
                  }}
                  spellCheck={false}
                />
                <button type="button" className="btn" onClick={() => void browseRoot()}>
                  {t('Browse…')}
                </button>
                <button type="button" className="btn primary" disabled={busy || !path.trim()} onClick={() => void add()}>
                  {t('Add')}
                </button>
              </div>
              <p className="settings-note">
                {t('Your notes stay where they are. Removing a folder here only removes it from this list.')}
              </p>
            </section>
          </>
        )}

        {tab === 'editor' && (
          <>
            <section className="settings-section">
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Word wrap')}</div>
                    <p className="setting-help">{t('Wrap long lines at the window edge instead of scrolling sideways.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Word wrap')}
                      checked={draft.wordWrap}
                      onChange={(event) =>
                        update((current) => ({ ...current, wordWrap: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Main area width')}</div>
                    <p className="setting-help">{t('Percentage of the main pane used by the content. The rest becomes horizontal padding; the sidebar keeps its width.')}</p>
                  </div>
                  <label className="setting-number">
                    <input
                      type="number"
                      min={50}
                      max={100}
                      step={1}
                      aria-label={t('Main area width')}
                      value={widthInput}
                      onChange={(event) => {
                        const next = event.target.value
                        setWidthInput(next)
                        const value = Number(next)
                        if (Number.isFinite(value) && value >= 50 && value <= 100) {
                          update((current) => ({ ...current, mainWidth: Math.round(value) }))
                        }
                      }}
                      onBlur={() => {
                        const parsed = widthInput.trim() === '' ? Number.NaN : Number(widthInput)
                        const value = Number.isFinite(parsed)
                          ? Math.min(100, Math.max(50, Math.round(parsed)))
                          : (draftRef.current.mainWidth ?? 80)
                        setWidthInput(String(value))
                        update((current) => ({ ...current, mainWidth: value }))
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                    />
                    <span>%</span>
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Sidebar width')}</div>
                    <p className="setting-help">{t('Width of the sidebar in pixels (230–600). 0 hides it; drag the left edge to bring it back.')}</p>
                  </div>
                  <label className="setting-number">
                    <input
                      type="number"
                      min={0}
                      max={600}
                      step={1}
                      aria-label={t('Sidebar width')}
                      value={sidebarWidthInput}
                      onChange={(event) => {
                        const next = event.target.value
                        setSidebarWidthInput(next)
                        if (next.trim() === '') return
                        const value = Number(next)
                        if (Number.isFinite(value) && (value === 0 || (value >= 230 && value <= 600))) {
                          update((current) => ({
                            ...current,
                            sidebarWidth: Math.round(value),
                            sidebarVisible: value > 0 ? true : current.sidebarVisible,
                          }))
                        }
                      }}
                      onBlur={() => {
                        const parsed =
                          sidebarWidthInput.trim() === '' ? Number.NaN : Number(sidebarWidthInput)
                        const value = Number.isFinite(parsed)
                          ? parsed === 0
                            ? 0
                            : Math.min(600, Math.max(230, Math.round(parsed)))
                          : (draftRef.current.sidebarWidth ?? 296)
                        setSidebarWidthInput(String(value))
                        update((current) => ({ ...current, sidebarWidth: value }))
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                    />
                    <span>px</span>
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Diagram max height')}</div>
                    <p className="setting-help">{t('Tallest a Mermaid diagram may grow, as a percentage of the window height (20–100). A diagram taller than this, or one zoomed past it, scrolls inside its own box.')}</p>
                  </div>
                  <label className="setting-number">
                    <input
                      type="number"
                      min={20}
                      max={100}
                      step={1}
                      aria-label={t('Diagram max height')}
                      value={diagramHeightInput}
                      onChange={(event) => {
                        const next = event.target.value
                        setDiagramHeightInput(next)
                        if (next.trim() === '') return
                        const value = Number(next)
                        if (Number.isFinite(value) && value >= 20 && value <= 100) {
                          update((current) => ({ ...current, diagramMaxHeight: Math.round(value) }))
                        }
                      }}
                      onBlur={() => {
                        const parsed =
                          diagramHeightInput.trim() === '' ? Number.NaN : Number(diagramHeightInput)
                        const value = Number.isFinite(parsed)
                          ? Math.min(100, Math.max(20, Math.round(parsed)))
                          : (draftRef.current.diagramMaxHeight ?? 80)
                        setDiagramHeightInput(String(value))
                        update((current) => ({ ...current, diagramMaxHeight: value }))
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                    />
                    <span>%</span>
                  </label>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Files')}</h2>
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Hide .DS_Store')}</div>
                    <p className="setting-help">{t('Leave out files named .DS_Store, which macOS creates in folders, in the tree, search and bundle exports. Other dot files stay visible.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Hide .DS_Store')}
                      checked={draft.hideDsStore}
                      onChange={(event) =>
                        update((current) => ({ ...current, hideDsStore: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Use .gitignore in the file tree')}</div>
                    <p className="setting-help">{t('Hide files and folders covered by .gitignore in the sidebar tree. Off by default, so every file in the folder stays visible.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Use .gitignore in the file tree')}
                      checked={draft.treeUseGitignore}
                      onChange={(event) =>
                        update((current) => ({ ...current, treeUseGitignore: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Use .gitignore in search')}</div>
                    <p className="setting-help">{t('Skip files and folders covered by .gitignore in the fuzzy file finder and content search.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Use .gitignore in search')}
                      checked={draft.searchUseGitignore}
                      onChange={(event) =>
                        update((current) => ({ ...current, searchUseGitignore: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('View controls')}</h2>
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('View/edit button')}</div>
                    <p className="setting-help">{t('Show the floating Edit/View button in the reading view. The toggle shortcut still works when the button is hidden.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('View/edit button')}
                      checked={draft.showModeToggle}
                      onChange={(event) =>
                        update((current) => ({ ...current, showModeToggle: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Paint button')}</div>
                    <p className="setting-help">{t('Show the floating pen button in the reading view. The pen shortcut still works when the button is hidden.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Paint button')}
                      checked={draft.showPenButton}
                      onChange={(event) =>
                        update((current) => ({ ...current, showPenButton: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('PDF thumbnails')}</div>
                    <p className="setting-help">{t('Show the page thumbnail sidebar when a PDF opens. PDFs fill the main area either way and keep their own zoom.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('PDF thumbnails')}
                      checked={draft.pdfThumbnails}
                      onChange={(event) =>
                        update((current) => ({ ...current, pdfThumbnails: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Tabs')}</div>
                    <p className="setting-help">{t('Keep several files open in the top bar. Switching tabs keeps each file’s draft and edit or view state.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Tabs')}
                      checked={draft.tabsEnabled}
                      onChange={(event) =>
                        update((current) => ({ ...current, tabsEnabled: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Limit to 5 tabs')}</div>
                    <p className="setting-help">{t('Newest on the left. Opening a sixth file closes the oldest one, with a save prompt if it has changes.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Limit to 5 tabs')}
                      checked={draft.tabLimit}
                      disabled={!draft.tabsEnabled}
                      onChange={(event) =>
                        update((current) => ({ ...current, tabLimit: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Line numbers')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Show line numbers')}</div>
                  <p className="setting-help">
                    {t('Show the line number column in the editor, with or without Vim.')}
                  </p>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    aria-label={t('Show line numbers')}
                    checked={draft.showLineNumbers}
                    onChange={(event) =>
                      update((current) => ({ ...current, showLineNumbers: event.target.checked }))
                    }
                  />
                  <span className="switch-track" />
                </label>
              </div>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Number style')}</div>
                  <p className="setting-help">{t('Relative shows the distance from the cursor line.')}</p>
                </div>
                <div className="segmented">
                  {LINE_NUMBER_MODES.map((mode) => (
                    <button
                      key={mode.key}
                      type="button"
                      className={draft.lineNumbers === mode.key ? 'active' : ''}
                      aria-pressed={draft.lineNumbers === mode.key}
                      disabled={!draft.showLineNumbers}
                      onClick={() => update((current) => ({ ...current, lineNumbers: mode.key }))}
                    >
                      {t(mode.label)}
                    </button>
                  ))}
                </div>
              </div>
              </div>
            </section>
          </>
        )}

        {tab === 'vim' && (
          <>
            <section className="settings-section">
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Vim keybindings')}</div>
                    <p className="setting-help">{t('Use Vim motions, modes and mappings inside the editor. Turning this off keeps normal editing and the file tree keys as they are.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Vim keybindings')}
                      checked={draft.vimEnabled}
                      onChange={(event) =>
                        update((current) => ({ ...current, vimEnabled: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
              </div>
              {!draft.vimEnabled && (
                <p className="settings-note">
                  {t('Turn on Vim keybindings to use the settings below.')}
                </p>
              )}
              <fieldset className="settings-vim-fields" disabled={!draft.vimEnabled}>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Leader key')}</h2>
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <p className="setting-help">
                      {t('One key, used by')} <code>&lt;leader&gt;</code>{' '}
                      {t('in remaps and editor shortcuts. Use')} <code>Space</code>{' '}
                      {t('for the space bar.')}
                    </p>
                  </div>
                  <div className="settings-form">
                    <input
                      className="text-input mono"
                      aria-label={t('Leader key')}
                      value={draft.vimLeader}
                      maxLength={8}
                      spellCheck={false}
                      onChange={(event) => {
                        const value = event.target.value
                        update((current) => ({
                          ...current,
                          vimLeader: value === ' ' ? 'Space' : value,
                        }))
                      }}
                      onBlur={(event) => {
                        const value = event.target.value.trim()
                        update((current) => ({ ...current, vimLeader: value || 'Space' }))
                      }}
                    />
                  </div>
                </div>
              </div>
            </section>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Clipboard')}</h2>
              <div className="setting-list">
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Delete to the black hole')}</div>
                  <p className="setting-help">{t('Unnamed deletes and changes are discarded, so they reach no register. An explicit + or * still copies. Named registers stay local.')}</p>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    aria-label={t('Delete to the black hole')}
                    checked={draft.vimDeleteToBlackhole}
                    onChange={(event) =>
                      update((current) => ({
                        ...current,
                        vimDeleteToBlackhole: event.target.checked,
                      }))
                    }
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Use the system clipboard')}</div>
                  <p className="setting-help">{t('Yanks replace the system clipboard. Deletes and visual overwrites replace it too unless the black hole is on. p pastes the clipboard. Named registers stay local; + and * always use the system clipboard.')}</p>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    aria-label={t('Use the system clipboard')}
                    checked={draft.vimUseSystemClipboard}
                    onChange={(event) =>
                      update((current) => ({
                        ...current,
                        vimUseSystemClipboard: event.target.checked,
                      }))
                    }
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-title">{t('Keep selection after a visual yank')}</div>
                  <p className="setting-help">{t('Leaves the text selected so it can be yanked again or extended.')}</p>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    aria-label={t('Keep selection after a visual yank')}
                    checked={draft.vimKeepSelection}
                    onChange={(event) =>
                      update((current) => ({ ...current, vimKeepSelection: event.target.checked }))
                    }
                  />
                  <span className="switch-track" />
                </label>
              </div>
              </div>
            </section>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Indentation')}</h2>

              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Tab size')}</div>
                    <p className="setting-help">{t('Width of a tab character.')}</p>
                  </div>
                  <label className="setting-number">
                    <input
                      type="number"
                      min={1}
                      max={8}
                      step={1}
                      aria-label={t('Tab size')}
                      value={tabInput}
                      onChange={(event) => {
                        const next = event.target.value
                        setTabInput(next)
                        const value = Number(next)
                        if (Number.isFinite(value) && value >= 1 && value <= 8) {
                          update((current) => ({ ...current, tabSize: Math.round(value) }))
                        }
                      }}
                      onBlur={() => {
                        const parsed = tabInput.trim() === '' ? Number.NaN : Number(tabInput)
                        const value = Number.isFinite(parsed)
                          ? Math.min(8, Math.max(1, Math.round(parsed)))
                          : (draftRef.current.tabSize ?? 2)
                        setTabInput(String(value))
                        update((current) => ({ ...current, tabSize: value }))
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                    />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Indent width')}</div>
                    <p className="setting-help">{t('Columns added by Tab and by automatic indentation.')}</p>
                  </div>
                  <label className="setting-number">
                    <input
                      type="number"
                      min={1}
                      max={8}
                      step={1}
                      aria-label={t('Indent width')}
                      value={indentInput}
                      onChange={(event) => {
                        const next = event.target.value
                        setIndentInput(next)
                        const value = Number(next)
                        if (Number.isFinite(value) && value >= 1 && value <= 8) {
                          update((current) => ({ ...current, indentWidth: Math.round(value) }))
                        }
                      }}
                      onBlur={() => {
                        const parsed = indentInput.trim() === '' ? Number.NaN : Number(indentInput)
                        const value = Number.isFinite(parsed)
                          ? Math.min(8, Math.max(1, Math.round(parsed)))
                          : (draftRef.current.indentWidth ?? 2)
                        setIndentInput(String(value))
                        update((current) => ({ ...current, indentWidth: value }))
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                    />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Insert spaces')}</div>
                    <p className="setting-help">{t('Use spaces for indentation instead of tab characters.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Insert spaces')}
                      checked={draft.insertSpaces}
                      onChange={(event) =>
                        update((current) => ({ ...current, insertSpaces: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
              </div>
            </section>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Search')}</h2>
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Ignore case')}</div>
                    <p className="setting-help">{t('In the reading view, find matches regardless of upper and lower case.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Ignore case')}
                      checked={draft.ignoreCase}
                      onChange={(event) =>
                        update((current) => ({ ...current, ignoreCase: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Smart case')}</div>
                    <p className="setting-help">{t('In the reading view, a query with an upper-case letter becomes case-sensitive.')}</p>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      aria-label={t('Smart case')}
                      checked={draft.smartCase}
                      onChange={(event) =>
                        update((current) => ({ ...current, smartCase: event.target.checked }))
                      }
                    />
                    <span className="switch-track" />
                  </label>
                </div>
              </div>
            </section>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Cursor')}</h2>
              <div className="setting-list">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-title">{t('Scroll offset')}</div>
                    <p className="setting-help">{t('Keep this many lines visible above and below the cursor. 0 turns it off.')}</p>
                  </div>
                  <label className="setting-number">
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={1}
                      aria-label={t('Scroll offset')}
                      value={scrollOffInput}
                      onChange={(event) => {
                        const next = event.target.value
                        setScrollOffInput(next)
                        const value = Number(next)
                        if (Number.isFinite(value) && value >= 0 && value <= 50) {
                          update((current) => ({ ...current, scrollOff: Math.round(value) }))
                        }
                      }}
                      onBlur={() => {
                        const parsed = scrollOffInput.trim() === '' ? Number.NaN : Number(scrollOffInput)
                        const value = Number.isFinite(parsed)
                          ? Math.min(50, Math.max(0, Math.round(parsed)))
                          : (draftRef.current.scrollOff ?? 10)
                        setScrollOffInput(String(value))
                        update((current) => ({ ...current, scrollOff: value }))
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                    />
                  </label>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Remaps')}</h2>
              <p className="setting-help">
                {t('Non-recursive key remaps. Use')} <code>&lt;leader&gt;</code>{' '}
                {t('for the leader key. A row without both keys is ignored by the editor.')}
              </p>
              <p className="setting-help">
                {t('A register prefix on the right side wins: "+dd and "*dd copy, "_dd deletes without copying. A remap does not select the system clipboard by itself.')}
              </p>
              <div className="remap-list">
                {draft.vimRemaps.length === 0 && <p className="settings-note">{t('No remaps yet.')}</p>}
                {draft.vimRemaps.map((remap, index) => (
                  <div key={index}>
                    <div className="remap-row">
                      <select
                        className="text-input remap-mode"
                        aria-label={t('Remap {index} mode', { index: index + 1 })}
                        value={remap.mode}
                        onChange={(event) =>
                          patchRemap(index, { mode: event.target.value as VimRemap['mode'] })
                        }
                      >
                        {REMAP_MODES.map((mode) => (
                          <option key={mode.key} value={mode.key}>
                            {t(mode.label)}
                          </option>
                        ))}
                      </select>
                      <input
                        className="text-input mono remap-key"
                        aria-label={t('Remap {index} keys', { index: index + 1 })}
                        placeholder={t('<leader>d')}
                        value={remap.lhs}
                        spellCheck={false}
                        onChange={(event) => patchRemap(index, { lhs: event.target.value })}
                      />
                      <span className="remap-arrow">→</span>
                      <input
                        className="text-input mono remap-key"
                        aria-label={t('Remap {index} result', { index: index + 1 })}
                        placeholder={REMAP_PLACEHOLDER}
                        value={remap.rhs}
                        spellCheck={false}
                        onChange={(event) => patchRemap(index, { rhs: event.target.value })}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        title={t('Remove remap')}
                        aria-label={t('Remove remap {index}', { index: index + 1 })}
                        onClick={() => removeRemap(index)}
                      >
                        <span className="material-symbols-rounded">delete</span>
                      </button>
                    </div>
                    {hasRegisterPrefix(remap.lhs) && (
                      <p className="settings-note">
                        {t('A register prefix belongs on the right side: "+ and "* use the clipboard, "_ deletes without yanking.')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              <button type="button" className="btn" onClick={addRemap}>
                {t('Add remap')}
              </button>
            </section>
              </fieldset>
            </section>
          </>
        )}

        {tab === 'shortcuts' && (
          <>
            <div className="shortcut-toolbar">
              <p className="setting-help">
                {t('Click a key, then press the combination. Each command has a primary and a secondary key.')}{' '}
                <kbd>Backspace</kbd> {t('clears a key,')} <kbd>Esc</kbd> {t('cancels.')}
              </p>
              <button
                type="button"
                className="btn"
                disabled={customizedCount === 0}
                onClick={() => update((current) => ({ ...current, shortcuts: {} }))}
              >
                {t('Reset all')}
              </button>
            </div>
            {recordError && <div className="settings-error">{recordError}</div>}

            {SHORTCUT_SCOPES.map((scope) => (
              <section key={scope.key} className="settings-section">
                <h2 className="settings-section-title">{t(scope.label)}</h2>
                <div className="shortcut-list">
                  {SHORTCUT_COMMANDS.filter((command) => command.scope === scope.key).map((command) => {
                    const customized = isCustomized(draft.shortcuts, command.id)
                    const binding = effectiveBinding(draft.shortcuts, command.id)
                    const slots = bindingSlots(binding)
                    const conflict = conflicts.get(command.id) ?? []
                    const recordingThis = recording?.id === command.id
                    return (
                      <div key={command.id} className={`shortcut-row ${recordingThis ? 'recording' : ''}`}>
                        <div className="shortcut-copy">
                          <span className="shortcut-label">{t(command.label)}</span>
                          <span className="shortcut-hint">{t(command.hint)}</span>
                          {conflict.length > 0 && (
                            <span className="shortcut-warning">
                              Also used by{' '}
                              {conflict
                                .map((id) => t(SHORTCUT_BY_ID.get(id)?.label ?? id))
                                .join(', ')}
                            </span>
                          )}
                        </div>
                        {customized && (
                          <button
                            type="button"
                            className="icon-btn"
                            title={t('Reset to default')}
                            onClick={() => resetShortcut(command.id)}
                          >
                            <span className="material-symbols-rounded">restart_alt</span>
                          </button>
                        )}
                        <div className="shortcut-keys">
                          {slots.map((slotBinding, slot) => {
                            const recordingSlot = recordingThis && recording?.slot === slot
                            const label = recordingSlot
                              ? 'press keys'
                              : slotBinding
                                ? formatBinding(slotBinding)
                                : 'add a key'
                            return (
                              <button
                                key={slot}
                                type="button"
                                className={`key-button ${recordingSlot ? 'recording' : ''} ${slotBinding ? '' : 'empty'}`}
                                aria-label={`${t(command.label)} ${slot === 0 ? t('primary') : t('secondary')} ${t('key')}: ${label}`}
                                onClick={() => {
                                  setRecordError(null)
                                  setRecording({ id: command.id, slot })
                                }}
                                title={
                                  slot === 0
                                    ? t('Click, then press the new shortcut')
                                    : t('Click, then press a second shortcut')
                                }
                              >
                                {recordingSlot
                                  ? t('Press keys…')
                                  : slotBinding
                                    ? formatBinding(slotBinding)
                                    : slot === 0
                                      ? t('Unassigned')
                                      : '+ Key'}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </>
        )}

        {tab === 'about' && (
          <>
            <section className="settings-section">
              <h2 className="settings-section-title">{t('Details')}</h2>
              <dl className="settings-about">
                <dt>{t('Version')}</dt>
                <dd>{version || t('Unknown')}</dd>
                <dt>{t('Config file')}</dt>
                <dd>{settingsPath || '~/.config/mdlite/mdlite.json'}</dd>
                <dt>{t('Focused folder')}</dt>
                <dd>{focusedPath || t('None')}</dd>
                <dt>{t('Vim')}</dt>
                <dd>{draft.vimEnabled ? t('On · leader {leader}', { leader: draft.vimLeader }) : t('Off')}</dd>
              </dl>
              <p className="settings-note">
                {t('Roots, editor settings and shortcuts are stored in')}{' '}
                <code>{settingsPath || '~/.config/mdlite/mdlite.json'}</code>.{' '}
                {t('Your notes are never copied there. Set')} <code>MDLITE_CONFIG</code>{' '}
                {t('before launch to use another file.')}
              </p>
            </section>

            <section className="settings-section">
              <h2 className="settings-section-title">{t('Keys')}</h2>
              <p className="setting-help">
                <kbd>Enter</kbd>{' '}
                {t('opens the highlighted row, confirms a dialog, or opens the highlighted recent file.')}{' '}
                <kbd>Esc</kbd>{' '}
                {t('cancels a dialog, closes the finder, Settings or Trash. The arrow keys move through lists.')}
              </p>
              <p className="setting-help">
                {t('In the tree, Command/Ctrl with')} <kbd>N</kbd>, <kbd>P</kbd>, <kbd>A</kbd>,{' '}
                <kbd>←</kbd> {t('and')} <kbd>Space</kbd> {t('are also fixed.')}
              </p>
              <p className="setting-help">
                <kbd>Ctrl</kbd>+<kbd>U</kbd>{' '}
                {t('clears a focused text field outside the editor. All other shortcuts, including recent files and close page, can be changed in Settings → Shortcuts.')}
              </p>
              <button type="button" className="btn" onClick={() => setTab('shortcuts')}>
                {t('Open Shortcuts')}
              </button>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
