/**
 * The app on an iPad (issues 553 and 706).
 *
 * The app is an iPhone app. iPadOS 27 runs it in a window that the user can resize and that changes when the iPad
 * turns. The app keeps one phone layout there (not higher than 744 : 375, so the same in portrait and in landscape),
 * shows it as large as the window is wide, and gives each screen the height of the window. Every phone must get
 * exactly what it got before: no layout size, the insets of the native side, the screen as it is.
 */
import React, { Component } from 'react';
import { Dimensions, NativeModules, Platform, Text } from 'react-native';
import renderer from 'react-test-renderer';

import { GetLayoutInsets, GetUsableWindowWidth, IsFoldPhone } from '../device';
import { ForgetPadLayout, GetPadLayout, IsPadDevice, padLayoutFor } from '../padLayout';
import { padBoxFor, SideSafeAreaContext, withSideInsets } from '../sideSafeArea';

const originalOS = Platform.OS;

type Device = {
    platform?: string;
    isPad?: unknown;
    pad?: unknown;
    // the app's own window, as the native side tells it (issue 716)
    padWindow?: unknown;
    insets?: any;
    window?: { width: number; height: number };
    screen?: { width: number; height: number };
};

const apply = ({
    platform = 'ios',
    isPad,
    pad,
    padWindow,
    insets = { top: 47, bottom: 34 },
    window,
    screen,
}: Device) => {
    // the app makes its layout one time per start: each case here is a start
    ForgetPadLayout();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => platform });
    const native = NativeModules.DeviceUtilsModule;
    native.layoutInsets = insets;
    delete native.verticalBarEdge;
    if (isPad === undefined) {
        delete native.isPadDevice;
    } else {
        native.isPadDevice = isPad;
    }
    if (pad === undefined) {
        delete native.padLayout;
    } else {
        native.padLayout = pad;
    }
    if (padWindow === undefined) {
        delete native.padWindow;
    } else {
        native.padWindow = padWindow;
    }
    const win = window || { width: 390, height: 844 };
    jest.spyOn(Dimensions, 'get').mockImplementation(
        (dim: string) => ({ ...(dim === 'screen' && screen ? screen : win), scale: 2, fontScale: 1 }) as any,
    );
};

afterEach(() => {
    ForgetPadLayout();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
    delete NativeModules.DeviceUtilsModule.isPadDevice;
    delete NativeModules.DeviceUtilsModule.padLayout;
    delete NativeModules.DeviceUtilsModule.padWindow;
    jest.restoreAllMocks();
});

describe('a phone: no iPad, no layout size, everything as it was', () => {
    it('the native side sends nothing about an iPad (Android, older native code)', () => {
        apply({});
        expect(IsPadDevice()).toBe(false);
        expect(GetPadLayout()).toBeUndefined();
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
        expect(GetUsableWindowWidth()).toBe(390);
    });

    it('an iPhone: the native side sends false and a size of 0', () => {
        apply({ isPad: false, pad: { width: 0, height: 0 } });
        expect(IsPadDevice()).toBe(false);
        expect(GetPadLayout()).toBeUndefined();
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
    });

    it('a layout size without the iPad mark is not used, and no value but true is the mark', () => {
        [undefined, false, 0, 1, 'true', null].forEach((isPad) => {
            apply({ isPad, pad: { width: 430, height: 932 } });
            expect(IsPadDevice()).toBe(false);
            expect(GetPadLayout()).toBeUndefined();
        });
    });

    it('Android never is an iPad', () => {
        apply({ platform: 'android', isPad: true, pad: { width: 430, height: 932 } });
        expect(IsPadDevice()).toBe(false);
        expect(GetPadLayout()).toBeUndefined();
    });
});

