import { DeviceEventEmitter, NativeModules } from 'react-native';

import ScreenFacts, {
    HingeStatus,
    InterfaceOrientationMask,
    ScreenFactsSnapshot,
    SizeClass,
    VerticalBarEdge,
} from '../screenFacts';

const NATIVE_EVENT = 'ScreenFactsChanged';

const iosSnapshot = (changes: any = {}): ScreenFactsSnapshot => ({
    platform: 'ios',
    seq: 1,
    unit: 'pt',
    window: {
        bounds: { x: 0, y: 0, width: 402, height: 874 },
        frameOnScreen: { x: 0, y: 0, width: 402, height: 874 },
        safeAreaInsets: { top: 62, left: 0, bottom: 34, right: 0 },
    },
    screen: {
        bounds: { x: 0, y: 0, width: 402, height: 874 },
        nativeBoundsPx: { x: 0, y: 0, width: 1206, height: 2622 },
        scale: 3,
    },
    statusBar: { hidden: false, frame: { x: 0, y: 0, width: 402, height: 62 } },
    traits: { horizontalSizeClass: 1, verticalSizeClass: 2, verticalBarEdge: 0 },
    verticalBar: { windowEdge: 0, sceneEdge: 0, screenEdge: 0 },
    hinge: null,
    device: { model: 'iPhone', systemName: 'iOS', systemVersion: '27.2' },
    ...changes,
});

// the same names, units and forms as iOS for what both have; pixels only under a name that ends in Px
const androidSnapshot = (changes: any = {}): ScreenFactsSnapshot => ({
    platform: 'android',
    seq: 1,
    unit: 'dp',
    density: 2.625,
    window: {
        bounds: { x: 0, y: 0, width: 1080 / 2.625, height: 2400 / 2.625 },
        boundsPx: { x: 0, y: 0, width: 1080, height: 2400 },
        frameOnScreen: { x: 0, y: 0, width: 1080 / 2.625, height: 2400 / 2.625 },
        safeAreaInsets: { top: 48, left: 0, bottom: 24, right: 0 },
        safeAreaInsetsPx: { top: 126, left: 0, bottom: 63, right: 0 },
    },
    screen: {
        bounds: { x: 0, y: 0, width: 1080 / 2.625, height: 2400 / 2.625 },
        nativeBoundsPx: { x: 0, y: 0, width: 1080, height: 2400 },
        scale: 2.625,
    },
    statusBar: { hidden: false, frame: { x: 0, y: 0, width: 1080 / 2.625, height: 48 }, heightPx: 126 },
    insetsPx: {
        types: {
            navigationBars: { insetsIgnoringVisibility: { top: 0, left: 0, bottom: 63, right: 0 } },
            tappableElement: { insetsIgnoringVisibility: { top: 126, left: 0, bottom: 0, right: 0 } },
        },
    },
    hinge: null,
    device: { model: 'Pixel 9', systemName: 'Android', systemVersion: '16' },
    ...changes,
});

const makeNative = () => ({
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getSnapshot: jest.fn((): Promise<any> => Promise.resolve(iosSnapshot())),
    getSnapshotSync: jest.fn((): any => iosSnapshot()),
    getRoots: jest.fn((): Promise<any> => Promise.resolve(['screen', 'window', 'rootView'])),
    read: jest.fn((): Promise<any> => Promise.resolve({ available: true, value: 3, type: 'd' })),
    getLayoutRules: jest.fn((): Promise<any> => Promise.resolve({ supported: true, stored: {} })),
    setLayoutRules: jest.fn((rules: any): Promise<any> => Promise.resolve({ supported: true, stored: rules })),
    measureView: jest.fn((): Promise<any> => Promise.resolve({ found: false })),
    getStats: jest.fn((): Promise<any> => Promise.resolve({ signals: 4, checks: 2, events: 1, checkMilliseconds: 3 })),
});

const nativeEvent = (snapshot: any) => DeviceEventEmitter.emit(NATIVE_EVENT, snapshot);

// The jest set-up of this repository puts React Native's own mock in the place of NativeEventEmitter: it listens on
// DeviceEventEmitter and does not call addListener / removeListeners of the native module. So "does the wrapper
// listen to the native module" is the number of listeners here.
const nativeListeners = () => DeviceEventEmitter.listenerCount(NATIVE_EVENT);

