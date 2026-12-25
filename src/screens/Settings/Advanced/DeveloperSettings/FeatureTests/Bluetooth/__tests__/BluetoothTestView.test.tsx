/**
 * Feature test: the Bluetooth page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The JS layer (`@common/libs/bluetoothLe`) is the real one; the native module is a mock
 * (`NativeModules.BluetoothLeModule`). So each test checks what goes to the native side.
 */
import fs from 'fs';
import path from 'path';

import React from 'react';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';
import BluetoothLe from '@common/libs/bluetoothLe';

import { FEATURE_TEST_PAGES } from '../../pages';
import BluetoothTestView from '..';
import EventLog from '../EventLog';
import {
    BURST_COUNT,
    EVENT_NAMES,
    FLUSH_MS,
    HOLD_NEW_CONNECTIONS_MS,
    MAX_LOG_CHARACTERS,
    MAX_LOG_ENTRY_CHARACTERS,
    SCAN_TIMEOUT_MS,
    TEST_CHARACTERISTICS,
    TEST_MESSAGE,
    TEST_NAME,
    TEST_SERVICE,
    TEXTS,
    knownTestValue,
    longValueHex,
    testMessageHex,
    textToHex,
} from '../testService';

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
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button', Switch: 'Switch' }));

const PAGE = FEATURE_TEST_PAGES.Bluetooth;
const NATIVE_EVENT = 'BluetoothLeEvent';
const DEVICE = 'AA:BB:CC:DD:EE:FF';
const OTHER_DEVICE = '11:22:33:44:55:66';
const MESSAGE_HEX = testMessageHex();

const DISCOVERED = {
    uuid: TEST_SERVICE,
    characteristics: [{ uuid: TEST_CHARACTERISTICS.fixed, properties: ['read'] }],
};

const STATE = {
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
    internalErrors: 0,
};

const makeNative = () => ({
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getState: jest.fn((): Promise<any> => Promise.resolve(STATE)),
    getPermissionStatus: jest.fn((): Promise<any> => Promise.resolve({ status: 'notDetermined' })),
    requestPermission: jest.fn((): Promise<any> => Promise.resolve({ status: 'granted', blocked: false })),
    stopAll: jest.fn((): Promise<any> => Promise.resolve({})),
    startScan: jest.fn((): Promise<any> => Promise.resolve({ scanId: 7 })),
    stopScan: jest.fn((): Promise<any> => Promise.resolve({ stopped: true })),
    connect: jest.fn((): Promise<any> => Promise.resolve({ mtu: 185 })),
    disconnect: jest.fn((): Promise<any> => Promise.resolve({ disconnected: true })),
    discover: jest.fn(
        (): Promise<any> =>
            Promise.resolve({
                services: [DISCOVERED],
            }),
    ),
    read: jest.fn((): Promise<any> => Promise.resolve({ value: MESSAGE_HEX })),
    write: jest.fn((): Promise<any> => Promise.resolve({})),
    setNotify: jest.fn((): Promise<any> => Promise.resolve({})),
    requestMtu: jest.fn((): Promise<any> => Promise.resolve({ mtu: 517 })),
    readRssi: jest.fn((): Promise<any> => Promise.resolve({ rssi: -52 })),
    addService: jest.fn((): Promise<any> => Promise.resolve({})),
    removeAllServices: jest.fn((): Promise<any> => Promise.resolve({})),
    startAdvertising: jest.fn((): Promise<any> => Promise.resolve({})),
    stopAdvertising: jest.fn((): Promise<any> => Promise.resolve({ stopped: true })),
    respond: jest.fn((): Promise<any> => Promise.resolve({})),
    notify: jest.fn((): Promise<any> => Promise.resolve({ sent: 1 })),
});

// what the native module rejects with: a code and the facts (no stack in the box)
const rejection = (code: string, userInfo?: any) => Object.assign(new Error(''), { code, userInfo });

const scanResult = (deviceId: string, rssi = -40, scanId = 7) => ({
    type: 'scanResult',
    scanId,
    deviceId,
    localName: TEST_NAME,
    serviceUuids: [TEST_SERVICE],
    serviceData: {},
    manufacturerData: null,
    rssi,
    txPower: null,
    connectable: true,
});

