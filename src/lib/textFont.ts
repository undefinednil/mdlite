import type { FontInfo } from '../../shared/types'

export const MIN_TEXT_SIZE = 8
export const MAX_TEXT_SIZE = 48

/** The interface text size the stylesheet is built around. */
export const UI_BASE_TEXT_SIZE = 14
export const MIN_UI_TEXT_SIZE = 11
export const MAX_UI_TEXT_SIZE = 18

/** A CSS family value for a system font name, quoted and escaped. */
export function fontFamilyValue(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return ''
  return `"${trimmed.replace(/(["\\])/g, '\\$1')}"`
}

/** The family names of the installed monospace faces, in list order. */
export function monospaceFontNames(fonts: readonly FontInfo[]): string[] {
  return fonts.filter((font) => font.monospaced).map((font) => font.family)
}

/** 0 means "keep each view's built-in size". */
export function clampTextSize(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, Math.round(value)))
}

/** 0 means "keep the built-in 14px interface text". */
export function clampUiTextSize(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(MAX_UI_TEXT_SIZE, Math.max(MIN_UI_TEXT_SIZE, Math.round(value)))
}

/**
 * The CSS variables the app chrome reads. The scale multiplies every interface
 * text size in the stylesheet, so the panels keep their proportions.
 */
export function uiTextVars(fontFamily: string, fontSize: number): Record<string, string> {
  const size = clampUiTextSize(fontSize)
  return {
    '--ui-font': fontFamilyValue(fontFamily),
    '--ui-scale': size ? String(size / UI_BASE_TEXT_SIZE) : '',
  }
}
