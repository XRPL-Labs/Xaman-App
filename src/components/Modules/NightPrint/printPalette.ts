import { NativeModules } from 'react-native';

import type { Themes } from '@store/types';
import { ColorsTheme } from '@theme/colors';
import { printColors } from './colors';

export type RGB = [number, number, number];
export type Place = { side: number; left: number; top: number; fade: number };
export type AccountPrint = {
    dominant: RGB;
    hashicon: boolean;
    sample?: number[];
    background?: RGB;
    // The centre and longest side of visible logo ink, as fractions of the avatar square.
    bounds?: { x: number; y: number; size: number };
    paper?: boolean;
    logo?: string;
    darkInk?: boolean;
    logoTint?: RGB;
};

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

export const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const chroma = (rgb: number[]) => Math.max(...rgb) - Math.min(...rgb);
const rgbOf = (p: number): RGB => [(p >>> 16) & 255, (p >>> 8) & 255, p & 255];
const fallback: RGB = [220, 230, 252];

// Fresh: form a light pastel, then increase the distance between its colour channels
// while keeping the hue and a lower bound on brightness. No per-account palette.
export function freshTint(dominant: RGB): RGB {
    if (chroma(dominant) < 24) return fallback;
    const high = Math.max(...dominant);
    const lift = high < 130 ? Math.min(2.4, 158 / high) : 1;
    const colour = dominant.map(channel => Math.round(channel * lift));
    const mix = (share: number) => colour.map(value => Math.round(255 + (value - 255) * share));
    let share = 0.28;
    while (share > 0.02 && luminance(mix(share)) < 0.74) share -= 0.005;
    const soft = mix(share);
    const peak = Math.round(Math.max(...soft) + (255 - Math.max(...soft)) * 0.46);
    const hue = colour.map(value => (Math.max(...colour) - value) / chroma(colour));
    let spread = Math.max(12, chroma(soft)) * 1.52 + 4;
    const tint = () => hue.map(channel => Math.round(peak - spread * channel)) as RGB;
    while (spread > 2 && luminance(tint()) < 0.665) spread -= 0.5;
    return tint();
}

/**
 * The same 32 × 32 point sample on both phones drives colour and placement. Test the actual
 * padded hexagon silhouette (180 in 280), including its sloping edges. Transparent corners
 * alone also occur in circular logos, wordmarks and photos with margins.
 */
