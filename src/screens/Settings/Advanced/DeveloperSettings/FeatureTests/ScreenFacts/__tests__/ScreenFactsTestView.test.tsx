/**
 * Feature test: the ScreenFacts page (issue 716).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The page runs here on the real JS layer of the screen facts module (`@common/libs/screenFacts`) and a double of
 * the native module. The double has every function that the real module has: the read calls that the page may
 * reach, and the ones that it must never reach (the window rules of the app, the read by name, the form that
 * blocks the JS thread). After each test: no forbidden function was called, and no listener is left.
 *
 * The jest set-up puts React Native's own mock in the place of NativeEventEmitter: it listens on
 * DeviceEventEmitter. So an event of the module is `DeviceEventEmitter.emit('ScreenFactsChanged', ...)`, and the
 * number of listeners of the page is the number of listeners there.
 */
import React from 'react';
import { DeviceEventEmitter, NativeModules, Text } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';

import { FEATURE_TEST_PAGES } from '../../pages';
import { formatRaw } from '../../components';
import { eventLine, keyFacts, localTime } from '../facts';
import { MAX_LOG_LINES, MAX_PATHS_PER_LINE, RESOLVED_WITHOUT_VALUE, TEXTS } from '../texts';
import ScreenFactsTestView from '..';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: { setString: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));

// (the jest set-up of the app replaces fs)
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

const PAGE = FEATURE_TEST_PAGES.ScreenFacts;
const ID = PAGE.viewTestID;
const NATIVE_EVENT = 'ScreenFactsChanged';

/* Snapshots ==================================================================== */
const iosSnapshot = (changes: any = {}): any => ({
    platform: 'ios',
    seq: 1,
    unit: 'pt',
    window: {
        bounds: { x: 0, y: 0, width: 1180, height: 820 },
        frameOnScreen: { x: 0, y: 0, width: 1180, height: 820 },
        safeAreaInsets: { top: 24, left: 0, bottom: 20, right: 0 },
    },
    screen: {
        bounds: { x: 0, y: 0, width: 1180, height: 820 },
        nativeBoundsPx: { x: 0, y: 0, width: 2360, height: 1640 },
        scale: 2,
        isMainScreen: true,
    },
    statusBar: { hidden: false, frame: { x: 0, y: 0, width: 1180, height: 24 } },
    traits: { userInterfaceIdiom: 1, horizontalSizeClass: 2, verticalSizeClass: 2 },
    scene: {
        activationState: 0,
        interfaceOrientation: 3,
        windowCount: 1,
        effectiveGeometry: { isInteractivelyResizing: false },
    },
    application: { connectedSceneCount: 1 },
    hinge: null,
    device: { model: 'iPad', machine: 'iPad13,16', systemName: 'iPadOS', systemVersion: '27.2' },
    ...changes,
});

const androidSnapshot = (changes: any = {}): any => ({
    platform: 'android',
    seq: 7,
    unit: 'dp',
    window: {
        bounds: { x: 0, y: 0, width: 411, height: 914 },
        frameOnScreen: { x: 0, y: 0, width: 411, height: 914 },
        safeAreaInsets: { top: 48, left: 0, bottom: 24, right: 0 },
        isInMultiWindowMode: true,
    },
    screen: { bounds: { x: 0, y: 0, width: 411, height: 914 }, scale: 2.625, displayId: 0 },
    displays: [{ displayId: 0 }, { displayId: 2 }],
    configuration: { orientation: 1 },
    statusBar: { hidden: false, frame: { x: 0, y: 0, width: 411, height: 48 } },
    hinge: { angleDegrees: 92, maximumRangeDegrees: 360 },
    device: { model: 'Pixel 9 Pro Fold', systemVersion: '16' },
    ...changes,
});

// a change event as the native side sends it
const event = (snapshot: any, changed: string[]) => ({ ...snapshot, changed });

const STATS = { signals: 4, checks: 2, events: 1, checkMilliseconds: 3, listening: true };

/* The double of the native module ==================================================================== */
// the functions that the page may reach (addListener / removeListeners: those of the event emitter)
const ALLOWED = ['getSnapshot', 'getStats', 'getLayoutRules', 'addListener', 'removeListeners'];

type Native = Record<string, jest.Mock>;

