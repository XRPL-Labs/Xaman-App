import { NativeModules } from 'react-native';

import { printColors } from './colors';

type RGB = [number, number, number];
export type AccountPrint = { dominant: RGB; hashicon: boolean; sample?: number[] };

// The colour that covers most of the artwork: the 32x32 point sample of the image, similar shades in one group
// (24 levels wide per channel), each pixel counted by its opacity. A hashicon has groups of almost the same size:
// of the groups within 5% of the largest, the most colourful one wins, so a grey area does not win from the
// colour that gives the account its look.
export function printDominant(pixels: number[]): RGB | undefined {
    const groups = new Map<number, [number, number, number, number]>();
    pixels.slice(0, 1024).forEach(pixel => {
        if (!Number.isInteger(pixel)) return;
        const alpha = (pixel >>> 24) & 255;
        if (!alpha) return;
        const red = (pixel >>> 16) & 255; const green = (pixel >>> 8) & 255; const blue = pixel & 255;
        const key = Math.round(red / 24) * 144 + Math.round(green / 24) * 12 + Math.round(blue / 24);
        const group = groups.get(key) ?? [0, 0, 0, 0];
        group[0] += alpha; group[1] += red * alpha; group[2] += green * alpha; group[3] += blue * alpha;
        groups.set(key, group);
    });
    let largest = 0;
    groups.forEach(group => { largest = Math.max(largest, group[0]); });
    if (!largest) return undefined;
    let best: RGB | undefined;
    let bestChroma = -1;
    groups.forEach(([weight, red, green, blue]) => {
        if (weight < largest * 0.95) return;
        const mean = [red / weight, green / weight, blue / weight];
        const chroma = Math.max(...mean) - Math.min(...mean);
        if (chroma > bestChroma) { bestChroma = chroma; best = mean.map(Math.round) as RGB; }
    });
    return best;
}

const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// As light as the cards of the design reference (their luminance is 0.81 and 0.82).
const LIGHT_ENOUGH = 0.8;
const tint = (dominant: RGB, share: number) =>
    dominant.map(channel => Math.round(255 * (1 - share) + channel * share)) as RGB;

/**
 * The colour of a card: 25% of the dominant colour on white. A dark or very strong dominant colour would give a
 * card that is darker than the design: it then gets less of the colour, the most that keeps the card as light as
 * the reference. The artwork is always at full strength, so it stands out against the light card.
 */
const pastels = new Map<string, RGB>();
function pastel(dominant: RGB): RGB {
    const key = dominant.join(',');
    let colour = pastels.get(key);
    if (!colour) {
        let share = 0.25;
        colour = tint(dominant, share);
        while (share > 0.02 && luminance(colour) < LIGHT_ENOUGH) {
            share -= 0.005;
            colour = tint(dominant, share);
        }
        if (pastels.size > 512) pastels.clear();
        pastels.set(key, colour);
    }
    return colour;
}

export function accountPrint(pixels: number[]): AccountPrint | undefined {
    const dominant = printDominant(pixels);
    if (!dominant) return undefined;
    // The avatar service draws a hashicon with clear space around it; a picture fills its square.
    const edges = pixels.length >= 1024 ? [0, 1, 2, 3].flatMap(side => Array.from({ length: 16 }, (_, n) => {
        const i = n + 8;
        return pixels[[i, 31 * 32 + i, i * 32, i * 32 + 31][side]];
    })) : [];
    const hashicon = edges.length > 0 && edges.every(pixel => ((pixel >>> 24) & 255) < 128);
    return { dominant, hashicon, sample: pixels.length >= 1024 ? pixels.slice(0, 1024) : undefined };
}

type Place = { side: number; left: number; top: number; fade: number };
type Rect = { left: number; top: number; width: number; height: number };

/**
 * The luminance (0 to 1) of the part of a card behind `rect`, as it is on the screen: the artwork at its place in
 * the card, under the fade of the card colour. Undefined when the artwork has no sample.
 */
