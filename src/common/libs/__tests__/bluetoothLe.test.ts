/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable max-len */
// (max-len: the patterns that read the native sources are long, and a pattern cannot be cut)
import { DeviceEventEmitter, NativeModules } from 'react-native';

import BluetoothLe, { BluetoothLeError, BluetoothLeErrors, BLUETOOTH_LE_MAX_VALUE_BYTES } from '../bluetoothLe';

const NATIVE_EVENT = 'BluetoothLeEvent';

const SERVICE = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E';
const CHARACTERISTIC = '6E400002-B5A3-F393-E0A9-E50E24DCCA9E';
const DEVICE = 'AA:BB:CC:DD:EE:FF';
const REF = { deviceId: DEVICE, service: SERVICE, characteristic: CHARACTERISTIC };

const rejection = (code: string, userInfo?: any, message = '') => Object.assign(new Error(message), { code, userInfo });

const makeNative = () => ({
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getState: jest.fn(
        (): Promise<any> =>
            Promise.resolve({
                supported: true,
                unsupportedReason: null,
                permission: 'granted',
                poweredOn: true,
                adapterState: 'poweredOn',
                canAdvertise: true,
                scanning: false,
                advertising: false,
                connections: [],
                services: [],
            }),
    ),
    getPermissionStatus: jest.fn((): Promise<any> => Promise.resolve({ status: 'notDetermined' })),
    requestPermission: jest.fn((): Promise<any> => Promise.resolve({ status: 'granted', blocked: false })),
    stopAll: jest.fn((): Promise<any> => Promise.resolve({})),
    startScan: jest.fn((options: any): Promise<any> => Promise.resolve({ scanId: 1 })),
    stopScan: jest.fn((): Promise<any> => Promise.resolve({ stopped: true })),
    connect: jest.fn((deviceId: string, options: any): Promise<any> => Promise.resolve({ deviceId, mtu: 185 })),
    disconnect: jest.fn((deviceId: string): Promise<any> => Promise.resolve({ disconnected: true })),
    discover: jest.fn(
        (deviceId: string, options: any): Promise<any> =>
            Promise.resolve({
                services: [
                    {
                        uuid: SERVICE.toLowerCase(),
                        characteristics: [{ uuid: CHARACTERISTIC, properties: ['read', 'write', 'somethingNew'] }],
                    },
                ],
            }),
    ),
    read: jest.fn(
        (deviceId: string, service: string, characteristic: string): Promise<any> => Promise.resolve({ value: '0a0b' }),
    ),
    write: jest.fn((...args: any[]): Promise<any> => Promise.resolve({})),
    setNotify: jest.fn((...args: any[]): Promise<any> => Promise.resolve({})),
    requestMtu: jest.fn((deviceId: string, mtu: number): Promise<any> => Promise.resolve({ mtu: 247 })),
    readRssi: jest.fn((deviceId: string): Promise<any> => Promise.resolve({ rssi: -52 })),
    addService: jest.fn((service: any): Promise<any> => Promise.resolve({})),
    removeAllServices: jest.fn((): Promise<any> => Promise.resolve({})),
    startAdvertising: jest.fn((options: any): Promise<any> => Promise.resolve({})),
    stopAdvertising: jest.fn((): Promise<any> => Promise.resolve({ stopped: true })),
    respond: jest.fn((requestId: number, status: number, value: string): Promise<any> => Promise.resolve({})),
    notify: jest.fn((...args: any[]): Promise<any> => Promise.resolve({ sent: 1 })),
});

const nativeEvent = (event: any) => DeviceEventEmitter.emit(NATIVE_EVENT, event);

// The jest set-up of this repository puts React Native's own mock in the place of NativeEventEmitter: it listens on
// DeviceEventEmitter and does not call addListener / removeListeners of the native module. So "does the wrapper
// listen to the native module" is the number of listeners here.
const nativeListeners = () => DeviceEventEmitter.listenerCount(NATIVE_EVENT);

const expectCode = async (promise: Promise<any>, code: BluetoothLeErrors) => {
    const error = await promise.then(
        () => undefined,
        (e) => e,
    );
    expect(error).toBeInstanceOf(BluetoothLeError);
    expect(error.code).toBe(code);
    return error as BluetoothLeError;
};

// Every call other than isSupported(), getState(), getPermissionStatus() and requestPermission(), with valid input.
const OTHER_CALLS: { [name: string]: () => Promise<any> } = {
    startScan: () => BluetoothLe.startScan({ serviceUuids: [SERVICE] }),
    stopScan: () => BluetoothLe.stopScan(),
    connect: () => BluetoothLe.connect(DEVICE),
    disconnect: () => BluetoothLe.disconnect(DEVICE),
    discover: () => BluetoothLe.discover(DEVICE),
    read: () => BluetoothLe.read(REF),
    write: () => BluetoothLe.write(REF, '00'),
    subscribe: () => BluetoothLe.subscribe(REF),
    unsubscribe: () => BluetoothLe.unsubscribe(REF),
    requestMtu: () => BluetoothLe.requestMtu(DEVICE),
    readRssi: () => BluetoothLe.readRssi(DEVICE),
    addService: () =>
        BluetoothLe.addService({ uuid: SERVICE, characteristics: [{ uuid: CHARACTERISTIC, properties: ['read'] }] }),
    removeAllServices: () => BluetoothLe.removeAllServices(),
    startAdvertising: () => BluetoothLe.startAdvertising({ serviceUuid: SERVICE }),
    stopAdvertising: () => BluetoothLe.stopAdvertising(),
    respond: () => BluetoothLe.respond(1),
    notify: () => BluetoothLe.notify({ service: SERVICE, characteristic: CHARACTERISTIC }, '00'),
    stopAll: () => BluetoothLe.stopAll(),
};
// the calls that only stop something: they resolve when nothing is going, in every state of the device
const STOP_CALLS = ['stopScan', 'stopAdvertising', 'removeAllServices', 'disconnect', 'stopAll'];
// the native method of a call, where the name is not the same
const NATIVE_NAME: { [name: string]: string } = { subscribe: 'setNotify', unsubscribe: 'setNotify' };