describe('ScreenFacts', () => {
    let native: ReturnType<typeof makeNative>;

    beforeEach(() => {
        native = makeNative();
        NativeModules.ScreenFactsModule = native;
    });

    afterEach(() => {
        DeviceEventEmitter.removeAllListeners(NATIVE_EVENT);
        delete NativeModules.ScreenFactsModule;
    });

    describe('dormant', () => {
        it('does not touch the native module at import', () => {
            jest.isolateModules(() => {
                const getter = jest.fn(() => native);
                const { NativeModules: Modules } = require('react-native');
                const before = Object.getOwnPropertyDescriptor(Modules, 'ScreenFactsModule');
                Object.defineProperty(Modules, 'ScreenFactsModule', { configurable: true, get: getter });

                const lib = require('../screenFacts').default;
                expect(getter).not.toHaveBeenCalled();
                Object.values(native).forEach((mock) => expect(mock).not.toHaveBeenCalled());

                // the helpers that only work on a snapshot do not touch it either
                lib.diff(iosSnapshot(), iosSnapshot({ seq: 2 }));
                lib.pixelsToLayoutUnits(iosSnapshot(), { top: 1 });
                lib.androidNavigationModeOf(androidSnapshot());
                lib.verticalBarEdgeOf(iosSnapshot());
                expect(getter).not.toHaveBeenCalled();

                if (before) {
                    Object.defineProperty(Modules, 'ScreenFactsModule', before);
                } else {
                    delete Modules.ScreenFactsModule;
                }
            });
        });

        it('is not imported by any file of the app (but its test page)', () => {
            const fs = require('fs');
            const path = require('path');
            const root = path.resolve(__dirname, '../../..');
            const users: string[] = [];
            // One folder may use it: the test page of the developer panel (issue 716). The page only reads (a
            // snapshot, the stats, the change event while it is open); its own tests check that.
            const testPage = path.join(root, 'screens/Settings/Advanced/DeveloperSettings/FeatureTests/ScreenFacts');

            const walk = (dir: string) => {
                fs.readdirSync(dir, { withFileTypes: true }).forEach((entry: any) => {
                    const file = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name !== '__tests__' && entry.name !== 'node_modules' && file !== testPage) {
                            walk(file);
                        }
                    } else if (
                        /\.(ts|tsx|js)$/.test(entry.name) &&
                        file !== path.join(root, 'common/libs/screenFacts.ts')
                    ) {
                        const source = fs.readFileSync(file, 'utf8');
                        if (/screenFacts|ScreenFactsModule|ScreenFactsChanged/.test(source)) {
                            users.push(path.relative(root, file));
                        }
                    }
                });
            };
            walk(root);
            expect(users).toEqual([]);
            // the folder of the test page is there (a wrong path would make the line above pass for nothing)
            expect(fs.existsSync(testPage)).toBe(true);

            const index = fs.readFileSync(path.resolve(root, '../index.js'), 'utf8');
            expect(index).not.toMatch(/screenFacts/i);
        });
    });

    describe('a binary without the module', () => {
        beforeEach(() => {
            delete NativeModules.ScreenFactsModule;
        });

        it('gives values that say so, and never throws', async () => {
            expect(ScreenFacts.isAvailable()).toBe(false);
            expect(await ScreenFacts.getSnapshot()).toBeUndefined();
            expect(ScreenFacts.getSnapshotSync()).toBeUndefined();
            expect(await ScreenFacts.getRoots()).toEqual([]);
            expect(await ScreenFacts.read('screen', 'scale')).toEqual({ available: false, reason: 'notSupported' });
            expect(await ScreenFacts.readValue('screen', 'scale')).toBeUndefined();
            expect(await ScreenFacts.getLayoutRules()).toEqual({ supported: false, stored: {} });
            const none = { supported: false, stored: {} };
            expect(await ScreenFacts.setLayoutRules({ padShortSideMin: 700 })).toEqual(none);
            expect(await ScreenFacts.resetLayoutRules()).toEqual({ supported: false, stored: {} });
            expect(await ScreenFacts.measureView(12)).toEqual({ found: false });
            expect(await ScreenFacts.getStats()).toBeUndefined();

            const handler = jest.fn();
            const remove = ScreenFacts.addListener(handler);
            expect(nativeListeners()).toBe(0);
            nativeEvent(iosSnapshot());
            expect(handler).not.toHaveBeenCalled();
            remove();
        });
    });

    describe('snapshot', () => {
        it('gives the snapshot of the native module as it is', async () => {
            const snapshot = iosSnapshot({ seq: 7, extra: { anything: [1, 2, 3] } });
            native.getSnapshot.mockResolvedValueOnce(snapshot);
            expect(ScreenFacts.isAvailable()).toBe(true);
            expect(await ScreenFacts.getSnapshot()).toBe(snapshot);
            expect(native.getSnapshot).toHaveBeenCalledTimes(1);

            const android = androidSnapshot();
            native.getSnapshot.mockResolvedValueOnce(android);
            expect(await ScreenFacts.getSnapshot()).toBe(android);
        });

        it('gives undefined for an answer that is no snapshot', async () => {
            const answers = [null, undefined, 'text', 42, [], {}, { platform: 'web' }, { window: {} }];
            for (const answer of answers) {
                native.getSnapshot.mockResolvedValueOnce(answer);
                expect(await ScreenFacts.getSnapshot()).toBeUndefined();
                native.getSnapshotSync.mockReturnValueOnce(answer);
                expect(ScreenFacts.getSnapshotSync()).toBeUndefined();
            }
        });

        it('has a form that answers at once', () => {
            const snapshot = androidSnapshot({ seq: 3 });
            native.getSnapshotSync.mockReturnValueOnce(snapshot);
            expect(ScreenFacts.getSnapshotSync()).toBe(snapshot);
            expect(native.getSnapshot).not.toHaveBeenCalled();
        });

        it('gives undefined when the form that answers at once fails (remote debugger)', () => {
            native.getSnapshotSync.mockImplementationOnce(() => {
                throw new Error('Calling synchronous methods on native modules is not supported in Chrome');
            });
            expect(ScreenFacts.getSnapshotSync()).toBeUndefined();
        });
    });

    describe('change event', () => {
        it('calls the handler with each snapshot of the native side, with the groups that changed', () => {
            const handler = jest.fn();
            const remove = ScreenFacts.addListener(handler);
            expect(nativeListeners()).toBe(1);

            const first = iosSnapshot({ seq: 1, changed: ['device', 'screen', 'window'] });
            const second = iosSnapshot({
                seq: 2,
                window: { bounds: null, frameOnScreen: null, safeAreaInsets: null },
                changed: ['window'],
            });
            nativeEvent(first);
            nativeEvent(second);
            expect(handler).toHaveBeenCalledTimes(2);
            expect(handler).toHaveBeenNthCalledWith(1, first);
            expect(handler).toHaveBeenNthCalledWith(2, second);

            remove();
            expect(nativeListeners()).toBe(0);
            nativeEvent(iosSnapshot({ seq: 3 }));
            expect(handler).toHaveBeenCalledTimes(2);
            // a second call of the remove function does nothing
            remove();
            expect(nativeListeners()).toBe(0);
        });

        it('gives an empty `changed` for an event without a valid list', () => {
            const handler = jest.fn();
            const remove = ScreenFacts.addListener(handler);
            nativeEvent(iosSnapshot());
            nativeEvent(iosSnapshot({ changed: 'window' }));
            nativeEvent(iosSnapshot({ changed: ['window', 3, null, 'traits'] }));
            expect(handler.mock.calls.map((call) => call[0].changed)).toEqual([[], [], ['window', 'traits']]);
            remove();
        });

        it('calls a listener for groups only when one of its groups changed', () => {
            const layout = jest.fn();
            const all = jest.fn();
            const removeLayout = ScreenFacts.addListener(layout, ['window', 'traits']);
            const removeAll = ScreenFacts.addListener(all);

            // power, accessibility and the application state are no layout facts
            nativeEvent(iosSnapshot({ seq: 2, changed: ['process'] }));
            nativeEvent(iosSnapshot({ seq: 3, changed: ['accessibility', 'application'] }));
            expect(layout).not.toHaveBeenCalled();
            expect(all).toHaveBeenCalledTimes(2);

            nativeEvent(iosSnapshot({ seq: 4, changed: ['process', 'window'] }));
            nativeEvent(iosSnapshot({ seq: 5, changed: ['traits'] }));
            expect(layout).toHaveBeenCalledTimes(2);
            expect(layout.mock.calls[0][0].seq).toBe(4);
            // an event without a list is not for a listener of groups
            nativeEvent(iosSnapshot({ seq: 6 }));
            expect(layout).toHaveBeenCalledTimes(2);
            expect(all).toHaveBeenCalledTimes(5);

            // a list of groups that is not valid: every event
            const loose = jest.fn();
            const removeLoose = ScreenFacts.addListener(loose, 'window' as any);
            nativeEvent(iosSnapshot({ seq: 7, changed: ['process'] }));
            expect(loose).toHaveBeenCalledTimes(1);

            removeLayout();
            removeAll();
            removeLoose();
        });

        it('keeps the other listeners when one is removed', () => {
            const one = jest.fn();
            const two = jest.fn();
            const removeOne = ScreenFacts.addListener(one);
            const removeTwo = ScreenFacts.addListener(two);
            expect(nativeListeners()).toBe(2);
            removeOne();
            nativeEvent(iosSnapshot());
            expect(one).not.toHaveBeenCalled();
            expect(two).toHaveBeenCalledTimes(1);
            removeTwo();
        });

        it('does not call the handler for an event that is no snapshot', () => {
            const handler = jest.fn();
            const remove = ScreenFacts.addListener(handler);
            [null, undefined, 'text', 42, [], {}, { platform: 'web' }].forEach((event) => nativeEvent(event));
            expect(handler).not.toHaveBeenCalled();
            remove();
        });

        it('takes only a function as a handler', () => {
            [null, undefined, 'handler', 42, {}].forEach((handler: any) => {
                const remove = ScreenFacts.addListener(handler);
                expect(nativeListeners()).toBe(0);
                expect(() => nativeEvent(iosSnapshot())).not.toThrow();
                remove();
            });
        });
    });

    describe('read by name', () => {
        it('gives the value of the native side', async () => {
            expect(await ScreenFacts.read('screen', 'scale')).toEqual({ available: true, value: 3, type: 'd' });
            expect(native.read).toHaveBeenCalledWith('screen', 'scale');
            expect(await ScreenFacts.readValue('screen', 'scale')).toBe(3);

            const insets = { top: 62, left: 0, bottom: 34, right: 0 };
            native.read.mockResolvedValueOnce({ available: true, value: insets, type: '{UIEdgeInsets=dddd}' });
            expect(await ScreenFacts.readValue('window', 'safeAreaInsets')).toEqual(insets);

            // a property that has no value now
            native.read.mockResolvedValueOnce({ available: true, type: '@"NSString"' });
            expect(await ScreenFacts.read('screenTraitCollection', 'preferredContentSizeCategory')).toEqual({
                available: true,
                value: null,
                type: '@"NSString"',
            });
            native.read.mockResolvedValueOnce({ available: true, value: false, type: 'B' });
            expect(await ScreenFacts.readValue('window', 'isHidden')).toBe(false);
        });

        it('gives the refusal of the native side', async () => {
            const reasons = [
                'unknownRoot',
                'invalidName',
                'privateName',
                'noObject',
                'notAProperty',
                'hasArguments',
                'unsupportedType',
                'notPublicApi',
                'unsupportedOs',
                'notAllowed',
                'exception',
            ];
            for (const reason of reasons) {
                native.read.mockResolvedValueOnce({ available: false, reason });
                expect(await ScreenFacts.read('screen', '_private')).toEqual({ available: false, reason });
                native.read.mockResolvedValueOnce({ available: false, reason });
                expect(await ScreenFacts.readValue('screen', '_private')).toBeUndefined();
            }
            native.read.mockResolvedValueOnce({ available: false, reason: 'unsupportedType', type: '@"UIScreenMode"' });
            expect(await ScreenFacts.read('screen', 'currentMode')).toEqual({
                available: false,
                reason: 'unsupportedType',
                type: '@"UIScreenMode"',
            });
        });

        it('passes bad input to the native side, which refuses it', async () => {
            const bad: any[] = [undefined, null, '', '_ivar', 'a.b', 'valueForKey:', 42, {}, [], true];
            for (const name of bad) {
                native.read.mockResolvedValueOnce({ available: false, reason: 'invalidName' });
                expect(await ScreenFacts.read('screen', name)).toEqual({ available: false, reason: 'invalidName' });
                native.read.mockResolvedValueOnce({ available: false, reason: 'unknownRoot' });
                expect(await ScreenFacts.read(name, 'scale')).toEqual({ available: false, reason: 'unknownRoot' });
            }
        });

        it('never rejects and never gives an answer without a form', async () => {
            native.read.mockRejectedValueOnce(new Error('native failure'));
            expect(await ScreenFacts.read('screen', 'scale')).toEqual({ available: false, reason: 'exception' });
            native.read.mockImplementationOnce(() => {
                throw new Error('native failure');
            });
            expect(await ScreenFacts.read('screen', 'scale')).toEqual({ available: false, reason: 'exception' });
            const answers = [null, undefined, 'text', 42, [], {}, { available: 'yes' }, { value: 3 }];
            for (const answer of answers) {
                native.read.mockResolvedValueOnce(answer);
                expect(await ScreenFacts.read('screen', 'scale')).toEqual({ available: false, reason: 'exception' });
            }
            native.read.mockResolvedValueOnce({ available: false });
            expect(await ScreenFacts.read('screen', 'scale')).toEqual({ available: false, reason: 'exception' });
        });

        it('lists the roots', async () => {
            expect(await ScreenFacts.getRoots()).toEqual(['screen', 'window', 'rootView']);
            native.getRoots.mockResolvedValueOnce(['screen', 42, null, 'rootView']);
            expect(await ScreenFacts.getRoots()).toEqual(['screen', 'rootView']);
            native.getRoots.mockResolvedValueOnce(null);
            expect(await ScreenFacts.getRoots()).toEqual([]);
        });
    });

    describe('layout rules', () => {
        it('gives the rules to the native side and returns what is stored', async () => {
            const rules = {
                padShortSideMin: 700,
                padLayoutSize: { width: 402, height: 874 },
                orientationMask: InterfaceOrientationMask.allButUpsideDown,
            };
            expect(await ScreenFacts.setLayoutRules(rules)).toEqual({ supported: true, stored: rules });
            expect(native.setLayoutRules).toHaveBeenCalledWith(rules);

            native.getLayoutRules.mockResolvedValueOnce({ supported: true, stored: rules });
            expect(await ScreenFacts.getLayoutRules()).toEqual({ supported: true, stored: rules });
        });

        it('removes everything with an empty object', async () => {
            expect(await ScreenFacts.resetLayoutRules()).toEqual({ supported: true, stored: {} });
            expect(native.setLayoutRules).toHaveBeenCalledWith({});
        });

        it('gives an empty object to the native side for rules that are no object', async () => {
            const bad: any[] = [undefined, null, 'rules', 42, [], true];
            for (const rules of bad) {
                native.setLayoutRules.mockClear();
                await ScreenFacts.setLayoutRules(rules);
                expect(native.setLayoutRules).toHaveBeenCalledWith({});
            }
        });

        it('says "not supported" for Android and for an answer without a form', async () => {
            native.getLayoutRules.mockResolvedValueOnce({ supported: false, stored: {} });
            expect(await ScreenFacts.getLayoutRules()).toEqual({ supported: false, stored: {} });
            const answers = [null, undefined, 'text', 42, [], {}, { supported: 'yes' }, { stored: null }];
            for (const answer of answers) {
                native.getLayoutRules.mockResolvedValueOnce(answer);
                expect(await ScreenFacts.getLayoutRules()).toEqual({ supported: false, stored: {} });
            }
        });
    });

    describe('one view, stats', () => {
        it('measureView: the answer of the native side, in one form', async () => {
            const measure = {
                found: true,
                attached: true,
                frameInWindow: { x: 0, y: 791, width: 402, height: 83 },
                frameOnScreen: { x: 0, y: 791, width: 402, height: 83 },
                safeAreaInsets: { top: 0, left: 0, bottom: 34, right: 0 },
                windowBounds: { x: 0, y: 0, width: 402, height: 874 },
            };
            native.measureView.mockResolvedValueOnce(measure);
            expect(await ScreenFacts.measureView(41)).toEqual(measure);
            expect(native.measureView).toHaveBeenCalledWith(41);

            // a view that is not in a window
            native.measureView.mockResolvedValueOnce({ found: true, attached: false });
            expect(await ScreenFacts.measureView(41)).toEqual({
                found: true,
                attached: false,
                frameInWindow: null,
                frameOnScreen: null,
                safeAreaInsets: null,
                windowBounds: null,
            });
        });

        it('measureView: no native call for a tag that is not one, { found: false } for a bad answer', async () => {
            for (const tag of [null, undefined, 0, -1, 1.5, NaN, '41', {}, true] as any[]) {
                expect(await ScreenFacts.measureView(tag)).toEqual({ found: false });
            }
            expect(native.measureView).not.toHaveBeenCalled();

            for (const answer of [null, undefined, 'text', [], {}, { found: 'yes' }, { found: false }]) {
                native.measureView.mockResolvedValueOnce(answer);
                expect(await ScreenFacts.measureView(41)).toEqual({ found: false });
            }
            native.measureView.mockRejectedValueOnce(new Error('no view'));
            expect(await ScreenFacts.measureView(41)).toEqual({ found: false });
        });

        it('getStats: the counters of the native side', async () => {
            expect(await ScreenFacts.getStats()).toEqual({ signals: 4, checks: 2, events: 1, checkMilliseconds: 3 });
            native.getStats.mockResolvedValueOnce(null);
            expect(await ScreenFacts.getStats()).toBeUndefined();
        });
    });

    describe('helpers', () => {
        it('diff: the paths of what changed, without the sequence number', () => {
            const before = iosSnapshot({ seq: 1 });
            expect(ScreenFacts.diff(before, iosSnapshot({ seq: 2 }))).toEqual([]);
            expect(ScreenFacts.diff(before, before)).toEqual([]);

            const turned = iosSnapshot({
                seq: 2,
                window: {
                    bounds: { x: 0, y: 0, width: 874, height: 402 },
                    frameOnScreen: { x: 0, y: 0, width: 402, height: 874 },
                    safeAreaInsets: { top: 0, left: 62, bottom: 21, right: 62 },
                },
                traits: { horizontalSizeClass: 1, verticalSizeClass: 1, verticalBarEdge: 0 },
                hinge: { status: HingeStatus.fullyOpen, angleDegrees: 180 },
                changed: ['hinge', 'traits', 'window'],
            });
            expect(ScreenFacts.diff(before, turned)).toEqual([
                'hinge',
                'traits.verticalSizeClass',
                'window.bounds.height',
                'window.bounds.width',
                'window.safeAreaInsets.bottom',
                'window.safeAreaInsets.left',
                'window.safeAreaInsets.right',
                'window.safeAreaInsets.top',
            ]);
            // a key that one side does not have, an array of another length, an item of an array
            expect(ScreenFacts.diff({ a: 1, list: [1, 2] }, { b: 1, list: [1, 2, 3] })).toEqual(['a', 'b', 'list']);
            const lists = [{ list: [{ x: 1 }, { x: 2 }] }, { list: [{ x: 1 }, { x: 3 }] }];
            expect(ScreenFacts.diff(lists[0], lists[1])).toEqual(['list.1.x']);
            // a `seq` that is not at the top is a fact like any other
            expect(ScreenFacts.diff({ seq: 1, a: { seq: 1 } }, { seq: 2, a: { seq: 2 } })).toEqual(['a.seq']);
            expect(ScreenFacts.diff(null, undefined)).toEqual(['']);
        });

        it('has the same unit and form on both platforms for the fields that both have', () => {
            const ios = iosSnapshot();
            const android = androidSnapshot();
            const forms = (snapshot: ScreenFactsSnapshot) => ({
                bounds: Object.keys(snapshot.window!.bounds!).sort(),
                frameOnScreen: Object.keys(snapshot.window!.frameOnScreen!).sort(),
                safeAreaInsets: Object.keys(snapshot.window!.safeAreaInsets!).sort(),
                screenBounds: Object.keys(snapshot.screen.bounds!).sort(),
                nativeBoundsPx: Object.keys(snapshot.screen.nativeBoundsPx!).sort(),
                statusBarFrame: Object.keys(snapshot.statusBar!.frame!).sort(),
                statusBarHidden: typeof snapshot.statusBar!.hidden,
            });
            expect(forms(android)).toEqual(forms(ios));
            // layout units on both: the window is the screen in pixels divided by the scale
            [ios, android].forEach((snapshot) => {
                const { scale, nativeBoundsPx, bounds } = snapshot.screen;
                expect(bounds!.width! * scale!).toBeCloseTo(nativeBoundsPx!.width!);
                expect(snapshot.window!.safeAreaInsets!.top).toBe(snapshot.statusBar!.frame!.height);
            });
        });

        it('pixelsToLayoutUnits: a field in pixels as layout units', () => {
            const ios = iosSnapshot();
            expect(ScreenFacts.pixelsPerLayoutUnit(ios)).toBe(3);
            expect(ScreenFacts.pixelsToLayoutUnits(ios, ios.screen.nativeBoundsPx)).toEqual(ios.screen.bounds);

            const android = androidSnapshot();
            expect(ScreenFacts.pixelsPerLayoutUnit(android)).toBe(2.625);
            expect(ScreenFacts.pixelsToLayoutUnits(android, android.window!.safeAreaInsetsPx)).toEqual(
                android.window!.safeAreaInsets,
            );
            expect(ScreenFacts.pixelsToLayoutUnits(android, { x: 0, y: 0, width: 1080, height: null })).toEqual({
                x: 0,
                y: 0,
                width: 1080 / 2.625,
                height: null,
            });
            expect(ScreenFacts.pixelsToLayoutUnits(android, null)).toBeNull();
            expect(ScreenFacts.pixelsToLayoutUnits(android, undefined)).toBeUndefined();
            // a scale that is no positive number: the values stay as they are
            [0, -1, NaN, Infinity, null, undefined, '2'].forEach((scale: any) => {
                const snapshot = androidSnapshot({ screen: { bounds: null, nativeBoundsPx: null, scale } });
                expect(ScreenFacts.pixelsPerLayoutUnit(snapshot)).toBe(1);
            });
            expect(ScreenFacts.pixelsPerLayoutUnit(undefined)).toBe(1);
        });

        it('androidNavigationModeOf: from the insets of the navigation bar', () => {
            const insets = (bottom: number, left = 0, right = 0) => ({
                insetsIgnoringVisibility: { top: 0, left, bottom, right },
            });
            const mode = (navigationBars: any, tappableElement: any) => {
                return ScreenFacts.androidNavigationModeOf(
                    androidSnapshot({ insetsPx: { types: { navigationBars, tappableElement } } }),
                );
            };
            // gesture navigation: the handle area is a navigation bar, but no tappable element
            expect(ScreenFacts.androidNavigationModeOf(androidSnapshot())).toBe('gesture');
            expect(mode(insets(63), insets(0))).toBe('gesture');
            // 3-button navigation: at the bottom, or at a side in landscape
            expect(mode(insets(126), insets(126))).toBe('buttons');
            expect(mode(insets(0, 126), insets(0, 126))).toBe('buttons');
            expect(mode(insets(0, 0, 126), insets(0, 0, 126))).toBe('buttons');
            // no navigation bar, no insets, another platform
            expect(mode(insets(0), insets(0))).toBeUndefined();
            expect(mode(undefined, undefined)).toBeUndefined();
            expect(mode({ insetsIgnoringVisibility: null }, null)).toBeUndefined();
            expect(ScreenFacts.androidNavigationModeOf(androidSnapshot({ insetsPx: null }))).toBeUndefined();
            expect(ScreenFacts.androidNavigationModeOf(iosSnapshot())).toBeUndefined();
            expect(ScreenFacts.androidNavigationModeOf(undefined)).toBeUndefined();
        });

        it('verticalBarEdgeOf: the decision of the native rule, from the raw trait value', () => {
            expect(ScreenFacts.verticalBarEdgeOf(iosSnapshot())).toBe(0);
            const edge = (windowEdge: any) => {
                return ScreenFacts.verticalBarEdgeOf(iosSnapshot({ verticalBar: { windowEdge } }));
            };
            expect(edge(VerticalBarEdge.leading)).toBe(1);
            expect(edge(VerticalBarEdge.trailing)).toBe(2);
            // iOS before 27.1 has no such trait (null); any other value is "no vertical bar"
            [null, undefined, 0, 3, -1, '1', true, {}].forEach((value) => expect(edge(value)).toBe(0));
            expect(ScreenFacts.verticalBarEdgeOf(androidSnapshot())).toBe(0);
            expect(ScreenFacts.verticalBarEdgeOf(undefined)).toBe(0);
        });

        it('has the names of the raw values', () => {
            expect(SizeClass).toEqual({ unspecified: 0, compact: 1, regular: 2 });
            expect(InterfaceOrientationMask.all).toBe(30);
            expect(InterfaceOrientationMask.portrait).toBe(2);
            expect(HingeStatus.partiallyOpen).toBe(2);
        });
    });
});
