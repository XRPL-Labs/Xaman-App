/* eslint-disable @typescript-eslint/no-unused-vars */
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';

import NfcTransport, { NfcCardConnection, NfcTransportError, NfcTransportErrors } from '../nfcTransport';

const NATIVE_EVENT = 'NFCTransportEvent';

const TAG = {
    type: 'iso7816',
    uid: '04A1B2C3D4E5F6',
    historicalBytes: '80',
    applicationData: null,
    selectedAid: 'A000000812010208',
};

const rejection = (code: string, userInfo?: any, message = '') => Object.assign(new Error(message), { code, userInfo });

const iosFacts = (code: number, stage = 'transceive', description = 'native text') => ({
    platform: 'ios',
    stage,
    domain: 'NFCError',
    code,
    description,
});

const androidFacts = (exception: string, stage = 'transceive', message = 'native text') => ({
    platform: 'android',
    stage,
    exception,
    message,
});

// Android: the tag gave less than a status word, and nothing was thrown. `times`: the facts of a native build
// that has them (elapsedMs, timeoutMs, waitedMs, blocking).
const emptyAnswer = (responseLength: number, times?: any) => ({
    platform: 'android',
    stage: 'transceive',
    responseLength,
    ...(times ? { waitedMs: 0, blocking: false, ...times } : {}),
});

const makeNative = () => {
    let sessionId = 0;
    const native = {
        addListener: jest.fn(),
        removeListeners: jest.fn(),
        getStatus: jest.fn(() =>
            Promise.resolve({
                supported: true,
                enabled: true,
                sessionActive: false,
                sessionId: null,
                tagConnected: false,
                tag: null,
                otherSession: 'none',
            }),
        ),
        startSession: jest.fn((options: any) => {
            sessionId += 1;
            return Promise.resolve({ sessionId });
        }),
        transceive: jest.fn((apdu: string) => Promise.resolve({ response: '9000' })),
        transceiveSync: jest.fn((apdu: string): any => ({ response: '9000' })),
        setMessage: jest.fn((text: string) => Promise.resolve(true)),
        restartPolling: jest.fn(() => Promise.resolve({})),
        endSession: jest.fn((options: any) => Promise.resolve({ ended: true })),
        ndefRead: jest.fn((): Promise<any> => Promise.resolve({ status: 'readWrite', capacity: 137, records: [] })),
        ndefWrite: jest.fn((records: any) => Promise.resolve({})),
    };
    return native;
};

const nativeEvent = (event: any) => DeviceEventEmitter.emit(NATIVE_EVENT, event);

// The jest set-up of this repository puts React Native's own mock in the place of NativeEventEmitter: it listens on
// DeviceEventEmitter and does not call addListener / removeListeners of the native module. So "does the wrapper
// listen to the native module" is the number of listeners here.
const nativeListeners = () => DeviceEventEmitter.listenerCount(NATIVE_EVENT);