export function accountPrint(pixels: number[]): AccountPrint | undefined {
    if (pixels.length < 1024) return undefined;
    const sample = pixels.slice(0, 1024);
    const visible: number[] = []; const edges: number[] = [];
    const accents: number[] = []; const coloured: number[] = [];
    let intersection = 0; let union = 0; let white = 0; let edgeWhite = 0; let edgeColour = 0;
    let darkInk = 0;
    let left = 32; let top = 32; let right = -1; let bottom = -1;
    sample.forEach((pixel, index) => {
        const x = index % 32; const y = index >>> 5;
        const dx = Math.abs(x - 15.5) * 280 / 32; const dy = Math.abs(y - 15.5) * 280 / 32;
        const hexagon = dx < 90 && dy < 90 - dx / 2;
        const opaque = (pixel >>> 24) >= 128;
        if (hexagon || opaque) union++;
        if (hexagon && opaque) intersection++;
        if (!opaque) return;
        const rgb = rgbOf(pixel);
        const edge = x < 3 || x >= 29;
        const paper = Math.min(...rgb) > 235 && chroma(rgb) < 22;
        const accent = chroma(rgb) >= 48 && Math.max(...rgb) >= 100;
        visible.push(pixel);
        if (accent) accents.push(pixel);
        if (chroma(rgb) >= 28) coloured.push(pixel);
        if (edge) edges.push(pixel);
        if (edge && paper) edgeWhite++;
        if (edge && accent) edgeColour++;
        if (paper) white++;
        else {
            if (Math.max(...rgb) < 150) darkInk++;
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
    });
    if (!visible.length) return undefined;
    const hashicon = intersection > 0.9 * union;
    const paper = white > 640 && edgeWhite > 165;
    const edge = printDominant(edges);
    let dominant: RGB | undefined;
    if (hashicon) dominant = printDominant(sample);
    else if (edge && edges.length >= 90 && edgeColour >= edges.length * 0.45 &&
        chroma(edge) >= 54 && Math.max(...edge) > 100) dominant = edge;
    // A small but coherent pigment (e.g. the liquid in a flask) beats the white paper or dark surround.
    else if (accents.length >= Math.max(9, visible.length * 0.018)) dominant = printDominant(accents);
    else if (coloured.length >= Math.max(8, visible.length * 0.08)) dominant = printDominant(coloured);
    if (!dominant) dominant = printDominant(visible)!;

    const print: AccountPrint = { dominant, hashicon, sample, background: freshTint(dominant) };
    if (!hashicon && (paper || visible.length < 750)) {
        // White belongs to the subject on transparent PNGs, but to the background on white paper.
        if (!paper) {
            sample.forEach((pixel, index) => {
                if ((pixel >>> 24) < 128) return;
                const x = index % 32; const y = index >>> 5;
                left = Math.min(left, x); right = Math.max(right, x);
                top = Math.min(top, y); bottom = Math.max(bottom, y);
            });
        }
        if (right < left) return undefined;
        print.bounds = {
            x: (left + right + 1) / 64, y: (top + bottom + 1) / 64,
            size: Math.max(right - left + 1, bottom - top + 1) / 32,
        };
        print.paper = paper;
        print.darkInk = darkInk > (visible.length - (paper ? white : 0)) * 0.5;
    }
    return print;
}

const cardColour = (print: AccountPrint) => print.background ?? freshTint(print.dominant);
// Blend the icon into the active theme's own surface. Keep enough pigment for very
// dark marks and cap brightness so white text remains readable even on yellow cards.
const rgbHex = (hex: string) => rgbOf(parseInt(hex.slice(1), 16));
function darkTint(dominant: RGB, theme: Themes): RGB {
    const base = rgbHex(ColorsTheme[theme].background);
    const tint = rgbHex(ColorsTheme[theme].tint);
    const pigment = chroma(dominant) < 24 ? [87, 131, 224] : dominant;
    const gain = 230 / Math.max(...pigment);
    const mix = (share: number) => base.map((value, i) => Math.round(
        (value * 0.6 + tint[i] * 0.4) * (1 - share) + pigment[i] * gain * share,
    )) as RGB;
    let share = 0.31;
    while (share > 0.1 && luminance(mix(share)) > 0.085) share -= 0.01;
    return mix(share);
}

// The URI cache owns the original sample and transparent logo. Each theme gets a
// separate contrast cache without another request, native decode or pixel analysis.
const themed = new WeakMap<AccountPrint, Partial<Record<Themes, AccountPrint>>>();
export function themedPrint(source: AccountPrint, theme: Themes): AccountPrint {
    if (theme === 'light') return source;
    const variants = themed.get(source) ?? {};
    const hit = variants[theme];
    if (hit) return hit;
    const print = { ...source, background: darkTint(source.dominant, theme) };
    if (source.darkInk && (!source.paper || source.logo)) print.logoTint = cardColour(source);
    variants[theme] = print;
    themed.set(source, variants);
    return print;
}

export const rgbString = (color: RGB) => `rgb(${color.join(',')})`;
const fallbacks: Partial<Record<Themes, string>> = { light: printColors.background };
export const printBackground = (print?: AccountPrint, theme: Themes = 'light') => {
    if (print) return rgbString(cardColour(print));
    if (!fallbacks[theme]) fallbacks[theme] = rgbString(darkTint([0, 0, 0], theme));
    return fallbacks[theme]!;
};

// Sample the same crop, alpha and one-sided fade that NightPrint draws. Coordinates outside
// a contained logo always land on the card, including the space reserved for the balance.
export function printPixelAt(print: AccountPrint, cardWidth: number, place: Place, x: number, y: number): RGB {
    const card = cardColour(print);
    const sx = Math.floor((x - place.left) / place.side * 32);
    const sy = Math.floor((y - place.top) / place.side * 32);
    if (!print.sample || sx < 0 || sx >= 32 || sy < 0 || sy >= 32) return card;
    const pixel = print.sample[sy * 32 + sx];
    const fade = place.fade ? Math.min(1, Math.max(0, (cardWidth - x) / place.fade)) : 0;
    const rgb = rgbOf(pixel);
    // Native paper removal subtracts the white component from all premultiplied channels.
    const paper = print.logo ? Math.min(...rgb) : 0;
    const art = (pixel >>> 24) / 255 * (1 - fade) * (1 - paper / 255);
    if (!art) return card;
    return rgb.map((value, i) => {
        const ink = print.logoTint?.[i] ?? (value - paper) * 255 / (255 - paper);
        return ink * art + card[i] * (1 - art);
    }) as RGB;
}

// Different URLs can carry the same badge. A fingerprint narrows the lookup, then compare every
// point before sharing calculations. Never substitute one account's full-resolution image for another.
const analyses = new Map<number, AccountPrint>();
function analyseOnce(pixels: number[]) {
    if (pixels.length !== 1024) return undefined;
    let key = 0;
    for (const pixel of pixels) key = Math.imul(key ^ pixel, 16777619);
    const previous = analyses.get(key);
    if (previous?.sample?.every((pixel, i) => pixel === pixels[i])) return previous;
    const print = accountPrint(pixels);
    if (print) {
        analyses.set(key, print);
        if (analyses.size > 48) analyses.delete(analyses.keys().next().value!);
    }
    return print;
}

// Bounded session cache. iOS and Fresco manage image data across launches.
// A remount can use the analysis synchronously, without a render-time native call.
const cache = new Map<string, { print?: AccountPrint; expires: number; tries: number }>();
// A logo that did not arrive (a slow image) is asked for again, this many times at most.
const LOGO_TRIES = 3;
type Consumer = () => boolean;
const pending = new Map<string, { result: Promise<AccountPrint | undefined>; consumers: Consumer[] }>();
const queue: Array<() => void> = [];
let active = 0;

export const cachedAccountPrint = (uri: string) => {
    const cached = cache.get(uri);
    if (cached?.print) {
        // Keep frequently visited accounts warm, even after scrolling through a long list.
        cache.delete(uri);
        cache.set(uri, cached);
    }
    return cached?.print;
};

// A print that is shown from the cache, but that waits for its logo: time to ask again.
export const accountPrintIsDue = (uri: string) => {
    const cached = cache.get(uri);
    return !!cached?.print && cached.expires <= Date.now();
};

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
                if (Array.isArray(pixels) && consumers.some(visible => visible())) print = analyseOnce(pixels);
                if (print?.paper && utils.getAccountLogo && consumers.some(visible => visible())) {
                    const logo = await utils.getAccountLogo(uri);
                    if (logo) print = { ...print, logo };
                }
            } catch { /* Keep the fallback tint, or the original logo if paper removal failed. */ } finally {
                clearTimeout(timer);
                if (consumers.some(visible => visible())) {
                    // A new request that gives nothing does not take away the print that the cache has.
                    const before = cache.get(uri);
                    const kept = print ?? before?.print;
                    const noLogo = !!kept?.paper && !kept.logo && !!utils.getAccountLogo;
                    const tries = (before?.tries ?? 0) + (print && noLogo ? 1 : 0);
                    const askAgain = noLogo && tries < LOGO_TRIES;
                    cache.delete(uri);
                    cache.set(uri, {
                        print: kept, expires: kept && !askAgain ? Infinity : Date.now() + 30000, tries,
                    });
                    if (cache.size > 256) cache.delete(cache.keys().next().value!);
                }
                pending.delete(uri); active--; resolve(print); queue.shift()?.();
            }
        };
        if (active < 2) start(); else queue.push(start);
    });
    pending.set(uri, { result, consumers });
    return result;
}