describe('the Bluetooth test page', () => {
    let tree: ReactTestRenderer;
    let native: ReturnType<typeof makeNative>;

    const id = (name: string) => `${PAGE.viewTestID}-${name}`;
    const all = (testID: string) => tree.root.findAll((node) => node.props.testID === testID);
    const one = (testID: string) => all(testID)[0];
    const text = (testID: string): string => one(testID).props.children;
    const exists = (testID: string) => all(testID).length > 0;

    // one step: the answers of the (mock) native module arrive
    const answers = async () => {
        await act(async () => {
            await new Promise<void>((resolve) => {
                setImmediate(resolve);
            });
        });
    };
    // the timer of the page and of the log
    const tick = async () => {
        await act(async () => {
            jest.advanceTimersByTime(FLUSH_MS);
        });
    };
    // everything that is under way ends and shows
    const settle = async () => {
        await answers();
        await tick();
        await answers();
        await tick();
    };
    const emit = (event: any) => DeviceEventEmitter.emit(NATIVE_EVENT, event);
    const writeRequest = (requestId: number | undefined, value: string) => ({
        type: 'writeRequest',
        requestId,
        centralId: DEVICE,
        service: TEST_SERVICE,
        characteristic: TEST_CHARACTERISTICS.echo,
        value,
        responseNeeded: requestId !== undefined,
    });
    const mount = async () => {
        await act(async () => {
            tree = renderer.create(<BluetoothTestView />);
        });
        await settle();
    };
    const press = async (name: string) => {
        await act(async () => {
            await one(id(`${name}-button`)).props.onPress();
        });
        await settle();
    };
    const toggle = async (name: string, value: boolean) => {
        await act(async () => {
            one(id(`${name}-switch`)).props.onChange(value);
        });
    };
    const nativeEvent = async (event: any) => {
        await act(async () => {
            DeviceEventEmitter.emit(NATIVE_EVENT, event);
        });
        await settle();
    };
    // a scan that found DEVICE, and the user selected it
    const selectDevice = async () => {
        await press('start-scan');
        await nativeEvent(scanResult(DEVICE));
        await press('device-0');
    };

    beforeEach(() => {
        // the timers of the page are fake; `setImmediate` stays real (the answers of the mock native module)
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        native = makeNative();
        NativeModules.BluetoothLeModule = native;
        (Clipboard.setString as jest.Mock).mockClear();
    });
    afterEach(async () => {
        await act(async () => {
            tree?.unmount();
        });
        await settle();
        delete NativeModules.BluetoothLeModule;
        jest.useRealTimers();
        // the spies of a test (also of a test that failed) do not go to the next test
        jest.restoreAllMocks();
    });

    describe('the screen', () => {
        it('is the screen of its entry in the list, and hides the tab bar', () => {
            expect(BluetoothTestView.screenName).toBe(AppScreens.Settings.FeatureTests.Bluetooth);
            expect(BluetoothTestView.screenName).toBe(PAGE.screen);
            expect(BluetoothTestView.options()).toEqual({ bottomTabs: { visible: false } });
        });

        it('has its root test id and the name of the module in the header', async () => {
            await mount();
            expect(exists(PAGE.viewTestID)).toBe(true);
            const header = tree.root.find((node) => (node.type as any) === 'Header');
            expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        });

        it('has a test id on every control, and each test id one time', async () => {
            await mount();
            const buttons = tree.root.findAll((node) => (node.type as any) === 'Button');
            const switches = tree.root.findAll((node) => (node.type as any) === 'Switch');
            const ids = [...buttons, ...switches].map((node) => node.props.testID);

            expect(buttons.length).toBeGreaterThan(25);
            expect(switches.length).toBe(2);
            const pattern = new RegExp(`^${PAGE.viewTestID}-[a-z0-9-]+-(button|switch)$`);
            ids.forEach((testID) => expect(testID).toMatch(pattern));
            expect(new Set(ids).size).toBe(ids.length);
        });
    });

    describe('at import and at the start', () => {
        it('does nothing at import: no look at the native module, no call', () => {
            jest.isolateModules(() => {
                // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
                const isolated = require('react-native');
                const lookedAt = jest.fn(() => native);
                Object.defineProperty(isolated.NativeModules, 'BluetoothLeModule', {
                    get: lookedAt,
                    configurable: true,
                });
                const listeners = isolated.DeviceEventEmitter.listenerCount(NATIVE_EVENT);

                // eslint-disable-next-line global-require
                require('../testService');
                // eslint-disable-next-line global-require
                require('../BluetoothTestView');
                // eslint-disable-next-line global-require
                require('..');

                expect(lookedAt).not.toHaveBeenCalled();
                expect(isolated.DeviceEventEmitter.listenerCount(NATIVE_EVENT)).toBe(listeners);
            });
            Object.values(native).forEach((method) => expect(method).not.toHaveBeenCalled());
        });

        it('reads the state when it opens, and makes no other call', async () => {
            await mount();

            expect(native.getState).toHaveBeenCalledTimes(1);
            Object.entries(native)
                .filter(([name]) => name !== 'getState')
                .forEach(([, method]) => expect(method).not.toHaveBeenCalled());
            // no listener on the native side before a call that can start something
            expect(DeviceEventEmitter.listenerCount(NATIVE_EVENT)).toBe(0);

            expect(JSON.parse(text(id('getState-box-result')))).toEqual(STATE);
            expect(text(id('module-box-result'))).toBe('BluetoothLeModule is in this build');
            expect(exists(id('module-box-error'))).toBe(false);
        });

        it('works without the native module: it says "module not in this build"', async () => {
            delete NativeModules.BluetoothLeModule;
            await mount();

            expect(text(id('module-box-error'))).toBe('module not in this build (BluetoothLeModule)');
            expect(JSON.parse(text(id('getState-box-result')))).toMatchObject({
                supported: false,
                unsupportedReason: 'noModule',
                permission: 'notSupported',
            });

            // every control still works: the box shows what the JS layer answers
            await press('is-supported');
            expect(text(id('isSupported-box-result'))).toBe('false');
            await press('request-permission');
            expect(JSON.parse(text(id('requestPermission-box-result')))).toEqual({
                status: 'notSupported',
                blocked: true,
            });
            await press('start-scan');
            expect(JSON.parse(text(id('startScan-box-error')))).toMatchObject({
                name: 'BluetoothLeError',
                code: 'NOT_SUPPORTED',
                native: { reason: 'noModule' },
            });
            await press('stop-all');
            expect(text(id('stopAll-box-result'))).toBe('resolved (no value)');
            expect(DeviceEventEmitter.listenerCount(NATIVE_EVENT)).toBe(0);
        });
    });

    describe('state and permission', () => {
        it('each control calls its function and shows the raw result', async () => {
            await mount();

            await press('is-supported');
            expect(native.getPermissionStatus).toHaveBeenCalledTimes(1);
            expect(text(id('isSupported-box-result'))).toBe('true');

            await press('get-permission-status');
            expect(native.getPermissionStatus).toHaveBeenCalledTimes(2);
            expect(text(id('getPermissionStatus-box-result'))).toBe('notDetermined');

            // the permission question comes from this control only
            expect(native.requestPermission).not.toHaveBeenCalled();
            await press('request-permission');
            expect(native.requestPermission).toHaveBeenCalledTimes(1);
            expect(JSON.parse(text(id('requestPermission-box-result')))).toEqual({ status: 'granted', blocked: false });

            await press('get-state');
            expect(native.getState).toHaveBeenCalledTimes(2);
        });

        it('shows the raw error of a call: the stable value, the native value and the facts', async () => {
            await mount();
            const facts = { platform: 'ios', stage: 'scan' };
            native.startScan.mockRejectedValueOnce(rejection('PERMISSION_REQUIRED', facts));
            await press('start-scan');

            expect(exists(id('startScan-box-result'))).toBe(false);
            expect(JSON.parse(text(id('startScan-box-error')))).toEqual({
                name: 'BluetoothLeError',
                message: 'PERMISSION_REQUIRED',
                code: 'PERMISSION_REQUIRED',
                nativeCode: 'PERMISSION_REQUIRED',
                native: { platform: 'ios', stage: 'scan' },
            });
        });

        it('shows the facts of an OS error', async () => {
            await mount();
            native.startAdvertising.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', { platform: 'android', stage: 'advertise', advertiseFailure: 5 }),
            );
            await press('start-advertising');

            expect(JSON.parse(text(id('startAdvertising-box-error')))).toMatchObject({
                code: 'ADVERTISE_NOT_SUPPORTED',
                nativeCode: 'NATIVE_ERROR',
                native: { platform: 'android', stage: 'advertise', advertiseFailure: 5 },
            });
        });
    });

    describe('the peripheral role', () => {
        it('adds the test service', async () => {
            await mount();
            await press('add-service');

            expect(native.addService).toHaveBeenCalledWith({
                uuid: TEST_SERVICE,
                characteristics: [
                    { uuid: TEST_CHARACTERISTICS.fixed, properties: ['read'], value: MESSAGE_HEX },
                    { uuid: TEST_CHARACTERISTICS.echo, properties: ['read', 'write'] },
                    { uuid: TEST_CHARACTERISTICS.fast, properties: ['writeWithoutResponse'] },
                    { uuid: TEST_CHARACTERISTICS.notify, properties: ['notify'] },
                ],
            });
            expect(text(id('addService-box-result'))).toBe('resolved (no value)');
        });

        it('advertises the test service with the fixed name; the hold only with its switch on', async () => {
            await mount();
            await press('start-advertising');
            expect(native.startAdvertising).toHaveBeenLastCalledWith({
                serviceUuid: TEST_SERVICE,
                localName: TEST_NAME,
                localNameHex: textToHex(TEST_NAME),
            });

            await toggle('hold', true);
            await press('start-advertising');
            expect(native.startAdvertising).toHaveBeenLastCalledWith({
                serviceUuid: TEST_SERVICE,
                localName: TEST_NAME,
                localNameHex: textToHex(TEST_NAME),
                holdNewConnectionsMs: HOLD_NEW_CONNECTIONS_MS,
            });

            await press('stop-advertising');
            expect(native.stopAdvertising).toHaveBeenCalledTimes(1);
            expect(text(id('stopAdvertising-box-result'))).toBe('true');
        });

        it('has a name that the module takes on both platforms (9 to 13 bytes)', () => {
            const bytes = textToHex(TEST_NAME).length / 2;
            expect(bytes).toBeGreaterThanOrEqual(9);
            expect(bytes).toBeLessThanOrEqual(13);
            // one packet of the smallest connection
            expect(MESSAGE_HEX.length / 2).toBeLessThanOrEqual(20);
            expect(longValueHex().length / 2).toBe(512);
        });

        it('sends a notification with the test message and a counter', async () => {
            await mount();
            await press('notify');
            await press('notify');

            expect(native.notify).toHaveBeenNthCalledWith(
                1,
                TEST_SERVICE,
                TEST_CHARACTERISTICS.notify,
                textToHex(`${TEST_MESSAGE} 1`),
                null,
            );
            expect(native.notify).toHaveBeenNthCalledWith(
                2,
                TEST_SERVICE,
                TEST_CHARACTERISTICS.notify,
                textToHex(`${TEST_MESSAGE} 2`),
                null,
            );
            expect(JSON.parse(text(id('notify-box-result')))).toEqual({ sent: 1 });
        });

        it('sends many notifications in one go, and shows the numbers with the first raw error', async () => {
            await mount();
            native.notify.mockRejectedValueOnce(rejection('NOT_SUBSCRIBED'));
            await press('notify-burst');

            expect(native.notify).toHaveBeenCalledTimes(BURST_COUNT);
            expect(JSON.parse(text(id('notifyBurst-box-result')))).toMatchObject({
                calls: BURST_COUNT,
                resolved: BURST_COUNT - 1,
                rejected: 1,
                firstResult: { sent: 1 },
                firstError: { code: 'NOT_SUBSCRIBED' },
            });
        });

        it('answers a read of the echo value with the test message, then with the last written value', async () => {
            await mount();
            await press('add-service');

            const read = { type: 'readRequest', centralId: DEVICE, service: TEST_SERVICE, offset: 0 };
            await nativeEvent({ ...read, requestId: 1, characteristic: TEST_CHARACTERISTICS.echo });
            expect(native.respond).toHaveBeenLastCalledWith(1, 0x00, MESSAGE_HEX);

            await nativeEvent({
                type: 'writeRequest',
                requestId: 2,
                centralId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.echo,
                value: 'c0ffee',
                responseNeeded: true,
            });
            expect(native.respond).toHaveBeenLastCalledWith(2, 0x00, '');
            expect(JSON.parse(text(id('received-box-result')))).toMatchObject({
                event: 'writeRequest',
                characteristic: TEST_CHARACTERISTICS.echo,
                bytes: 3,
                value: 'C0FFEE',
            });

            await nativeEvent({ ...read, requestId: 3, characteristic: TEST_CHARACTERISTICS.echo });
            expect(native.respond).toHaveBeenLastCalledWith(3, 0x00, 'C0FFEE');

            // a read of another characteristic that comes to JS: refused
            await nativeEvent({ ...read, requestId: 4, characteristic: TEST_CHARACTERISTICS.notify });
            expect(native.respond).toHaveBeenLastCalledWith(4, 0x06, '');
            expect(text(id('respond-box-result'))).toBe('resolved (no value)');
        });

        it('shows a write without response, and does not answer it', async () => {
            await mount();
            await press('add-service');
            await nativeEvent({
                type: 'writeRequest',
                centralId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.fast,
                value: MESSAGE_HEX,
                responseNeeded: false,
            });

            expect(native.respond).not.toHaveBeenCalled();
            expect(JSON.parse(text(id('received-box-result')))).toEqual({
                event: 'writeRequest',
                characteristic: TEST_CHARACTERISTICS.fast,
                bytes: 14,
                value: MESSAGE_HEX,
                testValue: TEST_MESSAGE,
            });
        });

        it('does not answer with the answer switch off (for the time limit of the module)', async () => {
            await mount();
            await press('add-service');
            await toggle('answer', false);

            await nativeEvent({
                type: 'readRequest',
                requestId: 1,
                centralId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.echo,
                offset: 0,
            });
            await nativeEvent({
                type: 'writeRequest',
                requestId: 2,
                centralId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.echo,
                value: 'AB',
                responseNeeded: true,
            });
            expect(native.respond).not.toHaveBeenCalled();
            // the value still shows
            expect(JSON.parse(text(id('received-box-result')))).toMatchObject({ value: 'AB' });
        });

        it('removes the services, and removes and adds them in the same moment', async () => {
            await mount();
            await press('remove-all-services');
            expect(native.removeAllServices).toHaveBeenCalledTimes(1);
            expect(text(id('removeAllServices-box-result'))).toBe('resolved (no value)');

            // the second call goes to the module before the first one has its answer
            let answerRemove: (value: any) => void = () => {};
            native.removeAllServices.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answerRemove = resolve;
                    }),
            );
            native.addService.mockRejectedValueOnce(rejection('BUSY'));
            await act(async () => {
                one(id('restart-service-button')).props.onPress();
            });
            expect(native.removeAllServices).toHaveBeenCalledTimes(2);
            expect(native.addService).toHaveBeenCalledTimes(1);
            answerRemove({});
            await settle();

            expect(JSON.parse(text(id('restartService-box-result')))).toMatchObject({
                removeAllServices: { result: 'resolved (no value)' },
                addService: { error: { code: 'BUSY' } },
            });
        });
    });

    describe('the central role', () => {
        it('scans for the test service only, and stops the scan', async () => {
            await mount();
            await press('start-scan');
            expect(native.startScan).toHaveBeenCalledWith({
                serviceUuids: [TEST_SERVICE],
                allowDuplicates: false,
                timeoutMs: SCAN_TIMEOUT_MS,
            });
            expect(JSON.parse(text(id('startScan-box-result')))).toEqual({ scanId: 7 });

            await press('stop-scan');
            expect(native.stopScan).toHaveBeenCalledTimes(1);
            expect(text(id('stopScan-box-result'))).toBe('true');
        });

        it('lists the devices that the scan found, one row for a device', async () => {
            await mount();
            expect(exists(id('devices-empty'))).toBe(true);
            expect(text(id('selected-device'))).toBe('No device selected');

            await press('start-scan');
            await nativeEvent(scanResult(DEVICE, -40));
            await nativeEvent(scanResult(OTHER_DEVICE, -70));
            await nativeEvent(scanResult(DEVICE, -45));

            expect(exists(id('devices-empty'))).toBe(false);
            expect(one(id('device-0-button')).props.label).toBe(`${TEST_NAME} · -45 dBm · ${DEVICE}`);
            expect(one(id('device-1-button')).props.label).toBe(`${TEST_NAME} · -70 dBm · ${OTHER_DEVICE}`);
            expect(exists(id('device-2-button'))).toBe(false);

            await press('device-1');
            expect(text(id('selected-device'))).toBe(OTHER_DEVICE);
            expect(one(id('device-1-button')).props.isSelected).toBe(true);
            expect(one(id('device-0-button')).props.isSelected).toBe(false);

            // a new scan starts with an empty list, and with no selected device
            native.startScan.mockResolvedValueOnce({ scanId: 8 });
            await press('start-scan');
            expect(exists(id('devices-empty'))).toBe(true);
            expect(text(id('selected-device'))).toBe('No device selected');
        });

        it('keeps the list and the selection when a scan start was refused', async () => {
            await mount();
            await selectDevice();
            native.startScan.mockRejectedValueOnce(rejection('BUSY'));
            await press('start-scan');

            expect(JSON.parse(text(id('startScan-box-error')))).toMatchObject({ code: 'BUSY' });
            expect(exists(id('device-0-button'))).toBe(true);
            expect(text(id('selected-device'))).toBe(DEVICE);
        });

        it('keeps a result of the new scan that came before the answer of its start', async () => {
            await mount();
            await selectDevice();
            let answerScan: (value: any) => void = () => {};
            native.startScan.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answerScan = resolve;
                    }),
            );
            await act(async () => {
                one(id('start-scan-button')).props.onPress();
            });
            await nativeEvent(scanResult(OTHER_DEVICE, -60, 8));
            // no answer yet: the list is as it was, with the new device
            expect(exists(id('device-1-button'))).toBe(true);

            answerScan({ scanId: 8 });
            await settle();
            expect(one(id('device-0-button')).props.label).toBe(`${TEST_NAME} · -60 dBm · ${OTHER_DEVICE}`);
            expect(exists(id('device-1-button'))).toBe(false);
            expect(text(id('selected-device'))).toBe('No device selected');
        });

        it('"Stop all" forgets the devices when it worked, not when it failed', async () => {
            await mount();
            await selectDevice();
            native.stopAll.mockRejectedValueOnce(rejection('FAILED'));
            await press('stop-all');
            expect(exists(id('device-0-button'))).toBe(true);
            expect(text(id('selected-device'))).toBe(DEVICE);

            await press('stop-all');
            expect(exists(id('devices-empty'))).toBe(true);
            expect(text(id('selected-device'))).toBe('No device selected');
        });

        it('without a selected device a call shows the refusal of the JS layer, and nothing goes out', async () => {
            await mount();
            await press('connect');

            expect(native.connect).not.toHaveBeenCalled();
            expect(JSON.parse(text(id('connect-box-error')))).toMatchObject({ code: 'INVALID_VALUE' });
        });

        it('connects, discovers and reads in one go, in the order that the module asks', async () => {
            await mount();
            await selectDevice();
            await press('connect-in-one-go');

            expect(native.stopScan).toHaveBeenCalledTimes(1);
            expect(native.connect).toHaveBeenCalledWith(DEVICE, { timeoutMs: 15000 });
            expect(native.discover).toHaveBeenCalledWith(DEVICE, { serviceUuids: [TEST_SERVICE] });
            expect(native.read).toHaveBeenCalledWith(DEVICE, TEST_SERVICE, TEST_CHARACTERISTICS.fixed);
            const order = [native.stopScan, native.connect, native.discover, native.read].map(
                (method) => method.mock.invocationCallOrder[0],
            );
            expect(order).toEqual([...order].sort((a, b) => a - b));

            expect(JSON.parse(text(id('connect-box-result')))).toEqual({ deviceId: DEVICE, mtu: 185 });
            expect(JSON.parse(text(id('discover-box-result')))).toEqual([DISCOVERED]);
            expect(text(id('read-box-result'))).toBe(MESSAGE_HEX);
        });

        it('stops the one go at the call that failed', async () => {
            await mount();
            await selectDevice();
            native.connect.mockRejectedValueOnce(
                rejection('NATIVE_ERROR', { platform: 'android', stage: 'connect', gattStatus: 133 }),
            );
            await press('connect-in-one-go');

            expect(JSON.parse(text(id('connect-box-error')))).toMatchObject({
                code: 'CONNECT_FAILED',
                native: { gattStatus: 133 },
            });
            expect(native.discover).not.toHaveBeenCalled();
            expect(native.read).not.toHaveBeenCalled();
        });

        it('ends the one go when the user leaves the page: no call after stopAll', async () => {
            await mount();
            await selectDevice();
            let answerConnect: (value: any) => void = () => {};
            native.connect.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answerConnect = resolve;
                    }),
            );
            await act(async () => {
                one(id('connect-in-one-go-button')).props.onPress();
            });
            await answers();
            expect(native.connect).toHaveBeenCalledTimes(1);

            await act(async () => {
                tree.unmount();
            });
            answerConnect({ mtu: 23 });
            await settle();

            expect(native.stopAll).toHaveBeenCalledTimes(1);
            expect(native.discover).not.toHaveBeenCalled();
            expect(native.read).not.toHaveBeenCalled();
        });

        it('each control of a connection calls its function for the selected device', async () => {
            await mount();
            await selectDevice();

            await press('connect');
            expect(native.connect).toHaveBeenCalledWith(DEVICE, { timeoutMs: 15000 });
            // "connect only": no other call follows
            expect(native.discover).not.toHaveBeenCalled();

            await press('discover');
            expect(native.discover).toHaveBeenCalledWith(DEVICE, { serviceUuids: [TEST_SERVICE] });

            await press('request-mtu');
            expect(native.requestMtu).toHaveBeenCalledWith(DEVICE, 517);
            expect(text(id('requestMtu-box-result'))).toBe('517');

            await press('read-fixed');
            expect(native.read).toHaveBeenLastCalledWith(DEVICE, TEST_SERVICE, TEST_CHARACTERISTICS.fixed);
            await press('read-echo');
            expect(native.read).toHaveBeenLastCalledWith(DEVICE, TEST_SERVICE, TEST_CHARACTERISTICS.echo);

            await press('write-message');
            expect(native.write).toHaveBeenLastCalledWith(
                DEVICE,
                TEST_SERVICE,
                TEST_CHARACTERISTICS.echo,
                MESSAGE_HEX,
                true,
            );
            expect(text(id('write-box-result'))).toBe('resolved (no value)');
            await press('write-long');
            expect(native.write).toHaveBeenLastCalledWith(
                DEVICE,
                TEST_SERVICE,
                TEST_CHARACTERISTICS.echo,
                longValueHex(),
                true,
            );

            await press('write-without-response');
            expect(native.write).toHaveBeenLastCalledWith(
                DEVICE,
                TEST_SERVICE,
                TEST_CHARACTERISTICS.fast,
                MESSAGE_HEX,
                false,
            );

            await press('subscribe');
            expect(native.setNotify).toHaveBeenLastCalledWith(DEVICE, TEST_SERVICE, TEST_CHARACTERISTICS.notify, true);
            await press('unsubscribe');
            expect(native.setNotify).toHaveBeenLastCalledWith(DEVICE, TEST_SERVICE, TEST_CHARACTERISTICS.notify, false);

            await press('read-rssi');
            expect(native.readRssi).toHaveBeenCalledWith(DEVICE);
            expect(text(id('readRssi-box-result'))).toBe('-52');

            await press('disconnect');
            expect(native.disconnect).toHaveBeenCalledWith(DEVICE);
            expect(text(id('disconnect-box-result'))).toBe('true');
        });

        it('writes many times without response in one go', async () => {
            await mount();
            await selectDevice();
            await press('write-burst');

            expect(native.write).toHaveBeenCalledTimes(BURST_COUNT);
            expect(native.write).toHaveBeenLastCalledWith(
                DEVICE,
                TEST_SERVICE,
                TEST_CHARACTERISTICS.fast,
                MESSAGE_HEX,
                false,
            );
            expect(JSON.parse(text(id('writeBurst-box-result')))).toMatchObject({
                calls: BURST_COUNT,
                resolved: BURST_COUNT,
                rejected: 0,
            });
        });

        it('shows a value that is not a test value of the page as hex only, never as text', async () => {
            await mount();
            await selectDevice();
            await press('subscribe');
            // "A", a line break, a right-to-left override (U+202E), "B"
            await nativeEvent({
                type: 'valueChanged',
                deviceId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.notify,
                value: '410AE280AE42',
            });

            expect(JSON.parse(text(id('received-box-result')))).toEqual({
                event: 'valueChanged',
                characteristic: TEST_CHARACTERISTICS.notify,
                bytes: 6,
                value: '410AE280AE42',
                testValue: null,
            });
        });

        it('knows its own test values, and no other value', () => {
            expect(knownTestValue(MESSAGE_HEX)).toBe(TEST_MESSAGE);
            expect(knownTestValue(textToHex(`${TEST_MESSAGE} 9999`))).toBe(`${TEST_MESSAGE} 9999`);
            expect(knownTestValue(longValueHex())).toBe('the 512 bytes test value');

            expect(knownTestValue('')).toBeNull();
            expect(knownTestValue(textToHex(`${TEST_MESSAGE} `))).toBeNull();
            expect(knownTestValue(textToHex(`${TEST_MESSAGE} 12345`))).toBeNull();
            expect(knownTestValue(textToHex(`${TEST_MESSAGE} 1x`))).toBeNull();
            expect(knownTestValue(textToHex(`${TEST_MESSAGE}\u202e`))).toBeNull();
            expect(knownTestValue(textToHex('hello'))).toBeNull();
        });

        it('says that any device near can connect, and that a received value is not checked', async () => {
            await mount();
            expect(text(id('caution'))).toBe(TEXTS.caution);
            expect(TEXTS.caution).toMatch(/any device\s+near can connect/);
            expect(TEXTS.caution).toMatch(/Do not accept a pairing question/);
            expect(TEXTS.caution).toMatch(/Stop the advertisement/);
            expect(TEXTS.intro).not.toMatch(/only\.? ?The link .* carries/);
            expect(one(id('received-box')).props.title).toMatch(/any device near \(not checked\)/);
        });

        it('shows a notification of the other phone as received data', async () => {
            await mount();
            await selectDevice();
            await press('subscribe');
            await nativeEvent({
                type: 'valueChanged',
                deviceId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.notify,
                value: textToHex(`${TEST_MESSAGE} 1`),
            });

            expect(JSON.parse(text(id('received-box-result')))).toEqual({
                event: 'valueChanged',
                characteristic: TEST_CHARACTERISTICS.notify,
                bytes: 16,
                value: textToHex(`${TEST_MESSAGE} 1`),
                testValue: `${TEST_MESSAGE} 1`,
            });
        });
    });

    describe('the event log', () => {
        it('shows every event raw, with the facts of an error, and can be copied and cleared', async () => {
            await mount();
            expect(exists(id('log-empty'))).toBe(true);

            await selectDevice();
            await nativeEvent({
                type: 'connectionState',
                deviceId: DEVICE,
                state: 'disconnected',
                reason: 'remote',
                error: { code: 'NATIVE_ERROR', userInfo: { platform: 'android', stage: 'connection', gattStatus: 19 } },
            });

            const log: string = text(id('log'));
            expect(log).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z scanResult \{/);
            expect(log).toContain(`"deviceId": "${DEVICE}"`);
            expect(log).toContain('connectionState {');
            expect(log).toContain('"code": "DISCONNECTED"');
            expect(log).toContain('"gattStatus": 19');
            expect(one(id('log')).props.selectable).toBe(true);

            await press('copy-log');
            expect(Clipboard.setString).toHaveBeenCalledWith(log);
            // the clipboard call gives no answer: the box does not say "copied"
            expect(text(id('copyLog-box-result'))).toBe('2 log entries sent to the clipboard');

            await press('clear-log');
            expect(exists(id('log-empty'))).toBe(true);
        });

        it('shows the error of a clipboard that fails, and does not throw', async () => {
            await mount();
            await press('add-service');
            (Clipboard.setString as jest.Mock).mockImplementationOnce(() => {
                throw new TypeError('ClipboardModule is not in this build');
            });

            await press('copy-log');
            expect(Clipboard.setString).toHaveBeenCalledTimes(1);
            expect(text(id('copyLog-box-result'))).toMatch(/^Copy failed: /);
            expect(text(id('copyLog-box-result'))).toContain('ClipboardModule is not in this build');
        });

        it('cuts a long entry, with its full length noted', async () => {
            await mount();
            await press('add-service');
            await nativeEvent(writeRequest(undefined, longValueHex()));

            const log: string = text(id('log'));
            const note = log.match(/… \(the first (\d+) of (\d+) characters\)$/);
            expect(note).not.toBeNull();
            expect(Number(note![1])).toBe(MAX_LOG_ENTRY_CHARACTERS);
            expect(Number(note![2])).toBeGreaterThan(1024);
            expect(log.length).toBeLessThan(MAX_LOG_ENTRY_CHARACTERS + 60);
        });

        it('is limited in characters: the oldest entries go', async () => {
            await mount();
            await press('add-service');
            await act(async () => {
                for (let i = 0; i < 400; i++) emit(writeRequest(undefined, longValueHex()));
                emit({ type: 'requestTimedOut', requestId: 4242 });
            });
            await settle();

            const log: string = text(id('log'));
            expect(log.length).toBeLessThanOrEqual(MAX_LOG_CHARACTERS);
            expect(log.length).toBeGreaterThan(MAX_LOG_CHARACTERS - 2 * MAX_LOG_ENTRY_CHARACTERS);
            // the newest entry is the last one
            expect(log).toMatch(/requestTimedOut \{\n {2}"requestId": 4242\n\}$/);

            await press('copy-log');
            expect(Clipboard.setString).toHaveBeenCalledWith(log);
        });

        it('many events in one moment: every request is answered at once, the screen renders a few times', async () => {
            await mount();
            await press('add-service');
            const page = jest.spyOn(BluetoothTestView.prototype, 'render');
            const logRender = jest.spyOn(EventLog.prototype, 'render');
            const EVENTS = 500;

            await act(async () => {
                for (let i = 0; i < EVENTS; i++) {
                    emit(writeRequest(i, MESSAGE_HEX));
                    emit(scanResult(DEVICE, -40 - (i % 30)));
                    emit({
                        type: 'readRequest',
                        requestId: EVENTS + i,
                        centralId: DEVICE,
                        service: TEST_SERVICE,
                        characteristic: TEST_CHARACTERISTICS.echo,
                        offset: 0,
                    });
                }
                // the answers went out in the same moment: none waits for the timer of the screen
                expect(native.respond).toHaveBeenCalledTimes(2 * EVENTS);
            });
            // nothing rendered for 1500 events
            expect(page).not.toHaveBeenCalled();
            expect(logRender).not.toHaveBeenCalled();
            expect(jest.getTimerCount()).toBe(2);

            await settle();
            expect(page.mock.calls.length).toBeLessThanOrEqual(3);
            expect(logRender.mock.calls.length).toBeLessThanOrEqual(3);
            expect(jest.getTimerCount()).toBe(0);

            // and the last state shows
            expect(one(id('device-0-button')).props.label).toBe(`${TEST_NAME} · -59 dBm · ${DEVICE}`);
            expect(JSON.parse(text(id('received-box-result')))).toMatchObject({ value: MESSAGE_HEX });
            expect(text(id('respond-box-result'))).toBe('resolved (no value)');
            expect(one(id('respond-box')).props.title).toMatch(/^respond \(read\) · call \d+ · \d+ ms$/);
            page.mockRestore();
            logRender.mockRestore();
        });

        it('an event that only the log shows does not render the page again', async () => {
            await mount();
            await selectDevice();
            const page = jest.spyOn(BluetoothTestView.prototype, 'render');

            await nativeEvent({ type: 'requestTimedOut', requestId: 1 });
            await nativeEvent({ type: 'connectionState', deviceId: DEVICE, state: 'connected', reason: null });

            expect(text(id('log'))).toContain('connectionState {');
            expect(page).not.toHaveBeenCalled();
            page.mockRestore();
        });

        it('ends its timers when the user leaves the page', async () => {
            await mount();
            await press('add-service');
            await press('start-scan');
            const setState = jest.spyOn(tree.root.findByType(BluetoothTestView).instance, 'setState');
            const logState = jest.spyOn(tree.root.findByType(EventLog).instance, 'setState');

            await act(async () => {
                emit(scanResult(DEVICE));
                emit(writeRequest(1, MESSAGE_HEX));
            });
            expect(jest.getTimerCount()).toBe(2);

            await act(async () => {
                tree.unmount();
            });
            expect(jest.getTimerCount()).toBe(0);
            await settle();
            expect(jest.getTimerCount()).toBe(0);
            expect(setState).not.toHaveBeenCalled();
            expect(logState).not.toHaveBeenCalled();
        });

        it('forgets its devices when the module stopped everything', async () => {
            await mount();
            await selectDevice();
            expect(text(id('selected-device'))).toBe(DEVICE);

            await nativeEvent({ type: 'stopped', reason: 'background' });
            expect(exists(id('devices-empty'))).toBe(true);
            expect(text(id('selected-device'))).toBe('No device selected');
            expect(text(id('log'))).toContain('"reason": "background"');
        });
    });

    describe('the end', () => {
        it('"Stop all" calls stopAll', async () => {
            await mount();
            await press('stop-all');
            expect(native.stopAll).toHaveBeenCalledTimes(1);
            expect(text(id('stopAll-box-result'))).toBe('resolved (no value)');
        });

        it('ends everything when the user leaves the page: stopAll, and no listener is left', async () => {
            await mount();
            await press('add-service');
            await press('start-advertising');
            await selectDevice();
            await press('connect');
            expect(DeviceEventEmitter.listenerCount(NATIVE_EVENT)).toBe(1);
            expect(native.stopAll).not.toHaveBeenCalled();

            await act(async () => {
                tree.unmount();
            });
            await settle();

            expect(native.stopAll).toHaveBeenCalledTimes(1);
            expect(DeviceEventEmitter.listenerCount(NATIVE_EVENT)).toBe(0);
        });

        it('listens to every event of the module, and removes each listener when the user leaves', async () => {
            // every event that the JS layer can give: the names in its source
            const layer = path.join(__dirname, '../../../../../../../common/libs/bluetoothLe.ts');
            const source = fs.readFileSync(layer, 'utf8');
            const emitted = Array.from(source.matchAll(/emit\('([A-Za-z]+)'/g), (match) => match[1]);
            expect(emitted.length).toBeGreaterThan(10);
            expect([...EVENT_NAMES].sort()).toEqual(Array.from(new Set(emitted)).sort());

            const removers: jest.Mock[] = [];
            const addListener = BluetoothLe.addListener.bind(BluetoothLe);
            const spy = jest.spyOn(BluetoothLe, 'addListener').mockImplementation((name: any, handler: any) => {
                const remove = jest.fn(addListener(name, handler));
                removers.push(remove);
                return remove;
            });

            await mount();
            expect(spy.mock.calls.map(([name]) => name)).toEqual(EVENT_NAMES);
            removers.forEach((remove) => expect(remove).not.toHaveBeenCalled());

            await act(async () => {
                tree.unmount();
            });
            expect(removers).toHaveLength(EVENT_NAMES.length);
            removers.forEach((remove) => expect(remove).toHaveBeenCalledTimes(1));
            spy.mockRestore();
        });

        it('an event or an answer that comes after the page went changes nothing', async () => {
            await mount();
            await press('add-service');
            let answerConnect: (value: any) => void = () => {};
            native.connect.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answerConnect = resolve;
                    }),
            );
            await selectDevice();
            await act(async () => {
                one(id('connect-button')).props.onPress();
            });

            // stopAll has no answer yet: the native listener of the JS layer is still there
            let answerStop: (value: any) => void = () => {};
            native.stopAll.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        answerStop = resolve;
                    }),
            );
            const setState = jest.spyOn(tree.root.findByType(BluetoothTestView).instance, 'setState');
            await act(async () => {
                tree.unmount();
            });

            DeviceEventEmitter.emit(NATIVE_EVENT, {
                type: 'readRequest',
                requestId: 9,
                centralId: DEVICE,
                service: TEST_SERVICE,
                characteristic: TEST_CHARACTERISTICS.echo,
                offset: 0,
            });
            answerConnect({ mtu: 23 });
            answerStop({});
            await settle();

            expect(native.respond).not.toHaveBeenCalled();
            // no state change of a page that went
            expect(setState).not.toHaveBeenCalled();
        });

        it('leaves quietly when stopAll fails', async () => {
            await mount();
            native.stopAll.mockRejectedValueOnce(rejection('FAILED'));
            await act(async () => {
                tree.unmount();
            });
            await settle();
            expect(native.stopAll).toHaveBeenCalledTimes(1);
        });
    });
});
