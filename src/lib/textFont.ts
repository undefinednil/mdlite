import type { FontInfo } from '../../shared/types'

export const MIN_TEXT_SIZE = 8
export const MAX_TEXT_SIZE = 48

/** The interface text size the stylesheet is built around. */
export const UI_BASE_TEXT_SIZE = 14
export const MIN_UI_TEXT_SIZE = 11
export const MAX_UI_TEXT_SIZE = 18

/** How many families one ordered font list keeps. Matches the Rust cap. */
export const MAX_FONT_FAMILIES = 8

/** The built-in proportional stack for the reading view and the interface. */
export const TEXT_FONT_STACK =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"

/** The built-in monospace stack for the editor and code, matching `--mono`. */
export const MONO_FONT_STACK =
  "'SFMono-Regular', 'JetBrains Mono', Menlo, Consolas, monospace"

/** The reading view's built-in text size, in px. */
export const DEFAULT_VIEW_TEXT_SIZE = 15.5

/**
 * A CSS family value for a system font name, quoted and escaped. A name that
 * carries `<` or a control character cannot sit in the HTML preview's style
 * element, so the picker drops it.
 */
export function fontFamilyValue(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || /[<\u0000-\u001f]/.test(trimmed)) return ''
  return `"${trimmed.replace(/(["\\])/g, '\\$1')}"`
}

/**
 * A CSS font-family list from the ordered names, with the built-in stack in
 * the place of the first row while it shows Default and last otherwise.
 * An empty list returns '' so the stylesheet default applies.
 */
export function fontFamilyListValue(names: readonly string[], fallback: string): string {
  if (names.length === 0) return ''
  const parts: string[] = []
  names.forEach((name, index) => {
    const quoted = fontFamilyValue(name)
    if (quoted) {
      if (!parts.includes(quoted)) parts.push(quoted)
    } else if (index === 0) {
      parts.push(fallback)
    }
  })
  if (parts.length === 0) parts.push(fallback)
  if (!parts.includes(fallback)) parts.push(fallback)
  return parts.join(', ')
}

/** Moves one list entry to another position and keeps the order stable. */
export function moveFont(names: readonly string[], index: number, target: number): string[] {
  const next = [...names]
  if (
    index === target ||
    index < 0 ||
    index >= next.length ||
    target < 0 ||
    target >= next.length
  ) {
    return next
  }
  const [name] = next.splice(index, 1)
  next.splice(target, 0, name ?? '')
  return next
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
export function uiTextVars(
  fontFamilies: readonly string[],
  fontSize: number,
): Record<string, string> {
  const size = clampUiTextSize(fontSize)
  return {
    '--ui-font': fontFamilyListValue(fontFamilies, TEXT_FONT_STACK),
    '--ui-scale': size ? String(size / UI_BASE_TEXT_SIZE) : '',
  }
}
