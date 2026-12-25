import { createContext } from 'react';

/** Whether an adaptive Android screen has free space beside its phone layout. */
export const AndroidWindowFreeAreaContext = createContext(false);

/** Visible Android window in the unscaled coordinates of its phone column. */
export type AndroidWindowSurround = {
    left: number;
    width: number;
    height: number;
    columnWidth: number;
    scale: number;
    /** Actual Android multi-window pane; dimensions are unscaled live DP. */
    fullPane?: boolean;
    /** Live top system inset, only used in an actual full pane. */
    topInset?: number;
};

export const AndroidWindowSurroundContext = createContext<AndroidWindowSurround | undefined>(undefined);

/**
 * The height of the navigation area at the end of the screen that the backdrop of this overlay goes on behind.
 * 0 for every screen and overlay that stays above that area.
 */
export const AndroidOverlayEndContext = createContext(0);
