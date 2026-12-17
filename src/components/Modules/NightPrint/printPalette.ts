import { NativeModules } from 'react-native';

import { printColors } from './colors';

type RGB = [number, number, number];
export type AccountPrint = { dominant: RGB; hashicon: boolean; veil: number };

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

const pastel = (dominant: RGB) => dominant.map(channel => Math.round(255 * 0.75 + channel * 0.25)) as RGB;
const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * The black amount, mark and arrow of a card are on the right part of the artwork. Dark artwork there gets a thin
 * layer of the colour of the print at the end of the fade: the least that gives black text a contrast of 4.5 to 1
 * on the dark parts. Most artwork needs none and shows at full strength.
 */
export function printVeil(pixels: number[], dominant: RGB, hashicon: boolean) {
    if (pixels.length < 1024) return 0;
    // The part of the 32x32 sample that a card shows behind its text: the right half of the shown artwork, in the
    // band of the card height. A hashicon has clear space around it and goes past the end of the card.
    const [left, right, top, bottom] = hashicon ? [13, 23, 9, 23] : [14, 32, 6, 26];
    const dark: Array<[number, RGB]> = [];
    for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
            const pixel = pixels[y * 32 + x];
            if (((pixel >>> 24) & 255) >= 128) {
                const rgb: RGB = [(pixel >>> 16) & 255, (pixel >>> 8) & 255, pixel & 255];
                dark.push([luminance(rgb), rgb]);
            }
        }
    }
    if (!dark.length) return 0;
    dark.sort((a, b) => a[0] - b[0]);
    // the dark parts: the darkest sixth of that area
    const part = dark.slice(0, Math.max(1, Math.round(dark.length / 6)));
    const mean = [0, 1, 2].map(channel => part.reduce((sum, [, rgb]) => sum + rgb[channel], 0) / part.length);
    const print = pastel(dominant);
    for (let veil = 0; veil <= 0.8; veil += 0.05) {
        const mixed = mean.map((channel, i) => channel * (1 - veil) + print[i] * veil);
        if ((luminance(mixed) + 0.05) / 0.05 >= 4.5) return Math.round(veil * 100) / 100;
    }
    return 0.8;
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
    return { dominant, hashicon, veil: printVeil(pixels, dominant, hashicon) };
}

// 25% of the dominant colour on white.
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
