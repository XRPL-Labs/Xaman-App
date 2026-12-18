import { artworkPlace, lightChevron } from '../NightPrint';
import { accountPrint, luminance, printBackground, printPixelAt, themedPrint } from '../printPalette';
import samples from './fixtures/pointSamples.json';

const grid = (pixel: (x: number, y: number) => number) =>
    Array.from({ length: 1024 }, (_, i) => pixel(i % 32, i >>> 5));

// Different intrinsic padding, same optical size. The flask includes white paper and dark
// lettering around a small coherent patch of blue. The globe has a transparent surround.
const flask = grid((x, y) => {
    if (x < 11 || x > 23 || y < 1 || y > 29) return 0xffffffff;
    return y >= 17 && y <= 21 ? 0xff6465fe : 0xff282839;
});
const globe = grid((x, y) => Math.hypot(x - 15.5, y - 15.5) <= 12 ? 0xff325024 : 0);

it('derives colour from visible artwork when the surround is paper, transparent or very dark', () => {
    const teleport = grid((x, y) => (x > 9 && x < 22 && y > 9 && y < 22 ? 0xfffffd57 : 0xff02072b));
    const badge = grid((x, y) => (x === y ? 0xffffffff : 0xff0130d1));
    expect(accountPrint(flask)).toMatchObject({ paper: true, hashicon: false, dominant: [100, 101, 254] });
    expect(printBackground(accountPrint(flask))).toBe('rgb(209,210,255)');
    expect(printBackground(accountPrint(globe))).toBe('rgb(214,241,201)');
    expect(printBackground(accountPrint(teleport))).toBe('rgb(255,254,180)');
    expect(printBackground(accountPrint(badge))).toBe('rgb(201,213,251)');
    expect(accountPrint(badge)?.bounds).toBeUndefined();
    expect(accountPrint(teleport)?.bounds).toBeUndefined();
    expect(accountPrint(grid(() => 0))).toBeUndefined();
});

it('keeps dark logo ink visible in each dark theme without baking in a card colour', () => {
    for (const source of [accountPrint(globe)!, { ...accountPrint(flask)!, logo: 'transparent-png' }]) {
        const backgrounds = new Set<string>();
        for (const theme of ['dark', 'royal', 'moonlight'] as const) {
            const print = themedPrint(source, theme);
            backgrounds.add(printBackground(print));
            const place = { left: 0, top: 0, side: 32, fade: 0 };
            const paper = printPixelAt(print, 32, place, 0, 0);
            expect(paper).toEqual(print.background);
            const ink = printPixelAt(print, 32, place, 16, 12);
            expect((luminance(ink) + 0.05) / (luminance(paper) + 0.05)).toBeGreaterThan(3);
        }
        expect(backgrounds.size).toBe(3);
        expect(source.logoTint).toBeUndefined();
    }
});

it.each([288, 361, 410])('fits both logos clear of the amount and ring at width %i', width => {
    const height = (width + 32) * 80 / 350;
    for (const sample of [flask, globe]) {
        const print = accountPrint(sample)!;
        const { x, y, size } = print.bounds!;
        const place = artworkPlace(width, height, print, 'switcher');
        expect(place.fade).toBe(0);
        expect(place.side * size).toBeCloseTo(height * 0.55);
        expect(place.left + x * place.side).toBeCloseTo(width * 0.795);
        expect(place.top + (y + size / 2) * place.side).toBeLessThan(height * 0.62);
        expect(place.left + (x + size / 2) * place.side).toBeLessThan(width - 14 - 23 * height / 80);
        expect(artworkPlace(width, height, print, 'switcher')).toBe(place);
        expect(artworkPlace(width, height, print, 'picker').top).toBeGreaterThan(place.top);
        expect(artworkPlace(width + 10, height, print, 'switcher')).not.toBe(place);
    }
});

it('keeps compact photos clear of the chevron and uses white ink only on dark hash artwork', () => {
    const width = 353; const height = 56;
    const photo = accountPrint(grid(() => 0xff001122))!;
    const tile = artworkPlace(width, height, photo, 'home');
    expect(tile.left + tile.side).toBeLessThan(width - 35);
    expect(tile.top).toBeGreaterThan(0);
    expect(lightChevron({ width, height, print: photo, place: tile })).toBe(false);
    for (const color of [0xff010224, 0xff90f1f2]) {
        const print = accountPrint(samples.cyan.map(p => p ? color : p))!;
        const place = artworkPlace(width, height, print, 'home');
        expect(lightChevron({ width, height, print, place })).toBe(color === 0xff010224);
    }
});
