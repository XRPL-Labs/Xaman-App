/**
 * The view of the NFTs on Home: a list (the default) or a grid of tiles (issue 829).
 *
 * The choice lives as long as the running app: in a value of this module, not in the datastore and not in
 * a preference. A switch to the tokens and back, another screen, another account, the app in the background
 * and back: the last choice stays. An app that was ended starts with the list again.
 */
export type NFTViewMode = 'list' | 'grid';

let viewMode: NFTViewMode = 'list';

const getNFTViewMode = (): NFTViewMode => viewMode;

const setNFTViewMode = (mode: NFTViewMode) => {
    viewMode = mode === 'grid' ? 'grid' : 'list';
};

/* The grid ==================================================================== */
// The width of the layout of an iPhone 14 Pro: the first width with three tiles in a row.
const THREE_COLUMNS_FROM_WIDTH = 393;

const GRID_GAP = 10;

/**
 * The tiles in a row: 2 on a small phone, 3 from the width of an iPhone 14 Pro (393). `layoutWidth` is the
 * width of the layout of the app (the phone layout on an iPad, a fold or a Duo), not that of the screen.
 */
const nftGridColumns = (layoutWidth: number): 2 | 3 => (layoutWidth >= THREE_COLUMNS_FROM_WIDTH ? 3 : 2);

/**
 * The side of a tile for a list of `listWidth` with `padding` on each side: all tiles are equal and square,
 * with the same gap between them. A whole number, so a row never is wider than the list.
 */
const nftGridTileSize = (listWidth: number, columns: number, padding: number, gap = GRID_GAP): number => {
    const room = listWidth - padding * 2 - gap * (columns - 1);
    return Math.max(0, Math.floor(room / columns));
};

/** The toggle shows only with NFTs: without one there is nothing to show in another way. */
const showNFTViewToggle = (count: number): boolean => count > 0;

export {
    THREE_COLUMNS_FROM_WIDTH,
    GRID_GAP,
    getNFTViewMode,
    setNFTViewMode,
    nftGridColumns,
    nftGridTileSize,
    showNFTViewToggle,
};
