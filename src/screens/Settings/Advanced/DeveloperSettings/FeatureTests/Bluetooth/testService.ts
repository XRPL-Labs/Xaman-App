/**
 * Feature test: Bluetooth LE (issue 745). The test service of the page, its test values and its texts.
 *
 * The page uses this service only: it scans for it, advertises it, and reads and writes its characteristics.
 * Nothing here is data of the user: the name and the message are fixed.
 *
 * Nothing runs at import (see README.md of the Feature tests folder): constants and functions only.
 */
import { Buffer } from 'buffer';

import type { BluetoothLeEventName, BluetoothLeLocalService } from '@common/libs/bluetoothLe';

/* The test service ==================================================================== */
export const TEST_SERVICE = 'CFD4401D-B803-4D02-AD90-9B83B67F03BA';

export const TEST_CHARACTERISTICS = {
    // read: a fixed value, the native side answers
    fixed: 'CFD4401E-B803-4D02-AD90-9B83B67F03BA',
    // read + write with response: the page answers; a read gives the last value that was written
    echo: 'CFD4401F-B803-4D02-AD90-9B83B67F03BA',
    // write without response
    fast: 'CFD44020-B803-4D02-AD90-9B83B67F03BA',
    // notifications
    notify: 'CFD44021-B803-4D02-AD90-9B83B67F03BA',
};

// The advertised name. 9 to 13 bytes: an iPhone keeps an older, longer name when the new one is 8 bytes or less,
// and an Android phone can not send more than 13 (docs/bluetooth-le.md).
export const TEST_NAME = 'XamanBleTest';

// The test message. 14 bytes: it fits in one packet of the smallest connection (MTU 23: 20 bytes).
export const TEST_MESSAGE = 'Xaman BLE test';

// the longest value of one characteristic
export const LONG_VALUE_BYTES = 512;

export const SCAN_TIMEOUT_MS = 30000;
// `holdNewConnectionsMs` of startAdvertising (Android), when its switch is on: the longest time
export const HOLD_NEW_CONNECTIONS_MS = 10000;
// more than the limit of the module for one connection in one second (200)
export const BURST_COUNT = 300;
// The event log, in characters: one entry (a longer one is cut, with its full length noted), and the whole log
// (the oldest entries go).
export const MAX_LOG_ENTRY_CHARACTERS = 600;
export const MAX_LOG_CHARACTERS = 30000;
// What the events change on the screen (the log, the device list, the received value, the answer box) shows
// on a timer of this time: the cost of the screen does not grow with the rate of the events.
export const FLUSH_MS = 250;

export const EVENT_NAMES: BluetoothLeEventName[] = [
    'stateChanged',
    'scanResult',
    'scanFull',
    'scanStopped',
    'connectionState',
    'servicesChanged',
    'valueChanged',
    'valuesDropped',
    'advertisingStopped',
    'centralConnection',
    'readRequest',
    'writeRequest',
    'requestTimedOut',
    'subscriptionChanged',
    'stopped',
];

/* Values ==================================================================== */
export const textToHex = (text: string): string => Buffer.from(text, 'utf8').toString('hex').toUpperCase();

export const testMessageHex = (): string => textToHex(TEST_MESSAGE);

// 512 bytes: 00 01 02 ... FF 00 01 ...
export const longValueHex = (): string => {
    let hex = '';
    for (let i = 0; i < LONG_VALUE_BYTES; i++) {
        hex += (i % 256).toString(16).padStart(2, '0');
    }
    return hex.toUpperCase();
};

// a notification of the page: the message and a counter, so that the order shows on the other phone
export const notificationHex = (counter: number): string => textToHex(`${TEST_MESSAGE} ${counter}`);

/**
 * The name of a value when it is one of the test values of the page, else null.
 * A value comes from a device near that the page did not check: only a value that the page knows shows as
 * text, every other value shows as hex only.
 */
export const knownTestValue = (hex: string): string | null => {
    const message = testMessageHex();
    if (hex === message) return TEST_MESSAGE;
    // a notification: the message, a space and a counter of 1 to 4 digits
    const counter = hex.startsWith(`${message}20`) ? hex.slice(message.length + 2) : '';
    if (/^(?:3[0-9]){1,4}$/.test(counter)) {
        return `${TEST_MESSAGE} ${counter.replace(/3([0-9])/g, '$1')}`;
    }
    if (hex === longValueHex()) return `the ${LONG_VALUE_BYTES} bytes test value`;
    return null;
};

export const testService = (): BluetoothLeLocalService => ({
    uuid: TEST_SERVICE,
    characteristics: [
        { uuid: TEST_CHARACTERISTICS.fixed, properties: ['read'], value: testMessageHex() },
        { uuid: TEST_CHARACTERISTICS.echo, properties: ['read', 'write'] },
        { uuid: TEST_CHARACTERISTICS.fast, properties: ['writeWithoutResponse'] },
        { uuid: TEST_CHARACTERISTICS.notify, properties: ['notify'] },
    ],
});

/* Texts (English only) ==================================================================== */
export const TEXTS = {
    intro:
        'Two phones, both on this page. Phone A (peripheral): add the test service, then start advertising. ' +
        'Phone B (central): start a scan, select the device, connect. The page uses its own test service and ' +
        'sends its fixed test values only.',
    caution:
        'The link is not encrypted and the other device is not checked. While this page advertises, any device ' +
        'near can connect, write up to 512 bytes and read them back. Do not accept a pairing question here. ' +
        'Stop the advertisement when the test is done.',
    receivedTitle: 'The last value, from any device near (not checked)',
    moduleAbsent: 'module not in this build (BluetoothLeModule)',
    modulePresent: 'BluetoothLeModule is in this build',
    resolvedNoValue: 'resolved (no value)',
    rejectedNoValue: 'rejected (no value)',
    running: 'running',
    noDevices: 'No device found yet',
    noDevice: 'No device selected',
    noName: '(no name)',
    logEmpty: 'No event yet',
    oneGoNote: 'The results show in the boxes of stopScan, connect, discover and read.',
    holdSwitch: `Hold new connections for ${HOLD_NEW_CONNECTIONS_MS / 1000} s (Android only)`,
    answerSwitch: 'Answer read and write requests',
    sections: {
        state: 'State and permission',
        peripheral: 'Phone A: peripheral',
        central: 'Phone B: central',
        received: 'Received data',
        all: 'All',
        log: 'Event log',
    },
};