describe('an iPad whose system gives the app the screen of a phone (older iPadOS)', () => {
    it('is an iPad without a layout size: the app is laid out as on a phone', () => {
        apply({
            isPad: true,
            pad: { width: 0, height: 0 },
            insets: { top: 20, bottom: 25, left: 0, right: 0 },
            window: { width: 390, height: 844 },
        });
        expect(IsPadDevice()).toBe(true);
        expect(GetPadLayout()).toBeUndefined();
        expect(GetLayoutInsets()).toEqual({ top: 20, bottom: 25, left: 0, right: 0 });
        expect(GetUsableWindowWidth()).toBe(390);
    });

    it('a size that is no positive number is no size', () => {
        [{ width: 430 }, { width: -1, height: 932 }, { width: '430', height: 932 }, null, 'x'].forEach((pad) => {
            apply({ isPad: true, pad });
            expect(GetPadLayout()).toBeUndefined();
        });
    });
});

describe('an iPad with a window of its own (iPadOS 27)', () => {
    const PRO = { isPad: true, pad: { width: 430, height: 932 }, screen: { width: 1032, height: 1376 } };

    it('has a layout of the width of a phone, not higher than 744 : 375', () => {
        apply({ ...PRO, window: { width: 516, height: 1376 } });
        expect(GetPadLayout()).toEqual({ width: 430, height: 853 });
        // the tab icons are made for the width of the layout, not for that of the window
        expect(GetUsableWindowWidth()).toBe(430);
    });

    it('keeps that layout for the whole run, whatever the window does afterwards', () => {
        apply({ ...PRO, window: { width: 516, height: 1376 } });
        const atStart = GetPadLayout();
        // the iPad turns, the user makes the window small
        [
            { width: 516, height: 1032 },
            { width: 375, height: 486 },
            { width: 1032, height: 1376 },
        ].forEach((window) => {
            jest.spyOn(Dimensions, 'get').mockImplementation(() => ({ ...window, scale: 2, fontScale: 1 }) as any);
            expect(GetPadLayout()).toBe(atStart);
            expect(GetUsableWindowWidth()).toBe(430);
        });
    });

    it('no window size at all: the size of the native side, not higher than 744 : 375, kept for the run (716)', () => {
        apply({ ...PRO, window: { width: 0, height: 0 } });
        const atStart = GetPadLayout();
        // 430 x 932 of the native side: 430 x 853, the layout of every window of that width
        expect(atStart).toEqual({ width: 430, height: 853 });
        // the sizes of the app are made from the first answer: a window that comes later changes nothing
        const later = { width: 410, height: 1180, scale: 2, fontScale: 1 };
        jest.spyOn(Dimensions, 'get').mockImplementation(() => later as any);
        NativeModules.DeviceUtilsModule.padWindow = { width: 410, height: 1180 };
        expect(GetPadLayout()).toBe(atStart);
        expect(GetUsableWindowWidth()).toBe(430);
    });

    it('the window of the native side, not the screen React Native gives before the window is key (issue 716)', () => {
        // React Native: no key window yet, so the "window" is the screen of the iPad
        apply({ ...PRO, padWindow: { width: 516, height: 1376 }, window: { width: 1032, height: 1376 } });
        expect(GetPadLayout()).toEqual({ width: 430, height: 853 });
        // without the size of the native side the layout was made for the screen: lower than the window needs
        apply({ ...PRO, window: { width: 1032, height: 1376 } });
        expect(GetPadLayout()).toEqual({ width: 430, height: 764 });
        // the iPad (A16) in landscape, the same
        apply({ ...PRO, padWindow: { width: 410, height: 820 }, window: { width: 1180, height: 820 } });
        expect(GetPadLayout()).toEqual({ width: 410, height: 813 });
    });

    it('no usable window from the native side (older native part, no window yet): the window of React Native', () => {
        [undefined, null, {}, { width: 0, height: 0 }, { width: 516 }, { width: NaN, height: 1376 }, 'x'].forEach(
            (padWindow) => {
                apply({ ...PRO, padWindow, window: { width: 410, height: 1180 } });
                expect(GetPadLayout()).toEqual({ width: 410, height: 813 });
            },
        );
    });

    it('a phone never reads the window of the native side', () => {
        apply({ isPad: false, pad: { width: 0, height: 0 }, padWindow: { width: 516, height: 1376 } });
        expect(GetPadLayout()).toBeUndefined();
        expect(GetUsableWindowWidth()).toBe(390);
    });

    it('only an iPad with a layout size reads it: no iPhone, no Android, no iPad with a phone screen', () => {
        [
            { platform: 'ios', isPad: false, pad: { width: 0, height: 0 } },
            // a native part that sends a layout size without the iPad mark: still no iPad
            { platform: 'ios', isPad: false, pad: { width: 430, height: 932 } },
            { platform: 'android', isPad: undefined, pad: undefined },
            { platform: 'android', isPad: true, pad: { width: 430, height: 932 } },
            // iPadOS 27 "Full Screen Apps", older iPadOS
            { platform: 'ios', isPad: true, pad: { width: 0, height: 0 } },
        ].forEach((device) => {
            apply({ ...device, window: { width: 390, height: 844 } });
            const read = jest.fn(() => ({ width: 516, height: 1376 }));
            Object.defineProperty(NativeModules.DeviceUtilsModule, 'padWindow', { configurable: true, get: read });
            expect(GetPadLayout()).toBeUndefined();
            expect(GetUsableWindowWidth()).toBe(390);
            expect(read).not.toHaveBeenCalled();
            delete NativeModules.DeviceUtilsModule.padWindow;
        });
        // the iPad with a window of its own does read it (so the spy above can see a read)
        apply({ ...PRO, window: { width: 1032, height: 1376 } });
        const read = jest.fn(() => ({ width: 516, height: 1376 }));
        Object.defineProperty(NativeModules.DeviceUtilsModule, 'padWindow', { configurable: true, get: read });
        expect(GetPadLayout()).toEqual({ width: 430, height: 853 });
        expect(read).toHaveBeenCalled();
    });

    it('is never taken for a fold phone, however wide its window is', () => {
        apply({ ...PRO, window: { width: 516, height: 1376 }, screen: { width: 390, height: 844 } });
        expect(IsFoldPhone()).toBe(false);
    });

    it('iPad Pro, started in portrait: the insets of the window', () => {
        apply({ ...PRO, insets: { top: 47, bottom: 34, left: 0, right: 0 } });
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
    });

    it('iPad Pro, started in landscape: the same insets (the top inset is on the sides there)', () => {
        apply({ ...PRO, insets: { top: 20, bottom: 20, left: 47, right: 47 } });
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
    });

    it('an iPad with a home button: the plain status bar and no bottom inset, in portrait and in landscape', () => {
        apply({ ...PRO, insets: { top: 20, bottom: 0, left: 0, right: 0 } });
        expect(GetLayoutInsets()).toEqual({ top: 20, bottom: 0, left: 0, right: 0 });
        apply({ ...PRO, insets: { top: 0, bottom: 0, left: 0, right: 0 } });
        expect(GetLayoutInsets()).toEqual({ top: 20, bottom: 0, left: 0, right: 0 });
    });
});

