/**
 * The token sheet on a short screen: less room above and below its parts. On the other screens nothing changes.
 */
const load = (height: number) => {
    let loaded: any;
    jest.isolateModules(() => {
        jest.doMock('@services/StyleService', () => ({
            __esModule: true,
            default: { create: (styles: any) => styles, select: (options: any) => options.light },
        }));
        jest.doMock('@theme', () => ({
            AppSizes: { screen: { height, width: 360 }, paddingSml: 20, scale: (size: number) => size },
            AppFonts: new Proxy({}, { get: () => ({ size: 14, family: 'font', familyBold: 'font' }) }),
        }));
        loaded = require('../styles');
    });
    return loaded;
};

// the room that a part takes above and below itself
const VERTICAL = ['paddingTop', 'paddingBottom', 'paddingVertical', 'marginTop', 'marginBottom'];
const PARTS = [
    'headerContainer', 'contentContainer', 'amountBox', 'amountBoxWithSend', 'embeddedSendButtonContainer',
    'tokenBand', 'issuerRow', 'transferFeePill', 'depositButton', 'removeButtonContainer',
];
const roomOf = (styles: any) => PARTS.reduce((total, part) => (
    total + VERTICAL.reduce((sum, key) => sum + (styles[part][key] ?? 0), 0)
), 0);

it('a normal screen keeps the room that it had', () => {
    for (const height of [760, 844, 932]) {
        const sheet = load(height);
        expect(sheet.COMPACT).toBe(false);
        expect(sheet.BUTTONS_SPACER).toBe(15);
        expect(sheet.WHITE_BUTTONS_SPACER).toBe(10);
        expect(sheet.default.headerContainer.paddingVertical).toBe(20);
        expect(sheet.default.contentContainer.paddingVertical).toBe(20);
        expect(sheet.default.depositButton.marginTop).toBe(10);
        expect(sheet.default.removeButtonContainer.paddingTop).toBe(15);
        expect(roomOf(sheet.default)).toBe(roomOf(load(844).default));
    }
});

it('a short screen gets less room, in each part', () => {
    const normal = load(844);
    for (const height of [568, 640, 667, 759]) {
        const sheet = load(height);
        expect(sheet.COMPACT).toBe(true);
        expect(sheet.BUTTONS_SPACER).toBeLessThan(normal.BUTTONS_SPACER);
        // the dark and the white buttons: the same room as between two buttons of one group
        expect(sheet.WHITE_BUTTONS_SPACER).toBe(0);
        expect(sheet.default.depositButton.marginTop).toBe(-5);
        for (const part of PARTS) {
            for (const key of VERTICAL) {
                if (normal.default[part][key] !== undefined) {
                    expect(sheet.default[part][key]).toBeLessThan(normal.default[part][key]);
                }
            }
        }
        // only the room changes: the same parts, the same other values
        expect(Object.keys(sheet.default)).toEqual(Object.keys(normal.default));
        expect(sheet.default.tokenBand.backgroundColor).toBe(normal.default.tokenBand.backgroundColor);
    }
});
