export type PrintPageSize = 'A4' | 'Letter' | 'Legal'
export type PrintOrientation = 'portrait' | 'landscape'

export const PRINT_PAGE_SIZES: PrintPageSize[] = ['A4', 'Letter', 'Legal']

/** The @page rule for the chosen paper; the system dialog can still override it. */
export function printPageCss(size: PrintPageSize, orientation: PrintOrientation): string {
  return `@media print { @page { size: ${size} ${orientation}; margin: 16mm; } }`
}

/** Only Markdown notes are exported; the tree menu uses this before it shows the item. */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(path)
}