const flush = async () => {
    for (let i = 0; i < 20; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

const expectCode = async (promise: Promise<any>, code: NfcTransportErrors) => {
    const error = await promise.then(
        () => undefined,
        (e) => e,
    );
    expect(error).toBeInstanceOf(NfcTransportError);
    expect(error.code).toBe(code);
    return error as NfcTransportError;
};

describe('NfcTransport', () => {
    let native: ReturnType<typeof makeNative>;

    beforeEach(() => {
        native = makeNative();
        NativeModules.NFCTransportModule = native;
    });

    afterEach(async () => {
        // end the session of the wrapper, when a test left one
        const { sessionId } = await native.startSession({}).then((v) => v);
        for (let id = 1; id <= sessionId; id++) {
            nativeEvent({ type: 'sessionEnded', sessionId: id, cause: 'app', error: null });
        }
        delete NativeModules.NFCTransportModule;
    });

    describe('dormant', () => {
        it('does not touch the native module at import', () => {
            jest.isolateModules(() => {
                const getter = jest.fn(() => native);
                const { NativeModules: Modules } = require('react-native');
                const before = Object.getOwnPropertyDescriptor(Modules, 'NFCTransportModule');
                Object.defineProperty(Modules, 'NFCTransportModule', { configurable: true, get: getter });

                const lib = require('../nfcTransport').default;
                expect(getter).not.toHaveBeenCalled();
                expect(native.getStatus).not.toHaveBeenCalled();
                expect(native.addListener).not.toHaveBeenCalled();

                // a listener alone does not touch it either
                const off = lib.addListener('tagFound', () => {});
                off();
                expect(getter).not.toHaveBeenCalled();

                if (before) {
                    Object.defineProperty(Modules, 'NFCTransportModule', before);
                } else {
                    delete Modules.NFCTransportModule;
                }
            });
        });

        it('is not imported by any file of the app (but its test page)', () => {
            const fs = require('fs');
            const path = require('path');
            const root = path.resolve(__dirname, '../../..');
            const users: string[] = [];
            // One folder may use it: the test page of the developer panel (issue 745). The page calls the
            // transport only after the user opened it; its own tests check that, and what it can send.
            const testPage = path.join(root, 'screens/Settings/Advanced/DeveloperSettings/FeatureTests/NfcTransport');

            const walk = (dir: string) => {
                fs.readdirSync(dir, { withFileTypes: true }).forEach((entry: any) => {
                    const file = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name !== '__tests__' && entry.name !== 'node_modules' && file !== testPage) {
                            walk(file);
                        }
                    } else if (
                        /\.(ts|tsx|js)$/.test(entry.name) &&
                        file !== path.join(root, 'common/libs/nfcTransport.ts')
                    ) {
                        const source = fs.readFileSync(file, 'utf8');
                        if (/nfcTransport|NFCTransportModule/.test(source)) users.push(path.relative(root, file));
                    }
                });
            };
            walk(root);
            expect(users).toEqual([]);
            // the folder of the test page is there (a wrong path would make the line above pass for nothing)
            expect(fs.existsSync(testPage)).toBe(true);

            // the files next to src/ that the bundle starts from
            const top = path.resolve(root, '..');
            const starters = fs.readdirSync(top).filter((name: string) => /\.(js|ts|tsx)$/.test(name));
            expect(starters).toEqual(expect.arrayContaining(['index.js', 'global.ts']));
            starters.forEach((name: string) => {
                const source = fs.readFileSync(path.join(top, name), 'utf8');
                expect(`${name}: ${/nfcTransport|NFCTransportModule/i.test(source)}`).toBe(`${name}: false`);
            });
        });
    });

    describe('a binary without the module', () => {
        beforeEach(() => {
            delete NativeModules.NFCTransportModule;
        });

        it('is not supported, and says so with a value', async () => {
            expect(await NfcTransport.isSupported()).toBe(false);
            expect(await NfcTransport.isEnabled()).toBe(false);
            await expectCode(NfcTransport.getStatus(), NfcTransportErrors.NOT_SUPPORTED);
            await expectCode(NfcTransport.startSession(), NfcTransportErrors.NOT_SUPPORTED);
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.NOT_SUPPORTED);
            expect(() => NfcTransport.transceiveSync('00A40400')).toThrow(NfcTransportError);
            await expectCode(NfcTransport.restartPolling(), NfcTransportErrors.NOT_SUPPORTED);
            await expectCode(NfcTransport.setMessage('text'), NfcTransportErrors.NOT_SUPPORTED);
            await expectCode(NfcTransport.ndefRead(), NfcTransportErrors.NOT_SUPPORTED);
            // nothing to end
            await expect(NfcTransport.endSession()).resolves.toBeUndefined();
        });
    });

    describe('status', () => {
        it('gives supported and enabled from the native status', async () => {
            expect(await NfcTransport.isSupported()).toBe(true);
            expect(await NfcTransport.isEnabled()).toBe(true);

            native.getStatus.mockResolvedValue({ supported: true, enabled: false } as any);
            expect(await NfcTransport.isSupported()).toBe(true);
            expect(await NfcTransport.isEnabled()).toBe(false);

            native.getStatus.mockResolvedValue({ supported: false, enabled: false } as any);
            expect(await NfcTransport.isSupported()).toBe(false);

            native.getStatus.mockRejectedValue(new Error('boom'));
            expect(await NfcTransport.isSupported()).toBe(false);
            expect(await NfcTransport.isEnabled()).toBe(false);
        });

        it('gives a complete status object for any native answer', async () => {
            native.getStatus.mockResolvedValue({
                supported: true,
                enabled: true,
                sessionActive: true,
                sessionId: 4,
                tagConnected: true,
                tagAvailable: true,
                tag: TAG,
                otherSession: 'tangem',
                otherSessionDetail: 'sessionStarted',
                lifecycle: 'RESUMED',
            } as any);
            expect(await NfcTransport.getStatus()).toEqual({
                supported: true,
                enabled: true,
                sessionActive: true,
                sessionId: 4,
                tagConnected: true,
                tagAvailable: true,
                tag: TAG,
                otherSession: 'tangem',
                otherSessionDetail: 'sessionStarted',
            });

            // why the state is unknown comes with it
            native.getStatus.mockResolvedValue({
                otherSession: 'unknown',
                otherSessionDetail: 'moduleNotReadable: java.lang.AssertionError: x',
            } as any);
            const unknown = await NfcTransport.getStatus();
            expect(unknown.otherSession).toBe('unknown');
            expect(unknown.otherSessionDetail).toBe('moduleNotReadable: java.lang.AssertionError: x');

            native.getStatus.mockResolvedValue({} as any);
            expect(await NfcTransport.getStatus()).toEqual({
                supported: false,
                enabled: false,
                sessionActive: false,
                sessionId: null,
                tagConnected: false,
                tagAvailable: false,
                tag: null,
                otherSession: 'unknown',
                otherSessionDetail: null,
            });
        });
    });

    describe('command APDU structure', () => {
        const rep = (text: string, count: number) => text.repeat(count);

        it.each([
            ['00A40400', '1', 0, null],
            ['00B0000000', '2S', 0, 256],
            ['00B00000FF', '2S', 0, 255],
            ['00A4040008A000000812010208', '3S', 8, null],
            ['00A4040008A00000081201020800', '4S', 8, 256],
            ['00A4040008A00000081201020810', '4S', 8, 16],
            [`00CA0000FF${rep('AB', 255)}`, '3S', 255, null],
            ['00B00000000000', '2E', 0, 65536],
            ['00B00000000100', '2E', 0, 256],
            [`00D60000000100${rep('AB', 256)}`, '3E', 256, null],
            [`00D60000000100${rep('AB', 256)}0000`, '4E', 256, 65536],
            [`00D60000000100${rep('AB', 256)}0400`, '4E', 256, 1024],
            [`00D6000000FFFF${rep('AB', 65535)}0000`, '4E', 65535, 65536],
            // commands of the Tangem CLI utility: frame() with 3 bytes, READ, data above 255 bytes
            ['00F2000003000000', '3S', 3, null],
            ['00F2000022102091B4D142823F7D20C5F08DF69122DE43F35F057A988D9619F6D3138485C9A203', '3S', 34, null],
            [`00F2000000012C${rep('07', 300)}`, '3E', 300, null],
        ])('%#: a command', (hex, kind, lc, le) => {
            const parsed = NfcTransport.parseApdu(hex as string);
            expect(parsed).toBeDefined();
            expect(parsed!.case).toBe(kind);
            expect(parsed!.lc).toBe(lc);
            expect(parsed!.le).toBe(le);
            expect(parsed!.extended).toBe((kind as string).endsWith('E'));
        });

        it.each([
            [''],
            ['00'],
            ['00A404'],
            ['00A4040008A000'],
            ['00A4040003AABBCCDDEE'],
            ['00A404000000'],
            ['00A4040000000001'],
            [`00D60000000100${rep('AB', 255)}`],
            [`00D6000000FFFF${rep('AB', 65535)}000000`],
            ['00A4040'],
            ['00 A4 04 00'],
            ['0x00A40400'],
            ['zzzzzzzz'],
        ])('%#: not a command', (hex) => {
            expect(NfcTransport.parseApdu(hex)).toBeUndefined();
        });

        it('reads the header, and takes bytes as well as hex', () => {
            expect(NfcTransport.parseApdu('00a4040c')).toEqual({
                case: '1',
                cla: 0x00,
                ins: 0xa4,
                p1: 0x04,
                p2: 0x0c,
                lc: 0,
                le: null,
                extended: false,
            });
            expect(NfcTransport.parseApdu(Uint8Array.from([0x00, 0xb0, 0x00, 0x00, 0x10]))?.le).toBe(16);
            expect(NfcTransport.parseApdu([0x00, 0xb0, 0x00, 0x00, 0x10])?.le).toBe(16);
            expect(NfcTransport.parseApdu(Buffer.from('00B0000010', 'hex'))?.le).toBe(16);
            expect(NfcTransport.parseApdu([0x00, 0xb0, 0x00, 256] as any)).toBeUndefined();
            expect(NfcTransport.parseApdu([0x00, 0xb0, 0x00, 1.5] as any)).toBeUndefined();
            expect(NfcTransport.parseApdu(undefined as any)).toBeUndefined();
            expect(NfcTransport.parseApdu({} as any)).toBeUndefined();
        });
    });

    describe('session', () => {
        it('checks the options before the native call', async () => {
            const bad: any[] = [
                null,
                [],
                'text',
                { message: 1 },
                { poll: 'iso14443' },
                { poll: [] },
                { poll: ['iso14443', 'nfc-z'] },
                { ndef: 'yes' },
                { timeoutMs: 50 },
                { timeoutMs: 1.5 },
                { timeoutMs: 700000 },
                { syncTimeoutMs: 50 },
                { syncTimeoutMs: 10001 },
                { syncTimeoutMs: 2.5 },
                { platformSounds: 1 },
            ];
            for (const options of bad) {
                // eslint-disable-next-line no-await-in-loop
                await expectCode(NfcTransport.startSession(options), NfcTransportErrors.INVALID_OPTIONS);
            }
            expect(native.startSession).not.toHaveBeenCalled();
            expect(nativeListeners()).toBe(0);
        });

        it('starts with clean options and gives the session id', async () => {
            const result = await NfcTransport.startSession({
                message: 'Hold your card near the phone',
                poll: ['iso14443', 'iso15693', 'iso14443'],
                ndef: true,
                timeoutMs: 5000,
                syncTimeoutMs: 2000,
                platformSounds: false,
                // @ts-expect-error
                other: 'dropped',
            });
            expect(result).toEqual({ sessionId: 1 });
            expect(native.startSession).toHaveBeenCalledWith({
                message: 'Hold your card near the phone',
                poll: ['iso14443', 'iso15693'],
                ndef: true,
                timeoutMs: 5000,
                syncTimeoutMs: 2000,
                platformSounds: false,
            });
        });

        it('listens to native events from the start to the end of the session only', async () => {
            expect(nativeListeners()).toBe(0);
            await NfcTransport.startSession();
            expect(nativeListeners()).toBe(1);

            nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'app', error: null });
            expect(nativeListeners()).toBe(0);
        });

        it.each([
            ['SESSION_ACTIVE', NfcTransportErrors.SESSION_ACTIVE],
            ['OTHER_SESSION_ACTIVE', NfcTransportErrors.OTHER_SESSION_ACTIVE],
            ['NOT_SUPPORTED', NfcTransportErrors.NOT_SUPPORTED],
            ['NOT_ENABLED', NfcTransportErrors.NOT_ENABLED],
            ['INVALID_OPTIONS', NfcTransportErrors.INVALID_OPTIONS],
            ['NO_ACTIVITY', NfcTransportErrors.FAILED],
            ['SOMETHING_NEW', NfcTransportErrors.FAILED],
        ])('start refused with %s', async (nativeCode, code) => {
            native.startSession.mockRejectedValueOnce(rejection(nativeCode, { platform: 'ios', stage: 'start' }));
            const error = await expectCode(NfcTransport.startSession(), code);
            expect(error.nativeCode).toBe(nativeCode);
            expect(error.native).toEqual({ platform: 'ios', stage: 'start' });
            // no session: the wrapper does not listen
            expect(nativeListeners()).toBe(0);
        });

        it('start refused by the OS: the value comes from the native facts', async () => {
            native.startSession.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', iosFacts(203, 'start', 'System resource unavailable')),
            );
            const error = await expectCode(NfcTransport.startSession(), NfcTransportErrors.SYSTEM_BUSY);
            expect(error.message).toBe('NFCError 203: System resource unavailable');
            expect(error.native).toEqual(iosFacts(203, 'start', 'System resource unavailable'));
            expect(error.nativeCode).toBe('NATIVE_ERROR');
        });

        it('a second start while one is open is the answer of the native module', async () => {
            await NfcTransport.startSession();
            native.startSession.mockRejectedValueOnce(
                rejection('SESSION_ACTIVE', { platform: 'android', stage: 'start' }),
            );
            await expectCode(NfcTransport.startSession(), NfcTransportErrors.SESSION_ACTIVE);
            // the first session keeps its listener
            expect(nativeListeners()).toBe(1);
        });

        it('setMessage, restartPolling, endSession pass through', async () => {
            await NfcTransport.startSession();

            expect(await NfcTransport.setMessage('Reading')).toBe(true);
            expect(native.setMessage).toHaveBeenCalledWith('Reading');
            native.setMessage.mockResolvedValueOnce(false);
            expect(await NfcTransport.setMessage('Reading')).toBe(false);
            await expectCode(NfcTransport.setMessage(1 as any), NfcTransportErrors.INVALID_OPTIONS);

            await NfcTransport.restartPolling();
            expect(native.restartPolling).toHaveBeenCalledTimes(1);
            native.restartPolling.mockRejectedValueOnce(rejection('NO_SESSION'));
            await expectCode(NfcTransport.restartPolling(), NfcTransportErrors.NO_SESSION);

            await NfcTransport.endSession();
            expect(native.endSession).toHaveBeenLastCalledWith({});
            await NfcTransport.endSession({ errorMessage: 'Wrong card' });
            expect(native.endSession).toHaveBeenLastCalledWith({ errorMessage: 'Wrong card' });
            await NfcTransport.endSession({ errorMessage: '' });
            expect(native.endSession).toHaveBeenLastCalledWith({});
        });
    });

    describe('events', () => {
        it('tag found, more than one tag, connection failed', async () => {
            const found = jest.fn();
            const multiple = jest.fn();
            const failed = jest.fn();
            const offs = [
                NfcTransport.addListener('tagFound', found),
                NfcTransport.addListener('multipleTags', multiple),
                NfcTransport.addListener('tagConnectFailed', failed),
            ];
            await NfcTransport.startSession();

            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            expect(found).toHaveBeenCalledWith({ sessionId: 1, tag: TAG });

            nativeEvent({ type: 'multipleTags', sessionId: 1, count: 2 });
            expect(multiple).toHaveBeenCalledWith({ sessionId: 1, count: 2 });

            nativeEvent({
                type: 'tagConnectFailed',
                sessionId: 1,
                error: { code: 'NATIVE_ERROR', message: 'x', userInfo: iosFacts(100, 'connect') },
            });
            expect(failed).toHaveBeenCalledTimes(1);
            expect(failed.mock.calls[0][0].sessionId).toBe(1);
            expect(failed.mock.calls[0][0].error.code).toBe(NfcTransportErrors.TAG_LOST);

            // events without a form are dropped
            nativeEvent(undefined);
            nativeEvent({});
            nativeEvent({ type: 'somethingNew', sessionId: 1 });

            offs.forEach((off) => off());
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            expect(found).toHaveBeenCalledTimes(1);
        });

        it.each([
            [{ cause: 'app', error: null }, 'ended'],
            [{ cause: 'background', error: null }, 'background'],
            [{ cause: 'otherSession', error: null }, 'otherSession'],
            [{ cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(200, 'session') } }, 'userCancelled'],
            [{ cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(201, 'session') } }, 'timeout'],
            [{ cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(203, 'session') } }, 'systemBusy'],
            [{ cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(202, 'session') } }, 'failed'],
            [{ cause: null, error: null }, 'failed'],
        ])('%#: session ended with its reason', async (event, reason) => {
            const ended = jest.fn();
            const off = NfcTransport.addListener('sessionEnded', ended);
            await NfcTransport.startSession();

            nativeEvent({ type: 'sessionEnded', sessionId: 1, ...event });
            expect(ended).toHaveBeenCalledTimes(1);
            expect(ended.mock.calls[0][0].sessionId).toBe(1);
            expect(ended.mock.calls[0][0].reason).toBe(reason);
            if (event.error) {
                expect(ended.mock.calls[0][0].error).toBeInstanceOf(NfcTransportError);
                expect(ended.mock.calls[0][0].error.native).toEqual(event.error.userInfo);
            } else {
                expect(ended.mock.calls[0][0].error).toBeNull();
            }
            off();
        });

        it('a listener that throws does not stop the others', async () => {
            const second = jest.fn();
            const offs = [
                NfcTransport.addListener('tagFound', () => {
                    throw new Error('listener');
                }),
                NfcTransport.addListener('tagFound', second),
            ];
            await NfcTransport.startSession();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            expect(second).toHaveBeenCalledTimes(1);
            offs.forEach((off) => off());
        });

        it('the next session starts after a session that ended', async () => {
            expect(await NfcTransport.startSession()).toEqual({ sessionId: 1 });
            nativeEvent({
                type: 'sessionEnded',
                sessionId: 1,
                cause: null,
                error: { code: 'NATIVE_ERROR', userInfo: iosFacts(200) },
            });
            expect(await NfcTransport.startSession()).toEqual({ sessionId: 2 });
            expect(nativeListeners()).toBe(1);

            // an old event of session 1 does not end session 2 for the wrapper
            nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'app', error: null });
            expect(nativeListeners()).toBe(1);
            nativeEvent({ type: 'sessionEnded', sessionId: 2, cause: 'app', error: null });
            expect(nativeListeners()).toBe(0);
        });
    });

    describe('the end of one session and the start of the next', () => {
        const activeStatus = (sessionId: number) => ({
            supported: true,
            enabled: true,
            sessionActive: true,
            sessionId,
            tagConnected: false,
            tag: null,
            otherSession: 'none',
        });

        it('an end event that comes while the next start waits does not take its listener away', async () => {
            await NfcTransport.startSession();
            // the answer of endSession before the end event (the order of the first iOS module)
            await NfcTransport.endSession();

            let answer: (value: any) => void = () => {};
            native.startSession.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answer = resolve;
                    }),
            );
            const starting = NfcTransport.startSession();
            await flush();

            // the end of session 1 comes now
            nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'app', error: null });
            expect(nativeListeners()).toBe(1);

            answer({ sessionId: 2 });
            expect(await starting).toEqual({ sessionId: 2 });
            expect(nativeListeners()).toBe(1);

            // the new session gets its events
            const found = jest.fn();
            const ended = jest.fn();
            const offs = [NfcTransport.addListener('tagFound', found), NfcTransport.addListener('sessionEnded', ended)];
            nativeEvent({ type: 'tagFound', sessionId: 2, tag: TAG });
            expect(found).toHaveBeenCalledTimes(1);
            nativeEvent({ type: 'sessionEnded', sessionId: 2, cause: 'app', error: null });
            expect(ended).toHaveBeenCalledTimes(1);
            expect(nativeListeners()).toBe(0);
            offs.forEach((off) => off());
        });

        it('an end event of the session before does not end the new session or its waitForTag', async () => {
            await NfcTransport.startSession();
            await NfcTransport.endSession();
            expect(await NfcTransport.startSession()).toEqual({ sessionId: 2 });
            native.getStatus.mockResolvedValue(activeStatus(2) as any);

            let given: any;
            let failed: any;
            const waiting = NfcTransport.waitForTag().then(
                (tag) => {
                    given = tag;
                },
                (error) => {
                    failed = error;
                },
            );
            await flush();

            // late events of session 1
            nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'app', error: null });
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: { ...TAG, uid: '01020304' } });
            await flush();
            expect(given).toBeUndefined();
            expect(failed).toBeUndefined();
            expect(nativeListeners()).toBe(1);

            nativeEvent({ type: 'tagFound', sessionId: 2, tag: TAG });
            await waiting;
            expect(given).toEqual(TAG);
        });

        it('a start that fails while the session before still has its listener leaves that listener', async () => {
            await NfcTransport.startSession();
            native.startSession.mockRejectedValueOnce(rejection('SESSION_ACTIVE'));
            await expectCode(NfcTransport.startSession(), NfcTransportErrors.SESSION_ACTIVE);
            expect(nativeListeners()).toBe(1);
            nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'app', error: null });
            expect(nativeListeners()).toBe(0);
        });
    });

    describe('waitForTag and connect', () => {
        const activeStatus = (tag: any) => ({
            supported: true,
            enabled: true,
            sessionActive: true,
            sessionId: 1,
            tagConnected: !!tag,
            tag,
            otherSession: 'none',
        });

        it('gives the tag of the event', async () => {
            native.getStatus.mockResolvedValue(activeStatus(null) as any);
            await NfcTransport.startSession();
            const waiting = NfcTransport.waitForTag();
            await Promise.resolve();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            expect(await waiting).toEqual(TAG);
        });

        it('gives a tag that was found before the call', async () => {
            native.getStatus.mockResolvedValue(activeStatus(TAG) as any);
            await NfcTransport.startSession();
            expect(await NfcTransport.waitForTag()).toEqual(TAG);
        });

        it('rejects without a session', async () => {
            await expectCode(NfcTransport.waitForTag(), NfcTransportErrors.NO_SESSION);
        });

        it.each([
            [
                { cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(200, 'session') } },
                NfcTransportErrors.USER_CANCELLED,
            ],
            [
                { cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(201, 'session') } },
                NfcTransportErrors.SESSION_TIMEOUT,
            ],
            [
                { cause: null, error: { code: 'NATIVE_ERROR', userInfo: iosFacts(203, 'session') } },
                NfcTransportErrors.SYSTEM_BUSY,
            ],
            [{ cause: 'otherSession', error: null }, NfcTransportErrors.OTHER_SESSION_ACTIVE],
            [{ cause: 'background', error: null }, NfcTransportErrors.SESSION_ENDED],
            [{ cause: 'app', error: null }, NfcTransportErrors.SESSION_ENDED],
        ])('%#: rejects when the session ends first', async (event, code) => {
            native.getStatus.mockResolvedValue(activeStatus(null) as any);
            await NfcTransport.startSession();
            const waiting = expectCode(NfcTransport.waitForTag(), code);
            await Promise.resolve();
            nativeEvent({ type: 'sessionEnded', sessionId: 1, ...event });
            await waiting;
        });

        it('rejects after the time limit and leaves the session open', async () => {
            jest.useFakeTimers();
            try {
                native.getStatus.mockResolvedValue(activeStatus(null) as any);
                await NfcTransport.startSession();
                const waiting = expectCode(NfcTransport.waitForTag({ timeoutMs: 3000 }), NfcTransportErrors.TIMEOUT);
                await Promise.resolve();
                jest.advanceTimersByTime(3000);
                await waiting;
                expect(native.endSession).not.toHaveBeenCalled();
            } finally {
                jest.useRealTimers();
            }
        });

        it('does not give a tag that was lost: it looks again and gives the next tag', async () => {
            // the native side keeps the tag that is gone until polling starts again
            native.getStatus.mockResolvedValue({ ...activeStatus(TAG), tagAvailable: true } as any);
            await NfcTransport.startSession();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            native.transceive.mockRejectedValueOnce(rejection('NATIVE_ERROR', iosFacts(100)));
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TAG_LOST);

            let given: any;
            const waiting = NfcTransport.waitForTag().then((tag) => {
                given = tag;
            });
            await flush();
            expect(given).toBeUndefined();
            expect(native.restartPolling).toHaveBeenCalledTimes(1);

            const next = { ...TAG, uid: '04FFFFFFFFFFFF' };
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: next });
            await waiting;
            expect(given).toEqual(next);

            // found again: the next call gives the connected tag at once
            native.getStatus.mockResolvedValue({ ...activeStatus(next), tagAvailable: true } as any);
            expect(await NfcTransport.waitForTag()).toEqual(next);
            expect(native.restartPolling).toHaveBeenCalledTimes(1);
        });

        it('a connected tag that the OS reports as gone: it looks again and gives the next tag', async () => {
            // seen on an iPhone: the card is taken away, the blocking exchange gets no error in time (TIMEOUT),
            // and the status says tagConnected with tagAvailable false
            native.getStatus.mockResolvedValue({ ...activeStatus(TAG), tagAvailable: false } as any);
            await NfcTransport.startSession();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            native.transceiveSync.mockReturnValueOnce({
                error: {
                    code: 'SYNC_TIMEOUT',
                    userInfo: { platform: 'ios', stage: 'transceive', elapsedMs: 3000, timeoutMs: 3000 },
                },
            });
            expect(() => NfcTransport.transceiveSync('00A40400')).toThrow(NfcTransportError);

            let given: any;
            const waiting = NfcTransport.waitForTag().then((tag) => {
                given = tag;
            });
            await flush();
            expect(given).toBeUndefined();
            expect(native.restartPolling).toHaveBeenCalledTimes(1);
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            await waiting;
            expect(given).toEqual(TAG);
        });

        it('restart: false does not start polling again for a tag that is gone', async () => {
            native.getStatus.mockResolvedValue({ ...activeStatus(TAG), tagAvailable: false } as any);
            await NfcTransport.startSession();
            let given: any;
            const waiting = NfcTransport.waitForTag({ restart: false }).then((tag) => {
                given = tag;
            });
            await flush();
            expect(given).toBeUndefined();
            expect(native.restartPolling).not.toHaveBeenCalled();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            await waiting;
        });

        it.each([
            [{ type: 'multipleTags', sessionId: 1, count: 2 }],
            [
                {
                    type: 'tagConnectFailed',
                    sessionId: 1,
                    error: { code: 'NATIVE_ERROR', userInfo: iosFacts(100, 'connect') },
                },
            ],
        ])('%#: starts polling again when no tag could be connected', async (event) => {
            jest.useFakeTimers();
            try {
                native.getStatus.mockResolvedValue(activeStatus(null) as any);
                await NfcTransport.startSession();
                const waiting = NfcTransport.waitForTag();
                await flush();

                nativeEvent(event);
                // two events close together give one restart
                nativeEvent(event);
                expect(native.restartPolling).not.toHaveBeenCalled();
                jest.advanceTimersByTime(500);
                await flush();
                expect(native.restartPolling).toHaveBeenCalledTimes(1);

                // a restart that fails is not the answer of the call
                native.restartPolling.mockRejectedValueOnce(rejection('NO_SESSION'));
                nativeEvent(event);
                jest.advanceTimersByTime(500);
                await flush();
                expect(native.restartPolling).toHaveBeenCalledTimes(2);

                nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
                expect(await waiting).toEqual(TAG);

                // after the call ended nothing restarts
                nativeEvent(event);
                jest.advanceTimersByTime(2000);
                await flush();
                expect(native.restartPolling).toHaveBeenCalledTimes(2);
            } finally {
                jest.useRealTimers();
            }
        });

        it('restart: false leaves polling to the caller', async () => {
            jest.useFakeTimers();
            try {
                native.getStatus.mockResolvedValue(activeStatus(null) as any);
                await NfcTransport.startSession();
                const waiting = NfcTransport.waitForTag({ restart: false });
                await flush();
                nativeEvent({ type: 'multipleTags', sessionId: 1, count: 2 });
                jest.advanceTimersByTime(2000);
                await flush();
                expect(native.restartPolling).not.toHaveBeenCalled();
                nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
                await waiting;
            } finally {
                jest.useRealTimers();
            }
        });

        describe('Android', () => {
            const os = Platform.OS;

            beforeEach(() => {
                Platform.OS = 'android';
            });

            afterEach(() => {
                Platform.OS = os;
            });

            it('asks for the status while it waits, and rejects when the Tangem SDK took the reader', async () => {
                jest.useFakeTimers();
                try {
                    native.getStatus.mockResolvedValue(activeStatus(null) as any);
                    await NfcTransport.startSession();
                    const waiting = expectCode(NfcTransport.waitForTag(), NfcTransportErrors.OTHER_SESSION_ACTIVE);
                    await flush();
                    expect(native.getStatus).toHaveBeenCalledTimes(1);

                    jest.advanceTimersByTime(1000);
                    await flush();
                    jest.advanceTimersByTime(1000);
                    await flush();
                    expect(native.getStatus).toHaveBeenCalledTimes(3);

                    // the Tangem flow starts. At the next status call the native module sees it, ends the
                    // session of this module (reader mode stays with the Tangem SDK) and sends the event.
                    native.getStatus.mockImplementation(() => {
                        nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'otherSession', error: null });
                        return Promise.resolve({
                            ...activeStatus(null),
                            sessionActive: false,
                            sessionId: null,
                            otherSession: 'tangem',
                        });
                    });
                    jest.advanceTimersByTime(1000);
                    await waiting;

                    // the call ended: no more status calls
                    const calls = native.getStatus.mock.calls.length;
                    jest.advanceTimersByTime(5000);
                    await flush();
                    expect(native.getStatus).toHaveBeenCalledTimes(calls);
                } finally {
                    jest.useRealTimers();
                }
            });

            it('a status call that fails while it waits is not the answer of the call', async () => {
                jest.useFakeTimers();
                try {
                    native.getStatus.mockResolvedValue(activeStatus(null) as any);
                    await NfcTransport.startSession();
                    const waiting = NfcTransport.waitForTag();
                    await flush();
                    native.getStatus.mockRejectedValueOnce(new Error('boom'));
                    jest.advanceTimersByTime(1000);
                    await flush();
                    nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
                    expect(await waiting).toEqual(TAG);
                } finally {
                    jest.useRealTimers();
                }
            });
        });

        it('iOS: does not ask for the status again while it waits', async () => {
            jest.useFakeTimers();
            try {
                native.getStatus.mockResolvedValue(activeStatus(null) as any);
                await NfcTransport.startSession();
                const waiting = NfcTransport.waitForTag();
                await flush();
                jest.advanceTimersByTime(5000);
                await flush();
                expect(native.getStatus).toHaveBeenCalledTimes(1);
                nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
                await waiting;
            } finally {
                jest.useRealTimers();
            }
        });

        it('connect gives session and tag, and ends the session when no tag comes', async () => {
            native.getStatus.mockResolvedValue(activeStatus(TAG) as any);
            expect(await NfcTransport.connect({ message: 'Hold your card' })).toEqual({ sessionId: 1, tag: TAG });
            expect(native.startSession).toHaveBeenCalledWith({ message: 'Hold your card' });
            nativeEvent({ type: 'sessionEnded', sessionId: 1, cause: 'app', error: null });

            jest.useFakeTimers();
            try {
                native.getStatus.mockResolvedValue(activeStatus(null) as any);
                const connecting = expectCode(NfcTransport.connect({ tagTimeoutMs: 1000 }), NfcTransportErrors.TIMEOUT);
                for (let i = 0; i < 20; i++) {
                    // eslint-disable-next-line no-await-in-loop
                    await Promise.resolve();
                }
                jest.advanceTimersByTime(1000);
                await connecting;
                expect(native.endSession).toHaveBeenCalledTimes(1);
            } finally {
                jest.useRealTimers();
            }
        });
    });

    describe('transceive', () => {
        it('sends upper case hex and splits the response', async () => {
            native.transceive.mockResolvedValueOnce({ response: '6f108408a000000812010208a5049f6501ff9000' });
            const response = await NfcTransport.transceive('00a4040008a000000812010208');
            expect(native.transceive).toHaveBeenCalledWith('00A4040008A000000812010208');
            expect(response).toEqual({
                response: '6F108408A000000812010208A5049F6501FF9000',
                data: '6F108408A000000812010208A5049F6501FF',
                sw1: 0x90,
                sw2: 0x00,
                sw: 0x9000,
            });
        });

        it('takes bytes', async () => {
            await NfcTransport.transceive(Uint8Array.from([0x00, 0xa4, 0x04, 0x00]));
            expect(native.transceive).toHaveBeenLastCalledWith('00A40400');
            await NfcTransport.transceive([0x00, 0xb0, 0x00, 0x00, 0x00]);
            expect(native.transceive).toHaveBeenLastCalledWith('00B0000000');
        });

        it('a status word alone, and a status word that is not success, are answers', async () => {
            native.transceive.mockResolvedValueOnce({ response: '6A82' });
            expect(await NfcTransport.transceive('00A40400')).toEqual({
                response: '6A82',
                data: '',
                sw1: 0x6a,
                sw2: 0x82,
                sw: 0x6a82,
            });
        });

        it('gives a response above 256 bytes complete', async () => {
            const data = Buffer.alloc(1200, 0).map((_, index) => index % 251);
            const hex = Buffer.from(data).toString('hex').toUpperCase();
            native.transceive.mockResolvedValueOnce({ response: `${hex}9000` });
            const response = await NfcTransport.transceive('00B00000000000');
            expect(response.data).toBe(hex);
            expect(response.data.length).toBe(2400);
            expect(response.sw).toBe(0x9000);

            native.transceiveSync.mockReturnValueOnce({ response: `${hex}9000` });
            expect(NfcTransport.transceiveSync('00B00000000000').data).toBe(hex);
        });

        it('sends an extended length command complete', async () => {
            const apdu = `00D6000000012C${'5A'.repeat(300)}`;
            await NfcTransport.transceive(apdu);
            expect(native.transceive).toHaveBeenLastCalledWith(apdu);
            NfcTransport.transceiveSync(apdu);
            expect(native.transceiveSync).toHaveBeenLastCalledWith(apdu);
        });

        it('does not send what is not a command', async () => {
            await expectCode(NfcTransport.transceive('00A404'), NfcTransportErrors.INVALID_APDU);
            await expectCode(NfcTransport.transceive('00A4040008A0'), NfcTransportErrors.INVALID_APDU);
            await expectCode(NfcTransport.transceive('not hex!'), NfcTransportErrors.INVALID_APDU);
            expect(() => NfcTransport.transceiveSync('00A404')).toThrow(NfcTransportError);
            expect(native.transceive).not.toHaveBeenCalled();
            expect(native.transceiveSync).not.toHaveBeenCalled();
        });

        it('a native answer without status word is a failure', async () => {
            native.transceive.mockResolvedValueOnce({ response: '90' });
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.FAILED);
            native.transceive.mockResolvedValueOnce({} as any);
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.FAILED);
            native.transceiveSync.mockReturnValueOnce(undefined);
            expect(() => NfcTransport.transceiveSync('00A40400')).toThrow(NfcTransportError);
        });

        it.each([
            ['NO_SESSION', undefined, NfcTransportErrors.NO_SESSION],
            ['NO_TAG', undefined, NfcTransportErrors.NO_TAG],
            ['TAG_NOT_SUPPORTED', undefined, NfcTransportErrors.TAG_NOT_SUPPORTED],
            ['INVALID_APDU', undefined, NfcTransportErrors.INVALID_APDU],
            ['APDU_TOO_LONG', { length: 300, maxTransceiveLength: 261 }, NfcTransportErrors.APDU_TOO_LONG],
            ['OTHER_SESSION_ACTIVE', undefined, NfcTransportErrors.OTHER_SESSION_ACTIVE],
            ['SYNC_TIMEOUT', undefined, NfcTransportErrors.TIMEOUT],
            // iOS facts
            ['NATIVE_ERROR', iosFacts(100), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', iosFacts(104), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', iosFacts(103), NfcTransportErrors.SESSION_ENDED],
            ['NATIVE_ERROR', iosFacts(105), NfcTransportErrors.APDU_TOO_LONG],
            ['NATIVE_ERROR', iosFacts(102), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', iosFacts(101), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', iosFacts(1), NfcTransportErrors.NOT_SUPPORTED],
            ['NATIVE_ERROR', iosFacts(2), NfcTransportErrors.NOT_SUPPORTED],
            ['NATIVE_ERROR', iosFacts(6), NfcTransportErrors.NOT_ENABLED],
            ['NATIVE_ERROR', iosFacts(200), NfcTransportErrors.USER_CANCELLED],
            ['NATIVE_ERROR', iosFacts(201), NfcTransportErrors.SESSION_TIMEOUT],
            ['NATIVE_ERROR', iosFacts(202), NfcTransportErrors.SESSION_ENDED],
            ['NATIVE_ERROR', iosFacts(203), NfcTransportErrors.SYSTEM_BUSY],
            ['NATIVE_ERROR', iosFacts(400), NfcTransportErrors.NDEF_READ_ONLY],
            ['NATIVE_ERROR', iosFacts(402), NfcTransportErrors.NDEF_TOO_LARGE],
            ['NATIVE_ERROR', { ...iosFacts(100), domain: 'NSCocoaErrorDomain' }, NfcTransportErrors.FAILED],
            // Android facts
            ['NATIVE_ERROR', androidFacts('android.nfc.TagLostException'), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', androidFacts('java.io.IOException'), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', androidFacts('java.io.IOException', 'connect'), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', androidFacts('java.io.IOException', 'ndefWrite'), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', androidFacts('java.lang.SecurityException'), NfcTransportErrors.TAG_LOST],
            ['NATIVE_ERROR', androidFacts('java.lang.SecurityException', 'start'), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', androidFacts('android.nfc.FormatException', 'ndefRead'), NfcTransportErrors.INVALID_NDEF],
            ['NATIVE_ERROR', androidFacts('java.lang.IllegalStateException'), NfcTransportErrors.FAILED],
            // Android: the exchange took as long as its limit = no answer in time, not a lost tag
            [
                'NATIVE_ERROR',
                { ...androidFacts('android.nfc.TagLostException'), elapsedMs: 10003, timeoutMs: 10000 },
                NfcTransportErrors.TIMEOUT,
            ],
            [
                'NATIVE_ERROR',
                { ...androidFacts('java.io.IOException'), elapsedMs: 2990, timeoutMs: 3000, blocking: true },
                NfcTransportErrors.TIMEOUT,
            ],
            [
                'NATIVE_ERROR',
                { ...androidFacts('android.nfc.TagLostException'), elapsedMs: 180, timeoutMs: 10000 },
                NfcTransportErrors.TAG_LOST,
            ],
            [
                'NATIVE_ERROR',
                { ...androidFacts('java.io.IOException'), elapsedMs: 40, timeoutMs: 3000 },
                NfcTransportErrors.TAG_LOST,
            ],
            [
                'NATIVE_ERROR',
                { ...androidFacts('java.io.IOException', 'ndefWrite'), elapsedMs: 9000, timeoutMs: 3000 },
                NfcTransportErrors.FAILED,
            ],
            [
                'SYNC_TIMEOUT',
                { platform: 'ios', stage: 'transceive', elapsedMs: 3000, timeoutMs: 3000 },
                NfcTransportErrors.TIMEOUT,
            ],
            // Android: an empty answer and no exception (a Samsung with Android 12 at the time limit, issue 616)
            ['NATIVE_ERROR', emptyAnswer(0, { elapsedMs: 178, timeoutMs: 100 }), NfcTransportErrors.TIMEOUT],
            ['NATIVE_ERROR', emptyAnswer(0, { elapsedMs: 10075, timeoutMs: 10000 }), NfcTransportErrors.TIMEOUT],
            [
                'NATIVE_ERROR',
                emptyAnswer(0, { elapsedMs: 95, timeoutMs: 100, blocking: true }),
                NfcTransportErrors.TIMEOUT,
            ],
            ['NATIVE_ERROR', emptyAnswer(1, { elapsedMs: 3000, timeoutMs: 3000 }), NfcTransportErrors.TIMEOUT],
            // inside the limit: a tag that gave less than a status word
            ['NATIVE_ERROR', emptyAnswer(0, { elapsedMs: 94, timeoutMs: 100 }), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', emptyAnswer(0, { elapsedMs: 40, timeoutMs: 10000 }), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', emptyAnswer(1, { elapsedMs: 12, timeoutMs: 10000 }), NfcTransportErrors.FAILED],
            // a native build of before issue 616 gives no times for it: the cause is not known
            ['NATIVE_ERROR', emptyAnswer(0), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', emptyAnswer(1), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', emptyAnswer(0, { elapsedMs: 178 }), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', emptyAnswer(0, { timeoutMs: 100 }), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', emptyAnswer(0, { elapsedMs: '178', timeoutMs: '100' }), NfcTransportErrors.FAILED],
            // not an exchange, or not an empty answer: the rule is not for them
            [
                'NATIVE_ERROR',
                { ...emptyAnswer(0, { elapsedMs: 9000, timeoutMs: 3000 }), stage: 'ndefRead' },
                NfcTransportErrors.FAILED,
            ],
            [
                'NATIVE_ERROR',
                { platform: 'android', stage: 'transceive', responseLength: 2, elapsedMs: 9000, timeoutMs: 3000 },
                NfcTransportErrors.FAILED,
            ],
            ['NATIVE_ERROR', undefined, NfcTransportErrors.FAILED],
            [undefined, undefined, NfcTransportErrors.FAILED],
        ])(
            '%#: native %s gives the stable value, promise and blocking form the same',
            async (nativeCode, facts, code) => {
                native.transceive.mockRejectedValueOnce(rejection(nativeCode as any, facts, 'native text'));
                const error = await expectCode(NfcTransport.transceive('00A40400'), code);
                expect(error.native).toEqual(facts);
                expect(error.nativeCode).toBe(nativeCode);

                native.transceiveSync.mockReturnValueOnce({
                    error: { code: nativeCode, message: 'native text', userInfo: facts },
                });
                let syncError: any;
                try {
                    NfcTransport.transceiveSync('00A40400');
                } catch (e) {
                    syncError = e;
                }
                expect(syncError).toBeInstanceOf(NfcTransportError);
                expect(syncError.code).toBe(code);
                expect(syncError.native).toEqual(facts);
            },
        );

        it('keeps the native text in the message', async () => {
            native.transceive.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', iosFacts(100, 'transceive', 'Tag connection lost')),
            );
            expect((await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TAG_LOST)).message).toBe(
                'NFCError 100: Tag connection lost',
            );

            native.transceive.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', androidFacts('android.nfc.TagLostException', 'transceive', 'Tag was lost.')),
            );
            expect((await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TAG_LOST)).message).toBe(
                'android.nfc.TagLostException: Tag was lost.',
            );

            native.transceive.mockRejectedValueOnce(
                rejection('NO_TAG', { platform: 'ios', stage: 'transceive' }, 'No connected tag'),
            );
            expect((await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.NO_TAG)).message).toBe(
                'No connected tag',
            );
        });

        it('tells the tagLost listeners one time when the tag goes away in the middle of a command', async () => {
            const lost = jest.fn();
            const off = NfcTransport.addListener('tagLost', lost);
            await NfcTransport.startSession();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });

            native.transceive.mockRejectedValue(rejection('NATIVE_ERROR', iosFacts(100)));
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TAG_LOST);
            expect(lost).toHaveBeenCalledTimes(1);
            expect(lost.mock.calls[0][0].sessionId).toBe(1);
            expect(lost.mock.calls[0][0].error.code).toBe(NfcTransportErrors.TAG_LOST);

            // the same tag is not lost a second time
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TAG_LOST);
            expect(lost).toHaveBeenCalledTimes(1);

            // a new tag, and the blocking form
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            native.transceiveSync.mockReturnValueOnce({
                error: { code: 'NATIVE_ERROR', userInfo: androidFacts('android.nfc.TagLostException') },
            });
            expect(() => NfcTransport.transceiveSync('00A40400')).toThrow(NfcTransportError);
            expect(lost).toHaveBeenCalledTimes(2);

            // other failures are not "tag lost"
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            native.transceive.mockRejectedValue(rejection('NO_TAG'));
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.NO_TAG);
            expect(lost).toHaveBeenCalledTimes(2);

            // no answer in time is not "tag lost" either: the tag can still be there
            native.transceive.mockRejectedValue(
                rejection('NATIVE_ERROR', {
                    ...androidFacts('android.nfc.TagLostException'),
                    elapsedMs: 5000,
                    timeoutMs: 5000,
                }),
            );
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TIMEOUT);
            expect(lost).toHaveBeenCalledTimes(2);

            // the same for a phone that gives an empty answer at the time limit, in both forms
            native.transceive.mockRejectedValue(
                rejection('NATIVE_ERROR', emptyAnswer(0, { elapsedMs: 178, timeoutMs: 100 })),
            );
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TIMEOUT);
            native.transceiveSync.mockReturnValueOnce({
                error: {
                    code: 'NATIVE_ERROR',
                    userInfo: emptyAnswer(0, { elapsedMs: 176, timeoutMs: 100, blocking: true }),
                },
            });
            let blocking: any;
            try {
                NfcTransport.transceiveSync('00A40400');
            } catch (e) {
                blocking = e;
            }
            expect(blocking.code).toBe(NfcTransportErrors.TIMEOUT);
            expect(lost).toHaveBeenCalledTimes(2);
            off();
        });

        it('the next command works after a failed one', async () => {
            await NfcTransport.startSession();
            native.transceive.mockRejectedValueOnce(rejection('NATIVE_ERROR', iosFacts(100)));
            await expectCode(NfcTransport.transceive('00A40400'), NfcTransportErrors.TAG_LOST);
            await NfcTransport.restartPolling();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            expect((await NfcTransport.transceive('00A40400')).sw).toBe(0x9000);
        });
    });

    describe('NDEF', () => {
        const RECORDS = [
            { tnf: 1, type: '55', id: '', payload: '0478616D616E2E617070' },
            { tnf: 2, type: '746578742F706C61696E', id: '01', payload: '68656C6C6F' },
        ];

        it('needs a session that was started with ndef: true', async () => {
            await NfcTransport.startSession();
            await expectCode(NfcTransport.ndefRead(), NfcTransportErrors.NDEF_NOT_AVAILABLE);
            await expectCode(NfcTransport.ndefWrite(RECORDS), NfcTransportErrors.NDEF_NOT_AVAILABLE);
            expect(native.ndefRead).not.toHaveBeenCalled();
            expect(native.ndefWrite).not.toHaveBeenCalled();
        });

        it('reads the records', async () => {
            await NfcTransport.startSession({ ndef: true });
            native.ndefRead.mockResolvedValueOnce({
                status: 'readOnly',
                capacity: 137,
                records: RECORDS,
                ndefType: 'x',
            });
            expect(await NfcTransport.ndefRead()).toEqual({ status: 'readOnly', capacity: 137, records: RECORDS });

            native.ndefRead.mockResolvedValueOnce({});
            expect(await NfcTransport.ndefRead()).toEqual({ status: 'unknown', capacity: 0, records: [] });
        });

        it('a tag without NDEF is a value', async () => {
            await NfcTransport.startSession({ ndef: true });
            native.ndefRead.mockResolvedValueOnce({ status: 'notSupported', capacity: 0, records: [] });
            await expectCode(NfcTransport.ndefRead(), NfcTransportErrors.NDEF_NOT_AVAILABLE);
        });

        it('iOS: a tag with NDEF and no message gives no records', async () => {
            await NfcTransport.startSession({ ndef: true });
            native.ndefRead.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', { ...iosFacts(403, 'ndefRead'), ndefStatus: 'readWrite', capacity: 492 }),
            );
            expect(await NfcTransport.ndefRead()).toEqual({ status: 'readWrite', capacity: 492, records: [] });

            native.ndefRead.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', { ...iosFacts(403, 'ndefRead'), ndefStatus: 'readOnly', capacity: 48 }),
            );
            expect(await NfcTransport.ndefRead()).toEqual({ status: 'readOnly', capacity: 48, records: [] });
        });

        it('read failures have values', async () => {
            await NfcTransport.startSession({ ndef: true });
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            const lost = jest.fn();
            const off = NfcTransport.addListener('tagLost', lost);

            native.ndefRead.mockRejectedValueOnce(rejection('NATIVE_ERROR', iosFacts(100, 'ndefRead')));
            await expectCode(NfcTransport.ndefRead(), NfcTransportErrors.TAG_LOST);
            expect(lost).toHaveBeenCalledTimes(1);

            native.ndefRead.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', androidFacts('android.nfc.FormatException', 'ndefRead')),
            );
            await expectCode(NfcTransport.ndefRead(), NfcTransportErrors.INVALID_NDEF);

            native.ndefRead.mockRejectedValueOnce(rejection('NO_TAG'));
            await expectCode(NfcTransport.ndefRead(), NfcTransportErrors.NO_TAG);
            off();
        });

        it('writes checked records with upper case hex', async () => {
            await NfcTransport.startSession({ ndef: true });
            await NfcTransport.ndefWrite([{ tnf: 1, type: '55', id: '', payload: '0478616d616e2e617070' }]);
            expect(native.ndefWrite).toHaveBeenCalledWith([
                { tnf: 1, type: '55', id: '', payload: '0478616D616E2E617070' },
            ]);

            await NfcTransport.ndefWrite([{ tnf: 0 } as any]);
            expect(native.ndefWrite).toHaveBeenLastCalledWith([{ tnf: 0, type: '', id: '', payload: '' }]);

            // no value and null are "empty", for each type name format that can be written
            await NfcTransport.ndefWrite([
                { tnf: 0, type: null, id: null, payload: null } as any,
                { tnf: 1, type: '55', id: null, payload: '00' } as any,
                { tnf: 2, type: '746578742F706C61696E', payload: '00' } as any,
                { tnf: 3, type: '68747470733A2F2F78616D616E2E617070' } as any,
                { tnf: 4, type: '78616D616E2E6170703A74' } as any,
                { tnf: 5, id: '01', payload: 'CAFE' } as any,
            ]);
            expect(native.ndefWrite).toHaveBeenLastCalledWith([
                { tnf: 0, type: '', id: '', payload: '' },
                { tnf: 1, type: '55', id: '', payload: '00' },
                { tnf: 2, type: '746578742F706C61696E', id: '', payload: '00' },
                { tnf: 3, type: '68747470733A2F2F78616D616E2E617070', id: '', payload: '' },
                { tnf: 4, type: '78616D616E2E6170703A74', id: '', payload: '' },
                { tnf: 5, type: '', id: '01', payload: 'CAFE' },
            ]);
        });

        it('does not send records that are not valid', async () => {
            await NfcTransport.startSession({ ndef: true });
            const bad: any[] = [
                undefined,
                [],
                'text',
                [null],
                [{ type: '55', payload: '00' }],
                [{ tnf: 7, type: '', id: '', payload: '' }],
                // "unchanged" is for a chunk, not for a record of its own
                [{ tnf: 6, type: '', id: '', payload: '00' }],
                // an empty record has no type, id or payload
                [{ tnf: 0, type: '', id: '', payload: '00' }],
                [{ tnf: 0, type: '55', id: '', payload: '' }],
                [{ tnf: 0, type: '', id: '01', payload: '' }],
                // a record of unknown type has no type
                [{ tnf: 5, type: '55', id: '', payload: '00' }],
                [{ tnf: '1', type: '55', id: '', payload: '' }],
                [{ tnf: 1, type: 55, id: '', payload: '' }],
                [{ tnf: -1, type: '', id: '', payload: '' }],
                [{ tnf: 1.5, type: '55', id: '', payload: '' }],
                [{ tnf: 1, type: '5', id: '', payload: '' }],
                [{ tnf: 1, type: '55', id: '', payload: 'zz' }],
                [{ tnf: 1, type: '55'.repeat(256), id: '', payload: '' }],
                [{ tnf: 1, type: '55', id: '01'.repeat(256), payload: '' }],
                [
                    { tnf: 1, type: '55', id: '', payload: '00' },
                    { tnf: 1, type: '55', id: '', payload: '0' },
                ],
            ];
            for (const records of bad) {
                // eslint-disable-next-line no-await-in-loop
                await expectCode(NfcTransport.ndefWrite(records), NfcTransportErrors.INVALID_NDEF);
            }
            expect(native.ndefWrite).not.toHaveBeenCalled();
        });

        it.each([
            ['NDEF_READ_ONLY', undefined, NfcTransportErrors.NDEF_READ_ONLY],
            ['NDEF_TOO_LARGE', { length: 200, capacity: 137 }, NfcTransportErrors.NDEF_TOO_LARGE],
            ['TAG_NOT_SUPPORTED', undefined, NfcTransportErrors.TAG_NOT_SUPPORTED],
            ['INVALID_NDEF', undefined, NfcTransportErrors.INVALID_NDEF],
            ['NATIVE_ERROR', iosFacts(400, 'ndefWrite'), NfcTransportErrors.NDEF_READ_ONLY],
            ['NATIVE_ERROR', iosFacts(402, 'ndefWrite'), NfcTransportErrors.NDEF_TOO_LARGE],
            ['NATIVE_ERROR', iosFacts(401, 'ndefWrite'), NfcTransportErrors.FAILED],
            ['NATIVE_ERROR', androidFacts('android.nfc.TagLostException', 'ndefWrite'), NfcTransportErrors.TAG_LOST],
        ])('%#: write refused with %s', async (nativeCode, facts, code) => {
            await NfcTransport.startSession({ ndef: true });
            native.ndefWrite.mockRejectedValueOnce(rejection(nativeCode, facts));
            await expectCode(NfcTransport.ndefWrite(RECORDS), code);
        });
    });

    describe('NfcCardConnection (the form of a PC/SC card connection)', () => {
        const activeStatus = {
            supported: true,
            enabled: true,
            sessionActive: true,
            sessionId: 1,
            tagConnected: true,
            tag: TAG,
            otherSession: 'none',
        };

        it('opens a session, transmits blocking, gives the full response with the status word', async () => {
            native.getStatus.mockResolvedValue(activeStatus as any);
            const connection = await NfcCardConnection.open({ message: 'Hold your card' });
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });

            expect(connection.reader).toBe('NFCTransport');
            expect(connection.tag).toEqual(TAG);
            expect(connection.present()).toBe(true);
            expect(connection.uid()).toEqual(Buffer.from('04A1B2C3D4E5F6', 'hex'));

            native.transceiveSync.mockReturnValueOnce({ response: 'CAFE9000' });
            const response = connection.transmit(Buffer.from('00A40400', 'hex'));
            expect(Buffer.isBuffer(response)).toBe(true);
            expect(response.toString('hex')).toBe('cafe9000');
            expect(native.transceiveSync).toHaveBeenCalledWith('00A40400');

            native.transceive.mockResolvedValueOnce({ response: 'BEEF9000' });
            expect((await connection.transmitAsync(Uint8Array.from([0x00, 0xa4, 0x04, 0x00]))).toString('hex')).toBe(
                'beef9000',
            );
        });

        it('knows that the tag is gone after a failed exchange, and closes one time', async () => {
            native.getStatus.mockResolvedValue(activeStatus as any);
            const connection = await NfcCardConnection.open();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });

            native.transceiveSync.mockReturnValueOnce({ error: { code: 'NATIVE_ERROR', userInfo: iosFacts(100) } });
            expect(() => connection.transmit(Buffer.from('00A40400', 'hex'))).toThrow(NfcTransportError);
            expect(connection.present()).toBe(false);

            connection.disconnect();
            connection.disconnect();
            expect(native.endSession).toHaveBeenCalledTimes(1);
            expect(() => connection.transmit(Buffer.from('00A40400', 'hex'))).toThrow('Card connection closed');
            await expectCode(connection.transmitAsync(Buffer.from('00A40400', 'hex')), NfcTransportErrors.NO_SESSION);
            expect(connection.present()).toBe(false);
        });

        it('is not present after the session ended, and does not end another session', async () => {
            native.getStatus.mockResolvedValue(activeStatus as any);
            const connection = await NfcCardConnection.open();
            nativeEvent({ type: 'tagFound', sessionId: 1, tag: TAG });
            nativeEvent({
                type: 'sessionEnded',
                sessionId: 1,
                cause: null,
                error: { code: 'NATIVE_ERROR', userInfo: iosFacts(201) },
            });
            expect(connection.present()).toBe(false);

            native.getStatus.mockResolvedValue({ ...activeStatus, sessionId: 2 } as any);
            await NfcCardConnection.open();
            connection.disconnect();
            expect(native.endSession).not.toHaveBeenCalled();
        });

        it('a tag without uid gives undefined', async () => {
            native.getStatus.mockResolvedValue({ ...activeStatus, tag: { ...TAG, uid: null } } as any);
            const connection = await NfcCardConnection.open();
            expect(connection.uid()).toBeUndefined();
        });
    });
});