describe('BluetoothLe', () => {
    let native: ReturnType<typeof makeNative>;

    beforeEach(() => {
        native = makeNative();
        NativeModules.BluetoothLeModule = native;
    });

    afterEach(async () => {
        // takes the native listener of the wrapper away, when a test left one
        await BluetoothLe.stopAll().catch((): void => undefined);
        delete NativeModules.BluetoothLeModule;
    });

    describe('dormant', () => {
        it('does not touch the native module at import', () => {
            jest.isolateModules(() => {
                const getter = jest.fn(() => native);
                const { NativeModules: Modules } = require('react-native');
                const before = Object.getOwnPropertyDescriptor(Modules, 'BluetoothLeModule');
                Object.defineProperty(Modules, 'BluetoothLeModule', { configurable: true, get: getter });

                const lib = require('../bluetoothLe').default;
                expect(getter).not.toHaveBeenCalled();

                // a listener alone does not touch it either
                const off = lib.addListener('scanResult', () => {});
                off();
                expect(getter).not.toHaveBeenCalled();
                expect(native.addListener).not.toHaveBeenCalled();
                Object.keys(native).forEach((name) => expect((native as any)[name]).not.toHaveBeenCalled());

                if (before) {
                    Object.defineProperty(Modules, 'BluetoothLeModule', before);
                } else {
                    delete Modules.BluetoothLeModule;
                }
            });
        });

        it('is not imported by any file of the app (but its test page)', () => {
            const fs = require('fs');
            const path = require('path');
            const root = path.resolve(__dirname, '../../..');
            const users: string[] = [];
            // One folder may use it: the test page of the developer panel (issue 745). The page calls the
            // module only after the user opened it; its own tests check that.
            const testPage = path.join(root, 'screens/Settings/Advanced/DeveloperSettings/FeatureTests/Bluetooth');

            const walk = (dir: string) => {
                fs.readdirSync(dir, { withFileTypes: true }).forEach((entry: any) => {
                    const file = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name !== '__tests__' && entry.name !== 'node_modules' && file !== testPage) {
                            walk(file);
                        }
                    } else if (
                        /\.(ts|tsx|js)$/.test(entry.name) &&
                        file !== path.join(root, 'common/libs/bluetoothLe.ts')
                    ) {
                        const source = fs.readFileSync(file, 'utf8');
                        if (/bluetoothLe|BluetoothLeModule/.test(source)) users.push(path.relative(root, file));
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
                expect(`${name}: ${/bluetoothLe|BluetoothLeModule/i.test(source)}`).toBe(`${name}: false`);
            });
        });

        it('listens to the native module only from a call that can start something', async () => {
            expect(nativeListeners()).toBe(0);
            await BluetoothLe.getState();
            await BluetoothLe.getPermissionStatus();
            await BluetoothLe.requestPermission();
            await BluetoothLe.stopScan();
            await BluetoothLe.disconnect(DEVICE);
            expect(nativeListeners()).toBe(0);

            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            expect(nativeListeners()).toBe(1);
            await BluetoothLe.connect(DEVICE);
            await BluetoothLe.addService({
                uuid: SERVICE,
                characteristics: [{ uuid: CHARACTERISTIC, properties: ['read'] }],
            });
            expect(nativeListeners()).toBe(1);

            await BluetoothLe.stopAll();
            expect(nativeListeners()).toBe(0);
        });
    });

    describe('a binary without the module', () => {
        beforeEach(() => {
            delete NativeModules.BluetoothLeModule;
        });

        it('reports "not supported" and asks nothing', async () => {
            expect(await BluetoothLe.getState()).toMatchObject({
                supported: false,
                unsupportedReason: 'noModule',
                permission: 'notSupported',
                poweredOn: null,
            });
            expect(await BluetoothLe.getPermissionStatus()).toBe('notSupported');
            expect(await BluetoothLe.requestPermission()).toEqual({ status: 'notSupported', blocked: true });
            expect(await BluetoothLe.isSupported()).toBe(false);
        });

        it.each(Object.keys(OTHER_CALLS).filter((name) => !STOP_CALLS.includes(name)))(
            '%s rejects with NOT_SUPPORTED and the reason noModule',
            async (name) => {
                const error = await expectCode(OTHER_CALLS[name](), BluetoothLeErrors.NOT_SUPPORTED);
                expect(error.native).toEqual({ reason: 'noModule' });
                expect(nativeListeners()).toBe(0);
            },
        );

        it('the stop calls resolve with "nothing was going": a clean-up needs no catch', async () => {
            expect(await BluetoothLe.stopScan()).toBe(false);
            expect(await BluetoothLe.stopAdvertising()).toBe(false);
            expect(await BluetoothLe.disconnect(DEVICE)).toBe(false);
            expect(await BluetoothLe.removeAllServices()).toBeUndefined();
            expect(await BluetoothLe.stopAll()).toBeUndefined();
        });
    });

    describe('a device without Bluetooth LE for the app', () => {
        // what the native module answers there (the native unit tests prove that it does)
        const REASONS = ['osVersion', 'noHardware', 'simulator'];

        const unsupported = (reason: string) => {
            native.getState.mockResolvedValue({
                supported: false,
                unsupportedReason: reason,
                permission: 'notSupported',
                poweredOn: null,
                adapterState: 'unsupported',
                canAdvertise: null,
                scanning: false,
                advertising: false,
                connections: [],
                services: [],
            });
            native.getPermissionStatus.mockResolvedValue({ status: 'notSupported' });
            native.requestPermission.mockResolvedValue({ status: 'notSupported', blocked: true });
            // (the native stop calls resolve there: see the native unit tests)
            Object.keys(OTHER_CALLS)
                .filter((name) => !STOP_CALLS.includes(name))
                .forEach((name) => {
                    (native as any)[NATIVE_NAME[name] || name].mockImplementation(() =>
                        Promise.reject(
                            rejection('NOT_SUPPORTED', { platform: 'android', stage: name, reason }, 'No Bluetooth LE'),
                        ),
                    );
                });
            native.stopScan.mockResolvedValue({ stopped: false });
            native.stopAdvertising.mockResolvedValue({ stopped: false });
            native.disconnect.mockResolvedValue({ disconnected: false });
        };

        it.each(REASONS)('%s: isSupported() is false and the state has the reason', async (reason) => {
            unsupported(reason);
            expect(await BluetoothLe.isSupported()).toBe(false);
            expect(await BluetoothLe.getState()).toMatchObject({
                supported: false,
                unsupportedReason: reason,
                permission: 'notSupported',
                adapterState: 'unsupported',
            });
            expect(await BluetoothLe.getPermissionStatus()).toBe('notSupported');
            expect(await BluetoothLe.requestPermission()).toEqual({ status: 'notSupported', blocked: true });
        });

        it.each(REASONS)('%s: every other call rejects with NOT_SUPPORTED and the same reason', async (reason) => {
            unsupported(reason);
            for (const name of Object.keys(OTHER_CALLS).filter((call) => !STOP_CALLS.includes(call))) {
                // eslint-disable-next-line no-await-in-loop
                const error = await expectCode(OTHER_CALLS[name](), BluetoothLeErrors.NOT_SUPPORTED);
                expect(error.native?.reason).toBe(reason);
            }
            // a clean-up there needs no catch
            expect(await BluetoothLe.stopScan()).toBe(false);
            expect(await BluetoothLe.stopAdvertising()).toBe(false);
            expect(await BluetoothLe.disconnect(DEVICE)).toBe(false);
            await expect(BluetoothLe.removeAllServices()).resolves.toBeUndefined();
            await expect(BluetoothLe.stopAll()).resolves.toBeUndefined();
        });
    });

    describe('the native listener and stopAll()', () => {
        it('a stopAll() without await and a start right after it: the new work gets its events', async () => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            expect(nativeListeners()).toBe(1);

            // a React clean-up: stopAll() is not awaited, and the next screen starts a scan at once
            let release: (value: any) => void = () => undefined;
            native.stopAll.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        release = resolve;
                    }),
            );
            const stop = BluetoothLe.stopAll();
            const scan = BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            release({});
            await stop;
            await scan;
            expect(nativeListeners()).toBe(1);

            const results: any[] = [];
            const remove = BluetoothLe.addListener('scanResult', (result) => results.push(result));
            nativeEvent({ type: 'scanResult', scanId: 2, deviceId: DEVICE, rssi: -40 });
            expect(results).toHaveLength(1);
            remove();
        });

        it.each([
            ['addService', () => OTHER_CALLS.addService()],
            ['startAdvertising', () => OTHER_CALLS.startAdvertising()],
            ['connect', () => OTHER_CALLS.connect()],
        ])('the same with %s after the stopAll()', async (_name, start) => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            const stop = BluetoothLe.stopAll();
            const started = start();
            await stop;
            await started;
            expect(nativeListeners()).toBe(1);
            const requests: any[] = [];
            const remove = BluetoothLe.addListener('readRequest', (request) => requests.push(request));
            nativeEvent({
                type: 'readRequest',
                requestId: 1,
                centralId: DEVICE,
                service: SERVICE,
                characteristic: CHARACTERISTIC,
            });
            expect(requests).toHaveLength(1);
            remove();
        });

        it.each([
            ['no support', rejection('NOT_SUPPORTED', { platform: 'android', reason: 'osVersion' })],
            ['the permission not asked', rejection('PERMISSION_REQUIRED', { platform: 'ios' })],
            ['the permission refused', rejection('PERMISSION_DENIED', { platform: 'ios' })],
        ])('a start that the gate refuses (%s) leaves no listener', async (_what, refusal) => {
            const starts: [string, string][] = [
                ['startScan', 'startScan'],
                ['connect', 'connect'],
                ['subscribe', 'setNotify'],
                ['addService', 'addService'],
                ['startAdvertising', 'startAdvertising'],
            ];
            for (const [name, nativeName] of starts) {
                (native as any)[nativeName].mockRejectedValueOnce(refusal);
                // eslint-disable-next-line no-await-in-loop
                await expect(OTHER_CALLS[name]()).rejects.toBeInstanceOf(BluetoothLeError);
                expect(`${name}: ${nativeListeners()}`).toBe(`${name}: 0`);
            }
        });

        it('a refused start does not take the listener of work that is going', async () => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            native.addService.mockRejectedValueOnce(rejection('PERMISSION_DENIED', { platform: 'ios' }));
            await expectCode(OTHER_CALLS.addService(), BluetoothLeErrors.PERMISSION_DENIED);
            expect(nativeListeners()).toBe(1);

            // and not the listener that a start under way needs
            await BluetoothLe.stopAll();
            let release: (value: any) => void = () => undefined;
            native.startScan.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        release = resolve;
                    }),
            );
            const scan = BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            native.connect.mockRejectedValueOnce(rejection('PERMISSION_REQUIRED', { platform: 'ios' }));
            await expectCode(BluetoothLe.connect(DEVICE), BluetoothLeErrors.PERMISSION_REQUIRED);
            expect(nativeListeners()).toBe(1);
            release({ scanId: 2 });
            await scan;
            expect(nativeListeners()).toBe(1);
        });

        it('a start that fails for another reason keeps the listener (something can be going)', async () => {
            native.startScan.mockRejectedValueOnce(rejection('BUSY', { platform: 'android' }));
            await expectCode(BluetoothLe.startScan({ serviceUuids: [SERVICE] }), BluetoothLeErrors.BUSY);
            expect(nativeListeners()).toBe(1);
            native.connect.mockRejectedValueOnce(rejection('TIMEOUT', { platform: 'android' }));
            await expectCode(BluetoothLe.connect(DEVICE), BluetoothLeErrors.TIMEOUT);
            expect(nativeListeners()).toBe(1);
        });

        it('two stopAll() at the same time', async () => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            await Promise.all([BluetoothLe.stopAll(), BluetoothLe.stopAll()]);
            expect(nativeListeners()).toBe(0);
            expect(native.stopAll).toHaveBeenCalledTimes(2);
            // and with a start between them: the listener stays
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            const first = BluetoothLe.stopAll();
            const second = BluetoothLe.stopAll();
            const scan = BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            await Promise.all([first, second, scan]);
            expect(nativeListeners()).toBe(1);
        });

        it('gives the valuesDropped event', async () => {
            await BluetoothLe.subscribe(REF);
            const dropped: any[] = [];
            const remove = BluetoothLe.addListener('valuesDropped', (event) => dropped.push(event));
            nativeEvent({ type: 'valuesDropped', deviceId: DEVICE, count: 37 });
            expect(dropped).toEqual([{ deviceId: DEVICE, count: 37 }]);
            remove();
        });

        it('gives the scanFull event', async () => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            const full: any[] = [];
            const remove = BluetoothLe.addListener('scanFull', (event) => full.push(event));
            nativeEvent({ type: 'scanFull', scanId: 1, maxDevices: 256 });
            expect(full).toEqual([{ scanId: 1, maxDevices: 256 }]);
            remove();
        });

        it('a stopAll() with no start after it takes the listener away', async () => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            await BluetoothLe.stopAll();
            expect(nativeListeners()).toBe(0);
            // a stop call or a read in between is not a start
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            const stop = BluetoothLe.stopAll();
            await BluetoothLe.stopScan();
            await BluetoothLe.getState();
            await stop;
            expect(nativeListeners()).toBe(0);
        });
    });

    describe('a name of an advertisement is text of a stranger', () => {
        const scanResultOf = (event: any) => {
            const results: any[] = [];
            const remove = BluetoothLe.addListener('scanResult', (result) => results.push(result));
            nativeEvent({ type: 'scanResult', scanId: 1, deviceId: DEVICE, rssi: -40, ...event });
            remove();
            return results[0];
        };
        const hex = (text: string) => Buffer.from(text, 'utf8').toString('hex');

        beforeEach(async () => {
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
        });

        it.each([
            ['a character that turns the text around', 'Wallet\u202Egnp.exe', 'Walletgnp.exe'],
            ['direction marks and isolates', '\u200Fabc\u2066def\u2069', 'abcdef'],
            ['characters without width', 'Xa\u200Bm\u2060an\uFEFF', 'Xaman'],
            ['blank fillers', 'Xa\u3164m\u2800a\u115Fn\u1160\uFFA0', 'Xaman'],
            ['old format characters and a joiner of marks', 'Xa\u206Am\u206Fa\u034Fn', 'Xaman'],
            ['a joiner at an end joins nothing', '\u200DXaman\u200C', 'Xaman'],
            ['tag characters that are not a flag', 'Xa\u{E0061}man\u{E007F}', 'Xaman'],
            ['control characters and line breaks', 'one\u0007\ntwo\u2028three\u0085', 'onetwothree'],
            ['a soft hyphen and a tag character', 'Xa\u00ADman\u{E0041}', 'Xaman'],
            ['space at the ends', '  Xaman  ', 'Xaman'],
        ])('%s: gone from both names', (_what, raw, clean) => {
            expect(scanResultOf({ localName: raw })).toMatchObject({ localName: clean, name: clean });
            const fromData = scanResultOf({ serviceUuids: [SERVICE], serviceData: { [SERVICE]: hex(raw) } });
            expect(fromData).toMatchObject({ localName: null, name: clean });
        });

        it('a name with nothing left is no name, and a long name is cut', () => {
            expect(scanResultOf({ localName: '\u202E\u200B\u0000' })).toMatchObject({ localName: null, name: null });
            expect(scanResultOf({ localName: 'x'.repeat(300) }).localName).toHaveLength(64);
        });

        it('a normal name stays as it is, also with letters of other scripts', () => {
            const names = [
                'Xaman 4F2A',
                'Żółć-9',
                '財布 12',
                'محفظة',
                // Persian: the letters need U+200C between them
                '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645',
                // an emoji made of three with U+200D, and one with a variation selector
                '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} A',
                '\u2764\uFE0F Xaman',
                // the flag of Scotland: a black flag, tag letters, the end tag
                '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} 1',
            ];
            for (const name of names) {
                expect(scanResultOf({ localName: name }).localName).toBe(name);
            }
        });

        it('half of a character pair is gone (a name field), and bytes that are not text are no name (service data)', () => {
            expect(scanResultOf({ localName: 'Xa\uD83Dman\uDE00' })).toMatchObject({
                localName: 'Xaman',
                name: 'Xaman',
            });
            // ED A0 BD: half of a pair as bytes, which is not UTF-8
            const fromData = scanResultOf({ serviceUuids: [SERVICE], serviceData: { [SERVICE]: '5861EDA0BD6D' } });
            expect(fromData).toMatchObject({ localName: null, name: null });
        });

        it('a flag that is not complete keeps only its flag sign', () => {
            // tag letters with no end tag
            expect(scanResultOf({ localName: 'A\u{1F3F4}\u{E0067}\u{E0062}B' }).localName).toBe('A\u{1F3F4}B');
        });

        it('a name is cut at whole characters', () => {
            // 70 emoji: each one is two units of the string; a cut in the middle of one would leave a half
            const name = scanResultOf({ localName: '\u{1F600}'.repeat(70) }).localName;
            expect(Array.from(name)).toHaveLength(64);
            expect(name).toBe('\u{1F600}'.repeat(64));
        });

        it('a name of only characters that show nothing is no name', () => {
            const names = [
                '\u200D\u200C',
                ' \u00A0\u3000 ',
                '\uFE0F',
                '\u{E0061}\u{E007F}',
                // every other kind of space
                '\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u202F\u205F',
                '\u2003',
                // a joiner next to a space
                ' \u200D \u200C ',
                // characters that show nothing alone
                '\u{E0100}\u{1D173}\u17B4\u180B',
            ];
            for (const name of names) {
                expect(scanResultOf({ localName: name })).toMatchObject({ localName: null, name: null });
            }
        });

        it('a joiner or a space at an end goes, also when they are next to each other', () => {
            expect(scanResultOf({ localName: '\u200D \u2003Xaman \u200C\u205F' }).localName).toBe('Xaman');
            expect(scanResultOf({ localName: 'Xa\u{E0100}m\u17B4a\u{1D173}n\u180B' }).localName).toBe('Xaman');
        });

        it('the cut at 64 characters does not go through a flag', () => {
            const flag = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';
            // 60 letters, then a flag of 7 characters: the flag does not fit, so only its flag sign stays
            const name = scanResultOf({ localName: `${'a'.repeat(60)}${flag}zzz` }).localName;
            const points = Array.from(name as string).map((character) => character.codePointAt(0) as number);
            expect(points).toHaveLength(64);
            expect(points.filter((cp) => cp >= 0xe0000 && cp <= 0xe007f)).toEqual([]);
            expect(name).toBe(`${'a'.repeat(60)}\u{1F3F4}zzz`);
            // a flag that fits stays whole
            expect(scanResultOf({ localName: `${'a'.repeat(57)}${flag}` }).localName).toBe(`${'a'.repeat(57)}${flag}`);
        });

        it('startAdvertising() takes a name with a joiner inside or a flag', async () => {
            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: '\u2764\uFE0F ab' });
            expect(native.startAdvertising).toHaveBeenCalledTimes(1);
        });

        it('startAdvertising() refuses a name that a screen would not show as it is', async () => {
            for (const name of ['a\u202Eb', 'a\u200Bb', 'a\nb', ' ab', 'a\u0000']) {
                // eslint-disable-next-line no-await-in-loop
                await expectCode(
                    BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: name }),
                    BluetoothLeErrors.INVALID_OPTIONS,
                );
            }
            expect(native.startAdvertising).not.toHaveBeenCalled();
        });
    });

    describe('contract with the native sources', () => {
        // The events are made in Java and in Swift and read here. A name or a key that is not the same on one
        // side is a silent fault (the event does not come, or a value is "undefined"). This reads the sources.
        const fs = require('fs');
        const path = require('path');
        const root = path.join(__dirname, '../../../..');
        const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
        const wrapper = read('src/common/libs/bluetoothLe.ts');
        const java = read('android/app/src/main/java/libs/bluetoothle/BluetoothLeCore.java');
        const swift = read('ios/Xaman/Libs/Common/BluetoothLE/BluetoothLe.swift');

        const emitted = (source: string): string[] =>
            Array.from(new Set(Array.from(source.matchAll(/\bemit\("([A-Za-z]+)"/g)).map((m) => m[1]))).sort();
        // the text of every emit("name", ...) call, to its closing bracket
        const emitCalls = (source: string, name: string): string[] => {
            const calls: string[] = [];
            const start = new RegExp(`\\bemit\\("${name}"`, 'g');
            for (let m = start.exec(source); m; m = start.exec(source)) {
                let depth = 0;
                let end = m.index;
                for (; end < source.length; end++) {
                    if (source[end] === '(') depth += 1;
                    if (source[end] === ')') {
                        depth -= 1;
                        if (depth === 0) break;
                    }
                }
                calls.push(source.slice(m.index, end + 1));
            }
            return calls;
        };
        // what the wrapper reads of a native event: the case block of the event (scanResult: its own function)
        const keysRead = (name: string): string[] => {
            let block: string;
            if (name === 'scanResult') {
                block = wrapper.slice(
                    wrapper.indexOf('const toScanResult ='),
                    wrapper.indexOf('const toAdapterState ='),
                );
            } else {
                const from = wrapper.indexOf(`case '${name}':`);
                block = wrapper.slice(from, wrapper.indexOf('break;', from));
            }
            return Array.from(new Set(Array.from(block.matchAll(/\bevent\.([A-Za-z]+)/g)).map((m) => m[1]))).sort();
        };
        const listener = wrapper.slice(
            wrapper.indexOf('const onNativeEvent ='),
            wrapper.indexOf('const activeModule ='),
        );
        const handled = Array.from(listener.matchAll(/^ {8}case '([A-Za-z]+)':$/gm))
            .map((m) => m[1])
            .sort();

        it('finds the events in all three sources', () => {
            expect(handled.length).toBeGreaterThanOrEqual(13);
            expect(emitted(java).length).toBeGreaterThanOrEqual(12);
            expect(emitted(swift).length).toBeGreaterThanOrEqual(11);
        });

        it('every event that the native sides send has a place in the wrapper, and the other way round', () => {
            expect(emitted(java).filter((name) => !handled.includes(name))).toEqual([]);
            expect(emitted(swift).filter((name) => !handled.includes(name))).toEqual([]);
            // Android only: iOS does not tell the app about centrals
            expect(handled.filter((name) => !emitted(java).includes(name))).toEqual([]);
            expect(handled.filter((name) => !emitted(swift).includes(name))).toEqual(['centralConnection']);
        });

        it('every event name of the wrapper is in its type', () => {
            const type = wrapper.slice(wrapper.indexOf('export interface BluetoothLeEvents {'));
            handled.forEach((name) => expect(type).toMatch(new RegExp(`^ {4}${name}: `, 'm')));
        });

        // the function that a place in a source is in: from the line of its head to the place
        const functionAround = (source: string, index: number): string => {
            const heads =
                /\n {2,4}(?:(?:private|public|@objc) )?(?:static )?(?:func |void |boolean |int |Map<)[^\n]*\{\n/g;
            let from = 0;
            for (let m = heads.exec(source); m && m.index < index; m = heads.exec(source)) {
                from = m.index;
            }
            return source.slice(from, index);
        };

        it.each(handled)('%s: every key that the wrapper reads is a key that each native side sends', (name) => {
            const keys = keysRead(name).filter((key) => key !== 'type');
            [
                ['Java', java],
                ['Swift', swift],
            ].forEach(([platform, source]) => {
                const calls = emitCalls(source, name);
                if (calls.length === 0) {
                    return;
                }
                // the keys of each call: in the call, or (a map that is made before the call) in the function
                // that the call is in
                calls.forEach((call) => {
                    const inline = /"[A-Za-z]+"\s*[,:]\s/.test(call.slice(call.indexOf(',')));
                    const text = inline ? call : functionAround(source, source.indexOf(call)) + call;
                    expect(text.length).toBeLessThan(6000);
                    keys.forEach((key) => {
                        expect(`${platform} ${name}: ${text.includes(`"${key}"`) ? key : `no "${key}"`}`).toBe(
                            `${platform} ${name}: ${key}`,
                        );
                    });
                });
            });
        });

        const javaModule = read('android/app/src/main/java/libs/bluetoothle/BluetoothLeModule.java');
        const objc = read('ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeModule.m');
        const swiftCodec = read('ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeCodec.swift');
        const javaFailure = read('android/app/src/main/java/libs/bluetoothle/BluetoothLeFailure.java');

        it('the module name and the event channel are the same in the three sources', () => {
            expect(wrapper).toMatch(/NativeModules\.BluetoothLeModule\b/);
            expect(wrapper).toMatch(/const NATIVE_EVENT = 'BluetoothLeEvent';/);
            expect(javaModule).toMatch(/String NAME = "BluetoothLeModule";/);
            expect(javaModule).toMatch(/String EVENT = "BluetoothLeEvent";/);
            expect(objc).toMatch(/RCT_EXPORT_MODULE\(BluetoothLeModule\)/);
            expect(objc).toMatch(/kBluetoothLeEvent = @"BluetoothLeEvent"/);
        });

        it('every native method that the wrapper calls is there on both platforms, and no other', () => {
            const called = Array.from(
                new Set(Array.from(wrapper.matchAll(/\bmodule\.([A-Za-z]+)\(/g)).map((m) => m[1])),
            ).sort();
            const inJava = Array.from(javaModule.matchAll(/@ReactMethod\s+public void ([A-Za-z]+)\(/g))
                .map((m) => m[1])
                .filter((name) => name !== 'addListener' && name !== 'removeListeners')
                .sort();
            const inObjc = Array.from(objc.matchAll(/RCT_EXPORT_METHOD\(([A-Za-z]+):/g))
                .map((m) => m[1])
                .sort();
            expect(called.length).toBeGreaterThanOrEqual(20);
            expect(inJava).toEqual(called);
            expect(inObjc).toEqual(called);
        });

        it('every key of an answer that the wrapper reads is a key that both native sides give', () => {
            // `(await module.x()).key` and `result.key` / `state.key` in the wrapper
            const lib = wrapper.slice(wrapper.indexOf('const BluetoothLe = {'));
            const keys = Array.from(
                new Set([
                    ...Array.from(lib.matchAll(/\(await module\.[A-Za-z]+\([^)]*\)\)\.([A-Za-z]+)/g)).map((m) => m[1]),
                    ...Array.from(lib.matchAll(/\b(?:result|state)\.([A-Za-z]+)\b/g)).map((m) => m[1]),
                ]),
            ).sort();
            expect(keys).toEqual(
                expect.arrayContaining(['scanId', 'stopped', 'disconnected', 'mtu', 'rssi', 'value', 'sent']),
            );
            expect(keys).toEqual(
                expect.arrayContaining(['supported', 'unsupportedReason', 'permission', 'internalErrors']),
            );
            keys.forEach((key) => {
                expect(`Java: ${java.includes(`"${key}"`) ? key : `no "${key}"`}`).toBe(`Java: ${key}`);
                expect(`Swift: ${swift.includes(`"${key}"`) ? key : `no "${key}"`}`).toBe(`Swift: ${key}`);
            });
        });

        it('every option that a native side reads is an option that the wrapper sends', () => {
            const sent = wrapper.slice(wrapper.indexOf('const BluetoothLe = {'));
            const checks = wrapper.slice(0, wrapper.indexOf('const BluetoothLe = {'));
            const javaReads = Array.from(
                javaModule.matchAll(
                    /\b(?:strings|flag|number|text|\w+\.(?:hasKey|getString|getArray|getMap|getBoolean|getInt|getDouble))\((?:\w+, )?"([A-Za-z]+)"/g,
                ),
            ).map((m) => m[1]);
            const swiftReads = Array.from(swift.matchAll(/\b(?:options|service|item)\["([A-Za-z]+)"\]/g)).map(
                (m) => m[1],
            );
            const reads = Array.from(new Set([...javaReads, ...swiftReads])).sort();
            expect(reads).toEqual(
                expect.arrayContaining([
                    'serviceUuids',
                    'allowDuplicates',
                    'timeoutMs',
                    'serviceUuid',
                    'localName',
                    'localNameHex',
                    'holdNewConnectionsMs',
                ]),
            );
            reads.forEach((key) => {
                const there = new RegExp(`\\b${key}\\b`).test(sent) || new RegExp(`\\b${key}\\b`).test(checks);
                expect(`${key}: ${there ? 'sent' : 'not sent by the wrapper'}`).toBe(`${key}: sent`);
            });
        });

        it('holdNewConnectionsMs: one limit in JS and Java, off by default, and not read on iOS', () => {
            const jsLimit = /const MAX_HOLD_NEW_CONNECTIONS_MS = (\d+);/.exec(wrapper)?.[1];
            const javaLimit = /int MAX_HOLD_NEW_CONNECTIONS_MS = (\d+);/.exec(java)?.[1];
            expect(jsLimit).toBe('10000');
            expect(javaLimit).toBe(jsLimit);
            // the native side refuses what the wrapper refuses (a direct call cannot pass 1.9 or "5000")
            expect(javaModule).toMatch(
                /options\.getType\("holdNewConnectionsMs"\) == ReadableType\.Number\s+\? BluetoothLeCodec\.wholeNumber\(options\.getDouble\("holdNewConnectionsMs"\), BluetoothLeCore\.MAX_HOLD_NEW_CONNECTIONS_MS\)\s+: -1;/,
            );
            expect(java).toMatch(/if \(holdMs < 0 \|\| holdMs > MAX_HOLD_NEW_CONNECTIONS_MS\) \{\s+fail\(id, "INVALID_OPTIONS"/);
            // iOS keeps a link that has no request: no code for the option there
            expect(swift).not.toMatch(/holdNewConnections/);
            expect(read('ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeDriver.swift')).not.toMatch(/holdNewConnections/);
        });

        it('every fact of a failure that the wrapper reads is a fact that a native side gives', () => {
            const mapping = wrapper.slice(wrapper.indexOf('const describeFacts ='), wrapper.indexOf('const toError ='));
            const facts = Array.from(
                new Set(Array.from(mapping.matchAll(/\bfacts\.([A-Za-z]+)\b/g)).map((m) => m[1])),
            ).sort();
            expect(facts).toEqual([
                'advertiseFailure',
                'code',
                'domain',
                'exception',
                'gattStatus',
                'scanFailure',
                'stage',
            ]);
            const nativeSources = java + javaFailure + swift + swiftCodec;
            facts.forEach((fact) => {
                expect(`${fact}: ${nativeSources.includes(`"${fact}"`) ? 'given' : 'not given'}`).toBe(
                    `${fact}: given`,
                );
            });
            // the reason of "not supported" and of a stop, which the docs and the type promise
            expect(java).toMatch(/\.with\("reason", /);
            expect(swift).toMatch(/facts: \["reason": /);
        });

        it('every reason in the types is a reason that a native side sends, and the other way round', () => {
            const typeOf = (name: string): string[] => {
                const m = new RegExp(`${name}[^;]*;`).exec(wrapper);
                return m ? Array.from(m[0].matchAll(/'([A-Za-z]+)'/g)).map((x) => x[1]) : [];
            };
            const stop = typeOf('export type BluetoothLeStopReason =');
            expect(stop.sort()).toEqual([
                'background',
                'poweredOff',
                'reload',
                'stopAll',
                'unauthorized',
                'unsupported',
            ]);
            const events = wrapper.slice(
                wrapper.indexOf('export interface BluetoothLeEvents {'),
                wrapper.indexOf('export type BluetoothLeEventName'),
            );
            const inEvents = Array.from(
                new Set(
                    Array.from(events.matchAll(/reason: ([^;]*);/g)).flatMap((m) =>
                        Array.from(m[1].matchAll(/'([A-Za-z]+)'/g)).map((x) => x[1]),
                    ),
                ),
            ).sort();
            expect(inEvents).toEqual(['failed', 'local', 'remote', 'stopped', 'timeout']);
            const bothCores = java + swift;
            [...stop, ...inEvents].forEach((reason) => {
                expect(`${reason}: ${bothCores.includes(`"${reason}"`) ? 'sent' : 'not sent'}`).toBe(`${reason}: sent`);
            });
            // the reasons of an end on each platform, as the docs say ("unauthorized" and "unsupported": iOS only)
            const stops = (source: string): string[] =>
                Array.from(new Set(Array.from(source.matchAll(/\bstop\("([A-Za-z]+)"/g)).map((m) => m[1]))).sort();
            expect(stops(java)).toEqual(['background', 'poweredOff', 'reload', 'stopAll']);
            expect(stops(swift)).toEqual([
                'background',
                'poweredOff',
                'reload',
                'stopAll',
                'unauthorized',
                'unsupported',
            ]);
            // a scan that the OS could not do: Android only
            expect(swift.includes('endScan("failed"')).toBe(false);
        });

        describe('the code next to the OS, which no unit test runs', () => {
            // BluetoothLeModule.java and BluetoothLeDriver.swift are calls into the OS: these checks read them and
            // fail when a rule of the module is taken out of them.
            const driver = read('ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeDriver.swift');
            const overrides = (source: string, from: string, to: string): string[] => {
                const body = source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
                return body.split(/\n {8}@Override\n/).slice(1);
            };

            it('Android: every callback of a connection looks if the connection object is the one in use', () => {
                const callbacks = overrides(
                    javaModule,
                    'private final class GattCallback',
                    '    /* BluetoothLeCore.Host: peripheral role',
                );
                expect(callbacks.length).toBeGreaterThanOrEqual(10);
                callbacks.forEach((callback) => {
                    const name = /public void (\w+)\(/.exec(callback)?.[1];
                    expect(`${name}: ${/\bmine\(gatt\)/.test(callback)}`).toBe(`${name}: true`);
                });
            });

            it('Android: a connection of the central role is not closed before the stack knows its client', () => {
                // The same rule as for a hold (BluetoothLeHold): close() does nothing before the Bluetooth
                // service answered the registration, and the client then CONNECTS with nothing left that
                // ends it: a connection that the module does not know.
                const code = javaModule.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
                const connect = code.slice(code.indexOf('public boolean connect(final String deviceId)'), code.indexOf('public void disconnect(String deviceId)'));
                const close = code.slice(code.indexOf('public void close(String deviceId)'), code.indexOf('public boolean discoverServices('));
                expect(connect).not.toMatch(/\.close\(\)/);
                expect(connect).toMatch(/BluetoothLeHold old = gattEnds\.put\(deviceId, callback\.end\);\s+if \(old != null\) \{\s+old\.release\(\);/);
                expect(close).not.toMatch(/\.close\(\)/);
                expect(close).toMatch(/gatts\.remove\(deviceId\);\s+BluetoothLeHold end = gattEnds\.remove\(deviceId\);\s+if \(end != null\) \{\s+end\.release\(\);/);
                // No handler for the client: the word that ends it must also come when the thread of the
                // module ended (a reload). So the callbacks come on a thread of the system...
                expect(connect).toMatch(/false, callback, BluetoothDevice\.TRANSPORT_LE,\s+BluetoothDevice\.PHY_LE_1M_MASK, null\);/);
                const callbacks = overrides(
                    javaModule,
                    'private final class GattCallback',
                    '    /* BluetoothLeCore.Host: peripheral role',
                );
                // ...the end of the client is done there, before anything else...
                const state = callbacks.find((callback) => /onConnectionStateChange/.test(callback)) || '';
                expect(state).toMatch(/end\.onWord\(client\(gatt\), newState == BluetoothProfile\.STATE_DISCONNECTED\);[\s\S]*pass\(\(\) -> \{/);
                // ...and every callback gives its work to the thread of the core, where it looks if the
                // connection object is still the one in use; no call into the core from the system thread
                callbacks.forEach((callback) => {
                    const name = /public void (\w+)\(/.exec(callback)?.[1];
                    const body = callback.replace(/\/\/.*$/gm, '');
                    const passed = /pass\(\(\) -> \{\s+if \(!?mine\(gatt\)\) \{/.test(body);
                    const before = body.slice(0, body.indexOf('pass(() -> {'));
                    expect(`${name}: ${passed && !/\bcore\./.test(before)}`).toBe(`${name}: true`);
                });
                expect(javaModule).toMatch(/private void pass\(Runnable work\) \{\s+post\(work\);/);
            });

            it('Android: every callback of the GATT server looks if the server is the one in use', () => {
                const callbacks = overrides(javaModule, 'private final class ServerCallback', '    /* Methods for JS');
                expect(callbacks.length).toBe(9);
                callbacks.forEach((callback) => {
                    const name = /public void (\w+)\(/.exec(callback)?.[1];
                    expect(`${name}: ${/if \(!mine\(\)\) \{\s+return;/.test(callback)}`).toBe(`${name}: true`);
                });
                expect(javaModule).toMatch(/server = null;\s+\/\/[^\n]*\n\s+serverCallback = null;/);
            });

            it('Android: a new link is not passed on as a central, and only a request remembers a device', () => {
                const callbacks = overrides(javaModule, 'private final class ServerCallback', '    /* Methods for JS');
                const connection = callbacks.find((callback) => /onConnectionStateChange/.test(callback)) || '';
                expect(connection).not.toMatch(/remember\(/);
                expect(connection).not.toMatch(/onCentralConnection\(.*, true\)/);
                // A new link is told to the core in ONE case: an advertisement with holdNewConnectionsMs is on.
                // The core then holds it for a short time; it is a central only from its first request. The
                // device object goes with the call: the module keeps nothing of a new link.
                expect(connection.match(/core\.onNewLink\(/g)).toEqual(['core.onNewLink(']);
                expect(connection).toMatch(
                    /else if \(newState == BluetoothProfile\.STATE_CONNECTED && watchNewLinks\) \{[^}]*core\.onNewLink\(device\.getAddress\(\), device\);\s+\}/,
                );
                expect(javaModule).not.toMatch(/newLinks/);
                // the switch is off when the module starts, and only the core moves it
                expect(javaModule).toMatch(/private volatile boolean watchNewLinks;/);
                expect(javaModule.match(/watchNewLinks = /g)).toEqual(['watchNewLinks = ']);
                // the core takes the word only while the option is on, and counts only a hold that was made
                expect(java).toMatch(/public void onNewLink\([\s\S]{0,200}if \(holdNewMs > 0\) \{\s+holdNewLink\(deviceId, link\);/);
                expect(java).toMatch(/if \(!host\.holdNewLink\(deviceId, link\)\) \{\s+return;/);
                expect(callbacks.find((callback) => /onMtuChanged/.test(callback))).not.toMatch(/remember\(/);
            });

            it('Android: a hold is not ended before the stack knows its client', () => {
                // BluetoothGatt.disconnect() and close() do nothing before the client is registered, and the
                // client then connects with nothing left that ends it (BluetoothLeHold has the rule and the
                // JVM tests). The module ends a hold only through it.
                const code = javaModule.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
                const release = code.slice(code.indexOf('public void releaseCentral('), code.indexOf('public void watchNewLinks('));
                expect(release).toMatch(/holds\.remove\(centralId\);[\s\S]*hold\.state\.release\(\);/);
                expect(release).not.toMatch(/\.disconnect\(\)|\.close\(\)/);
                const hold = code.slice(code.indexOf('private final class Hold extends BluetoothGattCallback'), code.indexOf('public boolean sendResponse('));
                expect(hold).toMatch(/state\.onState\(client\(gatt\), newState == BluetoothProfile\.STATE_DISCONNECTED\)/);
                expect(hold).not.toMatch(/gatt\.(disconnect|close)\(\)/);
                // one place makes a hold, and it is in the list before the stack can answer
                expect(code.match(/\.connectGatt\(/g)?.length).toBe(2);
                expect(code).toMatch(/holds\.put\(centralId, hold\);\s+BluetoothGatt gatt = device\.connectGatt\(/);
                // The client of a hold gets NO handler: its first word must also come when the thread of the
                // module ended (a reload), or a release that waits for it is never done. So its callback runs
                // on a thread of the system, and may use only state that is safe there.
                expect(code).toMatch(
                    /device\.connectGatt\(\s+getReactApplicationContext\(\), false, hold, BluetoothDevice\.TRANSPORT_LE, BluetoothDevice\.PHY_LE_1M_MASK, null\);/,
                );
                expect(hold).not.toMatch(/\bcore\.|\bhandler\b|\bcentrals\b|\bgatts\b|\bserver\b/);
                expect(javaModule).toMatch(/private final Map<String, Hold> holds = new ConcurrentHashMap<>\(\);/);
                expect(read('android/app/src/main/java/libs/bluetoothle/BluetoothLeHold.java')).toMatch(
                    /public boolean onState\([^)]*\) \{[\s\S]*?synchronized \(this\) \{[\s\S]*?public void release\(\) \{[\s\S]*?synchronized \(this\) \{/,
                );
            });

            it('Android: the permission question does not use the one listener of the activity', () => {
                const code = javaModule.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
                expect(code).not.toMatch(/PermissionListener|PermissionAwareActivity/);
                expect(javaModule).toMatch(/getActivityResultRegistry\(\)\s*\.register\(/);
                expect(javaModule).toMatch(/BluetoothLeCodec\.permissionBlocked\(/);
                // an answer in every case: the activity that goes away ends the question, and so does a reload
                expect(javaModule).toMatch(/onActivityDestroyed[\s\S]{0,300}finish\(false\)/);
                expect(javaModule).toMatch(/core\.invalidate\(\);[\s\S]{0,300}question\.finish\(false\)/);
                // no question while the app is not in front or another question of the OS is over it
                const ask = javaModule.slice(
                    javaModule.indexOf('void ask() {'),
                    javaModule.indexOf('private void askNow() {'),
                );
                expect(ask).toMatch(/if \(inFrontWithTheFocus\(\)\) \{\s+askNow\(\);\s+return;/);
                expect(ask).toMatch(/answer\.notInFront\(\);/);
                expect(javaModule).toMatch(/Lifecycle\.State\.RESUMED\) && activity\.hasWindowFocus\(\)/);
                // "was a question on the screen" is the time without the window focus, not "the activity paused"
                expect(javaModule).toMatch(/BluetoothLeCodec\.questionWasShown\(focusLostMs\)/);
                // the key of the registry is let go after the callback of the registry is over
                expect(javaModule).toMatch(/ui\.post\(\(\) -> \{\s+try \{\s+used\.unregister\(\);/);
            });

            it('both: a connection only to a device of a scan of the module', () => {
                expect(javaModule).not.toMatch(/getRemoteDevice|getBondedDevices|getConnectedDevices/);
                expect(driver).not.toMatch(/retrievePeripherals|retrieveConnectedPeripherals/);
            });

            it('both: the list of device objects has a limit, and each scan starts with the devices in use only', () => {
                expect(javaModule).toMatch(/BluetoothLeDeviceList<BluetoothDevice> scanned/);
                const javaStart = javaModule.slice(
                    javaModule.indexOf('public void startScan(List<String>'),
                    javaModule.indexOf('private void report('),
                );
                expect(javaStart).toMatch(/scanned\.keepOnly\(gatts\.keySet\(\)\)/);
                expect(javaModule).toMatch(
                    /if \(!scanned\.put\(address, device\)\) \{\s+core\.onScanListFull\(scanId\);\s+return;/,
                );

                expect(driver).toMatch(/peripherals = BluetoothLeDeviceList<CBPeripheral>\(/);
                const real = driver.slice(driver.indexOf('final class BluetoothLeCoreCentral'));
                const swiftStart = real.slice(
                    real.indexOf('func startScan(serviceUuids'),
                    real.indexOf('func stopScan()'),
                );
                expect(swiftStart).toMatch(/peripherals\.keep \{[^}]*\.disconnected/);
                expect(driver).toMatch(
                    /guard peripherals\.put\(deviceId, peripheral\) else \{\s+events\?\.centralScanListFull\(\)\s+return/,
                );
            });

            it('iOS: the list of centrals has a limit, and what ended with Bluetooth off is taken out at "on"', () => {
                expect(driver).toMatch(
                    /centrals = BluetoothLeDeviceList<CBCentral>\(max: BluetoothLeLimits\.maxCentrals\)/,
                );
                expect(driver).toMatch(/if !centrals\.put\(centralId, central\) \{[\s\S]{0,200}centrals\.keep \{/);
                const state = driver.slice(
                    driver.indexOf('func peripheralManagerDidUpdateState'),
                    driver.indexOf('func peripheralManager(_ peripheral: CBPeripheralManager, didAdd'),
                );
                expect(state).toMatch(/if servicesAreStale \{ peripheral\.removeAllServices\(\) \}/);
                expect(state).toMatch(
                    /if advertisementIsStale, peripheral\.isAdvertising \{ peripheral\.stopAdvertising\(\) \}/,
                );
                expect(state.indexOf('removeAllServices')).toBeLessThan(
                    state.indexOf('events?.peripheralStateChanged'),
                );
            });
        });

        it('the native sources keep no state outside the module object (a reload gets a new object)', () => {
            const sources = [
                'android/app/src/main/java/libs/bluetoothle/BluetoothLeCore.java',
                'android/app/src/main/java/libs/bluetoothle/BluetoothLeModule.java',
                'ios/Xaman/Libs/Common/BluetoothLE/BluetoothLe.swift',
                'ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeDriver.swift',
                'ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeModule.m',
            ];
            sources.forEach((file) => {
                const code = read(file).replace(/\/\/.*$/gm, '');
                // Java: a static field that is not final. Swift: static var, a shared object. Objective-C: a static.
                // (a constant is not state: "static final", "static let", "static ... *const")
                const notState = [
                    'final\\b',
                    'class\\b',
                    'func\\b',
                    'let\\b',
                    '[^;{=]*\\bconst\\b',
                    // a method
                    '[\\w<>[\\], ?]+\\s+\\w+\\(',
                ];
                const found =
                    new RegExp(`\\bstatic\\s+(?!${notState.join('|')})[^;{]*[;=]`).exec(code) ||
                    /\bstatic\s+var\b|\bshared(Instance)?\s*[:=]/.exec(code);
                expect(`${file}: ${found ? found[0] : 'none'}`).toBe(`${file}: none`);
            });
        });
    });

    describe('security: no pairing, no bonding, no encrypted link asked', () => {
        // The link of the module is open by design (docs/bluetooth-le.md, "Security"): JS protects what it sends.
        // A pairing question of the OS must never come from this module, and a later change must not add one
        // without a decision. This reads the native sources of the module.
        const fs = require('fs');
        const path = require('path');
        const root = path.join(__dirname, '../../../..');
        const sources = ['ios/Xaman/Libs/Common/BluetoothLE', 'android/app/src/main/java/libs/bluetoothle']
            .map((folder) => path.join(root, folder))
            .flatMap((folder) => fs.readdirSync(folder).map((name: string) => path.join(folder, name)));

        it('finds the native sources', () => {
            expect(sources.filter((file) => /\.(swift|m|h|java)$/.test(file)).length).toBeGreaterThanOrEqual(8);
        });

        it.each([
            ['Android bonding', /createBond|removeBond|setPairingConfirmation|setPin\b|ACTION_PAIRING_REQUEST|BOND_/],
            ['Android encrypted attributes', /PERMISSION_(READ|WRITE)_(ENCRYPTED|SIGNED)/],
            ['iOS encrypted attributes', /EncryptionRequired|authenticatedSignedWrites/],
            ['a device list without a filter', /getBondedDevices|retrieveConnectedPeripherals|startDiscovery\b/],
        ])('has no %s', (_name, pattern) => {
            sources.forEach((file) => {
                const code = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
                expect(`${path.basename(file)}: ${(pattern as RegExp).exec(code)?.[0]}`).toBe(
                    `${path.basename(file)}: undefined`,
                );
            });
        });
    });

    it('the list of "every other call" in this test is complete', () => {
        const all = Object.keys(BluetoothLe).filter((name) => typeof (BluetoothLe as any)[name] === 'function');
        const notACall = ['isSupported', 'getState', 'getPermissionStatus', 'requestPermission', 'addListener'];
        const helpers = ['normalizeUuid', 'toHex'];
        expect(all.filter((name) => !notACall.includes(name) && !helpers.includes(name)).sort()).toEqual(
            Object.keys(OTHER_CALLS).sort(),
        );
    });

    describe('isSupported', () => {
        it('is true with a native module that has Bluetooth LE, for every permission status', async () => {
            for (const status of ['notDetermined', 'granted', 'denied', 'restricted']) {
                native.getPermissionStatus.mockResolvedValueOnce({ status });
                // eslint-disable-next-line no-await-in-loop
                expect(await BluetoothLe.isSupported()).toBe(true);
            }
        });

        it('starts nothing: no state call, no permission question, no listener', async () => {
            await BluetoothLe.isSupported();
            expect(native.getPermissionStatus).toHaveBeenCalledTimes(1);
            expect(native.getState).not.toHaveBeenCalled();
            expect(native.requestPermission).not.toHaveBeenCalled();
            expect(nativeListeners()).toBe(0);
        });

        it('never rejects: a native failure is "not supported"', async () => {
            native.getPermissionStatus.mockRejectedValueOnce(new Error('raw'));
            expect(await BluetoothLe.isSupported()).toBe(false);
        });
    });

    describe('state and permission', () => {
        it('gives the state with safe values for what the native side leaves out', async () => {
            native.getState.mockResolvedValueOnce({ supported: true, permission: 'somethingNew', adapterState: 'x' });
            expect(await BluetoothLe.getState()).toEqual({
                supported: true,
                unsupportedReason: null,
                permission: 'notDetermined',
                poweredOn: null,
                adapterState: 'unknown',
                canAdvertise: null,
                scanning: false,
                advertising: false,
                connections: [],
                services: [],
                internalErrors: 0,
            });
        });

        it('gives the UUIDs of the services in the 128 bit form', async () => {
            native.getState.mockResolvedValueOnce({ supported: true, services: ['180D', SERVICE.toLowerCase()] });
            expect((await BluetoothLe.getState()).services).toEqual(['0000180D-0000-1000-8000-00805F9B34FB', SERVICE]);
        });

        it('asks the permission only in requestPermission', async () => {
            await BluetoothLe.getState();
            await BluetoothLe.getPermissionStatus();
            expect(native.requestPermission).not.toHaveBeenCalled();
            expect(await BluetoothLe.requestPermission()).toEqual({ status: 'granted', blocked: false });
            expect(native.requestPermission).toHaveBeenCalledTimes(1);
        });

        it('passes a refusal on', async () => {
            native.requestPermission.mockResolvedValueOnce({ status: 'denied', blocked: true });
            expect(await BluetoothLe.requestPermission()).toEqual({ status: 'denied', blocked: true });
            native.startScan.mockRejectedValueOnce(
                rejection('PERMISSION_DENIED', { platform: 'android', stage: 'scan' }),
            );
            await expectCode(BluetoothLe.startScan({ serviceUuids: [SERVICE] }), BluetoothLeErrors.PERMISSION_DENIED);
            native.startScan.mockRejectedValueOnce(
                rejection('PERMISSION_REQUIRED', { platform: 'ios', stage: 'scan' }),
            );
            await expectCode(BluetoothLe.startScan({ serviceUuids: [SERVICE] }), BluetoothLeErrors.PERMISSION_REQUIRED);
        });
    });

    describe('values', () => {
        it('makes one form of a UUID', () => {
            expect(BluetoothLe.normalizeUuid('180d')).toBe('0000180D-0000-1000-8000-00805F9B34FB');
            expect(BluetoothLe.normalizeUuid('12345678')).toBe('12345678-0000-1000-8000-00805F9B34FB');
            expect(BluetoothLe.normalizeUuid(SERVICE.toLowerCase())).toBe(SERVICE);
            ['', '180', '180G', '6E400001B5A3F393E0A9E50E24DCCA9E', `${SERVICE}0`, ' 180D', null, 6157].forEach(
                (value) => expect(BluetoothLe.normalizeUuid(value)).toBeUndefined(),
            );
        });

        it('takes hex, a Uint8Array and a number array', () => {
            expect(BluetoothLe.toHex('0a0B')).toBe('0A0B');
            expect(BluetoothLe.toHex(new Uint8Array([1, 255]))).toBe('01FF');
            expect(BluetoothLe.toHex([0, 16])).toBe('0010');
            expect(BluetoothLe.toHex('')).toBe('');
            ['0', '0g', '0A 0B', [256], [1.5], [-1], 12, null, {}].forEach((value) =>
                expect(BluetoothLe.toHex(value)).toBeUndefined(),
            );
        });
    });

    describe('scan', () => {
        it('needs one service UUID or more, and gives the native side checked options', async () => {
            await expectCode(BluetoothLe.startScan({ serviceUuids: [] }), BluetoothLeErrors.INVALID_OPTIONS);
            await expectCode(BluetoothLe.startScan({} as any), BluetoothLeErrors.INVALID_OPTIONS);
            await expectCode(BluetoothLe.startScan(null as any), BluetoothLeErrors.INVALID_OPTIONS);
            await expectCode(BluetoothLe.startScan({ serviceUuids: ['nope'] }), BluetoothLeErrors.INVALID_VALUE);
            await expectCode(
                BluetoothLe.startScan({ serviceUuids: new Array(9).fill(SERVICE) }),
                BluetoothLeErrors.INVALID_OPTIONS,
            );
            await expectCode(
                BluetoothLe.startScan({ serviceUuids: [SERVICE], timeoutMs: 999 }),
                BluetoothLeErrors.INVALID_OPTIONS,
            );
            await expectCode(
                BluetoothLe.startScan({ serviceUuids: [SERVICE], allowDuplicates: 'yes' as any }),
                BluetoothLeErrors.INVALID_OPTIONS,
            );
            expect(native.startScan).not.toHaveBeenCalled();
            expect(nativeListeners()).toBe(0);

            expect(await BluetoothLe.startScan({ serviceUuids: ['180d', SERVICE.toLowerCase(), '180D'] })).toEqual({
                scanId: 1,
            });
            expect(native.startScan).toHaveBeenCalledWith({
                serviceUuids: ['0000180D-0000-1000-8000-00805F9B34FB', SERVICE],
                allowDuplicates: false,
                timeoutMs: 30000,
            });
        });

        it('gives a scan result with the name of an iPhone and of an Android phone', async () => {
            const results: any[] = [];
            const off = BluetoothLe.addListener('scanResult', (result) => results.push(result));
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });

            // an iPhone: the name is the local name of the advertisement
            nativeEvent({
                type: 'scanResult',
                scanId: 1,
                deviceId: DEVICE,
                localName: 'Xaman-1',
                serviceUuids: [SERVICE.toLowerCase()],
                serviceData: {},
                manufacturerData: null,
                rssi: -48,
                txPower: null,
                connectable: true,
            });
            // an Android phone: no local name, the name is service data of the advertised service
            nativeEvent({
                type: 'scanResult',
                scanId: 1,
                deviceId: 'F81D4FAE-7DEC-11D0-A765-00A0C91E6BF6',
                localName: null,
                serviceUuids: [SERVICE],
                serviceData: { [SERVICE.toLowerCase()]: '58616d616e2d32' },
                manufacturerData: '4c000102',
                rssi: -60,
                txPower: 7,
            });
            // service data that is not text is not a name
            nativeEvent({
                type: 'scanResult',
                scanId: 1,
                deviceId: 'X',
                serviceUuids: [SERVICE],
                serviceData: { [SERVICE]: 'FF00FE' },
                rssi: -70,
            });
            off();

            expect(results).toEqual([
                {
                    scanId: 1,
                    deviceId: DEVICE,
                    localName: 'Xaman-1',
                    name: 'Xaman-1',
                    serviceUuids: [SERVICE],
                    serviceData: {},
                    manufacturerData: null,
                    rssi: -48,
                    txPower: null,
                    connectable: true,
                },
                {
                    scanId: 1,
                    deviceId: 'F81D4FAE-7DEC-11D0-A765-00A0C91E6BF6',
                    localName: null,
                    name: 'Xaman-2',
                    serviceUuids: [SERVICE],
                    serviceData: { [SERVICE]: '58616D616E2D32' },
                    manufacturerData: '4C000102',
                    rssi: -60,
                    txPower: 7,
                    connectable: null,
                },
                expect.objectContaining({ deviceId: 'X', localName: null, name: null }),
            ]);
        });

        it('tells why a scan stopped', async () => {
            const stops: any[] = [];
            const off = BluetoothLe.addListener('scanStopped', (event) => stops.push(event));
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            nativeEvent({ type: 'scanStopped', scanId: 1, reason: 'timeout' });
            nativeEvent({
                type: 'scanStopped',
                scanId: 2,
                reason: 'failed',
                error: {
                    code: 'NATIVE_ERROR',
                    message: 'x',
                    userInfo: { platform: 'android', stage: 'scan', scanFailure: 6 },
                },
            });
            off();
            expect(stops[0]).toEqual({ scanId: 1, reason: 'timeout', error: null });
            expect(stops[1].reason).toBe('failed');
            expect(stops[1].error).toBeInstanceOf(BluetoothLeError);
            expect(stops[1].error.code).toBe(BluetoothLeErrors.BUSY);
            expect(await BluetoothLe.stopScan()).toBe(true);
        });
    });

    describe('central role', () => {
        it('connects with a time limit and gives the MTU', async () => {
            await expectCode(BluetoothLe.connect(''), BluetoothLeErrors.INVALID_VALUE);
            await expectCode(BluetoothLe.connect(DEVICE, { timeoutMs: 100 }), BluetoothLeErrors.INVALID_OPTIONS);
            expect(native.connect).not.toHaveBeenCalled();

            expect(await BluetoothLe.connect(DEVICE)).toEqual({ deviceId: DEVICE, mtu: 185 });
            expect(native.connect).toHaveBeenCalledWith(DEVICE, { timeoutMs: 15000 });
            expect(await BluetoothLe.disconnect(DEVICE)).toBe(true);
        });

        it('gives the services with known properties only', async () => {
            expect(await BluetoothLe.discover(DEVICE, { serviceUuids: ['180D'] })).toEqual([
                { uuid: SERVICE, characteristics: [{ uuid: CHARACTERISTIC, properties: ['read', 'write'] }] },
            ]);
            expect(native.discover).toHaveBeenCalledWith(DEVICE, {
                serviceUuids: ['0000180D-0000-1000-8000-00805F9B34FB'],
            });
            await expectCode(BluetoothLe.discover(DEVICE, { serviceUuids: ['x'] }), BluetoothLeErrors.INVALID_VALUE);
        });

        it('reads, writes and subscribes with checked values', async () => {
            expect(await BluetoothLe.read(REF)).toBe('0A0B');
            expect(native.read).toHaveBeenCalledWith(DEVICE, SERVICE, CHARACTERISTIC);

            await BluetoothLe.write({ ...REF, service: SERVICE.toLowerCase() }, [1, 2, 255]);
            expect(native.write).toHaveBeenLastCalledWith(DEVICE, SERVICE, CHARACTERISTIC, '0102FF', true);
            await BluetoothLe.write(REF, 'aa', { withResponse: false });
            expect(native.write).toHaveBeenLastCalledWith(DEVICE, SERVICE, CHARACTERISTIC, 'AA', false);

            await expectCode(BluetoothLe.write(REF, 'zz'), BluetoothLeErrors.INVALID_VALUE);
            await expectCode(
                BluetoothLe.write(REF, new Uint8Array(BLUETOOTH_LE_MAX_VALUE_BYTES + 1)),
                BluetoothLeErrors.VALUE_TOO_LONG,
            );
            await expectCode(BluetoothLe.write({ ...REF, characteristic: 'x' }, '00'), BluetoothLeErrors.INVALID_VALUE);
            await expectCode(BluetoothLe.read({ ...REF, deviceId: '' }), BluetoothLeErrors.INVALID_VALUE);
            expect(native.write).toHaveBeenCalledTimes(2);
            await BluetoothLe.write(REF, new Uint8Array(BLUETOOTH_LE_MAX_VALUE_BYTES));
            expect(native.write).toHaveBeenCalledTimes(3);

            await BluetoothLe.subscribe(REF);
            expect(native.setNotify).toHaveBeenLastCalledWith(DEVICE, SERVICE, CHARACTERISTIC, true);
            await BluetoothLe.unsubscribe(REF);
            expect(native.setNotify).toHaveBeenLastCalledWith(DEVICE, SERVICE, CHARACTERISTIC, false);

            expect(await BluetoothLe.requestMtu(DEVICE)).toBe(247);
            expect(native.requestMtu).toHaveBeenCalledWith(DEVICE, 517);
            await expectCode(BluetoothLe.requestMtu(DEVICE, 22), BluetoothLeErrors.INVALID_OPTIONS);
            expect(await BluetoothLe.readRssi(DEVICE)).toBe(-52);
        });

        it('gives connection and value events', async () => {
            const events: any[] = [];
            const offs = [
                BluetoothLe.addListener('connectionState', (event) => events.push(['connectionState', event])),
                BluetoothLe.addListener('valueChanged', (event) => events.push(['valueChanged', event])),
                BluetoothLe.addListener('servicesChanged', (event) => events.push(['servicesChanged', event])),
            ];
            await BluetoothLe.connect(DEVICE);
            nativeEvent({ type: 'connectionState', deviceId: DEVICE, state: 'connected', reason: null, error: null });
            nativeEvent({
                type: 'valueChanged',
                deviceId: DEVICE,
                service: SERVICE.toLowerCase(),
                characteristic: CHARACTERISTIC,
                value: 'beef',
            });
            nativeEvent({
                type: 'connectionState',
                deviceId: DEVICE,
                state: 'disconnected',
                reason: 'remote',
                error: {
                    code: 'NATIVE_ERROR',
                    message: 'x',
                    userInfo: { platform: 'android', stage: 'connection', gattStatus: 19 },
                },
            });
            nativeEvent({ type: 'servicesChanged', deviceId: DEVICE });
            offs.forEach((off) => off());

            expect(events[0]).toEqual([
                'connectionState',
                { deviceId: DEVICE, state: 'connected', reason: null, error: null },
            ]);
            expect(events[1]).toEqual(['valueChanged', { ...REF, value: 'BEEF' }]);
            expect(events[3]).toEqual(['servicesChanged', { deviceId: DEVICE }]);
            expect(events[2][1].reason).toBe('remote');
            expect(events[2][1].error.code).toBe(BluetoothLeErrors.DISCONNECTED);
            expect(events[2][1].error.native).toEqual({ platform: 'android', stage: 'connection', gattStatus: 19 });
        });
    });

    describe('peripheral role', () => {
        it('checks a service before it goes to the native side', async () => {
            const bad: any[] = [
                null,
                { uuid: SERVICE },
                { uuid: SERVICE, characteristics: [] },
                { uuid: SERVICE, characteristics: [{ uuid: CHARACTERISTIC, properties: [] }] },
                { uuid: SERVICE, characteristics: [{ uuid: CHARACTERISTIC, properties: ['fly'] }] },
                {
                    uuid: SERVICE,
                    characteristics: [
                        { uuid: CHARACTERISTIC, properties: ['read'] },
                        { uuid: CHARACTERISTIC.toLowerCase(), properties: ['write'] },
                    ],
                },
                // a fixed value is for a characteristic that can be read
                { uuid: SERVICE, characteristics: [{ uuid: CHARACTERISTIC, properties: ['write'], value: '00' }] },
                { uuid: SERVICE, characteristics: new Array(17).fill({ uuid: CHARACTERISTIC, properties: ['read'] }) },
            ];
            for (const service of bad) {
                // eslint-disable-next-line no-await-in-loop
                await expectCode(BluetoothLe.addService(service), BluetoothLeErrors.INVALID_OPTIONS);
            }
            await expectCode(
                BluetoothLe.addService({
                    uuid: 'x',
                    characteristics: [{ uuid: CHARACTERISTIC, properties: ['read'] }],
                }),
                BluetoothLeErrors.INVALID_VALUE,
            );
            expect(native.addService).not.toHaveBeenCalled();

            await BluetoothLe.addService({
                uuid: SERVICE.toLowerCase(),
                characteristics: [
                    { uuid: '2A00', properties: ['read', 'read'], value: [1, 2] },
                    { uuid: CHARACTERISTIC, properties: ['write', 'notify'] },
                ],
            });
            expect(native.addService).toHaveBeenCalledWith({
                uuid: SERVICE,
                characteristics: [
                    { uuid: '00002A00-0000-1000-8000-00805F9B34FB', properties: ['read'], value: '0102' },
                    { uuid: CHARACTERISTIC, properties: ['write', 'notify'] },
                ],
            });
        });

        it('advertises one service and a short name', async () => {
            await expectCode(BluetoothLe.startAdvertising({} as any), BluetoothLeErrors.INVALID_VALUE);
            await expectCode(
                BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: '' }),
                BluetoothLeErrors.INVALID_OPTIONS,
            );
            await expectCode(
                BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: 'a'.repeat(14) }),
                BluetoothLeErrors.INVALID_OPTIONS,
            );
            // 5 characters, 15 bytes
            await expectCode(
                BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: '€€€€€' }),
                BluetoothLeErrors.INVALID_OPTIONS,
            );
            expect(native.startAdvertising).not.toHaveBeenCalled();

            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: 'a'.repeat(13) });
            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE.toLowerCase(), localName: 'Xaman-2' });
            expect(native.startAdvertising).toHaveBeenCalledWith({
                serviceUuid: SERVICE,
                localName: 'Xaman-2',
                localNameHex: '58616D616E2D32',
            });
            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE });
            expect(native.startAdvertising).toHaveBeenLastCalledWith({ serviceUuid: SERVICE });
            expect(await BluetoothLe.stopAdvertising()).toBe(true);
        });

        it('holds new connections only when the caller asks for it (holdNewConnectionsMs)', async () => {
            const bad: any[] = [-1, 0.5, 10001, '5000', null, NaN, Infinity, true];
            for (const value of bad) {
                // eslint-disable-next-line no-await-in-loop
                await expectCode(
                    BluetoothLe.startAdvertising({ serviceUuid: SERVICE, holdNewConnectionsMs: value }),
                    BluetoothLeErrors.INVALID_OPTIONS,
                );
            }
            expect(native.startAdvertising).not.toHaveBeenCalled();

            // off: the native side gets no option at all (the behaviour of before)
            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE, holdNewConnectionsMs: 0 });
            expect(native.startAdvertising).toHaveBeenLastCalledWith({ serviceUuid: SERVICE });
            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE, holdNewConnectionsMs: 1 });
            expect(native.startAdvertising).toHaveBeenLastCalledWith({ serviceUuid: SERVICE, holdNewConnectionsMs: 1 });
            await BluetoothLe.startAdvertising({ serviceUuid: SERVICE, localName: 'Xaman-2', holdNewConnectionsMs: 10000 });
            expect(native.startAdvertising).toHaveBeenLastCalledWith({
                serviceUuid: SERVICE,
                localName: 'Xaman-2',
                localNameHex: '58616D616E2D32',
                holdNewConnectionsMs: 10000,
            });
        });

        it('gives the requests of a central and takes the answers', async () => {
            const events: any[] = [];
            const offs = (
                ['readRequest', 'writeRequest', 'requestTimedOut', 'subscriptionChanged', 'centralConnection'] as const
            ).map((name) => BluetoothLe.addListener(name, (event: any) => events.push([name, event])));
            await BluetoothLe.addService({
                uuid: SERVICE,
                characteristics: [{ uuid: CHARACTERISTIC, properties: ['read'] }],
            });

            const base = { centralId: 'C1', service: SERVICE.toLowerCase(), characteristic: CHARACTERISTIC };
            nativeEvent({ type: 'centralConnection', centralId: 'C1', connected: true });
            nativeEvent({ type: 'readRequest', requestId: 7, offset: 0, ...base });
            nativeEvent({ type: 'writeRequest', requestId: 8, value: 'cafe', responseNeeded: true, ...base });
            nativeEvent({ type: 'writeRequest', requestId: null, value: '01', responseNeeded: false, ...base });
            nativeEvent({ type: 'requestTimedOut', requestId: 7 });
            nativeEvent({ type: 'subscriptionChanged', subscribed: true, maxUpdateLength: 182, ...base });
            offs.forEach((off) => off());

            const ids = { centralId: 'C1', service: SERVICE, characteristic: CHARACTERISTIC };
            expect(events).toEqual([
                ['centralConnection', { centralId: 'C1', connected: true }],
                ['readRequest', { requestId: 7, offset: 0, ...ids }],
                ['writeRequest', { requestId: 8, value: 'CAFE', responseNeeded: true, ...ids }],
                ['writeRequest', { requestId: null, value: '01', responseNeeded: false, ...ids }],
                ['requestTimedOut', { requestId: 7 }],
                ['subscriptionChanged', { subscribed: true, maxUpdateLength: 182, ...ids }],
            ]);

            await BluetoothLe.respond(7, { value: [1, 2, 3] });
            expect(native.respond).toHaveBeenLastCalledWith(7, 0, '010203');
            await BluetoothLe.respond(8);
            expect(native.respond).toHaveBeenLastCalledWith(8, 0, '');
            await BluetoothLe.respond(9, { status: 'writeNotPermitted' });
            expect(native.respond).toHaveBeenLastCalledWith(9, 3, '');
            await expectCode(BluetoothLe.respond(1.5), BluetoothLeErrors.INVALID_VALUE);
            await expectCode(BluetoothLe.respond(1, { status: 'fine' as any }), BluetoothLeErrors.INVALID_OPTIONS);
            await expectCode(
                BluetoothLe.respond(1, { value: new Uint8Array(BLUETOOTH_LE_MAX_VALUE_BYTES + 1) }),
                BluetoothLeErrors.VALUE_TOO_LONG,
            );
            native.respond.mockRejectedValueOnce(rejection('NOT_FOUND', { platform: 'ios', stage: 'respond' }));
            await expectCode(BluetoothLe.respond(7), BluetoothLeErrors.NOT_FOUND);
        });

        it('sends a notification to all centrals or to one', async () => {
            const target = { service: SERVICE, characteristic: CHARACTERISTIC };
            expect(await BluetoothLe.notify(target, 'ab')).toEqual({ sent: 1 });
            expect(native.notify).toHaveBeenLastCalledWith(SERVICE, CHARACTERISTIC, 'AB', null);
            await BluetoothLe.notify(target, [1], { centralId: 'C1' });
            expect(native.notify).toHaveBeenLastCalledWith(SERVICE, CHARACTERISTIC, '01', 'C1');

            native.notify.mockRejectedValueOnce(
                rejection('VALUE_TOO_LONG', { platform: 'ios', stage: 'notify', maxLength: 182 }),
            );
            const error = await expectCode(BluetoothLe.notify(target, '00'), BluetoothLeErrors.VALUE_TOO_LONG);
            expect(error.native?.maxLength).toBe(182);
            native.notify.mockRejectedValueOnce(rejection('NOT_SUBSCRIBED', { platform: 'android', stage: 'notify' }));
            await expectCode(BluetoothLe.notify(target, '00'), BluetoothLeErrors.NOT_SUBSCRIBED);
        });
    });

    describe('stop', () => {
        it('tells the reason and stays ready for a new start', async () => {
            const stops: any[] = [];
            const off = BluetoothLe.addListener('stopped', (event) => stops.push(event));
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            nativeEvent({ type: 'stopped', reason: 'background' });
            expect(stops).toEqual([{ reason: 'background' }]);

            // the same listener takes the events of the next start
            const results: any[] = [];
            const offResults = BluetoothLe.addListener('scanResult', (event) => results.push(event));
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            nativeEvent({ type: 'scanResult', scanId: 2, deviceId: DEVICE, serviceUuids: [], rssi: -40 });
            expect(results).toHaveLength(1);
            expect(nativeListeners()).toBe(1);
            off();
            offResults();
        });

        it('rejects with what the native side gave when everything stopped during a call', async () => {
            native.connect.mockRejectedValueOnce(
                rejection('STOPPED', { platform: 'ios', stage: 'connect', reason: 'background' }),
            );
            const error = await expectCode(BluetoothLe.connect(DEVICE), BluetoothLeErrors.STOPPED);
            expect(error.native?.reason).toBe('background');
            native.read.mockRejectedValueOnce(rejection('POWERED_OFF', { platform: 'android', stage: 'read' }));
            await expectCode(BluetoothLe.read(REF), BluetoothLeErrors.POWERED_OFF);
        });

        it('a listener that throws does not stop the others', async () => {
            const seen: string[] = [];
            const offs = [
                BluetoothLe.addListener('stopped', () => {
                    throw new Error('broken listener');
                }),
                BluetoothLe.addListener('stopped', () => seen.push('second')),
            ];
            await BluetoothLe.startScan({ serviceUuids: [SERVICE] });
            expect(() => nativeEvent({ type: 'stopped', reason: 'stopAll' })).not.toThrow();
            expect(seen).toEqual(['second']);
            offs.forEach((off) => off());
        });
    });

    describe('errors', () => {
        const ios = (domain: string, code: number, stage = 'read') => ({ platform: 'ios', stage, domain, code });
        const android = (key: string, value: number, stage = 'read') => ({ platform: 'android', stage, [key]: value });

        const cases: Array<[string, any, BluetoothLeErrors]> = [
            ['iOS not connected', ios('CBErrorDomain', 3), BluetoothLeErrors.NOT_CONNECTED],
            [
                'iOS connection time-out in a connect',
                ios('CBErrorDomain', 6, 'connect'),
                BluetoothLeErrors.CONNECT_FAILED,
            ],
            ['iOS peer gone during a read', ios('CBErrorDomain', 7), BluetoothLeErrors.DISCONNECTED],
            ['iOS connection failed', ios('CBErrorDomain', 10, 'connect'), BluetoothLeErrors.CONNECT_FAILED],
            ['iOS already advertising', ios('CBErrorDomain', 9, 'advertise'), BluetoothLeErrors.BUSY],
            ['iOS another advertise error', ios('CBErrorDomain', 0, 'advertise'), BluetoothLeErrors.ADVERTISE_FAILED],
            ['iOS unknown Core Bluetooth error', ios('CBErrorDomain', 0), BluetoothLeErrors.FAILED],
            ['iOS read not permitted', ios('CBATTErrorDomain', 2), BluetoothLeErrors.NOT_PERMITTED],
            ['iOS write not permitted', ios('CBATTErrorDomain', 3, 'write'), BluetoothLeErrors.NOT_PERMITTED],
            ['iOS authentication needed', ios('CBATTErrorDomain', 5), BluetoothLeErrors.NOT_PERMITTED],
            ['iOS value length', ios('CBATTErrorDomain', 13, 'write'), BluetoothLeErrors.VALUE_TOO_LONG],
            ['iOS answer of the peer app', ios('CBATTErrorDomain', 14), BluetoothLeErrors.FAILED],
            ['iOS another domain', ios('NSCocoaErrorDomain', 4), BluetoothLeErrors.FAILED],
            [
                'Android status 133 in a connect',
                android('gattStatus', 133, 'connect'),
                BluetoothLeErrors.CONNECT_FAILED,
            ],
            [
                'Android peer ended the connection',
                android('gattStatus', 19, 'connection'),
                BluetoothLeErrors.DISCONNECTED,
            ],
            ['Android read not permitted', android('gattStatus', 2), BluetoothLeErrors.NOT_PERMITTED],
            ['Android request not supported', android('gattStatus', 6, 'subscribe'), BluetoothLeErrors.NOT_PERMITTED],
            ['Android value length', android('gattStatus', 13, 'write'), BluetoothLeErrors.VALUE_TOO_LONG],
            ['Android status 133 in a read', android('gattStatus', 133), BluetoothLeErrors.FAILED],
            ['Android status 257', android('gattStatus', 257, 'write'), BluetoothLeErrors.FAILED],
            ['Android scan started already', android('scanFailure', 1, 'scan'), BluetoothLeErrors.BUSY],
            ['Android scans too often', android('scanFailure', 6, 'scan'), BluetoothLeErrors.BUSY],
            ['Android scan not supported', android('scanFailure', 4, 'scan'), BluetoothLeErrors.NOT_SUPPORTED],
            ['Android scan internal error', android('scanFailure', 3, 'scan'), BluetoothLeErrors.FAILED],
            [
                'Android advertisement too large',
                android('advertiseFailure', 1, 'advertise'),
                BluetoothLeErrors.ADVERTISE_FAILED,
            ],
            ['Android advertising already', android('advertiseFailure', 3, 'advertise'), BluetoothLeErrors.BUSY],
            [
                'Android cannot advertise',
                android('advertiseFailure', 5, 'advertise'),
                BluetoothLeErrors.ADVERTISE_NOT_SUPPORTED,
            ],
            [
                'Android permission gone',
                { platform: 'android', stage: 'scan', exception: 'java.lang.SecurityException' },
                BluetoothLeErrors.PERMISSION_DENIED,
            ],
            [
                'Android another exception',
                { platform: 'android', stage: 'scan', exception: 'java.lang.IllegalStateException' },
                BluetoothLeErrors.FAILED,
            ],
        ];

        it.each(cases)('%s', async (_name, facts, code) => {
            native.read.mockRejectedValueOnce(rejection('NATIVE_ERROR', facts, 'text of the OS'));
            const error = await expectCode(BluetoothLe.read(REF), code);
            expect(error.nativeCode).toBe('NATIVE_ERROR');
            expect(error.native).toEqual(facts);
        });

        it('takes the stable values of the native side as they are', async () => {
            for (const code of Object.keys(BluetoothLeErrors)) {
                native.read.mockRejectedValueOnce(rejection(code, { platform: 'ios', stage: 'read' }));
                // eslint-disable-next-line no-await-in-loop
                await expectCode(BluetoothLe.read(REF), code as BluetoothLeErrors);
            }
        });

        it('never throws what is not a BluetoothLeError', async () => {
            const raws = [new Error('raw'), rejection('SOMETHING_NEW'), 'text', null, undefined, { code: 5 }];
            for (const raw of raws) {
                native.read.mockRejectedValueOnce(raw);
                // eslint-disable-next-line no-await-in-loop
                await expectCode(BluetoothLe.read(REF), BluetoothLeErrors.FAILED);
            }
            native.getState.mockRejectedValueOnce(new Error('raw'));
            await expectCode(BluetoothLe.getState(), BluetoothLeErrors.FAILED);
            native.stopAll.mockRejectedValueOnce(new Error('raw'));
            await expectCode(BluetoothLe.stopAll(), BluetoothLeErrors.FAILED);
            // the listener is gone also when the native stopAll failed
            expect(nativeListeners()).toBe(0);
        });

        it('has no text of the OS in the message when facts are there', async () => {
            native.read.mockRejectedValueOnce(
                rejection(
                    'NATIVE_ERROR',
                    { platform: 'ios', stage: 'read', domain: 'CBErrorDomain', code: 7 },
                    'Peer "Phone of Anna" left',
                ),
            );
            const error = await expectCode(BluetoothLe.read(REF), BluetoothLeErrors.DISCONNECTED);
            expect(error.message).toBe('read: CBErrorDomain 7');
        });
    });
});
