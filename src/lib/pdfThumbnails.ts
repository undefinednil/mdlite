/** Width of one thumbnail frame in the PDF sidebar, in CSS px. */
export const PDF_THUMB_WIDTH = 112
/** Space above the first thumbnail and below the last, in CSS px. */
export const PDF_THUMB_LIST_PADDING = 16
/** Caption, spacing and button padding that sit below one frame, in CSS px. */
export const PDF_THUMB_ROW_EXTRA = 40
/** Rows kept rendered above and below the visible part of the sidebar. */
export const PDF_THUMB_OVERSCAN = 2

/** First page index in the window and the first index after it. */
export interface PdfThumbWindow {
  start: number
  end: number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

/** Height of a uniform thumbnail frame for a page of this aspect ratio. */
export function pdfThumbFrameHeight(pageWidth: number, pageHeight: number): number {
  if (!(pageWidth > 0) || !(pageHeight > 0)) return Math.round(PDF_THUMB_WIDTH * 1.4)
  return Math.max(1, Math.round((PDF_THUMB_WIDTH * pageHeight) / pageWidth))
}

/** Height of one sidebar row, including its caption and spacing. */
export function pdfThumbRowHeight(frameHeight: number): number {
  if (!(frameHeight > 0) || !Number.isFinite(frameHeight)) {
    return PDF_THUMB_WIDTH + PDF_THUMB_ROW_EXTRA
  }
  return Math.round(frameHeight) + PDF_THUMB_ROW_EXTRA
}

/**
 * The page indexes whose thumbnails should be drawn. Rows are uniform, so the
 * visible range is plain arithmetic; every row keeps its height even when its
 * canvas is skipped, which keeps the sidebar scrollable end to end.
 */
export function pdfThumbWindow(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  pageCount: number,
  overscan = PDF_THUMB_OVERSCAN,
): PdfThumbWindow {
  if (!(pageCount > 0) || !(rowHeight > 0) || !Number.isFinite(rowHeight)) {
    return { start: 0, end: 0 }
  }
  const top = Math.max(0, (Number.isFinite(scrollTop) ? scrollTop : 0) - PDF_THUMB_LIST_PADDING)
  const height = Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0)
  const margin = Math.max(0, Math.round(overscan))
  const first = Math.floor(top / rowHeight) - margin
  const last = Math.ceil((top + height) / rowHeight) + margin
  return { start: clamp(first, 0, pageCount), end: clamp(last, 0, pageCount) }
}

/**
 * The sidebar scroll offset that brings one row fully into view, or null when it
 * is already visible and the sidebar should not move.
 */
export function pdfThumbRevealScroll(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  index: number,
): number | null {
  if (!(rowHeight > 0) || !Number.isFinite(rowHeight) || index < 0) return null
  const top = PDF_THUMB_LIST_PADDING + index * rowHeight
  const bottom = top + rowHeight
  const current = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0)
  const height = Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0)
  if (top < current) return Math.max(0, top - PDF_THUMB_LIST_PADDING)
  if (bottom > current + height) return Math.max(0, bottom - height)
  return null
}
