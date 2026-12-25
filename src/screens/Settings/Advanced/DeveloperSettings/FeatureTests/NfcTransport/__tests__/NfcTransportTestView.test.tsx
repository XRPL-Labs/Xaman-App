/**
 * Feature test: the NfcTransport page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The native module is a mock (`NativeModules.NFCTransportModule`) with a card simulation behind it
 * (cardSimulation.ts); the JavaScript layer of the transport (`@common/libs/nfcTransport`) is the real one.
 */
import React from 'react';
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Prompt } from '@common/helpers/interface';

import { FEATURE_TEST_PAGES } from '../../pages';
import { ResultBox } from '../../components';
import NfcTransportTestView from '..';
import { testRecord } from '../ndefWriteGuard';
import TEXT from '../texts';

import {
    CARD_ID,
    CARD_UID,
    DEFAULT_ACCESS_CODE_HASH,
    FIRMWARE,
    instructions,
    makeCard,
    useNodeRandomSource,
} from './cardSimulation';

useNodeRandomSource();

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
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn() }));
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button' }));

const PAGE = FEATURE_TEST_PAGES.NfcTransport;
const NATIVE_EVENT = 'NFCTransportEvent';
const id = (name: string) => `${PAGE.viewTestID}-${name}`;

/* Tags ==================================================================== */
const WALLET_CARD = {
    type: 'iso7816',
    uid: CARD_UID,
    historicalBytes: '80',
    applicationData: null,
    selectedAid: 'A000000812010208',
};
const MEMORY_TAG = {
    type: 'mifare',
    family: 'ultralight',
    uid: '04112233445566',
    historicalBytes: null,
    applicationData: null,
    selectedAid: null,
};

/* The native module ==================================================================== */
const makeNative = () => {
    const card = makeCard();
    const world: { tag: any; ndef: any } = {
        tag: WALLET_CARD,
        ndef: { status: 'readWrite', capacity: 137, records: [] },
    };
    let sessionId = 0;
    let active = false;
    const native = {
        addListener: jest.fn(),
        removeListeners: jest.fn(),
        getStatus: jest.fn(() =>
            Promise.resolve({
                supported: true,
                enabled: true,
                sessionActive: active,
                sessionId: active ? sessionId : null,
                tagConnected: active && !!world.tag,
                tagAvailable: active && !!world.tag,
                tag: active ? world.tag : null,
                otherSession: 'none',
                otherSessionDetail: 'test',
            }),
        ),
        startSession: jest.fn((...args: any[]) => {
            expect(args).toHaveLength(1);
            sessionId += 1;
            active = true;
            return Promise.resolve({ sessionId });
        }),
        transceive: jest.fn((apdu: string): Promise<any> => Promise.resolve({ response: card.answer(apdu) })),
        transceiveSync: jest.fn((apdu: string): any => ({ response: card.answer(apdu) })),
        setMessage: jest.fn(() => Promise.resolve(true)),
        restartPolling: jest.fn(() => Promise.resolve({})),
        endSession: jest.fn((...args: any[]) => {
            expect(args).toHaveLength(1);
            active = false;
            return Promise.resolve({ ended: true });
        }),
        ndefRead: jest.fn((): Promise<any> => Promise.resolve(world.ndef)),
        ndefWrite: jest.fn((...args: any[]) => Promise.resolve({ records: args.length })),
    };
    return { native, card, world, lastSessionId: () => sessionId };
};

const rejection = (code: string, userInfo?: any, message = '') => Object.assign(new Error(message), { code, userInfo });

const flush = async () => {
    for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

const wait = (ms: number) =>
    new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });

