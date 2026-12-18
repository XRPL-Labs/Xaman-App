import { inflateSync } from 'zlib';

import type { PrintOnCard } from '../NightPrint';
import { balanceInk } from '../balanceInk';
import { accountPrint, luminance, printPixelAt } from '../printPalette';
import picture from '../shade.json';

const dark = 0xff030a28;
const bright = 0xfffffd57;
const amount = (width = 123) => ({ left: 347 - width, top: 58.6, width, height: 17.4 });
const card = (sample: number[], fade = 0): PrintOnCard => ({
    width: 361, height: 89.5, print: accountPrint(sample)!,
    place: { left: 201, top: -35.25, side: 160, fade },
});

// Decode the actual generated RGBA mask (a single unfiltered IDAT) so a change to the script is
// checked against the opacity computed on the phone.
const png = Buffer.from(picture.uri.split(',')[1], 'base64');
const w = png.readUInt32BE(16);
const h = png.readUInt32BE(20);
const pixels = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
const alpha = (x: number, y: number) => pixels[y * (w * 4 + 1) + 1 + x * 4 + 3] / 255;

it('bakes a navy oval with no line at its upper or left edge', () => {
    expect(png[25]).toBe(6);
    expect([...pixels.subarray(1, 4)]).toEqual([12, 19, 62]);
    expect(alpha(0, h - 1)).toBe(0);
    expect(alpha(w - 1, 0)).toBe(0);
    expect(alpha(w - 1, h - 1)).toBeGreaterThan(0.98);
    // Each axis alone has strong coverage here, but the diagonal is already feathered out.
    expect(alpha(w / 2, h - 1)).toBeGreaterThan(0.95);
    expect(alpha(w - 1, h / 2)).toBeGreaterThan(0.84);
    expect(alpha(w / 2, h / 2)).toBeLessThan(0.25);
});

it('uses one plain foreground on uniformly dark or light artwork, including transparent cells', () => {
    const night = card(new Array(1024).fill(dark));
    const day = card(new Array(1024).fill(bright));
    expect(balanceInk(night, amount())).toEqual({ light: true });
    expect(balanceInk(day, amount())).toEqual({ light: false });
    expect(balanceInk({ ...night, print: { ...night.print, sample: new Array(1024).fill(0) } }, amount()))
        .toEqual({ light: false });
    expect(balanceInk(night, amount(0))).toEqual({ light: false });
});

it('catches a dark sliver under the last digit and a light sliver under the asset symbol', () => {
    const sample = new Array(1024).fill(bright);
    sample[19 * 32 + 29] = dark; // last 1pt, 346–347
    expect(balanceInk(card(sample), amount()).shade).toBeDefined();
    const inverse = new Array(1024).fill(dark);
    inverse[19 * 32 + 4] = bright; // first 2pt, 224–226
    expect(balanceInk(card(inverse), amount()).shade).toBeDefined();
    expect(balanceInk(card(inverse), amount(80))).toEqual({ light: true });
});

it('adjusts the width and strength to the visible amount and its background', () => {
    const split = (color: number) => card(Array.from({ length: 1024 }, (_, i) => i % 32 >= 27 ? dark : color));
    const full = balanceInk(split(bright), amount()).shade!;
    expect(full.width).toBeCloseTo(300);
    expect(balanceInk(split(bright), amount(45)).shade!.width).toBeLessThan(full.width);
    expect(balanceInk(split(bright), amount(145)).shade!.width).toBeGreaterThan(full.width);
    expect(balanceInk(split(0xff9ca0cd), amount()).shade!.strength).toBeLessThan(full.strength);
});

it('reuses ink across remounts only for matching artwork and measured geometry', () => {
    const shown = card(new Array(1024).fill(dark), 137);
    const remount = { ...shown, place: { ...shown.place } };
    const ink = balanceInk(shown, amount());
    expect(ink.shade).toBeDefined();
    expect(balanceInk(remount, amount())).toBe(ink);
    expect(balanceInk(shown, amount(35))).toEqual({ light: true });
    expect(balanceInk({ ...shown, place: { ...shown.place, fade: 0 } }, amount())).toEqual({ light: true });
    expect(balanceInk({ ...shown, width: 376 }, amount()).shade?.width).toBeGreaterThan(ink.shade!.width);
    expect(balanceInk({ ...shown, height: 91 }, amount())).not.toBe(ink);
    expect(balanceInk(card(new Array(1024).fill(bright), 137), amount())).toEqual({ light: false });
    expect(balanceInk(remount, amount())).toBe(ink);
    for (let i = 1; i <= 8; i++) balanceInk(shown, amount(40 + i));
    expect(balanceInk(shown, amount())).not.toBe(ink);
});

it('keeps 4.5:1 on the amount and the address above it after stretching the actual shade', () => {
    const shown = card(new Array(1024).fill(dark), 137);
    const rect = amount();
    const ink = balanceInk(shown, rect);
    expect(ink.light).toBe(true);
    const shade = ink.shade!;
    let worst = Infinity;
    let address = Infinity;
    const text = luminance([9, 14, 27]);
    // Measure contrast at the texel centres in the balance and the last part of the address.
    for (let j = 0; j < h; j++) {
        const y = shown.height * (j + 0.5) / h;
        for (let i = 0; i < w; i++) {
            const x = shown.width - shade.width * (1 - (i + 0.5) / w);
            const digit = y >= rect.top && y <= rect.top + rect.height && x >= rect.left && x <= rect.left + rect.width;
            const letter = y >= 37 && y <= 50.4 && x >= 165 && x <= shown.width * 2 / 3;
            if (!digit && !letter) continue;
            const rgb = printPixelAt(shown.print, shown.width, shown.place, x, y);
            const opacity = alpha(i, j) * shade.strength;
            const color = rgb.map((c, channel) => c + ([12, 19, 62][channel] - c) * opacity);
            if (digit) worst = Math.min(worst, 1.05 / (luminance(color) + 0.05));
            if (letter) address = Math.min(address, (luminance(color) + 0.05) / (text + 0.05));
        }
    }
    expect(worst).toBeLessThan(21);
    expect(worst).toBeGreaterThanOrEqual(4.5);
    expect(address).toBeLessThan(21);
    expect(address).toBeGreaterThanOrEqual(4.5);
});
