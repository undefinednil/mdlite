import { t } from './i18n'
import type { AbsPath, FileDoc, RelPath } from '../../shared/types'
import { normalizeApiError, type Api, type RootApi } from '../api'
import type { SaveChoice } from './dialogs'
import { fileType } from './fileType'
import { fileEol, normalizeEol, sameEolText, withEol } from './lineEndings'
import { absPath, baseName, contentHash, isSameOrInside, relPath, remapPath } from './paths'

export type SessionStatus = 'idle' | 'loading' | 'ready' | 'error'
export type SessionMode = 'view' | 'edit'

export interface SessionDocument {
  rootId: string
  path: RelPath
  content: string
  mtime: number
  size: number
  binary: boolean
}

export interface SessionConflict {
  mtime: number
  content: string
}

export interface SessionScratch {
  name: string
  /** Asset URL of a scratch PDF or image; a text scratch file carries its content instead. */
  url?: string
  /** Absolute path of the file a text scratch was opened from; save writes back to it. */
  filePath?: AbsPath
}

export interface SessionSnapshot {
  document: SessionDocument | null
  draft: string
  mode: SessionMode
  status: SessionStatus
  conflict: SessionConflict | null
  scratch: SessionScratch | null
  loadError: string | null
  dirty: boolean
  savedAt: number
  changeTick: number
}

export interface SessionLookup {
  (path: RelPath, rootId?: string): { mtime: number; size: number } | null
}

export interface SessionDialogs {
  askSave(message: string): Promise<SaveChoice>
  chooseSavePath(defaultName: string): Promise<string | null>
}

export interface SessionPorts {
  api: Api
  dialogs: SessionDialogs
  lookup: SessionLookup
}

export interface Session {
  getSnapshot(): SessionSnapshot
  subscribe(listener: () => void): () => void
  /** Resolves `false` when a newer open superseded this one before it applied. */
  open(path: RelPath, rootId?: string): Promise<boolean>
  openScratch(name: string, content: string, size: number, filePath?: AbsPath): Promise<void>
  openScratchAsset(name: string, url: string): Promise<void>
  close(): Promise<void>
  save(force?: boolean): Promise<boolean>
  discard(): Promise<void>
  settle(): Promise<boolean>
  reload(): Promise<void>
  overwrite(): Promise<boolean>
  setDraft(next: string): void
  setMode(mode: SessionMode): void
  rename(from: RelPath, to: RelPath, rootId?: string): Promise<void>
  remove(path: RelPath, rootId?: string): Promise<void>
  reset(): Promise<void>
  reconcileDisk(paths: RelPath[]): Promise<void>
  restore(snapshot: SessionSnapshot): void
}