describe('the NfcTransport test page', () => {
    let tree: ReactTestRenderer;
    let mock: ReturnType<typeof makeNative>;

    const mount = () => {
        act(() => {
            tree = renderer.create(<NfcTransportTestView />);
        });
    };
    const button = (name: string) =>
        tree.root.find((node) => (node.type as any) === 'Button' && node.props.testID === id(name));
    const hasButton = (name: string) =>
        tree.root.findAll((node) => (node.type as any) === 'Button' && node.props.testID === id(name)).length > 0;
    // a tap, and what follows from it without a wait for a person or a timer
    const press = async (name: string) => {
        await act(async () => {
            await button(name).props.onPress();
            await flush();
        });
    };
    // a tap whose work goes on (a question, a loop)
    const tap = async (name: string) => {
        await act(async () => {
            button(name).props.onPress();
            await flush();
        });
    };
    const box = (name: string) =>
        tree.root.find((node) => node.type === ResultBox && node.props.testID === id(`${name}-box`)).props;
    const text = (name: string, part: 'result' | 'error') => {
        const found = tree.root.findAll((node) => node.props.testID === id(`${name}-box-${part}`));
        return found.length > 0 ? (found[0].props.children as string) : undefined;
    };
    const result = (name: string) => JSON.parse(text(name, 'result')!);
    const startSession = () => press('start-button');

    beforeEach(() => {
        mock = makeNative();
        NativeModules.NFCTransportModule = mock.native;
        (Prompt as jest.Mock).mockReset();
    });

    afterEach(async () => {
        await act(async () => {
            tree?.unmount();
            await flush();
        });
        // the JavaScript layer keeps its session between tests: end each one that a test started
        for (let session = 1; session <= mock.lastSessionId(); session++) {
            DeviceEventEmitter.emit(NATIVE_EVENT, {
                type: 'sessionEnded',
                sessionId: session,
                cause: 'app',
                error: null,
            });
        }
        delete NativeModules.NFCTransportModule;
        (Platform as any).OS = 'ios';
    });

    // the page again, as it is on Android
    const mountOnAndroid = async () => {
        await act(async () => {
            tree?.unmount();
            await flush();
        });
        (Platform as any).OS = 'android';
        mount();
    };

    describe('the screen', () => {
        beforeEach(mount);

        it('is the screen of its entry in the list, and hides the tab bar', () => {
            expect(NfcTransportTestView.screenName).toBe(AppScreens.Settings.FeatureTests.NfcTransport);
            expect(NfcTransportTestView.screenName).toBe(PAGE.screen);
            expect(NfcTransportTestView.options()).toEqual({ bottomTabs: { visible: false } });
        });

        it('has its root test id and the name of the module in the header', () => {
            expect(tree.root.findAll((node) => node.props.testID === PAGE.viewTestID).length).toBeGreaterThan(0);
            const header = tree.root.find((node) => (node.type as any) === 'Header');
            expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        });

        it('has a test id on every control and every result box, each one time', () => {
            const buttons = tree.root.findAll((node) => (node.type as any) === 'Button');
            const ids = buttons.map((node) => node.props.testID);
            expect(ids.every((value) => typeof value === 'string' && value.startsWith(`${PAGE.viewTestID}-`))).toBe(
                true,
            );
            expect(new Set(ids).size).toBe(ids.length);
            expect(ids.sort()).toEqual(
                [
                    'status-button',
                    'supported-button',
                    'ndef-off',
                    'ndef-on',
                    'timeout-100',
                    'timeout-3000',
                    'timeout-10000',
                    'timeout-60000',
                    'start-button',
                    'wait-button',
                    'restart-button',
                    'end-button',
                    'events-clear-button',
                    'encryption-none',
                    'encryption-fast',
                    'encryption-strong',
                    'read-button',
                    'read-sync-button',
                    'read-long-button',
                    'loop-button',
                    'ndef-read-button',
                    'ndef-write-button',
                    'other-module-button',
                    'probe-off',
                    'probe-on',
                ]
                    .map(id)
                    .sort(),
            );
            const boxes = tree.root.findAll((node) => node.type === ResultBox).map((node) => node.props.testID);
            expect(new Set(boxes).size).toBe(boxes.length);
            expect(boxes).toHaveLength(16);
            expect(boxes).toContain(id('otherModule-box'));
            expect(boxes).toContain(id('probe-box'));
        });

        it('says at the time limit option what 60000 ms can do on Android', () => {
            const notes = tree.root
                .findAll((node) => (node.type as any) === 'Text' && typeof node.props.children === 'string')
                .map((node) => node.props.children as string);
            expect(
                notes.some((note) =>
                    note.includes(
                        '60000 ms: on Android an exchange with a card that does not answer can hold the app that long.',
                    ),
                ),
            ).toBe(true);
        });

        it('has the start after 5 seconds on Android only (iOS: a session shows the system sheet)', async () => {
            expect(hasButton('start-later-button')).toBe(false);
            expect(tree.root.findAll((node) => node.props.testID === id('startLater-box'))).toHaveLength(0);

            await mountOnAndroid();
            expect(hasButton('start-later-button')).toBe(true);
            const boxes = tree.root.findAll((node) => node.type === ResultBox).map((node) => node.props.testID);
            expect(boxes).toContain(id('startLater-box'));
            expect(boxes).toHaveLength(17);
        });

        it('makes no call to the native module when it opens, and none when it closes without a session', async () => {
            await act(async () => {
                tree.unmount();
                await flush();
            });
            Object.values(mock.native).forEach((method) => expect(method).not.toHaveBeenCalled());
        });

        it('says that only read commands go to a wallet card', () => {
            const note = tree.root.findAll((node) => node.props.testID === id('read-only-note'))[0];
            expect(note.props.children).toContain('READ (00 F2) and OPEN_SESSION (00 FF)');
        });
    });

    describe('no work at import', () => {
        it('does not touch the native module when the code of the page loads', () => {
            jest.isolateModules(() => {
                const getter = jest.fn(() => mock.native);
                const { NativeModules: Modules } = require('react-native');
                Object.defineProperty(Modules, 'NFCTransportModule', { configurable: true, get: getter });

                const View = require('..').default;
                expect(View.screenName).toBe(PAGE.screen);
                expect(getter).not.toHaveBeenCalled();
                Object.values(mock.native).forEach((method) => expect(method).not.toHaveBeenCalled());

                delete Modules.NFCTransportModule;
            });
        });
    });

    describe('a build without the native module', () => {
        beforeEach(() => {
            delete NativeModules.NFCTransportModule;
            mount();
        });

        it('opens, and says that the module is not in this build', () => {
            const note = tree.root.findAll((node) => node.props.testID === id('no-module'))[0];
            expect(note.props.children).toContain('not in this build');
        });

        it('shows the raw error of each call, and does not stop', async () => {
            await press('status-button');
            expect(text('status', 'error')).toContain('"code": "NOT_SUPPORTED"');
            expect(text('status', 'error')).toContain('This app binary has no NFC transport module');

            await press('supported-button');
            expect(result('supported')).toEqual({ isSupported: false, isEnabled: false });

            await press('start-button');
            expect(text('start', 'error')).toContain('NOT_SUPPORTED');
            await press('wait-button');
            expect(text('wait', 'error')).toContain('NOT_SUPPORTED');
            await press('restart-button');
            expect(text('restart', 'error')).toContain('NOT_SUPPORTED');
            await press('read-button');
            expect(text('read', 'error')).toContain('NOT_SUPPORTED');
            await press('read-sync-button');
            expect(text('readSync', 'error')).toContain('NOT_SUPPORTED');
            await press('read-long-button');
            expect(text('readLong', 'error')).toContain('NOT_SUPPORTED');
            await press('loop-button');
            expect(text('loop', 'error')).toContain('NOT_SUPPORTED');
            await press('ndef-read-button');
            expect(text('ndefRead', 'error')).toContain('NOT_SUPPORTED');
            await press('ndef-write-button');
            expect(text('ndefWrite', 'error')).toContain('NOT_SUPPORTED');
            expect(Prompt).not.toHaveBeenCalled();
            // the end of a session that is not there: no error
            await press('end-button');
            expect(text('end', 'result')).toBe('resolved (no value)');
        });
    });

    describe('status and session', () => {
        beforeEach(mount);

        it('has no "module is not in this build" note', () => {
            expect(tree.root.findAll((node) => node.props.testID === id('no-module'))).toHaveLength(0);
        });

        it('shows the raw status, with the time of the call', async () => {
            await press('status-button');
            expect(mock.native.getStatus).toHaveBeenCalledTimes(1);
            expect(result('status')).toEqual({
                supported: true,
                enabled: true,
                sessionActive: false,
                sessionId: null,
                tagConnected: false,
                tagAvailable: false,
                tag: null,
                otherSession: 'none',
                otherSessionDetail: 'test',
            });
            expect(box('status').title).toMatch(/^getStatus\(\) · \d+(\.\d)? ms$/);
        });

        it('shows supported and enabled', async () => {
            await press('supported-button');
            expect(result('supported')).toEqual({ isSupported: true, isEnabled: true });
        });

        it('starts a session with the default options: no NDEF, 10 seconds', async () => {
            await startSession();
            expect(mock.native.startSession).toHaveBeenCalledTimes(1);
            expect(mock.native.startSession).toHaveBeenCalledWith({
                message: 'Hold a test card or a test tag near the phone',
                ndef: false,
                timeoutMs: 10000,
            });
            expect(result('start')).toEqual({ sessionId: 1 });
        });

        it('starts a session with the options of the page: NDEF, another time limit', async () => {
            await press('ndef-on');
            await press('timeout-100');
            expect(button('ndef-on').props.isSelected).toBe(true);
            expect(button('ndef-off').props.isSelected).toBe(false);
            expect(button('timeout-100').props.isSelected).toBe(true);
            expect(button('timeout-10000').props.isSelected).toBe(false);

            await startSession();
            expect(mock.native.startSession).toHaveBeenCalledWith(
                expect.objectContaining({ ndef: true, timeoutMs: 100 }),
            );
        });

        it('Android: starts a session 5 seconds after the tap, one time, and not after the page closed', async () => {
            await mountOnAndroid();
            // the timer of the page, kept here: the test runs it when it wants
            const timers: Array<{ run: () => void; ms: number }> = [];
            const TIMER = 4711;
            const tapLater = () => {
                const spy = jest.spyOn(global, 'setTimeout').mockImplementationOnce(((run: () => void, ms: number) => {
                    timers.push({ run, ms });
                    return TIMER;
                }) as any);
                act(() => {
                    button('start-later-button').props.onPress();
                });
                spy.mockRestore();
            };
            const fire = async (timer: { run: () => void }) => {
                await act(async () => {
                    timer.run();
                    await flush();
                });
            };

            tapLater();
            // a second tap while the first one waits: no second timer
            act(() => {
                button('start-later-button').props.onPress();
            });
            expect(timers).toHaveLength(1);
            expect(timers[0].ms).toBe(5000);
            expect(box('startLater').title).toContain('running');
            expect(mock.native.startSession).not.toHaveBeenCalled();

            await fire(timers[0]);
            expect(mock.native.startSession).toHaveBeenCalledTimes(1);
            expect(result('startLater')).toEqual({ sessionId: 1 });

            // a start that the phone refuses because the app is not in front
            mock.native.startSession.mockImplementationOnce(() => Promise.reject(rejection('NO_ACTIVITY')));
            tapLater();
            await fire(timers[1]);
            expect(JSON.parse(text('startLater', 'error')!)).toMatchObject({
                code: 'FAILED',
                nativeCode: 'NO_ACTIVITY',
            });
            expect(mock.native.startSession).toHaveBeenCalledTimes(2);

            // the page closes while the timer waits: the timer is cleared, and its work does nothing
            tapLater();
            const clear = jest.spyOn(global, 'clearTimeout');
            await act(async () => {
                tree.unmount();
                await flush();
            });
            expect(clear).toHaveBeenCalledWith(TIMER);
            clear.mockRestore();
            await fire(timers[2]);
            expect(mock.native.startSession).toHaveBeenCalledTimes(2);
        });

        it('shows the raw error of a start that fails', async () => {
            mock.native.startSession.mockImplementationOnce(() =>
                Promise.reject(rejection('NOT_ENABLED', undefined, 'NFC is off')),
            );
            await startSession();
            expect(text('start', 'result')).toBeUndefined();
            expect(JSON.parse(text('start', 'error')!)).toMatchObject({
                name: 'NfcTransportError',
                message: 'NFC is off',
                code: 'NOT_ENABLED',
                nativeCode: 'NOT_ENABLED',
            });
        });

        it('waits for the tag and shows the tag information', async () => {
            await startSession();
            await press('wait-button');
            expect(result('wait')).toEqual(WALLET_CARD);
            expect(result('tag')).toEqual(WALLET_CARD);
        });

        it('shows the tag information of the status and of the tagFound event', async () => {
            await startSession();
            await press('status-button');
            expect(result('tag')).toEqual(WALLET_CARD);

            const other = { ...MEMORY_TAG, uid: '04AABBCCDDEEFF' };
            await act(async () => {
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: other });
                await flush();
            });
            expect(result('tag')).toEqual(other);
        });

        it('starts polling again and ends the session', async () => {
            await startSession();
            await press('restart-button');
            expect(mock.native.restartPolling).toHaveBeenCalledTimes(1);
            expect(text('restart', 'result')).toBe('resolved (no value)');

            await press('end-button');
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
            expect(text('end', 'result')).toBe('resolved (no value)');
        });

        it('lists the events and the answers of the calls, the newest first, and clears the list', async () => {
            expect(text('events', 'result')).toBeUndefined();
            await startSession();
            await act(async () => {
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'multipleTags', sessionId: 1, count: 2 });
                DeviceEventEmitter.emit(NATIVE_EVENT, {
                    type: 'tagConnectFailed',
                    sessionId: 1,
                    error: {
                        code: 'NATIVE_ERROR',
                        userInfo: { platform: 'android', stage: 'connect', exception: 'java.io.IOException' },
                    },
                });
                // the end of the session by the user (iOS: Cancel on the sheet)
                DeviceEventEmitter.emit(NATIVE_EVENT, {
                    type: 'sessionEnded',
                    sessionId: 1,
                    error: {
                        code: 'NATIVE_ERROR',
                        userInfo: { platform: 'ios', stage: 'session', domain: 'NFCError', code: 200 },
                    },
                });
                await flush();
            });

            const lines = result('events');
            expect(lines.map((line: any) => line.event ?? `answer ${line.answer}`)).toEqual([
                'sessionEnded',
                'tagConnectFailed',
                'multipleTags',
                'tagFound',
                'answer startSession',
            ]);
            expect(lines[0]).toMatchObject({
                sessionId: 1,
                reason: 'userCancelled',
                error: { code: 'USER_CANCELLED' },
            });
            expect(lines[1].error).toMatchObject({ code: 'TAG_LOST', native: { exception: 'java.io.IOException' } });
            expect(lines[2]).toMatchObject({ count: 2 });
            expect(lines[3]).toMatchObject({ tag: WALLET_CARD });
            expect(lines.every((line: any) => typeof line.atMs === 'number')).toBe(true);

            await press('events-clear-button');
            expect(text('events', 'result')).toBeUndefined();
        });

        it('shows the tagLost event of an exchange with a tag that is gone', async () => {
            await startSession();
            await act(async () => {
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                await flush();
            });
            mock.native.transceive.mockImplementationOnce(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', {
                        platform: 'android',
                        stage: 'transceive',
                        exception: 'android.nfc.TagLostException',
                        elapsedMs: 4800,
                        timeoutMs: 10000,
                    }),
                ),
            );
            await press('read-button');
            expect(result('events')[0]).toMatchObject({ event: 'tagLost', sessionId: 1, error: { code: 'TAG_LOST' } });
        });
    });

    describe('READ of a wallet card: read commands only', () => {
        beforeEach(async () => {
            mount();
            await startSession();
        });

        const sent = () => [
            ...mock.native.transceive.mock.calls.map((call) => call[0] as string),
            ...mock.native.transceiveSync.mock.calls.map((call) => call[0] as string),
        ];

        it('sends one plain READ, with exactly these bytes, and shows the raw answer with its time', async () => {
            await press('read-button');

            expect(mock.native.transceive.mock.calls).toEqual([[`00F20000251020${DEFAULT_ACCESS_CODE_HASH}230101`]]);
            expect(mock.native.transceiveSync).not.toHaveBeenCalled();

            const out = result('read');
            expect(out.encryption).toBe('none');
            expect(out.call).toBe('transceive');
            expect(out.exchanges).toHaveLength(1);
            const cardData = mock.card.cardData.toString('hex').toUpperCase();
            expect(out.exchanges[0]).toMatchObject({
                command: 'READ',
                apdu: `00F20000251020${DEFAULT_ACCESS_CODE_HASH}230101`,
                answer: { response: `${cardData}9000`, data: cardData, sw1: 0x90, sw2: 0x00, sw: 0x9000 },
            });
            expect(typeof out.exchanges[0].ms).toBe('number');
            expect(out.card).toMatchObject({
                statusWord: '9000',
                answerBytes: cardData.length / 2 + 2,
                fields: { cardId: CARD_ID, firmware: FIRMWARE, status: 2 },
            });
            expect(typeof out.jsThreadLongestGapMs).toBe('number');
            expect(box('read').title).toMatch(/^READ \(transceive\) · \d+(\.\d)? ms$/);
            expect(text('read', 'error')).toBeUndefined();
        });

        it.each([
            ['fast', '00FF0001', '00F20100'],
            ['strong', '00FF0002', '00F20200'],
        ])(
            'READ with %s encryption: OPEN_SESSION, then the encrypted READ; the answer is decrypted',
            async (mode, open, read) => {
                await press(`encryption-${mode}`);
                expect(button(`encryption-${mode}`).props.isSelected).toBe(true);
                await press('read-button');

                const commands = sent();
                expect(commands.map((command) => command.slice(0, 8))).toEqual([open, read]);
                expect(instructions(mock.card.commands)).toEqual(['FF', 'F2']);
                // the fields of the READ are not plain bytes in the command
                expect(commands[1]).not.toContain(DEFAULT_ACCESS_CODE_HASH);

                const out = result('read');
                expect(out.encryption).toBe(mode);
                expect(out.exchanges.map((line: any) => line.command)).toEqual([`OPEN_SESSION (${mode})`, 'READ']);
                expect(out.card.statusWord).toBe('9000');
                expect(out.card.decrypted).toBe(mock.card.cardData.toString('hex').toUpperCase());
                expect(out.card.fields).toMatchObject({ cardId: CARD_ID, firmware: FIRMWARE });
                // the encrypted answer is not the plain card data
                expect(out.exchanges[1].answer.data).not.toContain(CARD_ID);
            },
        );

        it('READ with the blocking call: transceiveSync, not transceive', async () => {
            await press('encryption-fast');
            await press('read-sync-button');
            expect(mock.native.transceive).not.toHaveBeenCalled();
            expect(mock.native.transceiveSync).toHaveBeenCalledTimes(2);
            const out = result('readSync');
            expect(out.call).toBe('transceiveSync');
            expect(out.card.fields.cardId).toBe(CARD_ID);
        });

        it.each(['none', 'fast', 'strong'])(
            'the long answer (%s): READ of the card, then READ of the wallet list; more than 256 bytes, complete',
            async (mode) => {
                await press(`encryption-${mode}`);
                await press('read-long-button');

                const out = result('readLong');
                expect(out.exchanges[out.exchanges.length - 1].command).toBe('READ (wallet list)');
                expect(out.walletList.statusWord).toBe('9000');
                expect(out.walletList.fields.bytes).toBe(400);
                expect(out.walletList.fields.tags).toEqual([0, 1, 2, 3].map(() => ({ tag: '68', bytes: 98 })));
                expect(out.walletList.answerBytes).toBeGreaterThan(256);
                if (mode === 'none') {
                    expect(sent()[1]).toBe(`00F200002F2301031020${DEFAULT_ACCESS_CODE_HASH}0108${CARD_ID}`);
                    expect(out.exchanges[1].answer.data).toBe(mock.card.walletList.toString('hex').toUpperCase());
                } else {
                    expect(out.walletList.decrypted).toBe(mock.card.walletList.toString('hex').toUpperCase());
                }
                // every command that left the page is READ (F2) or OPEN_SESSION (FF), class 00
                expect(sent().every((command) => /^00(F2|FF)/.test(command))).toBe(true);
            },
        );

        it('shows the status word of a card that wants encryption, and reads nothing more', async () => {
            mock.native.transceive.mockImplementation(() => Promise.resolve({ response: '6982' }));
            await press('read-long-button');
            const out = result('readLong');
            expect(out.exchanges).toHaveLength(1);
            expect(out.card).toMatchObject({ statusWord: '6982', note: expect.stringContaining('encryption') });
            expect(out.walletList).toBeUndefined();
        });

        it('shows the status word of an OPEN_SESSION that the card refuses, and sends no READ', async () => {
            mock.native.transceive.mockImplementation(() => Promise.resolve({ response: '6D00' }));
            await press('encryption-strong');
            await press('read-button');
            const out = result('read');
            expect(sent()).toHaveLength(1);
            expect(out.openSession).toMatchObject({ statusWord: '6D00' });
            expect(out.card).toBeUndefined();
        });

        it('shows the raw error of an exchange without answer, with the facts of the phone and the time', async () => {
            // what a phone gave for an exchange over its time limit (docs/nfc-transport.md)
            mock.native.transceive.mockImplementationOnce(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', {
                        platform: 'android',
                        stage: 'transceive',
                        responseLength: 0,
                        elapsedMs: 161,
                        timeoutMs: 100,
                    }),
                ),
            );
            await press('read-button');

            expect(JSON.parse(text('read', 'error')!)).toMatchObject({
                name: 'NfcTransportError',
                code: 'TIMEOUT',
                nativeCode: 'NATIVE_ERROR',
                native: { platform: 'android', stage: 'transceive', responseLength: 0, elapsedMs: 161, timeoutMs: 100 },
            });
            // the exchange is in the result too, with its time
            const out = result('read');
            expect(out.exchanges[0]).toMatchObject({ command: 'READ', error: { code: 'TIMEOUT' } });
            expect(typeof out.exchanges[0].ms).toBe('number');
            expect(box('read').title).toMatch(/ms$/);
        });

        it('shows the error of an answer that the key of the session does not decrypt', async () => {
            const answer = mock.native.transceive.getMockImplementation()!;
            mock.native.transceive.mockImplementation(async (apdu: string) => {
                const given = await answer(apdu);
                // the encrypted answer of the READ, with one changed byte
                return apdu.startsWith('00F2') ? { response: `FF${given.response.slice(2)}` } : given;
            });
            await press('encryption-fast');
            await press('read-button');
            expect(text('read', 'error')).toMatch(/can not be decrypted|wrong length or a wrong CRC/);
            expect(result('read').card).toBeUndefined();
        });

        it('sends no command to a tag that selected an application that is not the Tangem one (iOS)', async () => {
            mock.world.tag = { ...WALLET_CARD, selectedAid: 'A0000006472F0001' };
            await press('read-button');
            await press('read-sync-button');
            await press('read-long-button');
            await press('loop-button');
            expect(sent()).toEqual([]);
            expect(text('read', 'error')).toContain('READ ONLY');
            expect(text('read', 'error')).toContain('A0000006472F0001');
            expect(text('loop', 'error')).toContain('READ ONLY');
        });

        it('does one exchange at a time: a second READ during a READ is refused', async () => {
            let answerNow: (value: any) => void = () => {};
            mock.native.transceive.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answerNow = resolve;
                    }),
            );
            await tap('read-button');
            await press('read-long-button');
            expect(text('readLong', 'error')).toContain('Another exchange of this page is going');
            await press('ndef-read-button');
            expect(text('ndefRead', 'error')).toContain('Another exchange of this page is going');
            expect(mock.native.ndefRead).not.toHaveBeenCalled();

            // the status, a new poll and the end of the session can be used during the exchange
            await press('status-button');
            expect(result('status').sessionActive).toBe(true);
            await press('restart-button');
            expect(mock.native.restartPolling).toHaveBeenCalledTimes(1);

            await act(async () => {
                answerNow({ response: mock.card.answer(mock.native.transceive.mock.calls[0][0]) });
                await flush();
            });
            expect(result('read').card.fields.cardId).toBe(CARD_ID);
            await press('read-long-button');
            expect(result('readLong').walletList.statusWord).toBe('9000');
        });

        it('the loop reads until the stop, and gives the time of the exchanges', async () => {
            mock.native.transceive.mockImplementation(async (apdu: string) => {
                await wait(2);
                return { response: mock.card.answer(apdu) };
            });
            await tap('loop-button');
            expect(hasButton('loop-stop-button')).toBe(true);
            expect(hasButton('loop-button')).toBe(false);
            await act(async () => {
                await wait(80);
            });
            await tap('loop-stop-button');
            await act(async () => {
                await wait(30);
            });

            expect(hasButton('loop-button')).toBe(true);
            const out = result('loop');
            expect(out.stopped).toBe('stop');
            expect(out.good).toBeGreaterThan(2);
            expect(out.failed).toBe(0);
            expect(out.exchanges).toBe(out.good);
            expect(out.ms.min).toBeLessThanOrEqual(out.ms.median);
            expect(out.ms.median).toBeLessThanOrEqual(out.ms.max);
            expect(typeof out.jsThreadLongestGapMs).toBe('number');
            expect(sent().every((command) => command === `00F20000251020${DEFAULT_ACCESS_CODE_HASH}230101`)).toBe(true);
        });

        it('the loop waits for the tag again after a failed exchange, and stops after 5 in a row', async () => {
            mock.native.transceive.mockImplementation(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', { platform: 'ios', stage: 'transceive', domain: 'NFCError', code: 102 }),
                ),
            );
            // the phone finds the card again after a new poll
            mock.native.restartPolling.mockImplementation(() => {
                setTimeout(() => {
                    DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                }, 2);
                return Promise.resolve({});
            });
            await act(async () => {
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                await flush();
            });
            await tap('loop-button');
            await act(async () => {
                await wait(300);
            });

            const out = result('loop');
            expect(out.stopped).toBe('5 failures in a row (exchanges, or waits for the tag)');
            expect(out).toMatchObject({ exchanges: 5, good: 0, failed: 5, waitsFailed: 0 });
            expect(out.failures).toHaveLength(5);
            expect(out.failures[0].error).toMatchObject({
                code: 'TAG_LOST',
                native: { domain: 'NFCError', code: 102 },
            });
            expect(out.failures[0].exchanges[0]).toMatchObject({ command: 'READ' });
            expect(typeof out.failures[0].tagAgain.ms).toBe('number');
            expect(out.failures[0].tagAgain.error).toBeUndefined();
            // (after the fifth failure the loop stops: no wait for the tag)
            expect(mock.native.restartPolling).toHaveBeenCalledTimes(4);
            expect(hasButton('loop-button')).toBe(true);
        });

        it('the loop shows the error of the wait when the tag does not come again', async () => {
            mock.native.transceive.mockImplementation(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', { platform: 'android', stage: 'transceive', responseLength: 0 }),
                ),
            );
            // the session is gone after the first failure
            mock.native.getStatus.mockImplementation(() =>
                Promise.resolve({
                    supported: true,
                    enabled: true,
                    sessionActive: mock.native.transceive.mock.calls.length === 0,
                    tagConnected: true,
                    tagAvailable: true,
                    tag: WALLET_CARD,
                }),
            );
            await tap('loop-button');
            await act(async () => {
                await wait(1100);
            });
            const out = result('loop');
            // no READ without the tag: one exchange, then four waits that failed
            expect(out).toMatchObject({ exchanges: 1, failed: 1, waitsFailed: 4 });
            expect(out.stopped).toBe('5 failures in a row (exchanges, or waits for the tag)');
            expect(mock.native.transceive).toHaveBeenCalledTimes(1);
            expect(out.failures[0].error).toMatchObject({ code: 'FAILED', native: { responseLength: 0 } });
            expect(out.failures[0].tagAgain.error).toMatchObject({ code: 'NO_SESSION' });
        });

        it('the loop checks each new tag before its READ: another application gets no command', async () => {
            mock.native.transceive.mockImplementation(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', { platform: 'ios', stage: 'transceive', domain: 'NFCError', code: 102 }),
                ),
            );
            // after the lost card the phone finds a tag with another application
            mock.native.restartPolling.mockImplementation(() => {
                setTimeout(() => {
                    DeviceEventEmitter.emit(NATIVE_EVENT, {
                        type: 'tagFound',
                        sessionId: 1,
                        tag: { ...WALLET_CARD, uid: '04000000000001', selectedAid: 'A0000006472F0001' },
                    });
                }, 2);
                return Promise.resolve({});
            });
            await act(async () => {
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                await flush();
            });
            await tap('loop-button');
            await act(async () => {
                await wait(200);
            });

            expect(mock.native.transceive).toHaveBeenCalledTimes(1);
            expect(text('loop', 'error')).toContain('READ ONLY');
            expect(text('loop', 'error')).toContain('A0000006472F0001');
            expect(result('loop')).toMatchObject({ stopped: 'error', exchanges: 1 });
            expect(hasButton('loop-button')).toBe(true);
        });

        it.each(['6A86', '6AF1'])(
            'a card with an access code of its own (%s): the loop stops at once, and the card gets no second READ',
            async (statusWord) => {
                mock.native.transceive.mockImplementation(() => Promise.resolve({ response: statusWord }));
                await tap('loop-button');
                await act(async () => {
                    await wait(50);
                });
                const out = result('loop');
                expect(out.stopped).toContain(`status word ${statusWord}`);
                expect(out.stopped).toContain('no second READ');
                expect(out).toMatchObject({ exchanges: 1, failed: 1 });
                expect(mock.native.transceive).toHaveBeenCalledTimes(1);

                // each READ control refuses this card now
                await press('read-button');
                await press('read-sync-button');
                await press('read-long-button');
                await press('encryption-fast');
                await press('read-button');
                await tap('loop-button');
                await act(async () => {
                    await wait(20);
                });
                expect(sent()).toHaveLength(1);
                expect(text('read', 'error')).toContain('NO READ');
                expect(text('readSync', 'error')).toContain('NO READ');
                expect(text('readLong', 'error')).toContain('NO READ');
                expect(text('loop', 'error')).toContain('NO READ');

                // another card gets its READ
                mock.native.transceive.mockImplementation((apdu: string) =>
                    Promise.resolve({ response: mock.card.answer(apdu) }),
                );
                mock.world.tag = { ...WALLET_CARD, uid: '04000000000002' };
                await press('encryption-none');
                await press('read-button');
                expect(sent()).toHaveLength(2);
                expect(result('read').card.statusWord).toBe('9000');
            },
        );

        it('one READ that gets 6A86: the next READ to that card is refused (also in a new session)', async () => {
            mock.native.transceive.mockImplementation(() => Promise.resolve({ response: '6A86' }));
            await press('read-long-button');
            // (no READ of the wallet list after it)
            expect(sent()).toHaveLength(1);
            expect(result('readLong').card.statusWord).toBe('6A86');

            await press('end-button');
            await press('read-button');
            expect(sent()).toHaveLength(1);
            expect(text('read', 'error')).toContain('NO READ');
        });

        it('the loop stops when the session ends', async () => {
            mock.native.transceive.mockImplementation(async (apdu: string) => {
                await wait(2);
                return { response: mock.card.answer(apdu) };
            });
            await tap('loop-button');
            await act(async () => {
                await wait(20);
                DeviceEventEmitter.emit(NATIVE_EVENT, {
                    type: 'sessionEnded',
                    sessionId: 1,
                    cause: 'background',
                    error: null,
                });
                await wait(30);
            });
            expect(result('loop').stopped).toBe('stop');
            expect(result('events')[0]).toMatchObject({ event: 'sessionEnded', reason: 'background' });
        });
    });

    describe('NDEF', () => {
        const startNdefSession = async () => {
            await press('ndef-on');
            await startSession();
        };
        // the buttons of the question
        const question = () => (Prompt as jest.Mock).mock.calls[0];
        const answer = async (label: string) => {
            await act(async () => {
                question()[2]
                    .find((entry: any) => entry.text === label)
                    .onPress();
                await flush();
            });
        };

        beforeEach(mount);

        it('reads the NDEF message of the tag and shows it raw', async () => {
            mock.world.ndef = {
                status: 'readOnly',
                capacity: 801,
                records: [{ tnf: 4, type: '616E64726F69642E636F6D3A706B67', id: '', payload: '636F6D' }],
            };
            await startNdefSession();
            await press('ndef-read-button');
            expect(mock.native.ndefRead).toHaveBeenCalledTimes(1);
            expect(result('ndefRead')).toEqual(mock.world.ndef);
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
        });

        it('shows the raw error of an NDEF read in a session without NDEF', async () => {
            await startSession();
            await press('ndef-read-button');
            expect(text('ndefRead', 'error')).toContain('"code": "NDEF_NOT_AVAILABLE"');
            expect(mock.native.ndefRead).not.toHaveBeenCalled();
        });

        it('refuses the write for a wallet card: no question, no write', async () => {
            mock.world.tag = WALLET_CARD;
            // also when the card says that its NDEF is empty and can be written
            mock.world.ndef = { status: 'readWrite', capacity: 801, records: [] };
            await startNdefSession();
            await press('ndef-write-button');

            expect(Prompt).not.toHaveBeenCalled();
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('NO WRITE');
            expect(text('ndefWrite', 'error')).toContain('wallet card');
            expect(result('ndefWrite').checkBeforeTheQuestion).toMatchObject({ allowed: false, tag: WALLET_CARD });
        });

        it('refuses the write for a memory tag that is not empty: no question, no write', async () => {
            mock.world.tag = MEMORY_TAG;
            mock.world.ndef = { status: 'readWrite', capacity: 137, records: [testRecord()] };
            await startNdefSession();
            await press('ndef-write-button');

            expect(Prompt).not.toHaveBeenCalled();
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('NO WRITE: the tag is not empty: it has 1 record(s)');
        });

        it('refuses the write for a memory tag that can not be written', async () => {
            mock.world.tag = MEMORY_TAG;
            mock.world.ndef = { status: 'readOnly', capacity: 137, records: [] };
            await startNdefSession();
            await press('ndef-write-button');
            expect(Prompt).not.toHaveBeenCalled();
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('can not be written');
        });

        it('refuses the write in a session without a tag', async () => {
            mock.world.tag = null;
            await startNdefSession();
            await press('ndef-write-button');
            expect(text('ndefWrite', 'error')).toContain('NO WRITE: no session with a connected tag');
            expect(Prompt).not.toHaveBeenCalled();
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
        });

        it('asks first for an empty memory tag, and writes nothing until the answer', async () => {
            mock.world.tag = MEMORY_TAG;
            await startNdefSession();
            await tap('ndef-write-button');

            expect(Prompt).toHaveBeenCalledTimes(1);
            expect(question()[0]).toBe('Write to this tag?');
            // what the phone knows, and what can go wrong: not "the tag is empty"
            expect(question()[1]).toContain('The phone reads no NDEF record on this tag.');
            expect(question()[1]).toContain('Data in another form on the tag can be lost.');
            expect(question()[1]).not.toMatch(/tag is empty/i);
            expect(question()[2].map((entry: any) => [entry.text, entry.style])).toEqual([
                ['Cancel', 'cancel'],
                ['Write', 'destructive'],
            ]);
            expect(question()[3]).toMatchObject({ type: 'default', onDismiss: expect.any(Function) });
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();

            await answer('Cancel');
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(result('ndefWrite')).toMatchObject({ checkBeforeTheQuestion: { allowed: true }, answer: 'cancel' });
            expect(text('ndefWrite', 'error')).toBeUndefined();
        });

        it.each([
            ['size 0 (Android: a tag that is not NDEF-formatted)', { status: 'readWrite', capacity: 0, records: [] }],
            ['no size', { status: 'readWrite', records: [] }],
        ])('asks nothing and writes nothing for a tag with %s: the write would format it', async (_name, ndef) => {
            mock.world.tag = MEMORY_TAG;
            mock.world.ndef = ndef;
            await startNdefSession();
            await press('ndef-write-button');

            expect(Prompt).not.toHaveBeenCalled();
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('NO WRITE');
            expect(text('ndefWrite', 'error')).toContain('a write would format it');
            expect(result('ndefWrite').checkBeforeTheQuestion.allowed).toBe(false);
        });

        it('writes nothing when the question is closed without an answer', async () => {
            mock.world.tag = MEMORY_TAG;
            await startNdefSession();
            await tap('ndef-write-button');
            await act(async () => {
                question()[3].onDismiss();
                await flush();
            });
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(result('ndefWrite').answer).toBe('cancel');
            // the page is free again for the next exchange
            await press('ndef-read-button');
            expect(text('ndefRead', 'error')).toBeUndefined();
        });

        it('after "Write": checks the tag again, writes the one test record, and reads it back', async () => {
            mock.world.tag = MEMORY_TAG;
            mock.native.ndefWrite.mockImplementation((records: any) => {
                mock.world.ndef = { status: 'readWrite', capacity: 137, records };
                return Promise.resolve({});
            });
            await startNdefSession();
            await tap('ndef-write-button');
            await answer('Write');

            expect(mock.native.ndefWrite.mock.calls).toEqual([[[testRecord()]]]);
            const out = result('ndefWrite');
            expect(out.checkBeforeTheQuestion.allowed).toBe(true);
            expect(out.answer).toBe('write');
            expect(out.checkAfterTheQuestion.allowed).toBe(true);
            expect(out.write.records).toEqual([testRecord()]);
            expect(typeof out.write.ms).toBe('number');
            expect(out.readBack.records).toEqual([testRecord()]);
            // two answers to one question: one write
            await answer('Write');
            expect(mock.native.ndefWrite).toHaveBeenCalledTimes(1);
            // the tag is not empty now: the next write is refused
            await press('ndef-write-button');
            expect(text('ndefWrite', 'error')).toContain('the tag is not empty');
            expect(mock.native.ndefWrite).toHaveBeenCalledTimes(1);
        });

        it('refuses the write when another tag is there after the question', async () => {
            mock.world.tag = MEMORY_TAG;
            await startNdefSession();
            await tap('ndef-write-button');
            expect(Prompt).toHaveBeenCalledTimes(1);

            // a wallet card takes the place of the test tag while the question is open
            mock.world.tag = WALLET_CARD;
            await answer('Write');
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('NO WRITE');
            expect(result('ndefWrite').checkAfterTheQuestion.allowed).toBe(false);

            // and another empty memory tag is not the tag of the first check
            (Prompt as jest.Mock).mockClear();
            mock.world.tag = MEMORY_TAG;
            await tap('ndef-write-button');
            mock.world.tag = { ...MEMORY_TAG, uid: '04AABBCCDDEEFF' };
            await answer('Write');
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('the tag is not the tag of the first check');
        });

        it('shows the raw error of a write that fails', async () => {
            mock.world.tag = MEMORY_TAG;
            mock.native.ndefWrite.mockImplementation(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', { platform: 'ios', stage: 'ndefWrite', domain: 'NFCError', code: 402 }),
                ),
            );
            await startNdefSession();
            await tap('ndef-write-button');
            await answer('Write');
            expect(JSON.parse(text('ndefWrite', 'error')!)).toMatchObject({
                code: 'NDEF_TOO_LARGE',
                native: { domain: 'NFCError', code: 402 },
            });
        });
    });

    describe('an action without a session: a session of its own', () => {
        beforeEach(mount);

        it('READ: starts a session, waits for the tag, reads, and ends the session', async () => {
            await press('timeout-3000');
            await press('read-button');

            expect(mock.native.startSession.mock.calls).toEqual([
                [{ message: 'Hold a test card or a test tag near the phone', ndef: false, timeoutMs: 3000 }],
            ]);
            expect(mock.native.transceive.mock.calls).toEqual([[`00F20000251020${DEFAULT_ACCESS_CODE_HASH}230101`]]);
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
            // the READ came after the start and before the end
            const order = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
            expect(order(mock.native.startSession)).toBeLessThan(order(mock.native.transceive));
            expect(order(mock.native.transceive)).toBeLessThan(order(mock.native.endSession));

            expect(result('read').card.fields.cardId).toBe(CARD_ID);
            expect(result('tag')).toEqual(WALLET_CARD);
            expect(result('events').map((line: any) => line.answer)).toEqual([
                'endSession (for this action)',
                'startSession (for this action)',
            ]);
        });

        it('ends its session also when the exchange fails, and when the tag is not a Tangem card', async () => {
            mock.native.transceive.mockImplementationOnce(() =>
                Promise.reject(
                    rejection('NATIVE_ERROR', { platform: 'ios', stage: 'transceive', domain: 'NFCError', code: 102 }),
                ),
            );
            await press('read-long-button');
            expect(text('readLong', 'error')).toContain('TAG_LOST');
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);

            mock.world.tag = { ...WALLET_CARD, selectedAid: 'D27600012401' };
            await press('read-button');
            expect(text('read', 'error')).toContain('READ ONLY');
            expect(mock.native.transceive).toHaveBeenCalledTimes(1);
            expect(mock.native.endSession).toHaveBeenCalledTimes(2);
        });

        it('shows the raw error of a start that fails, and sends nothing', async () => {
            mock.native.startSession.mockImplementationOnce(() => Promise.reject(rejection('OTHER_SESSION_ACTIVE')));
            await press('read-button');
            expect(text('read', 'error')).toContain('"code": "OTHER_SESSION_ACTIVE"');
            expect(mock.native.transceive).not.toHaveBeenCalled();
        });

        it('the loop: one session for all its exchanges, ended at the stop', async () => {
            mock.native.transceive.mockImplementation(async (apdu: string) => {
                await wait(2);
                return { response: mock.card.answer(apdu) };
            });
            await tap('loop-button');
            await act(async () => {
                await wait(60);
            });
            expect(mock.native.endSession).not.toHaveBeenCalled();
            await tap('loop-stop-button');
            await act(async () => {
                await wait(30);
            });
            expect(mock.native.startSession).toHaveBeenCalledTimes(1);
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
            expect(result('loop').good).toBeGreaterThan(2);
        });

        it('the loop: "Stop" ends the wait for the tag, with no error and no command', async () => {
            mock.world.tag = null;
            await tap('loop-button');
            await act(async () => {
                await wait(30);
            });
            expect(hasButton('loop-stop-button')).toBe(true);
            expect(mock.native.endSession).not.toHaveBeenCalled();

            await tap('loop-stop-button');
            await act(async () => {
                await wait(20);
            });
            expect(hasButton('loop-button')).toBe(true);
            expect(result('loop')).toMatchObject({ stopped: 'stop', exchanges: 0 });
            expect(text('loop', 'error')).toBeUndefined();
            expect(mock.native.transceive).not.toHaveBeenCalled();
            // the session of the loop is ended
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);

            // the page is free for the next exchange
            mock.world.tag = WALLET_CARD;
            await press('read-button');
            expect(result('read').card.statusWord).toBe('9000');
        });

        it('the loop: its time starts when the tag is there, not at the tap', async () => {
            mock.world.tag = null;
            mock.native.transceive.mockImplementation(async (apdu: string) => {
                await wait(2);
                return { response: mock.card.answer(apdu) };
            });
            await tap('loop-button');
            await act(async () => {
                await wait(60);
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                await wait(60);
            });
            await tap('loop-stop-button');
            await act(async () => {
                await wait(30);
            });
            const out = result('loop');
            expect(out.tagAfterMs).toBeGreaterThanOrEqual(50);
            expect(out.good).toBeGreaterThan(2);
            // the time of a failure, and the 20 seconds, count from the tag
            expect(out.stopped).toBe('stop');
        });

        it('NDEF read: a session with NDEF, also when the NDEF option of the page is off', async () => {
            await press('ndef-read-button');
            expect(mock.native.startSession).toHaveBeenCalledWith(expect.objectContaining({ ndef: true }));
            expect(result('ndefRead')).toEqual(mock.world.ndef);
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
        });

        it('NDEF write: the question comes after the first session ended; the write has its own session', async () => {
            mock.world.tag = MEMORY_TAG;
            mock.native.ndefWrite.mockImplementation((records: any) => {
                mock.world.ndef = { status: 'readWrite', capacity: 137, records };
                return Promise.resolve({});
            });
            await tap('ndef-write-button');

            // the question is open: no session (iOS: no system sheet over it), nothing written
            expect(Prompt).toHaveBeenCalledTimes(1);
            expect(mock.native.startSession).toHaveBeenCalledTimes(1);
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();

            await act(async () => {
                (Prompt as jest.Mock).mock.calls[0][2][1].onPress();
                await flush();
            });
            expect(mock.native.startSession).toHaveBeenCalledTimes(2);
            expect(mock.native.endSession).toHaveBeenCalledTimes(2);
            expect(mock.native.ndefWrite.mock.calls).toEqual([[[testRecord()]]]);
            const out = result('ndefWrite');
            expect(out.checkAfterTheQuestion.allowed).toBe(true);
            expect(out.readBack.records).toEqual([testRecord()]);
        });

        it('NDEF write: a wallet card in the second session gets no write', async () => {
            mock.world.tag = MEMORY_TAG;
            await tap('ndef-write-button');
            mock.world.tag = WALLET_CARD;
            await act(async () => {
                (Prompt as jest.Mock).mock.calls[0][2][1].onPress();
                await flush();
            });
            expect(mock.native.ndefWrite).not.toHaveBeenCalled();
            expect(text('ndefWrite', 'error')).toContain('NO WRITE');
            expect(mock.native.endSession).toHaveBeenCalledTimes(2);
        });

        it('ends its session when the page closes during the action', async () => {
            mock.native.transceive.mockImplementationOnce(() => new Promise(() => {}));
            await tap('read-button');
            await act(async () => {
                tree.unmount();
                await flush();
            });
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
        });
    });

    describe('how to check', () => {
        beforeEach(mount);

        it('has one line per open row of issues 616, 630 and 605, each with a test id', () => {
            expect(tree.root.findAll((node) => node.props.testID === id('how-to')).length).toBeGreaterThan(0);
            TEXT.howTo.forEach((line, index) => {
                const found = tree.root.findAll((node) => node.props.testID === id(`how-to-${index + 1}`));
                expect(found[0].props.children).toBe(`${index + 1}. ${line}`);
            });
            const all = TEXT.howTo.join('\n');
            [
                '616 "a response longer than 256 bytes"',
                '616 "Android 13 or later: card taken away during an exchange"',
                '616 "NDEF: read an NDEF tag"',
                '616 / 605 "write only to an empty test tag"',
                '630 rows 1 to 4',
                '630 row 5',
                '630 row 6',
                '630 row 7',
                '630 row 8',
                '605 (iOS) "a card of the new identifiers"',
                '605 (iOS) "a Type A card without a listed application"',
                '605 (iOS) "end event, then the answer of endSession"',
            ].forEach((row) => expect([row, all.includes(row)]).toEqual([row, true]));
            // 60000 ms, as issue 630 asks
            expect(all).toContain('60000 ms');
        });

        it('names only buttons that the page has', () => {
            const labels = tree.root
                .findAll((node) => (node.type as any) === 'Button')
                .map((node) => node.props.label as string);
            const buttonName = /"[^"]+\(\)[^"]*"|"READ[^"]*"|"Timed calls on"|"Time a call[^"]*"/g;
            const named = TEXT.howTo.join('\n').match(buttonName);
            expect(named!.length).toBeGreaterThan(10);
            named!.forEach((quoted) => {
                const label = quoted.slice(1, -1);
                expect([label, labels.includes(label)]).toEqual([label, true]);
            });
        });
    });

    describe('other native calls during an exchange (issue 630)', () => {
        let deviceUtils: any;
        const original = NativeModules.DeviceUtilsModule;

        beforeEach(() => {
            deviceUtils = { getElapsedRealtime: jest.fn(() => Promise.resolve('1234')) };
            NativeModules.DeviceUtilsModule = deviceUtils;
            mount();
        });
        afterEach(() => {
            NativeModules.DeviceUtilsModule = original;
        });

        // an exchange that waits until the test lets it answer
        const slowExchange = () => {
            let release = () => {};
            mock.native.transceive.mockImplementationOnce(
                (apdu: string) =>
                    new Promise((resolve) => {
                        release = () => resolve({ response: mock.card.answer(apdu) });
                    }),
            );
            return () => release();
        };

        it('times one call of the other module, and says that no exchange was going', async () => {
            await press('other-module-button');

            expect(deviceUtils.getElapsedRealtime).toHaveBeenCalledTimes(1);
            const out = result('otherModule');
            expect(out).toEqual({
                ms: expect.any(Number),
                exchangeRunningAtCall: false,
                exchangeRunningAtAnswer: false,
                result: '1234',
            });
            expect(text('otherModule', 'error')).toBeUndefined();
            expect(box('otherModule').title).toMatch(/ · \d+(\.\d)? ms$/);
            // no call of the NFC module for it
            Object.values(mock.native).forEach((method) => expect(method).not.toHaveBeenCalled());
        });

        it('during an exchange: the call answers while the exchange goes on, with how long it was going', async () => {
            await startSession();
            const release = slowExchange();
            await tap('read-button');
            expect(mock.native.transceive).toHaveBeenCalledTimes(1);

            await press('other-module-button');
            const out = result('otherModule');
            expect(out.exchangeRunningAtCall).toBe(true);
            expect(typeof out.exchangeRunningForMsAtCall).toBe('number');
            expect(out.exchangeRunningAtAnswer).toBe(true);
            expect(out.result).toBe('1234');
            expect(box('read').result).toBeUndefined();

            await act(async () => {
                release();
                await flush();
            });
            expect(result('read').card.statusWord).toBe('9000');
            // the timed call sent nothing to the card
            expect(mock.native.transceive).toHaveBeenCalledTimes(1);

            await press('other-module-button');
            expect(result('otherModule').exchangeRunningAtCall).toBe(false);
        });

        it('shows the raw error of the other module, and its absence in a build without it', async () => {
            const clockError = Object.assign(new Error('no clock'), { code: 'E_CLOCK' });
            deviceUtils.getElapsedRealtime.mockRejectedValueOnce(clockError);
            await press('other-module-button');
            expect(JSON.parse(text('otherModule', 'error')!)).toEqual({
                name: 'Error',
                message: 'no clock',
                code: 'E_CLOCK',
            });
            expect(result('otherModule').exchangeRunningAtCall).toBe(false);

            NativeModules.DeviceUtilsModule = undefined as any;
            await press('other-module-button');
            expect(text('otherModule', 'error')).toContain('DeviceUtilsModule.getElapsedRealtime is not in this build');
        });

        it('"Timed calls on": the other module and getStatus() 1 s into an exchange that is still going', async () => {
            expect(button('probe-off').props.isSelected).toBe(true);
            await press('probe-on');
            expect(button('probe-on').props.isSelected).toBe(true);
            await startSession();

            // an exchange that answers at once: no timed call
            await press('read-button');
            await act(async () => {
                await wait(1100);
            });
            expect(box('probe').result).toBeUndefined();
            expect(deviceUtils.getElapsedRealtime).not.toHaveBeenCalled();

            // an exchange that waits: the timed calls after 1 second
            const release = slowExchange();
            await tap('read-button');
            await act(async () => {
                await wait(1100);
                await flush();
            });
            expect(deviceUtils.getElapsedRealtime).toHaveBeenCalledTimes(1);
            const lines = result('probe');
            expect(lines).toHaveLength(1);
            expect(lines[0].otherModule.exchangeRunningAtCall).toBe(true);
            expect(lines[0].otherModule.exchangeRunningForMsAtCall).toBeGreaterThanOrEqual(900);
            expect(lines[0].otherModule.result).toBe('1234');
            expect(lines[0].getStatus.result.sessionActive).toBe(true);
            expect(typeof lines[0].getStatus.ms).toBe('number');

            await act(async () => {
                release();
                await flush();
            });
            expect(result('read').card.statusWord).toBe('9000');
        });

        it('"Timed calls off" (the default): no timed call during a slow exchange', async () => {
            await startSession();
            const release = slowExchange();
            await tap('read-button');
            await act(async () => {
                await wait(1100);
            });
            expect(deviceUtils.getElapsedRealtime).not.toHaveBeenCalled();
            expect(box('probe').result).toBeUndefined();
            await act(async () => {
                release();
                await flush();
            });
        });

        it('does not touch the other module when the code of the page loads', () => {
            jest.isolateModules(() => {
                const getter = jest.fn(() => deviceUtils);
                const { NativeModules: Modules } = require('react-native');
                Object.defineProperty(Modules, 'DeviceUtilsModule', { configurable: true, get: getter });

                const View = require('..').default;
                expect(View.screenName).toBe(PAGE.screen);
                expect(getter).not.toHaveBeenCalled();
                Object.defineProperty(Modules, 'DeviceUtilsModule', {
                    configurable: true,
                    writable: true,
                    value: original,
                });
            });
        });
    });

    describe('when the page closes', () => {
        beforeEach(mount);

        it('ends a session whose start answers after the page closed (iOS can run an end first)', async () => {
            const startNow = mock.native.startSession.getMockImplementation()!;
            let release = () => {};
            mock.native.startSession.mockImplementationOnce(
                (...args: any[]) =>
                    new Promise((resolve) => {
                        release = () => resolve(startNow(...args));
                    }),
            );
            await tap('start-button');
            await act(async () => {
                tree.unmount();
                await flush();
            });
            // the end at once (it can reach the native side before the start)
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);

            await act(async () => {
                release();
                await flush();
            });
            // and the end after the answer of the start
            expect(mock.native.endSession).toHaveBeenCalledTimes(2);
            expect(mock.native.endSession.mock.invocationCallOrder[1]).toBeGreaterThan(
                mock.native.startSession.mock.invocationCallOrder[0],
            );
        });

        it('a READ with no session: the page closed before the status answered: no session, no command', async () => {
            const statusNow = mock.native.getStatus.getMockImplementation()!;
            let release = () => {};
            mock.native.getStatus.mockImplementationOnce(
                (...args: any[]) =>
                    new Promise((resolve) => {
                        release = () => resolve((statusNow as any)(...args));
                    }),
            );
            await tap('read-button');
            await act(async () => {
                tree.unmount();
                await flush();
            });
            await act(async () => {
                release();
                await flush();
            });
            // issue 745: the page started a session after it closed, and it stayed open until the wait ended
            expect(mock.native.startSession).not.toHaveBeenCalled();
            expect(mock.native.transceive).not.toHaveBeenCalled();
            expect(mock.native.endSession).not.toHaveBeenCalled();
        });

        it('a READ with no session: the page closed during its start: no command, and the session ends', async () => {
            const startNow = mock.native.startSession.getMockImplementation()!;
            let release = () => {};
            mock.native.startSession.mockImplementationOnce(
                (...args: any[]) =>
                    new Promise((resolve) => {
                        release = () => resolve(startNow(...args));
                    }),
            );
            await tap('read-button');
            expect(mock.native.startSession).toHaveBeenCalledTimes(1);
            await act(async () => {
                tree.unmount();
                await flush();
            });
            await act(async () => {
                release();
                await flush();
            });
            expect(mock.native.transceive).not.toHaveBeenCalled();
            expect(mock.native.transceiveSync).not.toHaveBeenCalled();
            // an end after the answer of the start
            const ends = mock.native.endSession.mock.invocationCallOrder;
            expect(ends[ends.length - 1]).toBeGreaterThan(mock.native.startSession.mock.invocationCallOrder[0]);
        });

        it('sends no second end for a start that failed after the page closed', async () => {
            let fail = () => {};
            mock.native.startSession.mockImplementationOnce(
                () =>
                    new Promise((_, reject) => {
                        fail = () => reject(rejection('NOT_ENABLED', { stage: 'start' }, 'NFC is switched off'));
                    }),
            );
            await tap('start-button');
            await act(async () => {
                tree.unmount();
                await flush();
            });
            await act(async () => {
                fail();
                await flush();
            });
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
        });


        it('ends the session that it started, and removes its listeners', async () => {
            await startSession();
            expect(mock.native.endSession).not.toHaveBeenCalled();
            const error = jest.spyOn(console, 'error').mockImplementation(() => {});

            await act(async () => {
                tree.unmount();
                await flush();
            });
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);

            // an event after the page closed changes nothing (no state change of a page that is gone)
            await act(async () => {
                DeviceEventEmitter.emit(NATIVE_EVENT, { type: 'tagFound', sessionId: 1, tag: WALLET_CARD });
                DeviceEventEmitter.emit(NATIVE_EVENT, {
                    type: 'sessionEnded',
                    sessionId: 1,
                    cause: 'app',
                    error: null,
                });
                await flush();
            });
            expect(error).not.toHaveBeenCalled();
            error.mockRestore();
        });

        it('ends the session also when the start has not answered yet', async () => {
            mock.native.startSession.mockImplementationOnce(() => new Promise(() => {}));
            await tap('start-button');
            await act(async () => {
                tree.unmount();
                await flush();
            });
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
        });

        it('stops the loop', async () => {
            await startSession();
            mock.native.transceive.mockImplementation(async (apdu: string) => {
                await wait(2);
                return { response: mock.card.answer(apdu) };
            });
            await tap('loop-button');
            await act(async () => {
                await wait(20);
                tree.unmount();
                await wait(30);
            });
            const count = mock.native.transceive.mock.calls.length;
            await act(async () => {
                await wait(40);
            });
            expect(mock.native.transceive.mock.calls.length).toBe(count);
            expect(mock.native.endSession).toHaveBeenCalledTimes(1);
        });
    });
});
