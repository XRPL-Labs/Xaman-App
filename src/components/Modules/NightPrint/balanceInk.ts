import type { PrintOnCard } from './NightPrint';
import { AccountPrint, luminance, printPixelAt, RGB } from './printPalette';

export type CardShade = { width: number; strength: number };
type Rect = { left: number; top: number; width: number; height: number };
type Ink = { light: boolean; shade?: CardShade };

// Keep a few measured layouts across row remounts. Shared artwork can reuse them, and
// dropping the print releases all its entries. No address or balance is needed.
const layouts = new WeakMap<AccountPrint, { key: string; ink: Ink }[]>();
const MAX_LAYOUTS = 8;

const BLACK_MIN = 4.5 * 0.05 - 0.05;
const WHITE_MAX = 1.05 / 4.5 - 0.05;
// A little headroom for the 8-bit alpha of the scaled picture.
const SHADED_MAX = 1.05 / 4.61 - 0.05;

// Same oval and navy as scripts/account-print-gradient.js. The distances from the right and bottom
// are fractions of the stretched image. Its centre sits outside the card on both axes.
function oval(right: number, bottom: number) {
    const d = Math.hypot(right + 16 / 300, (bottom * 89.5 + 9.5) / 77);
    const t = Math.min(1, Math.max(0, (d - 0.65) / 0.35));
    return (1 - t * t * (3 - 2 * t)) * (1 - 0.075 * d * d);
}

function shaded([r, g, b]: RGB, alpha: number) {
    return luminance([r + (12 - r) * alpha, g + (19 - g) * alpha, b + (62 - b) * alpha]);
}

// Visit each intersected cell of the native 32 × 32 sample, including slivers at either end.
// The fade changes horizontally, so check both sides of each column. Within a row the artwork
// stays constant and the oval gets stronger towards the bottom, so the top is the worst case.
function positions(start: number, length: number, origin: number, side: number, horizontal: boolean) {
    const points = [start];
    const end = start + length;
    for (let i = 0; i <= 32; i++) {
        const edge = origin + i * side / 32;
        if (edge >= end) break;
        if (edge > start) {
            if (horizontal) points.push(Math.max(start, edge - 0.001));
            points.push(Math.min(edge + 0.001, end));
        }
    }
    if (horizontal) points.push(end);
    return points;
}

function measureInk({ print, width, height, place }: PrintOnCard, rect: Rect): Ink {
    const xs = positions(rect.left, rect.width, place.left, place.side, true);
    const ys = positions(rect.top, rect.height, place.top, place.side, false);
    const bright: { x: number; y: number; color: RGB }[] = [];
    let dark = false;
    for (const x of xs) {
        for (const y of ys) {
            const color = printPixelAt(print, width, place, x, y);
            const value = luminance(color);
            if (value < BLACK_MIN) dark = true;
            if (value > WHITE_MAX) bright.push({ x, y, color });
        }
    }
    if (!dark) return { light: false };
    if (!bright.length) return { light: true };

    // On the reference card a 300 × 89.5 shade covers balances starting 115–137pt from the right.
    // Narrow it for shorter amounts and widen it for longer ones without raising it into the address.
    const extent = width - rect.left;
    const shadeWidth = 300 * Math.max(extent / 137, Math.min(height / 89.5, extent / 115));
    let strength = 0;
    for (const { x, y, color } of bright) {
        const alpha = oval((width - x) / shadeWidth, (height - y) / height);
        if (shaded(color, strength * alpha) <= SHADED_MAX) continue;
        // Only a new worst point needs a search. Blend in sRGB before measuring contrast.
        let low = strength;
        let high = 1;
        for (let i = 0; i < 8; i++) {
            const mid = (low + high) / 2;
            if (shaded(color, mid * alpha) > SHADED_MAX) low = mid;
            else high = mid;
        }
        strength = high;
    }
    return { light: true, shade: { width: shadeWidth, strength } };
}

/** One foreground for the entire measured band, including the native asset and the last digit. */
export function balanceInk(shown: PrintOnCard, rect: Rect): Ink {
    const { print, width, height, place } = shown;
    if (!print.sample || !place.side || !width || !height || rect.width <= 0 || rect.height <= 0) {
        return { light: false };
    }

    const key = [
        width, height, place.left, place.top, place.side, place.fade,
        rect.left, rect.top, rect.width, rect.height,
    ].join(',');
    const entries = layouts.get(print) ?? [];
    const hit = entries.find(entry => entry.key === key);
    if (hit) return hit.ink;

    const ink = measureInk(shown, rect);
    if (!entries.length) layouts.set(print, entries);
    if (entries.length >= MAX_LAYOUTS) entries.shift();
    entries.push({ key, ink });
    return ink;
}