describe('the layout for a window (issue 706)', () => {
    const BASE = { width: 430, height: 932 };
    // [window] -> [layout]. The windows are those of the iPadOS 27.2 simulators.
    const CASES: [string, [number, number], [number, number]][] = [
        ['iPad Pro 13, first window', [516, 1376], [430, 853]],
        ['iPad Pro 13, first window, landscape', [516, 1032], [430, 853]],
        ['iPad Pro 12.9, first window', [512, 1366], [430, 853]],
        ['iPad Pro 12.9, first window, landscape', [512, 1024], [430, 853]],
        ['iPad (A16), first window', [410, 1180], [410, 813]],
        ['iPad (A16), first window, landscape', [410, 820], [410, 813]],
        ['iPad mini, first window', [372, 1133], [375, 744]],
        ['iPad mini, first window, landscape', [375, 744], [375, 744]],
        ['iPad Pro 12.9, the narrowest window', [375, 1366], [375, 744]],
        ['iPad Pro 12.9, a low window of the first width', [512, 486], [430, 764]],
        ['the size of an iPhone Pro Max', [430, 932], [430, 853]],
        ['the size of an iPhone SE', [375, 667], [375, 667]],
        ['the smallest window of iPadOS', [375, 486], [375, 667]],
        ['as large as the screen of an iPad Pro 12.9 (iPadOS 27.2 gives no such window)', [1024, 1366], [430, 764]],
        ['the same in landscape', [1366, 1024], [430, 764]],
        ['a low, wide window', [900, 500], [430, 764]],
    ];

    it.each(CASES)('%s', (_name, [windowWidth, windowHeight], [width, height]) => {
        const layout = padLayoutFor(BASE, { width: windowWidth, height: windowHeight });
        expect(layout).toEqual({ width, height });
        // a width the app has on a phone, a shape from that of the iPhone SE to that of the iPad mini in landscape
        expect(layout.width).toBeGreaterThanOrEqual(375);
        expect(layout.width).toBeLessThanOrEqual(430);
        expect(layout.height / layout.width).toBeGreaterThanOrEqual(667 / 375 - 0.01);
        expect(layout.height / layout.width).toBeLessThanOrEqual(744 / 375);
    });

    it('is the same in portrait and in landscape: a turn of the iPad changes no size of the app', () => {
        // [portrait window, landscape window] of one iPad
        [
            [[516, 1376], [516, 1032]],
            [[512, 1366], [512, 1024]],
            [[410, 1180], [410, 820]],
            [[372, 1133], [375, 744]],
        ].forEach(([portrait, landscape]) => {
            expect(padLayoutFor(BASE, { width: portrait[0], height: portrait[1] })).toEqual(
                padLayoutFor(BASE, { width: landscape[0], height: landscape[1] }),
            );
        });
    });

    it('a start in portrait, then landscape: the layout fills the window in landscape, not smaller (issue 716)', () => {
        // [portrait window at the start, landscape window after the turn] of one iPad
        [
            [[516, 1376], [516, 1032]],
            [[512, 1366], [512, 1024]],
            [[410, 1180], [410, 820]],
            // iPad mini: with 2 : 1 the layout was 375 x 750, shown 0.992 times as large in 375 x 744
            [[372, 1133], [375, 744]],
        ].forEach(([portrait, landscape]) => {
            const layout = padLayoutFor(BASE, { width: portrait[0], height: portrait[1] });
            const box = padBoxFor({ width: landscape[0], height: landscape[1] }, layout);
            expect(box.width * box.scale).toBeCloseTo(landscape[0], 6);
            expect(box.height * box.scale).toBeCloseTo(landscape[1], 6);
            // the left edge of what is drawn (the scale is around the middle of the box): the edge of the window
            expect(box.left + (box.width * (1 - box.scale)) / 2).toBeCloseTo(0, 6);
            expect(box.scale).toBeGreaterThanOrEqual(1);
        });
    });

    it.each(CASES)('%s: the screen fills the window, or is in its middle over the whole height', (_name, win, size) => {
        const window = { width: win[0], height: win[1] };
        const layout = { width: size[0], height: size[1] };
        const box = padBoxFor(window, layout);
        const drawn = { width: box.width * box.scale, height: box.height * box.scale };
        expect(drawn.width).toBeLessThanOrEqual(window.width + 0.001);
        // the whole height of the window, in every window: no free band above or under the app
        expect(drawn.height).toBeCloseTo(window.height, 3);
        // never lower than the layout: the sizes of the app fit in the box
        expect(box.height).toBeGreaterThanOrEqual(layout.height);
        expect(box.below).toBeCloseTo(box.height - layout.height, 6);
        if (window.height / window.width >= layout.height / layout.width) {
            // a window of the shape of the layout, or higher: the whole width too
            expect(drawn.width).toBeCloseTo(window.width, 3);
        } else {
            // a lower window: the layout as a whole, in the middle
            expect(box.height).toBe(layout.height);
            expect(box.below).toBe(0);
            expect(box.left + box.width / 2).toBeCloseTo(window.width / 2, 6);
        }
    });

    it('no window size: the size of the native side, not higher than 744 : 375 (issue 716)', () => {
        [{}, { width: 0, height: 0 }, { width: 516 }, { width: NaN, height: 1376 }, { width: -5, height: 10 }].forEach(
            (window) => {
                expect(padLayoutFor(BASE, window as any)).toEqual({ width: 430, height: 853 });
                // the same as the layout of a window of that width that is high enough
                expect(padLayoutFor(BASE, window as any)).toEqual(padLayoutFor(BASE, { width: 430, height: 932 }));
                // a native size that is not higher than 744 : 375 stays as it is: never more than the native size
                expect(padLayoutFor({ width: 375, height: 667 }, window as any)).toEqual({ width: 375, height: 667 });
                expect(padLayoutFor({ width: 320, height: 568 }, window as any)).toEqual({ width: 320, height: 568 });
                expect(padLayoutFor({ width: 375, height: 744 }, window as any)).toEqual({ width: 375, height: 744 });
            },
        );
    });

    it('every window size gives the same layout as before the limit of the no-window case (issue 716)', () => {
        // padLayoutFor of PR 788, copied: only its no-window branch differs from the code now
        const SHAPE_MIN = 667 / 375;
        const SHAPE_MAX = 744 / 375;
        const before = (base: { width: number; height: number }, window: { width?: number; height?: number }) => {
            const ok = (value: unknown) =>
                typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
            const windowWidth = ok(window?.width);
            const windowHeight = ok(window?.height);
            if (windowWidth <= 0 || windowHeight <= 0) {
                return { width: base.width, height: base.height };
            }
            const width = Math.round(Math.min(Math.max(windowWidth, Math.min(375, base.width)), base.width));
            const shape = Math.min(Math.max(windowHeight / windowWidth, SHAPE_MIN), SHAPE_MAX);
            return { width, height: Math.floor(width * shape + 0.001) };
        };

        const bases = [BASE, { width: 375, height: 667 }, { width: 320, height: 568 }, { width: 414, height: 896 }];
        const sizes: number[] = [];
        for (let size = 1; size <= 2800; size += 3) sizes.push(size);
        // the sizes of the cases above, sizes that are no whole number, and the edges of the shapes
        sizes.push(...CASES.flatMap(([, window]) => window), 372.5, 743.9, 744.1, 852.7, 853.3, 0.5, 1e6);
        let compared = 0;
        bases.forEach((base) =>
            sizes.forEach((width) =>
                sizes.forEach((height) => {
                    const window = { width, height };
                    const now = padLayoutFor(base, window);
                    const old = before(base, window);
                    if (now.width !== old.width || now.height !== old.height) {
                        // (one expect per difference only: the loop is large)
                        expect([base, window, now]).toEqual([base, window, old]);
                    }
                    compared += 1;
                }),
            ),
        );
        expect(compared).toBeGreaterThan(3000000);
        // and the one state that changed: no window size
        expect(before(BASE, {})).toEqual({ width: 430, height: 932 });
        expect(padLayoutFor(BASE, {})).toEqual({ width: 430, height: 853 });
    });

    it('a native size that is narrower than an iPhone SE is the width', () => {
        expect(padLayoutFor({ width: 320, height: 568 }, { width: 516, height: 1376 })).toEqual({
            width: 320,
            height: 634,
        });
    });
});

