export interface PdfSize {
  width: number
  height: number
}

/** Space kept above, below and beside a page in the main area. */
export const PDF_PAGE_MARGIN = 24
/** Space between two pages. */
export const PDF_PAGE_GAP = 16

/** Where the build copies pdf.js's runtime assets, relative to the app base. */
export const PDF_ASSET_PATH = 'pdfjs'

export interface PdfAssetUrls {
  cMapUrl: string
  standardFontDataUrl: string
  wasmUrl: string
  iccUrl: string
}

/**
 * The pdf.js asset directories, each ending in the slash its API requires.
 * pdf.js ships no default for `wasmUrl` or `iccUrl`: a JBIG2 or JPEG 2000 scan
 * decodes to nothing without them, and an ICC tagged CMYK image keeps no colours.
 */
export function pdfAssetUrls(base: string): PdfAssetUrls {
  const root = base.endsWith('/') ? base : `${base}/`
  const asset = (name: string) => `${root}${PDF_ASSET_PATH}/${name}/`
  return {
    cMapUrl: asset('cmaps'),
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
  }
}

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

/** The width one page may use: the whole container, or half of it in two-page view. */
export function pdfFitWidth(
  containerWidth: number,
  twoPage: boolean,
  gap = PDF_PAGE_GAP,
): number {
  if (!(containerWidth > 0)) return containerWidth
  return twoPage ? Math.max(0, (containerWidth - gap) / 2) : containerWidth
}

export interface PdfLayoutOptions {
  twoPage: boolean
  cover: boolean
  reverse: boolean
}

/** Page numbers grouped into the rows the viewer draws, in reading order. */
export function pdfRows(pageCount: number, options: PdfLayoutOptions): number[][] {
  const rows: number[][] = []
  let page = 1
  if (options.twoPage && options.cover && pageCount > 0) {
    rows.push([1])
    page = 2
  }
  while (page <= pageCount) {
    if (!options.twoPage) {
      rows.push([page])
      page += 1
      continue
    }
    const pair = [page, page + 1].filter((value) => value <= pageCount)
    rows.push(options.reverse ? pair.reverse() : pair)
    page += 2
  }
  return rows
}

/**
 * The largest scale where one page, or the two-page spread, fits inside the
 * pane. The height is the whole pane: Fit page fills it edge to edge.
 */
export function fitPageScale(
  containerWidth: number,
  containerHeight: number,
  pageWidth: number,
  pageHeight: number,
  twoPage: boolean,
  gap = PDF_PAGE_GAP,
): number {
  if (!(containerWidth > 0) || !(containerHeight > 0)) return 0
  if (!(pageWidth > 0) || !(pageHeight > 0)) return 0
  const widthForPage = twoPage ? Math.max(0, (containerWidth - gap) / 2) : containerWidth
  if (!(widthForPage > 0)) return 0
  return Math.min(widthForPage / pageWidth, containerHeight / pageHeight)
}

/** The row a page jump lands on, or null when there is nowhere to go. */
export function pdfRowStep(
  rows: number[][],
  activePage: number,
  direction: 1 | -1,
): number[] | null {
  if (!rows.length) return null
  const index = rows.findIndex((row) => row.includes(activePage))
  const target = Math.max(0, Math.min(rows.length - 1, (index < 0 ? 0 : index) + direction))
  return rows[target] ?? null
}

/** Page size in CSS px at a scale. A page never collapses to zero. */
export function pdfDisplaySize(size: PdfSize, scale: number): PdfSize {
  const safe = Number.isFinite(scale) && scale > 0 ? scale : 1
  return {
    width: Math.max(1, size.width * safe),
    height: Math.max(1, size.height * safe),
  }
}
