import type { FileKind } from './fileType'

export interface MainBodyClassInput {
  showSettings: boolean
  showTrash: boolean
  showEditor: boolean
  kind: FileKind | null
  fullMainWidth: boolean
  findOpen: boolean
}

/**
 * The main body is the scrolling column under the header. The edit-page
 * surface (`editor-body`) belongs only to the editor itself; Settings and
 * Trash keep the plain background so it does not scroll with the content.
 */
export function mainBodyClassName(input: MainBodyClassInput): string {
  const page = input.showSettings || input.showTrash
  const mode = page ? 'view' : input.showEditor || input.kind === 'excalidraw' ? 'edit' : 'view'
  const classes = ['main-body', mode]
  if (input.showSettings) classes.push('settings-body')
  if (input.showEditor && !page) classes.push('editor-body')
  if (input.fullMainWidth) classes.push('full')
  if (input.findOpen) classes.push('find-open')
  return classes.join(' ')
}
