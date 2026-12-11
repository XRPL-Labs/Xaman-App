/**
 * The list / grid choice of the NFTs on Home (issue 829), and the rules of the grid.
 */
describe('the view of the NFTs', () => {
    beforeEach(() => {
        jest.resetModules();
    });

    it('is the list when the app starts', () => {
        const { getNFTViewMode } = require('../viewMode');
        expect(getNFTViewMode()).toBe('list');
    });

    it('keeps the choice as long as the app runs', () => {
        const first = require('../viewMode');
        first.setNFTViewMode('grid');
        expect(first.getNFTViewMode()).toBe('grid');
        // every user of the module in the running app sees the same value
        expect(require('../viewMode').getNFTViewMode()).toBe('grid');
        first.setNFTViewMode('list');
        expect(first.getNFTViewMode()).toBe('list');
    });

    it('is the list again in an app that was started again', () => {
        require('../viewMode').setNFTViewMode('grid');
        // a new start of the app loads the module again
        jest.resetModules();
        expect(require('../viewMode').getNFTViewMode()).toBe('list');
    });

    it('takes only the two views', () => {
        const { getNFTViewMode, setNFTViewMode } = require('../viewMode');
        setNFTViewMode('grid');
        setNFTViewMode('tiles' as any);
        expect(getNFTViewMode()).toBe('list');
    });

    it('does not use the datastore or a preference', () => {
        const fs = require('fs');
        const source = fs.readFileSync(require.resolve('../viewMode'), 'utf8');
        expect(source).not.toMatch(/import |require\(/);
    });
});

describe('the grid', () => {
    const { nftGridColumns, nftGridTileSize, showNFTViewToggle, GRID_GAP } = require('../viewMode');

    it.each([
        [320, 2],
        [360, 2],
        [375, 2],
        [392, 2],
        [393, 3],
        [412, 3],
        [430, 3],
        // the layout of the app on an iPad, an open fold or a Duo is that of a phone: 375 to 430 wide
        [382, 2],
    ])('a layout of %i wide has %i tiles in a row', (width, columns) => {
        expect(nftGridColumns(width)).toBe(columns);
    });

    it('a large layout box has three tiles in a row, not more', () => {
        expect(nftGridColumns(744)).toBe(3);
        expect(nftGridColumns(1024)).toBe(3);
    });

    it.each([320, 360, 375, 392, 393, 412, 430])('at %i wide the tiles are equal and fill the row', (width) => {
        const padding = 20;
        const columns = nftGridColumns(width);
        const size = nftGridTileSize(width, columns, padding);
        const used = size * columns + GRID_GAP * (columns - 1) + padding * 2;

        expect(Number.isInteger(size)).toBe(true);
        expect(size).toBeGreaterThan(90);
        // the row fits, and less than one point per tile is left over
        expect(used).toBeLessThanOrEqual(width);
        expect(width - used).toBeLessThan(columns);
    });

    it('a tile never has a size below zero', () => {
        expect(nftGridTileSize(10, 3, 20)).toBe(0);
    });

    it('the list / grid buttons show only with NFTs', () => {
        expect(showNFTViewToggle(0)).toBe(false);
        expect(showNFTViewToggle(1)).toBe(true);
        expect(showNFTViewToggle(250)).toBe(true);
    });
});
