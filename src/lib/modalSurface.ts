export type TransientSurface = 'palette' | 'cycle' | 'dialog'

export interface SurfaceVisibility {
  palette: boolean
  cycle: boolean
}

/**
 * The visibility of the app's transient surfaces after `opened` opens.
 * Opening one closes every other, so two dialogs are never shown together
 * and the newest one wins.
 */
export function openedSurface(opened: TransientSurface): SurfaceVisibility {
  return {
    palette: opened === 'palette',
    cycle: opened === 'cycle',
  }
}