export function createSession({ api, dialogs, lookup }: SessionPorts): Session {
  let document: SessionDocument | null = null
  let rootApi: RootApi | null = null
  let draft = ''
  let mode: SessionMode = 'view'
  let status: SessionStatus = 'idle'
  let conflict: SessionConflict | null = null
  let scratch: SessionScratch | null = null
  let loadError: string | null = null
  let savedAt = 0
  let changeTick = 0
  let generation = 0
  let saving: Promise<boolean> | null = null
  const listeners = new Set<() => void>()

  let textCache: { source: SessionDocument; text: string } | null = null

  /** The document text in the editor's LF form, normalized once per document. */
  const documentText = (doc: SessionDocument): string => {
    if (textCache?.source !== doc) textCache = { source: doc, text: normalizeEol(doc.content) }
    return textCache.text
  }

  const dirtyNow = (): boolean =>
    document !== null && fileType(document.path).editable && draft !== documentText(document)

  const snapshotNow = (): SessionSnapshot => ({
    document,
    draft,
    mode,
    status,
    conflict,
    scratch,
    loadError,
    dirty: dirtyNow(),
    savedAt,
    changeTick,
  })

  let snapshot = snapshotNow()

  const publish = (): void => {
    snapshot = snapshotNow()
    for (const listener of [...listeners]) listener()
  }

  const open = async (path: RelPath, rootId = ''): Promise<boolean> => {
    const request = ++generation
    scratch = null
    conflict = null
    loadError = null
    mode = 'view'
    rootApi = api.forRoot(rootId)

    if (fileType(path).kind === 'pdf') {
      const meta = lookup(path, rootId)
      document = {
        rootId,
        path,
        content: '',
        mtime: meta?.mtime ?? 0,
        size: meta?.size ?? 0,
        binary: true,
      }
      draft = ''
      status = 'ready'
      publish()
      return true
    }

    if (fileType(path).media) {
      const meta = lookup(path, rootId)
      document = {
        rootId,
        path,
        content: '',
        mtime: meta?.mtime ?? 0,
        size: meta?.size ?? 0,
        binary: false,
      }
      draft = ''
      status = 'ready'
      publish()
      return true
    }

    document = null
    draft = ''
    status = 'loading'
    publish()

    try {
      const fresh = await rootApi.read(path)
      if (request !== generation) return false
      document = {
        rootId,
        path: fresh.path,
        content: fresh.content,
        mtime: fresh.mtime,
        size: fresh.size,
        binary: false,
      }
      draft = normalizeEol(fresh.content)
      status = 'ready'
      changeTick += 1
      publish()
      return true
    } catch (error) {
      if (request !== generation) return false
      const apiError = normalizeApiError(error)
      if (apiError.kind === 'binary') {
        const meta = lookup(path, rootId)
        document = {
          rootId,
          path,
          content: '',
          mtime: meta?.mtime ?? 0,
          size: meta?.size ?? 0,
          binary: true,
        }
        draft = ''
        status = 'ready'
        changeTick += 1
        publish()
        return true
      }
      document = null
      draft = ''
      status = 'error'
      loadError = apiError.message
      publish()
      return true
    }
  }

  const openScratch = async (
    name: string,
    content: string,
    size: number,
    filePath?: AbsPath,
  ): Promise<void> => {
    generation += 1
    scratch = filePath ? { name, filePath } : { name }
    rootApi = null
    document = { rootId: '', path: relPath(name), content, mtime: 0, size, binary: false }
    draft = normalizeEol(content)
    mode = 'view'
    status = 'ready'
    conflict = null
    loadError = null
    changeTick += 1
    publish()
  }

  /** Opens a PDF or image outside every root; the viewer reads the file through `url`. */
  const openScratchAsset = async (name: string, url: string): Promise<void> => {
    generation += 1
    scratch = { name, url }
    rootApi = null
    document = {
      rootId: '',
      path: relPath(name),
      content: '',
      mtime: 0,
      size: 0,
      binary: fileType(name).kind === 'pdf',
    }
    draft = ''
    mode = 'view'
    status = 'ready'
    conflict = null
    loadError = null
    changeTick += 1
    publish()
  }

  const clear = (): void => {
    generation += 1
    document = null
    rootApi = null
    draft = ''
    mode = 'view'
    status = 'idle'
    conflict = null
    scratch = null
    loadError = null
  }

  const close = async (): Promise<void> => {
    clear()
    publish()
  }

  const discard = async (): Promise<void> => {
    if (!document) return
    draft = documentText(document)
    conflict = null
    changeTick += 1
    publish()
  }

  const performSave = async (force: boolean): Promise<boolean> => {
    const scratchFile = scratch
    if (scratchFile) {
      const scratchDoc = document
      if (!scratchDoc || !fileType(scratchDoc.path).editable) return true
      const content = withEol(draft, fileEol(scratchDoc.content))
      const target = scratchFile.filePath ?? (await dialogs.chooseSavePath(scratchFile.name))
      if (!target) return false
      await api.saveText(absPath(target), content)
      if (scratch !== scratchFile) return true
      if (document) document = { ...document, content }
      savedAt = Date.now()
      publish()
      return true
    }

    const current = document
    if (!current) return true
    if (!force && !dirtyNow()) return true

    const savedPath = current.path
    const content = withEol(draft, fileEol(current.content))
    try {
      const result = await rootApi!.save(
        savedPath,
        content,
        current.mtime,
        current.size,
        contentHash(current.content),
        force,
      )
      if (!document || document.path !== savedPath) return true
      document = {
        rootId: current.rootId,
        path: result.path,
        content,
        mtime: result.mtime,
        size: result.size,
        binary: false,
      }
      conflict = null
      status = 'ready'
      savedAt = Date.now()
      publish()
      return true
    } catch (error) {
      if (!document || document.path !== savedPath) return true
      const apiError = normalizeApiError(error)
      if (apiError.kind === 'conflict' && typeof apiError.mtime === 'number') {
        conflict = { mtime: apiError.mtime, content: apiError.content ?? '' }
        publish()
        return false
      }
      throw apiError
    }
  }

  const save = async (force = false): Promise<boolean> => {
    if (saving) await saving.catch(() => undefined)
    const task = performSave(force)
    const tracked = task.finally(() => {
      if (saving === tracked) saving = null
    })
    saving = tracked
    return tracked
  }

  const settle = async (): Promise<boolean> => {
    if (saving) await saving.catch(() => undefined)
    const current = document
    if (!current || !dirtyNow()) return true
    const choice = await dialogs.askSave(t('Save changes to {name}?', { name: baseName(current.path) }))
    if (choice === 'cancel') return false
    if (choice === 'discard') {
      await discard()
      return true
    }
    try {
      return await save()
    } catch {
      return false
    }
  }

  const reload = async (): Promise<void> => {
    const current = document
    if (!current || scratch) return
    const request = ++generation
    const fresh = await rootApi!.read(current.path)
    if (request !== generation) return
    if (!document || document.path !== current.path) return
    document = {
      rootId: current.rootId,
      path: fresh.path,
      content: fresh.content,
      mtime: fresh.mtime,
      size: fresh.size,
      binary: false,
    }
    draft = normalizeEol(fresh.content)
    conflict = null
    loadError = null
    status = 'ready'
    changeTick += 1
    publish()
  }

  const setDraft = (next: string): void => {
    draft = next
    publish()
  }

  const overwrite = (): Promise<boolean> => save(true)

  const setMode = (next: SessionMode): void => {
    mode = next
    publish()
  }

  const rename = async (from: RelPath, to: RelPath, rootId?: string): Promise<void> => {
    if (!document || !from || from === to || !isSameOrInside(document.path, from)) return
    if (rootId !== undefined && document.rootId !== rootId) return
    document = { ...document, path: remapPath(document.path, from, to) }
    publish()
  }

  const remove = async (path: RelPath, rootId?: string): Promise<void> => {
    if (!document || scratch || !isSameOrInside(document.path, path)) return
    if (rootId !== undefined && document.rootId !== rootId) return
    clear()
    publish()
  }

  const reset = async (): Promise<void> => {
    clear()
    publish()
  }

  /** Put a previously captured tab back into the session without reading disk. */
  const restore = (next: SessionSnapshot): void => {
    generation += 1
    document = next.document
    draft = next.draft
    mode = next.mode
    status = next.status
    conflict = next.conflict
    scratch = next.scratch
    loadError = next.loadError
    savedAt = next.savedAt
    changeTick = next.changeTick
    rootApi = document && !scratch ? api.forRoot(document.rootId) : null
    publish()
  }

  const adopt = (next: FileDoc, replaceDraft: boolean): void => {
    if (!document || document.path !== next.path) return
    document = {
      rootId: document.rootId,
      path: next.path,
      content: next.content,
      mtime: next.mtime,
      size: next.size,
      binary: false,
    }
    if (replaceDraft) draft = normalizeEol(next.content)
    conflict = null
    loadError = null
    status = 'ready'
    changeTick += 1
    publish()
  }

  const showConflict = (next: SessionConflict): void => {
    if (!document) return
    conflict = next
    publish()
  }

  const reconcileDisk = async (paths: RelPath[]): Promise<void> => {
    const current = document
    if (!current || scratch || current.binary) return
    if (fileType(current.path).media) return
    if (!paths.includes(current.path)) return

    const request = ++generation
    try {
      const fresh = await rootApi!.read(current.path)
      if (request !== generation) return
      if (!document || document.path !== current.path) return
      if (fresh.mtime === document.mtime && fresh.content === document.content) return
      if (sameEolText(fresh.content, draft)) {
        adopt(fresh, false)
        return
      }
      if (sameEolText(document.content, draft)) {
        adopt(fresh, true)
        return
      }
      showConflict({ mtime: fresh.mtime, content: fresh.content })
    } catch {
      return
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    open,
    openScratch,
    openScratchAsset,
    close,
    save,
    discard,
    settle,
    reload,
    overwrite,
    setDraft,
    setMode,
    rename,
    remove,
    reset,
    reconcileDisk,
    restore,
  }
}