const makeNative = (): Native => ({
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getSnapshot: jest.fn((): Promise<any> => Promise.resolve(iosSnapshot())),
    getStats: jest.fn((): Promise<any> => Promise.resolve(STATS)),
    getLayoutRules: jest.fn((): Promise<any> => Promise.resolve({ supported: true, stored: {} })),
    // never from the page
    setLayoutRules: jest.fn((rules: any): Promise<any> => Promise.resolve({ supported: true, stored: rules })),
    getSnapshotSync: jest.fn((): any => iosSnapshot()),
    getRoots: jest.fn((): Promise<any> => Promise.resolve(['screen'])),
    read: jest.fn((): Promise<any> => Promise.resolve({ available: true, value: 1, type: 'd' })),
    measureView: jest.fn((): Promise<any> => Promise.resolve({ found: false })),
});

const nativeError = (code: string, message: string, userInfo: Record<string, unknown>) =>
    Object.assign(new Error(message), { code, userInfo });

const listeners = () => DeviceEventEmitter.listenerCount(NATIVE_EVENT);

/* The page under test ==================================================================== */
describe('the ScreenFacts test page', () => {
    let tree: ReactTestRenderer | undefined;
    let native: Native | undefined;
    let consoleError: jest.SpyInstance;

    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        });
    };

    const mount = async (module: Native | undefined) => {
        native = module;
        if (module) NativeModules.ScreenFactsModule = module;
        else delete NativeModules.ScreenFactsModule;
        act(() => {
            tree = renderer.create(<ScreenFactsTestView />);
        });
        await flush();
    };

    const nodes = (testID: string) => tree!.root.findAll((node) => node.props.testID === testID);
    const has = (testID: string) => nodes(testID).length > 0;
    const text = (testID: string): string => {
        const found = nodes(testID);
        expect([testID, found.length > 0]).toEqual([testID, true]);
        const { children } = found[found.length - 1].props;
        return Array.isArray(children) ? children.join('') : `${children}`;
    };
    const control = (testID: string) => {
        const found = nodes(testID);
        expect([testID, found.length > 0]).toEqual([testID, true]);
        return found[0];
    };
    const press = async (testID: string) => {
        act(() => {
            control(testID).props.onPress();
        });
        await flush();
    };
    const emit = (payload: any) => {
        act(() => {
            DeviceEventEmitter.emit(NATIVE_EVENT, payload);
        });
    };
    const logLines = () => text(`${ID}-log`).split('\n');

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        (Clipboard.setString as jest.Mock).mockReset();
    });

    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;

        // the page left no listener
        expect(listeners()).toBe(0);
        DeviceEventEmitter.removeAllListeners(NATIVE_EVENT);

        // the safety rule of the page, for every test: read calls only
        if (native) {
            const module = native;
            Object.keys(module)
                .filter((name) => !ALLOWED.includes(name))
                .forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));
        }
        native = undefined;
        delete NativeModules.ScreenFactsModule;

        // no React warning (for example a state that is set after the page is gone)
        expect(consoleError.mock.calls).toEqual([]);
        consoleError.mockRestore();
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(ScreenFactsTestView.screenName).toBe(AppScreens.Settings.FeatureTests.ScreenFacts);
        expect(ScreenFactsTestView.screenName).toBe(PAGE.screen);
        expect(ScreenFactsTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id, the module name in the header, the "How to check" block and the note', async () => {
        await mount(makeNative());

        expect(has(PAGE.viewTestID)).toBe(true);
        const header = tree!.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });

        const howTo = nodes(`${ID}-how-to`)[0]
            .findAll((node) => node.type === Text)
            .map((node) => node.props.children)
            .join('\n');
        expect(howTo).toContain('How to check (issue #716)');
        ['a real iPad', 'Split View with another app', 'an external display', 'Full Screen Apps', 'landscape'].forEach(
            (row) => expect([row, howTo.includes(row)]).toEqual([row, true]),
        );
        expect(howTo).toContain('Copy log');
        expect(howTo).toContain('Copy latest snapshot');
        expect(text(`${ID}-note`)).toContain('never changes a layout rule of the app');
    });

    it('has a test id on every control', async () => {
        await mount(makeNative());

        [
            'snapshot-button',
            'copy-snapshot-button',
            'copy-log-button',
            'clear-log-button',
            'stats-button',
            'rules-button',
        ].forEach((name) => expect([name, typeof control(`${ID}-${name}`).props.onPress]).toEqual([name, 'function']));
        ['snapshot-box', 'stats-box', 'rules-box', 'module', 'listening', 'source', 'log-count'].forEach((name) =>
            expect([name, has(`${ID}-${name}`)]).toEqual([name, true]),
        );
    });

    describe('import and mount', () => {
        it('does no native call at import, and does not even look the module up', () => {
            jest.isolateModules(() => {
                const module = makeNative();
                const getter = jest.fn(() => module);
                const { NativeModules: Modules } = require('react-native');
                Object.defineProperty(Modules, 'ScreenFactsModule', { configurable: true, get: getter });

                // eslint-disable-next-line global-require
                const page = require('..').default;
                expect(typeof page).toBe('function');

                expect(getter).not.toHaveBeenCalled();
                Object.keys(module).forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));
                expect(listeners()).toBe(0);

                delete Modules.ScreenFactsModule;
            });
        });

        it('adds one listener and reads one snapshot at mount, and shows the facts', async () => {
            await mount(makeNative());

            expect(listeners()).toBe(1);
            expect(native!.getSnapshot.mock.calls).toEqual([[]]);
            expect(native!.getStats).not.toHaveBeenCalled();
            expect(native!.getLayoutRules).not.toHaveBeenCalled();

            expect(text(`${ID}-module`)).toBe(TEXTS.inThisBuild);
            expect(text(`${ID}-listening`)).toBe('Yes');
            expect(text(`${ID}-source`)).toMatch(/^getSnapshot\(\), seq 1, \d{4}-\d{2}-\d{2}T/);
            expect(text(`${ID}-fact-platform`)).toBe('ios (pt)');
            expect(text(`${ID}-fact-device`)).toBe('iPad iPad13,16 iPadOS 27.2');
            expect(text(`${ID}-fact-window`)).toBe('1180x820');
            expect(text(`${ID}-fact-window-on-screen`)).toBe('0, 0, 1180x820');
            expect(text(`${ID}-fact-safe-area`)).toBe('24, 0, 20, 0');
            expect(text(`${ID}-fact-screen`)).toBe('1180x820 @ 2x');
            expect(text(`${ID}-fact-main-screen`)).toBe('Yes');
            expect(text(`${ID}-fact-idiom`)).toBe('1 (pad)');
            expect(text(`${ID}-fact-size-classes`)).toBe('2 (regular), 2 (regular)');
            expect(text(`${ID}-fact-scene`)).toBe('0 (foregroundActive), 3 (landscapeRight)');
            expect(text(`${ID}-fact-scenes`)).toBe('1, 1');
            expect(text(`${ID}-fact-resizing`)).toBe('No');
            // no Android rows on iOS, no hinge row without a hinge
            expect(has(`${ID}-fact-multi-window`)).toBe(false);
            expect(has(`${ID}-fact-hinge`)).toBe(false);

            // the raw answer of the call
            expect(JSON.parse(text(`${ID}-snapshot-box-result`))).toEqual(iosSnapshot());
            expect(text(`${ID}-snapshot-status`)).toMatch(/^Resolved \(\d+ ms\)$/);
            expect(text(`${ID}-stats-status`)).toBe(TEXTS.callNone);
            expect(text(`${ID}-log-empty`)).toBe(TEXTS.logEmpty);
            expect(text(`${ID}-log-count`)).toBe('0');
        });

        it('shows the Android facts: multi-window, displays, orientation, hinge', async () => {
            const module = makeNative();
            module.getSnapshot.mockResolvedValue(androidSnapshot());
            await mount(module);

            expect(text(`${ID}-fact-platform`)).toBe('android (dp)');
            expect(text(`${ID}-fact-device`)).toBe('Pixel 9 Pro Fold 16');
            expect(text(`${ID}-fact-multi-window`)).toBe('Yes');
            expect(text(`${ID}-fact-displays`)).toBe('2, 0');
            expect(text(`${ID}-fact-orientation`)).toBe('1 (portrait)');
            expect(text(`${ID}-fact-hinge`)).toBe('92°');
            expect(has(`${ID}-fact-idiom`)).toBe(false);
        });

        it('shows the raw error when the snapshot read fails', async () => {
            const module = makeNative();
            module.getSnapshot.mockRejectedValue(
                nativeError('E_SNAPSHOT', 'no window yet', { platform: 'ios', operation: 'getSnapshot' }),
            );
            await mount(module);

            const error = JSON.parse(text(`${ID}-snapshot-box-error`));
            expect(error).toEqual({
                name: 'Error',
                message: 'no window yet',
                code: 'E_SNAPSHOT',
                userInfo: { platform: 'ios', operation: 'getSnapshot' },
            });
            expect(text(`${ID}-snapshot-status`)).toMatch(/^Rejected \(\d+ ms\)$/);
            expect(text(`${ID}-source`)).toBe(TEXTS.noSnapshot);
            // the listener is there all the same
            expect(listeners()).toBe(1);
        });
    });

    describe('the change log', () => {
        it('adds one line per event: time, seq, changed groups, window, diff with the event before', async () => {
            await mount(makeNative());

            emit(event(iosSnapshot({ seq: 2 }), ['application', 'screen', 'traits', 'window']));
            let lines = logLines();
            expect(lines).toHaveLength(1);
            expect(lines[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2} \| seq 2 \| /);
            expect(lines[0]).toContain(' | seq 2 | changed: application, screen, traits, window | window 1180x820 | ');
            expect(lines[0]).toMatch(/ \| first event of the listener$/);

            // Split View: the window gets narrower
            const narrow = iosSnapshot({
                seq: 3,
                window: { ...iosSnapshot().window, bounds: { x: 0, y: 0, width: 694, height: 820 } },
                traits: { ...iosSnapshot().traits, horizontalSizeClass: 1 },
            });
            emit(event(narrow, ['traits', 'window']));
            lines = logLines();
            expect(lines).toHaveLength(2);
            expect(lines[1]).toContain('| seq 3 | changed: traits, window | window 694x820 | diff: ');
            expect(lines[1]).toMatch(/\| diff: traits\.horizontalSizeClass, window\.bounds\.width$/);
            expect(text(`${ID}-log-count`)).toBe('2');

            // the rows follow the newest snapshot
            expect(text(`${ID}-source`)).toMatch(/^change event, seq 3, /);
            expect(text(`${ID}-fact-window`)).toBe('694x820');
            expect(text(`${ID}-fact-size-classes`)).toBe('1 (compact), 2 (regular)');

            // an event with the same facts (a hinge step below 10 degrees has the same seq): "diff: none"
            emit(event(narrow, ['traits']));
            expect(logLines()[2]).toContain('| diff: none');
        });

        it('shows at most MAX_PATHS_PER_LINE paths of the diff, with the count of the others', async () => {
            await mount(makeNative());
            const values = (value: number) => {
                const process: Record<string, number> = {};
                for (let i = 0; i < MAX_PATHS_PER_LINE + 3; i++) process[`f${String(i).padStart(2, '0')}`] = value;
                return process;
            };
            emit(event(iosSnapshot({ seq: 2, process: values(0) }), ['process']));
            emit(event(iosSnapshot({ seq: 3, process: values(1) }), ['process']));

            const line = logLines()[1];
            expect(line).toContain('diff: process.f00, process.f01');
            expect(line).toContain(`process.f${String(MAX_PATHS_PER_LINE - 1).padStart(2, '0')} … (+3 more)`);
            expect(line).not.toContain(`process.f${String(MAX_PATHS_PER_LINE).padStart(2, '0')}`);
        });

        it('keeps at most MAX_LOG_LINES lines: the oldest go, and the count says how many went', async () => {
            await mount(makeNative());
            for (let seq = 1; seq <= MAX_LOG_LINES + 5; seq++) {
                emit(event(iosSnapshot({ seq }), ['window']));
            }

            const lines = logLines();
            expect(lines).toHaveLength(MAX_LOG_LINES);
            expect(lines[0]).toContain('| seq 6 |');
            expect(lines[MAX_LOG_LINES - 1]).toContain(`| seq ${MAX_LOG_LINES + 5} |`);
            expect(text(`${ID}-log-count`)).toBe(`${MAX_LOG_LINES} (5 older lines not kept)`);
        });

        it('copies the log with a first line that names the device', async () => {
            await mount(makeNative());
            await press(`${ID}-copy-log-button`);
            expect(Clipboard.setString).not.toHaveBeenCalled();
            expect(text(`${ID}-copy-log-status`)).toBe(TEXTS.nothingToCopy);

            emit(event(iosSnapshot({ seq: 2 }), ['window']));
            emit(event(iosSnapshot({ seq: 3, window: null }), ['window']));
            const shown = logLines();
            await press(`${ID}-copy-log-button`);

            expect(Clipboard.setString).toHaveBeenCalledTimes(1);
            expect((Clipboard.setString as jest.Mock).mock.calls[0][0]).toBe(
                ['Screen facts change log, ios iPad iPad13,16 27.2, 2 lines', ...shown].join('\n'),
            );
            expect(shown[1]).toContain('| window - |');
            expect(text(`${ID}-copy-log-status`)).toBe(TEXTS.copiedLog);
        });

        it('says so when the copy fails, with the raw error', async () => {
            await mount(makeNative());
            emit(event(iosSnapshot({ seq: 2 }), ['window']));
            (Clipboard.setString as jest.Mock).mockImplementation(() => {
                throw new Error('no clipboard');
            });
            await press(`${ID}-copy-log-button`);
            expect(text(`${ID}-copy-log-status`)).toContain('Copy failed');
            expect(text(`${ID}-copy-log-status`)).toContain('no clipboard');
        });

        it('clears the log; the next line still has the diff with the event before', async () => {
            await mount(makeNative());
            emit(event(iosSnapshot({ seq: 2 }), ['window']));
            await press(`${ID}-copy-log-button`);
            await press(`${ID}-clear-log-button`);

            expect(has(`${ID}-log`)).toBe(false);
            expect(text(`${ID}-log-empty`)).toBe(TEXTS.logEmpty);
            expect(text(`${ID}-log-count`)).toBe('0');
            expect(text(`${ID}-copy-log-status`)).toBe('');

            emit(event(iosSnapshot({ seq: 3, screen: { ...iosSnapshot().screen, isMainScreen: false } }), ['screen']));
            expect(logLines()).toHaveLength(1);
            expect(logLines()[0]).toContain('| diff: screen.isMainScreen');
            expect(text(`${ID}-fact-main-screen`)).toBe('No');
        });
    });

    describe('copy of the snapshot, stats and layout rules', () => {
        it('copies the newest snapshot as raw JSON', async () => {
            await mount(makeNative());
            await press(`${ID}-copy-snapshot-button`);
            expect((Clipboard.setString as jest.Mock).mock.calls).toEqual([[formatRaw(iosSnapshot())]]);
            expect(text(`${ID}-copy-snapshot-status`)).toBe(TEXTS.copiedSnapshot);

            const moved = event(iosSnapshot({ seq: 4, screen: { ...iosSnapshot().screen, isMainScreen: false } }), [
                'screen',
            ]);
            emit(moved);
            await press(`${ID}-copy-snapshot-button`);
            expect((Clipboard.setString as jest.Mock).mock.calls[1][0]).toBe(formatRaw(moved));
        });

        it('reads the snapshot again on a tap', async () => {
            await mount(makeNative());
            native!.getSnapshot.mockResolvedValue(iosSnapshot({ seq: 9 }));
            await press(`${ID}-snapshot-button`);

            expect(native!.getSnapshot).toHaveBeenCalledTimes(2);
            expect(JSON.parse(text(`${ID}-snapshot-box-result`)).seq).toBe(9);
            expect(text(`${ID}-source`)).toMatch(/^getSnapshot\(\), seq 9, /);
        });

        it('reads the stats and the layout rules on a tap, and shows them raw', async () => {
            await mount(makeNative());
            await press(`${ID}-stats-button`);
            await press(`${ID}-rules-button`);

            expect(native!.getStats.mock.calls).toEqual([[]]);
            expect(native!.getLayoutRules.mock.calls).toEqual([[]]);
            expect(JSON.parse(text(`${ID}-stats-box-result`))).toEqual(STATS);
            expect(JSON.parse(text(`${ID}-rules-box-result`))).toEqual({ supported: true, stored: {} });
            expect(text(`${ID}-stats-status`)).toMatch(/^Resolved \(\d+ ms\)$/);
        });

        it('shows the raw error of the stats', async () => {
            await mount(makeNative());
            native!.getStats.mockRejectedValue(nativeError('E_STATS', 'stats failed', { platform: 'android' }));
            await press(`${ID}-stats-button`);

            expect(text(`${ID}-stats-box-error`)).toContain('"code": "E_STATS"');
            expect(text(`${ID}-stats-status`)).toMatch(/^Rejected/);
        });

        it('one tap is one call: a second tap while the call is on its way does nothing', async () => {
            await mount(makeNative());
            let resolve: (value: any) => void = () => {};
            native!.getStats.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );
            act(() => {
                control(`${ID}-stats-button`).props.onPress();
                control(`${ID}-stats-button`).props.onPress();
            });
            await flush();
            expect(text(`${ID}-stats-status`)).toBe(TEXTS.callRunning);
            expect(control(`${ID}-stats-button`).props.isDisabled).toBe(true);
            expect(native!.getStats).toHaveBeenCalledTimes(1);

            await act(async () => resolve(STATS));
            await flush();
            expect(text(`${ID}-stats-status`)).toMatch(/^Resolved/);
        });
    });

    describe('without the module in the build', () => {
        it('renders, says "not in this build", adds no listener, and every call shows its answer', async () => {
            await mount(undefined);

            expect(text(`${ID}-module`)).toBe(TEXTS.notInThisBuild);
            expect(text(`${ID}-listening`)).toBe('No');
            expect(listeners()).toBe(0);
            expect(text(`${ID}-log-empty`)).toBe(TEXTS.logNoModule);
            expect(text(`${ID}-snapshot-box-result`)).toBe(RESOLVED_WITHOUT_VALUE);
            expect(text(`${ID}-source`)).toBe(TEXTS.noSnapshot);

            await press(`${ID}-stats-button`);
            expect(text(`${ID}-stats-box-result`)).toBe(RESOLVED_WITHOUT_VALUE);
            await press(`${ID}-rules-button`);
            expect(JSON.parse(text(`${ID}-rules-box-result`))).toEqual({ supported: false, stored: {} });

            await press(`${ID}-copy-snapshot-button`);
            expect(text(`${ID}-copy-snapshot-status`)).toBe(TEXTS.nothingToCopy);
            expect(Clipboard.setString).not.toHaveBeenCalled();
        });

        it('a module of an older build without the snapshot call counts as "not in this build"', async () => {
            const module = makeNative();
            delete module.getSnapshot;
            await mount(module);

            expect(text(`${ID}-module`)).toBe(TEXTS.notInThisBuild);
            expect(listeners()).toBe(0);
        });
    });

    describe('leaving the page', () => {
        it('removes the listener, and an event or a call that ends later sets no state', async () => {
            await mount(makeNative());
            let resolve: (value: any) => void = () => {};
            native!.getSnapshot.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );
            await press(`${ID}-snapshot-button`);
            expect(listeners()).toBe(1);

            const calls = () => ALLOWED.map((name) => native![name].mock.calls.length);
            const before = calls();
            act(() => tree!.unmount());
            tree = undefined;
            expect(listeners()).toBe(0);
            expect(calls()).toEqual(before);

            DeviceEventEmitter.emit(NATIVE_EVENT, event(iosSnapshot({ seq: 5 }), ['window']));
            await act(async () => resolve(iosSnapshot({ seq: 5 })));
            for (let i = 0; i < 10; i++) await Promise.resolve();
            expect(calls()).toEqual(before);
            // the check after each test: no console.error (no state after unmount)
        });
    });

    describe('the text of the page', () => {
        it('gives the local time as ISO 8601 with the offset, the same moment', () => {
            const date = new Date(Date.UTC(2026, 11, 7, 22, 15, 1, 23));
            const shown = localTime(date);
            expect(shown).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
            expect(new Date(shown).getTime()).toBe(date.getTime());
        });

        it('makes rows only for the facts that the snapshot has', () => {
            const facts = keyFacts({
                platform: 'ios',
                seq: 1,
                unit: 'pt',
                window: null,
                screen: {},
                device: {},
            } as any);
            expect(facts.map((fact) => [fact.key, fact.value])).toEqual([
                ['platform', 'ios (pt)'],
                ['device', ''],
                ['window', '-'],
                ['window-on-screen', '-'],
                ['safe-area', '-'],
                ['screen', '- @ ?x'],
            ]);
        });

        it('names a raw number that it knows, and keeps one that it does not know', () => {
            const facts = keyFacts(iosSnapshot({ traits: { userInterfaceIdiom: 42, horizontalSizeClass: 1 } }));
            const value = (key: string) => facts.find((fact) => fact.key === key)?.value;
            expect(value('idiom')).toBe('42');
            expect(value('size-classes')).toBe('1 (compact)');
        });

        it('a line of an event without changed groups and without a window', () => {
            const line = eventLine({ platform: 'ios', seq: 4 } as any, undefined, new Date(0));
            expect(line).toMatch(/\| seq 4 \| changed: - \| window - \| first event of the listener$/);
        });
    });

    describe('the source of the page', () => {
        const folder = path.join(__dirname, '..');
        const sources: Array<{ name: string; text: string }> = fs
            .readdirSync(folder)
            .filter((name: string) => /\.(ts|tsx)$/.test(name))
            .map((name: string) => ({ name, text: fs.readFileSync(path.join(folder, name), 'utf8') }));

        it('only reads: never the window rules, never the native module, the layer in one file', () => {
            expect(sources.map((source) => source.name).sort()).toEqual([
                'ScreenFactsTestView.tsx',
                'facts.ts',
                'index.ts',
                'styles.tsx',
                'texts.ts',
            ]);

            sources.forEach(({ name, text: source }) => {
                [
                    'setLayoutRules',
                    'resetLayoutRules',
                    'NativeModules',
                    'ScreenFactsModule',
                    'getSnapshotSync',
                    'measureView',
                    'readValue',
                    'getRoots',
                ].forEach((word) => expect([name, word, source.includes(word)]).toEqual([name, word, false]));
                // no read by name (ScreenFacts.read)
                expect([name, /ScreenFacts\.read\b/.test(source)]).toEqual([name, false]);
                // only facts.ts imports the layer
                expect([name, source.includes('@common/libs/screenFacts')]).toEqual([name, name === 'facts.ts']);
            });

            // the calls of the layer, all of them
            const facts = sources.find((source) => source.name === 'facts.ts')!.text;
            expect(facts.match(/ScreenFacts\.\w+\(/g)).toEqual([
                'ScreenFacts.isAvailable(',
                'ScreenFacts.getSnapshot(',
                'ScreenFacts.getStats(',
                'ScreenFacts.getLayoutRules(',
                'ScreenFacts.addListener(',
                'ScreenFacts.diff(',
            ]);
        });

        // A new import (a service, the store, the vault) fails here until it is added, and so is seen in a review.
        it('imports only the modules of this list, each file its own', () => {
            const allowed: Record<string, string[]> = {
                'ScreenFactsTestView.tsx': [
                    'react',
                    'react-native',
                    '@common/constants',
                    '@common/helpers/clipboard',
                    '@components/General',
                    '@screens/Settings/SettingsSection',
                    '../components',
                    '../pages',
                    './facts',
                    './facts',
                    './texts',
                    './styles',
                ],
                'facts.ts': ['@common/libs/screenFacts', '@common/libs/screenFacts', './texts'],
                'index.ts': ['./ScreenFactsTestView'],
                'styles.tsx': ['@services/StyleService', '@theme'],
                'texts.ts': [],
            };
            // `import ... from 'x'`, `export ... from 'x'`, `import 'x'`, `import('x')`, `require('x')`
            const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`]+)\1/g;

            expect(Object.keys(allowed).sort()).toEqual(sources.map((source) => source.name).sort());
            sources.forEach(({ name, text: source }) => {
                const imported = Array.from(source.matchAll(specifier), (match: RegExpMatchArray) => match[2]);
                expect([name, imported]).toEqual([name, allowed[name]]);
                expect([name, /\brequire\s*\(|\bimport\s*\(/.test(source)]).toEqual([name, false]);
                // from React Native: components only
                const reactNative = source.match(/import\s*{([^}]*)}\s*from\s*'react-native'/);
                if (reactNative) {
                    const names = reactNative[1].split(',').map((part) => part.trim());
                    expect([name, names.filter((part) => part !== '')]).toEqual([name, ['Text', 'View']]);
                }
            });
            const refused = /^(@common\/libs\/vault|@store|@services\/(?!StyleService$).*)(\/|$)/;
            Object.values(allowed).forEach((modules) =>
                modules.forEach((module) => expect([module, refused.test(module)]).toEqual([module, false])),
            );
        });
    });
});