export function printLuminanceAt(print: AccountPrint | undefined, cardWidth: number, place: Place, rect: Rect) {
    if (!print?.sample || !(place.side > 0) || !(rect.width > 0) || !(rect.height > 0)) return undefined;
    const card = pastel(print.dominant);
    let sum = 0;
    for (let row = 0; row < 3; row++) {
        for (let column = 0; column < 3; column++) {
            const x = rect.left + rect.width * (column + 0.5) / 3;
            const y = rect.top + rect.height * (row + 0.5) / 3;
            const sx = Math.floor((x - place.left) / place.side * 32);
            const sy = Math.floor((y - place.top) / place.side * 32);
            const pixel = sx >= 0 && sx < 32 && sy >= 0 && sy < 32 ? print.sample[sy * 32 + sx] : 0;
            const alpha = Number.isInteger(pixel) ? ((pixel >>> 24) & 255) / 255 : 0;
            // the part of the card colour over the artwork: all of it where the fade starts, none at the end
            const fade = Math.min(1, Math.max(0, (cardWidth - x) / place.fade));
            const art = alpha * (1 - fade);
            const rgb = [(pixel >>> 16) & 255, (pixel >>> 8) & 255, pixel & 255];
            sum += luminance(rgb.map((channel, i) => channel * art + card[i] * (1 - art)));
        }
    }
    return sum / 9;
}

// With a shade of full strength under it, white has 3.5 to 1 on the lightest part behind it.
const WHITE_READABLE = 1.05 / 3.5 - 0.05;
const SHADE_LEAST = 0.15;
const SHADE_MOST = 0.5;
const gamma = (value: number) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);

/**
 * Black or white for something that lies on parts of a card with these luminances: one colour for all the parts.
 * `shade`: 0, or how strong (0.15 to 0.5) a black shade must be behind the parts. That is when neither colour is
 * readable on all the parts (from the light start of the fade to dark artwork): the answer is white, and the
 * shade is only as strong as the lightest part needs, so it stays subtle.
 */
export function inkOn(luminances: Array<number | undefined>) {
    const known = luminances.filter((value): value is number => typeof value === 'number');
    if (!known.length) return { light: false, shade: 0 };
    // the worst place for black is the darkest one, for white the lightest one
    const lightest = Math.max(...known);
    const black = (Math.min(...known) + 0.05) / 0.05;
    const white = 1.05 / (lightest + 0.05);
    if (Math.max(black, white) < 3) {
        // black over a colour scales its gamma values: the part of them that must go
        const needed = 1 - gamma(WHITE_READABLE) / gamma(lightest);
        return { light: true, shade: Math.min(SHADE_MOST, Math.max(SHADE_LEAST, needed)) };
    }
    return { light: white > black, shade: 0 };
}

export const printBackground = (print?: AccountPrint) => (print
    ? `rgb(${pastel(print.dominant).join(',')})`
    : printColors.background);

// One sample per image for the session, two at a time, and none for a row that is gone before its turn.
const cache = new Map<string, { print?: AccountPrint; expires: number }>();
type Consumer = () => boolean;
const pending = new Map<string, { result: Promise<AccountPrint | undefined>; consumers: Consumer[] }>();
const queue: Array<() => void> = [];
let active = 0;

export const cachedAccountPrint = (uri: string) => cache.get(uri)?.print;

export function getAccountPrint(uri: string, isVisible: Consumer = () => true): Promise<AccountPrint | undefined> {
    const cached = cache.get(uri);
    if (cached && cached.expires > Date.now()) return Promise.resolve(cached.print);
    const existing = pending.get(uri);
    if (existing) {
        existing.consumers.push(isVisible);
        return existing.result;
    }
    // The point sample keeps the exact colours of the image. A build without it gives the filtered sample.
    const utils = NativeModules.AppUtilsModule;
    const sampleImage = utils?.getImagePointSample ?? utils?.getImageSample;
    if (!uri || !sampleImage) return Promise.resolve(undefined);
    const consumers = [isVisible];
    const result = new Promise<AccountPrint | undefined>(resolve => {
        const start = async () => {
            active++;
            await Promise.resolve();
            if (!consumers.some(visible => visible())) {
                pending.delete(uri); active--; resolve(undefined); queue.shift()?.();
                return;
            }
            let timer: ReturnType<typeof setTimeout> | undefined;
            let print: AccountPrint | undefined;
            try {
                const pixels = await Promise.race([
                    sampleImage(uri),
                    new Promise<undefined>(done => { timer = setTimeout(() => done(undefined), 8000); }),
                ]);
                if (Array.isArray(pixels)) print = accountPrint(pixels);
            } catch { /* No sample: the account keeps the plain print. */ } finally {
                clearTimeout(timer);
                cache.delete(uri);
                cache.set(uri, { print, expires: print ? Infinity : Date.now() + 30000 });
                if (cache.size > 256) cache.delete(cache.keys().next().value!);
                pending.delete(uri); active--; resolve(print); queue.shift()?.();
            }
        };
        if (active < 2) start(); else queue.push(start);
    });
    pending.set(uri, { result, consumers });
    return result;
}
