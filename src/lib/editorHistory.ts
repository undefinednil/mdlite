import { Compartment, EditorSelection, EditorState, type Extension } from '@codemirror/state'
import { history, historyField } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { contentHash } from './paths'

/** Remember at most this many files. */
export const HISTORY_LIMIT = 40
/** Remember at most this many characters of serialized history. */
export const HISTORY_SIZE_LIMIT = 8_000_000

const historyFields = { history: historyField }

export interface SavedEditorHistory {
  hash: string
  /** The `EditorSelection.toJSON()` value. */
  selection: unknown
  history: unknown
  /** Serialized size, used to bound how much history the store keeps. */
  size: number
}

export type EditorHistoryMap = Map<string, SavedEditorHistory>

/** A removable history extension. Removing and re-adding it drops the stack. */
export function createHistoryCompartment(): Compartment {
  return new Compartment()
}

export function editorHistoryExtension(): Extension {
  return history()
}

/** Drop the least recently used entries until both the count and the size fit. */
export function pruneHistories(
  histories: EditorHistoryMap,
  limit = HISTORY_LIMIT,
  sizeLimit = HISTORY_SIZE_LIMIT,
): void {
  let total = 0
  for (const entry of histories.values()) total += entry.size
  for (const [key, entry] of histories) {
    // The newest entry is always kept, even when one history is over budget.
    if (histories.size <= 1) break
    if (histories.size <= limit && total <= sizeLimit) break
    histories.delete(key)
    total -= entry.size
  }
}

/**
 * Store one file's history before switching away. The document text is kept as
 * a hash, because the history is only valid while the text still matches.
 */
export function saveEditorHistory(
  histories: EditorHistoryMap,
  key: string,
  view: EditorView,
): void {
  const json = view.state.toJSON(historyFields)
  const serialized = JSON.stringify(json.history) ?? ''
  histories.delete(key)
  histories.set(key, {
    hash: contentHash(view.state.doc.toString()),
    selection: json.selection,
    history: json.history,
    size: serialized.length,
  })
  pruneHistories(histories)
}

/**
 * Put the saved state for a file back into the view. A file whose text changed
 * while it was away starts with a fresh history instead of an unmappable one.
 */
export function restoreEditorHistory(
  histories: EditorHistoryMap,
  key: string,
  value: string,
  extensions: readonly Extension[],
  view: EditorView,
): void {
  const saved = histories.get(key)
  if (saved && saved.hash === contentHash(value)) {
    try {
      view.setState(
        EditorState.fromJSON(
          { doc: value, selection: saved.selection, history: saved.history },
          { extensions },
          historyFields,
        ),
      )
      return
    } catch {
      // A history that no longer fits the text starts fresh instead of failing.
    }
  }
  histories.delete(key)
  view.setState(
    EditorState.create({
      doc: value,
      selection: EditorSelection.cursor(0),
      extensions,
    }),
  )
}

/**
 * Clear CodeMirror's undo stack without rebuilding the editor view, so an
 * external reload cannot undo back into an older version of the document.
 */
export function clearEditorHistory(view: EditorView, compartment: Compartment): void {
  view.dispatch({ effects: compartment.reconfigure([]) })
  view.dispatch({ effects: compartment.reconfigure(editorHistoryExtension()) })
}
