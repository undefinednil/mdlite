export interface PdfSize {
  width: number
  height: number
}

/** Space kept above, below and beside a page in the main area. */
export const PDF_PAGE_MARGIN = 24
/** Space between two pages. */
export const PDF_PAGE_GAP = 16

/** CSS px per PDF point so the page fits the width available between the margins. */
export function fitPdfScale(
  containerWidth: number,
  pageWidth: number,
  margin = PDF_PAGE_MARGIN,
): number {
  const available = Math.max(0, containerWidth - margin * 2)
  if (!(available > 0) || !(pageWidth > 0)) return 1
  return available / pageWidth
}

/** Page size in CSS px at a scale. A page never collapses to zero. */
export function pdfDisplaySize(size: PdfSize, scale: number): PdfSize {
  const safe = Number.isFinite(scale) && scale > 0 ? scale : 1
  return {
    width: Math.max(1, size.width * safe),
    height: Math.max(1, size.height * safe),
  }
}
