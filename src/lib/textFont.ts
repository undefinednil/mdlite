export const MIN_TEXT_SIZE = 8
export const MAX_TEXT_SIZE = 48

/** A CSS family value for a system font name, quoted and escaped. */
export function fontFamilyValue(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return ''
  return `"${trimmed.replace(/(["\\])/g, '\\$1')}"`
}

/** 0 means "keep each view's built-in size". */
export function clampTextSize(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, Math.round(value)))
}