describe('the place of the box of a screen in the window', () => {
    // the layout of the iPads that are not the mini (744 : 375)
    const LAYOUT = { width: 430, height: 853 };

    it('a window of the size of the layout: the box is the window', () => {
        expect(padBoxFor({ width: 430, height: 853 }, LAYOUT)).toEqual({
            left: 0,
            top: 0,
            width: 430,
            height: 853,
            scale: 1,
            below: 0,
        });
    });

    it('a window of the same shape and another size: the box fills it', () => {
        const box = padBoxFor({ width: 860, height: 1706 }, LAYOUT);
        expect(box.scale).toBe(2);
        expect([box.width, box.height, box.below]).toEqual([430, 853, 0]);
        // the box keeps its own size for the layout; its middle is the middle of the window
        expect(box.left + box.width / 2).toBe(860 / 2);
        expect(box.top + box.height / 2).toBe(1706 / 2);
        const small = padBoxFor({ width: 215, height: 426.5 }, LAYOUT);
        expect([small.scale, small.height, small.below]).toEqual([0.5, 853, 0]);
    });

    it('an iPad Pro 12.9 in landscape (2 : 1): the box fills it, 7 points higher than the layout', () => {
        const box = padBoxFor({ width: 512, height: 1024 }, LAYOUT);
        expect(box.scale).toBeCloseTo(512 / 430, 9);
        expect([box.left, box.top, box.width, box.height, box.below]).toEqual([41, 82, 430, 860, 7]);
        expect(box.height * box.scale).toBeCloseTo(1024, 6);
    });

    it('a higher window (the same iPad in portrait): the box is as high as the window, the layout stays', () => {
        const box = padBoxFor({ width: 512, height: 1366 }, LAYOUT);
        expect(box.scale).toBeCloseTo(512 / 430, 9);
        expect(box.width).toBe(430);
        expect(box.height).toBeCloseTo((1366 * 430) / 512, 9);
        expect(box.height * box.scale).toBeCloseTo(1366, 6);
        // what the box has more than the layout: a panel from the end of the screen moves down by it
        expect(box.below).toBeCloseTo((1366 * 430) / 512 - 853, 9);
        expect(box.top + box.height / 2).toBeCloseTo(1366 / 2, 9);
    });

    it('a turn of the iPad: only the height of the box changes', () => {
        const portrait = padBoxFor({ width: 512, height: 1366 }, LAYOUT);
        const landscape = padBoxFor({ width: 512, height: 1024 }, LAYOUT);
        expect(portrait.scale).toBe(landscape.scale);
        expect([portrait.width, portrait.left]).toEqual([landscape.width, landscape.left]);
        expect(portrait.height).toBeGreaterThan(landscape.height);
    });

    it('a height that is less than a point more than the layout is the height of the layout', () => {
        // 372 x 1133 with a layout 375 x 1142 would be 0.1 pt more
        const box = padBoxFor({ width: 430, height: 853.5 }, LAYOUT);
        expect([box.height, box.below]).toEqual([853, 0]);
    });

    it('a lower window: the whole layout, made smaller around the middle of the window', () => {
        const box = padBoxFor({ width: 375, height: 486 }, LAYOUT);
        expect(box.scale).toBeCloseTo(486 / 853, 9);
        expect([box.width, box.height, box.below]).toEqual([430, 853, 0]);
        expect(box.left + box.width / 2).toBe(375 / 2);
        expect(box.top + box.height / 2).toBe(486 / 2);
        // what is drawn fits in the window
        expect(box.width * box.scale).toBeLessThanOrEqual(375);
        expect(box.height * box.scale).toBeLessThanOrEqual(486 + 0.001);
    });

    it('no window size known yet: the box at the size of the layout', () => {
        const whole = { left: 0, top: 0, width: 430, height: 853, scale: 1, below: 0 };
        expect(padBoxFor({ width: 0 }, LAYOUT)).toEqual(whole);
        expect(padBoxFor({ width: 512, height: 1366 }, {})).toEqual({
            left: 0,
            top: 0,
            width: 0,
            height: 0,
            scale: 1,
            below: 0,
        });
    });
});

