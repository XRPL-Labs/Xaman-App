/**
 * Feature test: the Front record page (issue #721).
 *
 * The page runs here on the real helpers of the app (`@common/helpers/device`) and the double of the native
 * module of the jest set-up (`NativeModules.DeviceUtilsModule`), with answers per test. The events of the app
 * state come from a double of `AppState.addEventListener`. After each test: no listener is left, and the
 * page called no other function of the native module than the three reads.
 */
import fs from 'fs';
import path from 'path';

import React from 'react';
import { AppState, NativeModules, Platform } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';

import { FEATURE_TEST_PAGES } from '../../pages';
import { logLine } from '../records';
import { MAX_LOG_LINES, TEXTS } from '../texts';
import FrontRecordTestView from '..';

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

const PAGE = FEATURE_TEST_PAGES.FrontRecord;
const ID = PAGE.viewTestID;

const READS = ['getFrontRecord', 'getBootId', 'getElapsedRealtime'];
const native: Record<string, any> = NativeModules.DeviceUtilsModule;
const originals: Record<string, any> = {};

const RECORD = { leaves: 3, lastLeaveAt: 1200, now: 1240, asleep: 500, lastLeaveAsleep: 400 };

/* The page under test ==================================================================== */
describe('the Front record test page', () => {
    let tree: ReactTestRenderer | undefined;
    let consoleError: jest.SpyInstance;
    let handlers: Array<{ type: string; handler: (...args: any[]) => void; removed: boolean }>;

    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 20; i++) await Promise.resolve();
        });
    };

    const mount = async () => {
        act(() => {
            tree = renderer.create(<FrontRecordTestView />);
        });
        await flush();
    };

    const nodes = (testID: string) => tree!.root.findAll((node) => node.props.testID === testID);
    const has = (testID: string) => nodes(testID).length > 0;
    const text = (testID: string): string => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        const { children } = found[found.length - 1].props;
        return Array.isArray(children) ? children.join('') : `${children}`;
    };
    const control = (testID: string) => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        return found[0];
    };
    const press = async (testID: string) => {
        act(() => {
            control(testID).props.onPress();
        });
        await flush();
    };
    const live = (type: string) => handlers.filter((entry) => entry.type === type && !entry.removed);
    const emit = async (type: string, ...args: any[]) => {
        act(() => {
            live(type).forEach((entry) => entry.handler(...args));
        });
        await flush();
    };
    const logLines = () => text(`${ID}-log`).split('\n');

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        (Clipboard.setString as jest.Mock).mockReset();

        handlers = [];
        jest.spyOn(AppState, 'addEventListener').mockImplementation((type: any, handler: any) => {
            const entry = { type, handler, removed: false };
            handlers.push(entry);
            return {
                remove: () => {
                    entry.removed = true;
                },
            } as any;
        });
        (AppState as any).currentState = 'active';

        // every function of the native module counts its calls; the three reads answer per test
        Object.keys(native).forEach((name) => {
            if (typeof native[name] === 'function') {
                originals[name] = native[name];
                native[name] = jest.fn(() => Promise.resolve(undefined));
            }
        });
        native.getFrontRecord = jest.fn(() => Promise.resolve({ ...RECORD }));
        native.getBootId = jest.fn(() => Promise.resolve('boot-1'));
        native.getElapsedRealtime = jest.fn(() => Promise.resolve('1240'));
    });

    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;

        // no listener is left after the page is gone
        expect(handlers.filter((entry) => !entry.removed)).toEqual([]);
        // only the three reads of the native module
        Object.keys(native)
            .filter((name) => typeof native[name] === 'function' && !READS.includes(name))
            .forEach((name) => expect([name, native[name].mock.calls]).toEqual([name, []]));
        Object.keys(originals).forEach((name) => {
            native[name] = originals[name];
        });
        jest.restoreAllMocks();

        // no React warning (for example a state that is set after the page is gone)
        expect(consoleError.mock.calls).toEqual([]);
        consoleError.mockRestore();
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(FrontRecordTestView.screenName).toBe(AppScreens.Settings.FeatureTests.FrontRecord);
        expect(FrontRecordTestView.screenName).toBe(PAGE.screen);
        expect(FrontRecordTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('does no native call and adds no listener at import', () => {
        jest.isolateModules(() => {
            // eslint-disable-next-line global-require
            expect(typeof require('..').default).toBe('function');
        });
        Object.keys(native)
            .filter((name) => typeof native[name] === 'function')
            .forEach((name) => expect([name, native[name].mock.calls]).toEqual([name, []]));
        expect(handlers).toEqual([]);
    });

    it('has its root test id, the how-to block with the issue, the note, and a test id on every control', async () => {
        await mount();

        expect(has(PAGE.viewTestID)).toBe(true);
        const header = tree!.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        expect(has(`${ID}-how-to`)).toBe(true);
        expect(TEXTS.howToTitle).toContain('#721');
        expect(TEXTS.howTo.join(' ')).toContain('Copy log');
        expect(text(`${ID}-note`)).toContain('This page only reads');
        ['read', 'copy-log', 'clear-log'].forEach((name) =>
            expect(typeof control(`${ID}-${name}-button`).props.onPress).toBe('function'),
        );
    });

    it('reads the record, the boot identity and the real time at mount, and shows them', async () => {
        await mount();

        expect(native.getFrontRecord).toHaveBeenCalledTimes(1);
        expect(native.getBootId).toHaveBeenCalledTimes(1);
        expect(native.getElapsedRealtime).toHaveBeenCalledTimes(1);
        expect(text(`${ID}-has-record`)).toBe('Yes');
        expect(text(`${ID}-leaves`)).toBe('3');
        expect(text(`${ID}-last-leave-at`)).toBe('1200');
        expect(text(`${ID}-now`)).toBe('1240');
        expect(text(`${ID}-asleep`)).toBe('500');
        expect(text(`${ID}-last-leave-asleep`)).toBe('400');
        expect(text(`${ID}-boot-id`)).toBe('boot-1');
        expect(text(`${ID}-real-time`)).toBe('1240');
        expect(text(`${ID}-app-state`)).toBe('active');
        expect(JSON.parse(text(`${ID}-record-box-result`))).toEqual(RECORD);
        expect(text(`${ID}-boot-box-result`)).toBe('boot-1');
        expect(text(`${ID}-real-time-box-result`)).toBe('1240');
        // the first line of the log: the open of the page
        expect(logLines()).toHaveLength(1);
        expect(logLines()[0]).toMatch(/^\S+Z open \(app state active\) /);
        expect(logLines()[0]).toContain(
            ' open (app state active) leaves ?→3, lastLeaveAt ?→1200, now ?→1240, asleep ?→500, lastLeaveAsleep ?→400',
        );
        expect(logLines()[0].endsWith('lastLeaveAsleep ?→400')).toBe(true);
    });

    it('listens to the app state (iOS: change only) and removes the listener when the page goes', async () => {
        await mount();
        expect(live('change')).toHaveLength(1);
        expect(live('blur')).toHaveLength(0);
        act(() => tree!.unmount());
        tree = undefined;
        expect(live('change')).toHaveLength(0);
    });

    it('Android: also listens to blur and focus, and logs them', async () => {
        jest.replaceProperty(Platform, 'OS', 'android');
        await mount();
        expect(live('change')).toHaveLength(1);
        expect(live('blur')).toHaveLength(1);
        expect(live('focus')).toHaveLength(1);

        await emit('blur');
        await emit('focus');
        expect(logLines()[1]).toMatch(/ blur \(app state active\) leaves 3→3 \(\+0\)/);
        expect(logLines()[2]).toMatch(/ focus \(app state active\) /);
    });

    it('adds one line per event, with the record before → after and the changes', async () => {
        await mount();

        native.getFrontRecord.mockResolvedValueOnce({ ...RECORD, leaves: 4, lastLeaveAt: 1300, now: 1300 });
        (AppState as any).currentState = 'background';
        await emit('change', 'background');
        expect(text(`${ID}-app-state`)).toBe('background');

        native.getFrontRecord.mockResolvedValueOnce({
            ...RECORD,
            leaves: 4,
            lastLeaveAt: 1300,
            now: 1420,
            asleep: 90500,
        });
        (AppState as any).currentState = 'active';
        await emit('change', 'active');

        const lines = logLines();
        expect(lines).toHaveLength(3);
        expect(lines[1]).toMatch(/^\S+Z change:background /);
        expect(lines[1].replace(/^\S+Z /, '')).toBe(
            'change:background (app state background) leaves 3→4 (+1), lastLeaveAt 1200→1300, ' +
                'now 1240→1300 (+60 s), asleep 500→500 (+0 ms), lastLeaveAsleep 400→400',
        );
        expect(lines[2]).toContain(
            'change:active (app state active) leaves 4→4 (+0), lastLeaveAt 1300→1300, ' +
                'now 1300→1420 (+120 s), asleep 500→90500 (+90000 ms)',
        );
        // the rows show the newest record
        expect(text(`${ID}-now`)).toBe('1420');
        expect(text(`${ID}-asleep`)).toBe('90500');
        // an event reads the record only
        expect(native.getBootId).toHaveBeenCalledTimes(1);
        expect(native.getElapsedRealtime).toHaveBeenCalledTimes(1);
    });

    it('keeps the order of before → after when events come fast and the answers come late', async () => {
        await mount();
        const resolvers: Array<(value: any) => void> = [];
        native.getFrontRecord.mockImplementation(
            () =>
                new Promise((done) => {
                    resolvers.push(done);
                }),
        );
        await emit('change', 'inactive');
        await emit('change', 'background');
        // the reads go one after the other: the second starts after the first ended
        expect(resolvers).toHaveLength(1);
        await act(async () => resolvers[0]({ ...RECORD, leaves: 4 }));
        await flush();
        expect(resolvers).toHaveLength(2);
        await act(async () => resolvers[1]({ ...RECORD, leaves: 5 }));
        await flush();

        const lines = logLines();
        expect(lines[1]).toContain('change:inactive (app state active) leaves 3→4 (+1)');
        expect(lines[2]).toContain('change:background (app state active) leaves 4→5 (+1)');
    });

    it('"Read now" reads all three again and adds a line; one read at a time', async () => {
        await mount();
        native.getFrontRecord.mockResolvedValue({ ...RECORD, now: 1250 });
        native.getElapsedRealtime.mockResolvedValue('1250');

        act(() => {
            control(`${ID}-read-button`).props.onPress();
            control(`${ID}-read-button`).props.onPress();
        });
        await flush();
        expect(native.getFrontRecord).toHaveBeenCalledTimes(2);
        expect(native.getBootId).toHaveBeenCalledTimes(2);
        expect(native.getElapsedRealtime).toHaveBeenCalledTimes(2);
        expect(logLines()[1]).toMatch(
            / read \(app state active\) leaves 3→3 \(\+0\), lastLeaveAt 1200→1200, now 1240→1250 \(\+10 s\)/,
        );
        expect(text(`${ID}-real-time`)).toBe('1250');
        expect(control(`${ID}-read-button`).props.isDisabled).toBe(false);
    });

    it('shows the raw error of the real time, and "no record" for a build without the record', async () => {
        native.getElapsedRealtime.mockResolvedValue('');
        const { getFrontRecord, getBootId } = native;
        delete native.getFrontRecord;
        delete native.getBootId;
        await mount();

        expect(text(`${ID}-has-record`)).toBe('No');
        expect(text(`${ID}-leaves`)).toBe(TEXTS.unknownValue);
        expect(text(`${ID}-record-box-result`)).toBe(TEXTS.noRecord);
        expect(text(`${ID}-boot-box-result`)).toBe(TEXTS.noBoot);
        expect(JSON.parse(text(`${ID}-real-time-box-error`))).toEqual({
            name: 'Error',
            message: 'Invalid elapsed real time',
        });
        expect(text(`${ID}-real-time`)).toBe('Error: Invalid elapsed real time');
        expect(logLines()[0]).toMatch(/ open \(app state active\) record: none \(undefined\)$/);

        await emit('change', 'background');
        expect(logLines()[1]).toMatch(/ change:background \(app state active\) record: none/);
        native.getFrontRecord = getFrontRecord;
        native.getBootId = getBootId;
    });

    it('keeps at most MAX_LOG_LINES lines and says how many went', async () => {
        await mount();
        for (let i = 0; i < MAX_LOG_LINES + 4; i++) {
            act(() => {
                live('change')[0].handler(i % 2 ? 'active' : 'background');
            });
        }
        await flush();
        await flush();
        expect(logLines()).toHaveLength(MAX_LOG_LINES);
        expect(text(`${ID}-log-count`)).toBe(`Lines: ${MAX_LOG_LINES} (5 older lines are gone)`);
    });

    it('copies the log with the phone and the boot identity, and clears it', async () => {
        await mount();
        await emit('change', 'background');
        await press(`${ID}-copy-log-button`);

        expect(Clipboard.setString).toHaveBeenCalledTimes(1);
        const copied: string = (Clipboard.setString as jest.Mock).mock.calls[0][0];
        const lines = copied.split('\n');
        expect(lines[0]).toBe(`Feature test: ${PAGE.title}`);
        expect(lines[1]).toMatch(/^System: (ios|android) /);
        expect(lines[2]).toBe('Native record in this build: Yes');
        expect(lines[3]).toBe('Boot identity: boot-1');
        expect(lines[4]).toBe('Lines: 2');
        expect(lines.slice(5)).toEqual(logLines());
        expect(text(`${ID}-copy-status`)).toBe(TEXTS.copied);

        await press(`${ID}-clear-log-button`);
        expect(has(`${ID}-log`)).toBe(false);
        expect(has(`${ID}-log-empty`)).toBe(true);
        expect(text(`${ID}-log-count`)).toBe('Lines: 0');
        // the next line still has the record before the clear as its "before"
        native.getFrontRecord.mockResolvedValueOnce({ ...RECORD, leaves: 9 });
        await emit('change', 'active');
        expect(logLines()[0]).toContain('leaves 3→9 (+6)');
    });

    it('says so when the copy fails', async () => {
        await mount();
        (Clipboard.setString as jest.Mock).mockImplementation(() => {
            throw new Error('no clipboard');
        });
        await press(`${ID}-copy-log-button`);
        expect(text(`${ID}-copy-status`)).toBe(`${TEXTS.copyFailed}: no clipboard`);
    });

    it('an answer that comes after the page is gone sets no state, and no read starts', async () => {
        await mount();
        let resolve: (value: any) => void = () => {};
        native.getFrontRecord.mockImplementation(
            () =>
                new Promise((done) => {
                    resolve = done;
                }),
        );
        await emit('change', 'background');
        const calls = native.getFrontRecord.mock.calls.length;
        act(() => tree!.unmount());
        tree = undefined;

        await act(async () => resolve({ ...RECORD }));
        for (let i = 0; i < 10; i++) await Promise.resolve();
        expect(native.getFrontRecord.mock.calls.length).toBe(calls);
        // the check after each test: no console.error (no state after unmount), no listener left
    });

    describe('the log line', () => {
        it('gives "?" for a field that the record before does not have, and no change for it', () => {
            const at = new Date(0);
            expect(logLine(at, 'x', 'active', undefined, { ...RECORD })).toBe(
                '1970-01-01T00:00:00.000Z x (app state active) leaves ?→3, lastLeaveAt ?→1200, now ?→1240, ' +
                    'asleep ?→500, lastLeaveAsleep ?→400',
            );
            expect(
                logLine(at, 'x', 'active', { ...RECORD, asleep: undefined }, { ...RECORD, leaves: 2, now: 1000 }),
            ).toBe(
                '1970-01-01T00:00:00.000Z x (app state active) leaves 3→2 (-1), lastLeaveAt 1200→1200, ' +
                    'now 1240→1000 (-240 s), asleep ?→500, lastLeaveAsleep 400→400',
            );
            expect(logLine(at, 'x', 'background', { ...RECORD }, undefined)).toBe(
                '1970-01-01T00:00:00.000Z x (app state background) record: none (undefined)',
            );
        });
    });

    describe('the source of the page', () => {
        const folder = path.join(__dirname, '..');
        const sources = fs
            .readdirSync(folder)
            .filter((name) => /\.(ts|tsx)$/.test(name))
            .map((name) => ({ name, text: fs.readFileSync(path.join(folder, name), 'utf8') }));
        const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

        it('reads through the helpers of the app only, and never touches the lock service', () => {
            sources.forEach(({ name, text: source }) => {
                const body = code(source);
                ['NativeModules', 'AuthenticationService', '@services/A', '@store', 'setLock', 'lockApp'].forEach(
                    (word) => expect([name, word, body.includes(word)]).toEqual([name, word, false]),
                );
                expect([name, source.includes('@common/helpers/device')]).toEqual([name, name === 'records.ts']);
            });
            const reads = code(sources.find((source) => source.name === 'records.ts')!.text);
            expect(reads.match(/\bGet\w+\(\)|\bHas\w+\(\)/g)).toEqual([
                'HasFrontRecord()',
                'GetFrontRecord()',
                'GetBootId()',
                'GetElapsedRealtime()',
            ]);
        });

        it('imports only the modules of this list, each file its own', () => {
            const allowed: Record<string, string[]> = {
                'FrontRecordTestView.tsx': [
                    'react',
                    'react-native',
                    '@common/constants',
                    '@common/helpers/clipboard',
                    '@components/General',
                    '@screens/Settings/SettingsSection',
                    '../components',
                    '../pages',
                    './records',
                    './texts',
                    './styles',
                ],
                'index.ts': ['./FrontRecordTestView'],
                'records.ts': ['@common/helpers/device'],
                'styles.tsx': ['@services/StyleService', '@theme'],
                'texts.ts': [],
            };
            const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`]+)\1/g;
            expect(Object.keys(allowed).sort()).toEqual(sources.map((source) => source.name).sort());
            sources.forEach(({ name, text: source }) => {
                const imported = Array.from(source.matchAll(specifier), (match) => match[2]);
                expect([name, imported]).toEqual([name, allowed[name]]);
                expect([name, /\brequire\s*\(|\bimport\s*\(/.test(source)]).toEqual([name, false]);
            });
        });
    });
});
