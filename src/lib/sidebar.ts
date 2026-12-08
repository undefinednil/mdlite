export const SIDEBAR_DEFAULT = 296
export const SIDEBAR_MIN = 230
export const SIDEBAR_MAX = 600

/** Drag widths stay in the usable range; 0 is only set through the setting. */
export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(value)))
}

/** 0 hides the sidebar; a missing value uses the default width. */
export function resolveSidebarWidth(value: number | undefined): number {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT
  if ((value as number) <= 0) return 0
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(value as number)))
}

/**
 * The width the app renders. The visibility switch is explicit, and a 0 width
 * still hides the sidebar so an old config that used 0 keeps working.
 */
export function visibleSidebarWidth(settings: {
  sidebarVisible?: boolean
  sidebarWidth?: number
}): number {
  if (settings.sidebarVisible === false) return 0
  return resolveSidebarWidth(settings.sidebarWidth)
}

/**
 * Flip the sidebar without touching its width. Turning it back on after a 0
 * width restores the default so the shortcut always shows a usable sidebar.
 */
export function toggleSidebar(settings: {
  sidebarVisible?: boolean
  sidebarWidth?: number
}): { sidebarVisible: boolean; sidebarWidth: number } {
  const visible = settings.sidebarVisible !== false
  const width = settings.sidebarWidth ?? SIDEBAR_DEFAULT
  if (visible) return { sidebarVisible: false, sidebarWidth: width }
  return { sidebarVisible: true, sidebarWidth: width > 0 ? width : SIDEBAR_DEFAULT }
}