describe('a screen on the iPad: in the box, and it follows the window while the app runs', () => {
    class Screen extends Component<{ label: string }> {
        static screenName = 'app.Test';

        static options() {
            return { topBar: { visible: false } };
        }

        static contextType = SideSafeAreaContext;

        render() {
            const { label } = this.props;
            return <Text>{`${label} ${(this.context as { below: number }).below}`}</Text>;
        }
    }

    // the layout of the iPads that are not the mini (744 : 375)
    const LAYOUT = { width: 430, height: 853 };
    const NO_INSETS = { left: 0, right: 0 };

    const boxOf = (tree: renderer.ReactTestRenderer) => {
        const native = (tree.toJSON() as any) || {};
        const box = native.children[0];
        const { left, top, width, height, transform } = box.props.style;
        return { native: native.type, left, top, width, height, transform, text: box.children[0].children.join('') };
    };
    const tell = (tree: renderer.ReactTestRenderer, width: number, height: number, left = 0, right = 0) =>
        renderer.act(() =>
            (tree.toJSON() as any).props.onSideSafeAreaChange({ nativeEvent: { left, right, width, height, edge: 0 } }),
        );

    beforeEach(() => {
        apply({ isPad: true, pad: LAYOUT, window: { width: 516, height: 1376 } });
    });

    it('without a layout size and without a side safe area: the screen itself (every phone)', () => {
        expect(withSideInsets(Screen, NO_INSETS, { width: 390, height: 844 }, 0)).toBe(Screen);
        expect(withSideInsets(Screen, NO_INSETS, { width: 390, height: 844 }, 0, undefined)).toBe(Screen);
        expect(withSideInsets(Screen, NO_INSETS, { width: 390, height: 844 }, 0, { width: 0, height: 0 })).toBe(Screen);
    });

    it('is a box as wide as the layout and as high as the window, with the statics of the screen', () => {
        const Wrapped: any = withSideInsets(Screen, NO_INSETS, LAYOUT, 0, LAYOUT);
        expect(Wrapped).not.toBe(Screen);
        expect(Wrapped.screenName).toBe('app.Test');
        expect(Wrapped.options()).toEqual({ topBar: { visible: false } });
        const tree = renderer.create(<Wrapped label="a" />);
        // the window is 516 x 1376: the box is shown 1.2 times as large, and is 1376 / 1.2 high
        const box = boxOf(tree);
        const height = (1376 * 430) / 516;
        expect(box).toMatchObject({ native: 'SideSafeAreaView', left: 43, width: 430 });
        expect(box.height).toBeCloseTo(height, 9);
        expect(box.top).toBeCloseTo((1376 - height) / 2, 9);
        expect(box.transform).toEqual([{ scale: 516 / 430 }]);
        // the screen knows what it has more than the layout
        expect(box.text).toBe(`a ${height - 853}`);
    });

    it('follows the window: a turn of the iPad, a new size; the screen is not made again', () => {
        const Wrapped = withSideInsets(Screen, NO_INSETS, LAYOUT, 0, LAYOUT);
        const tree = renderer.create(<Wrapped label="a" />);
        const screen = tree.root.findByType(Screen).instance;

        // exactly the layout
        tell(tree, 430, 853);
        expect(boxOf(tree)).toMatchObject({ left: 0, top: 0, width: 430, height: 853, text: 'a 0' });
        expect(boxOf(tree).transform).toBeUndefined();

        // landscape on an iPad Pro 12.9: 2 : 1, 7 points higher than the layout (the window has its top inset on
        // the sides there; the box does not move for it)
        tell(tree, 512, 1024, 47, 47);
        expect(boxOf(tree)).toMatchObject({ left: 41, top: 82, width: 430, height: 860, text: 'a 7' });
        expect(boxOf(tree).transform).toEqual([{ scale: 512 / 430 }]);

        // the iPad turns to portrait: the same box, higher
        tell(tree, 512, 1366);
        const portrait = boxOf(tree);
        expect(portrait.transform).toEqual([{ scale: 512 / 430 }]);
        expect([portrait.left, portrait.width]).toEqual([41, 430]);
        expect(portrait.height).toBeCloseTo((1366 * 430) / 512, 9);
        expect(portrait.text).toBe(`a ${(1366 * 430) / 512 - 853}`);

        // and back
        tell(tree, 512, 1024);
        expect(boxOf(tree)).toMatchObject({ left: 41, top: 82, width: 430, height: 860, text: 'a 7' });

        // the smallest window: the whole layout, smaller
        tell(tree, 375, 486);
        const small = boxOf(tree);
        expect(small.transform).toEqual([{ scale: 486 / 853 }]);
        expect([small.width, small.height, small.text]).toEqual([430, 853, 'a 0']);

        expect(tree.root.findByType(Screen).instance).toBe(screen);
    });
});
