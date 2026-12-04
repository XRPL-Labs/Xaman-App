/**
 * Bluetooth LE
 * Bluetooth Low Energy for JS through the native BluetoothLeModule (docs/bluetooth-le.md):
 * state and permission, the central role (scan, connect, discover, read, write, notifications, MTU) and the
 * peripheral role (advertise, a GATT server, answers to reads and writes, notifications).
 *
 * Binary values are hex strings. Input: upper or lower case, no separators (a Uint8Array or a number array is
 * accepted too). Output: upper case. UUIDs: 16 bit, 32 bit or 128 bit in, 128 bit upper case out.
 *
 * The native side reports facts (iOS: error domain and code; Android: the GATT status, the scan or advertise
 * failure number, the exception class). The stable error values are made HERE, from those facts, so that the
 * mapping can change with an OTA update.
 *
 * Nothing here runs at start-up. The native module is looked up at the first call, not at import.
 * The OS permission question comes from requestPermission() only.
 *
 * NOT SUPPORTED. On a device without Bluetooth LE for the app (Android 11 and lower, no radio, a simulator, an
 * app binary without the module) isSupported() resolves false, getState() gives `supported: false` with
 * `unsupportedReason`, and every call that starts or uses something rejects with NOT_SUPPORTED
 * (`error.native.reason` has the same reason) and starts nothing. A feature asks isSupported() first and does not
 * show itself when it is false.
 *
 * CLEAN-UP NEVER NEEDS A CATCH FOR "NOTHING TO STOP". stopScan(), stopAdvertising(), removeAllServices(),
 * disconnect() and stopAll() resolve when nothing is going, also on a device without support and without the
 * permission (nothing can be going then, and they touch nothing).
 *
 * SECURITY. Read this before you send a byte.
 * - The link of this module is NOT authenticated and NOT encrypted by the module. There is no pairing and no
 *   bonding API, and the services of this module never ask for an encrypted link.
 * - Every device near can connect to a service that this module advertises, and can read and write what JS
 *   answers. A scan result is not proof of who the other device is: any device can advertise the same UUID
 *   and name.
 * - So: never send a secret (a seed, a private key, a passcode, a token) over this link. JS must authenticate
 *   the other side and protect what it exchanges at its own level (for example signed data that the user can
 *   compare on both screens).
 * - The advertised name and data are public to every device near. Do not put an account address, a user
 *   name or a device name of the user in them by default.
 * - The module never gives a list of all devices near: a scan needs 1 to 8 service UUIDs and gives only
 *   devices that advertise one of them.
 */
import { NativeEventEmitter, NativeModules } from 'react-native';
import { Buffer } from 'buffer';

/* Const ==================================================================== */
const NATIVE_EVENT = 'BluetoothLeEvent';

const HEX = /^(?:[0-9a-fA-F]{2})*$/;
const UUID_16 = /^[0-9a-fA-F]{4}$/;
const UUID_32 = /^[0-9a-fA-F]{8}$/;
const UUID_128 = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const BASE_UUID_TAIL = '-0000-1000-8000-00805F9B34FB';

// the longest value of one characteristic (Bluetooth Core, ATT: 512 bytes)
const MAX_VALUE_BYTES = 512;
// An advertisement is small. 13 bytes is what an Android phone can send next to a 128 bit service UUID (measured,
// docs/bluetooth-le.md); the limit is the same on iOS so that one name works on both.
const MAX_LOCAL_NAME_BYTES = 13;
const MAX_HOLD_NEW_CONNECTIONS_MS = 10000;
const MAX_SCAN_UUIDS = 8;
const MAX_CHARACTERISTICS = 16;
const MAX_DEVICE_ID_LENGTH = 64;

const IOS_CB_DOMAIN = 'CBErrorDomain';
const IOS_ATT_DOMAIN = 'CBATTErrorDomain';

const PROPERTIES = ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'];

// The answer to a read or write request of a central: name to ATT error code (0 = success)
const RESPONSE_STATUS: { [name: string]: number } = {
    success: 0x00,
    readNotPermitted: 0x02,
    writeNotPermitted: 0x03,
    requestNotSupported: 0x06,
    invalidOffset: 0x07,
    invalidLength: 0x0d,
    unlikelyError: 0x0e,
};

/* Types ==================================================================== */
export enum BluetoothLeErrors {
    // this device, this OS version or this app binary has no Bluetooth LE for the app
    NOT_SUPPORTED = 'NOT_SUPPORTED',
    // Bluetooth is switched off
    POWERED_OFF = 'POWERED_OFF',
    // the user was not asked yet: call requestPermission() first
    PERMISSION_REQUIRED = 'PERMISSION_REQUIRED',
    // the user (or a device policy) said no
    PERMISSION_DENIED = 'PERMISSION_DENIED',
    // the options are not valid; nothing was started
    INVALID_OPTIONS = 'INVALID_OPTIONS',
    // a value is not hex, or a UUID is not a UUID; nothing was sent
    INVALID_VALUE = 'INVALID_VALUE',
    // the value is longer than the limit (512 bytes; a notification: the limit of the connection)
    VALUE_TOO_LONG = 'VALUE_TOO_LONG',
    // the same thing is going already (a scan, an advertisement, a connect to this device, the OS scan limit)
    BUSY = 'BUSY',
    // the device, service, characteristic or request is not known
    NOT_FOUND = 'NOT_FOUND',
    // there is no connection to this device
    NOT_CONNECTED = 'NOT_CONNECTED',
    // the connection could not be made
    CONNECT_FAILED = 'CONNECT_FAILED',
    // the connection ended during the call (the peer went away, or disconnect())
    DISCONNECTED = 'DISCONNECTED',
    // no answer in time
    TIMEOUT = 'TIMEOUT',
    // the peer refused the request (ATT: not permitted, not supported, authentication needed)
    NOT_PERMITTED = 'NOT_PERMITTED',
    // no central listens to this characteristic
    NOT_SUBSCRIBED = 'NOT_SUBSCRIBED',
    // this phone cannot advertise
    ADVERTISE_NOT_SUPPORTED = 'ADVERTISE_NOT_SUPPORTED',
    // the advertisement did not start
    ADVERTISE_FAILED = 'ADVERTISE_FAILED',
    // the module stopped everything (app to the background, reload, stopAll)
    STOPPED = 'STOPPED',
    // anything else; `native` has the facts
    FAILED = 'FAILED',
}

export type HexString = string;
export type BluetoothLeBytes = HexString | Uint8Array | number[];
// why a device has no Bluetooth LE for the app:
//   noModule    this app binary has no native module (an older binary with newer JS)
//   simulator   an iOS simulator (no radio)
//   osVersion   Android 11 and lower (a scan needs a location permission there; the app does not ask for one)
//   noHardware  the device has no Bluetooth LE radio
export type BluetoothLeUnsupportedReason = 'noModule' | 'simulator' | 'osVersion' | 'noHardware';
export type BluetoothLePermission = 'granted' | 'denied' | 'notDetermined' | 'restricted' | 'notSupported';
export type BluetoothLeAdapterState =
    | 'poweredOn'
    | 'poweredOff'
    | 'resetting'
    | 'unauthorized'
    | 'unsupported'
    | 'unknown';
export type BluetoothLeProperty = 'read' | 'write' | 'writeWithoutResponse' | 'notify' | 'indicate';
export type BluetoothLeResponseStatus =
    | 'success'
    | 'readNotPermitted'
    | 'writeNotPermitted'
    | 'requestNotSupported'
    | 'invalidOffset'
    | 'invalidLength'
    | 'unlikelyError';
export type BluetoothLeStopReason = 'stopAll' | 'background' | 'poweredOff' | 'unauthorized' | 'unsupported' | 'reload';

// What the native side knows about a failure. No names, no values and no device identifiers.
export interface BluetoothLeNativeFacts {
    platform?: 'ios' | 'android';
    // where it went wrong: scan, connect, discover, read, write, subscribe, mtu, rssi, advertise, addService, ...
    stage?: string;
    // NOT_SUPPORTED: a BluetoothLeUnsupportedReason. STOPPED: what stopped the call (reload, background, ...)
    reason?: string;
    // iOS
    domain?: string;
    code?: number;
    // Android
    gattStatus?: number;
    scanFailure?: number;
    advertiseFailure?: number;
    exception?: string;
    [key: string]: any;
}

export class BluetoothLeError extends Error {
    code: BluetoothLeErrors;
    // the value the native module gave (NATIVE_ERROR when the value was made from `native`)
    nativeCode?: string;
    native?: BluetoothLeNativeFacts;

    constructor(code: BluetoothLeErrors, message?: string, native?: BluetoothLeNativeFacts, nativeCode?: string) {
        super(message || code);
        this.name = 'BluetoothLeError';
        this.code = code;
        this.native = native;
        this.nativeCode = nativeCode;
    }
}

export interface BluetoothLeState {
    supported: boolean;
    // why not (a BluetoothLeUnsupportedReason); null when supported
    unsupportedReason: string | null;
    permission: BluetoothLePermission;
    // null: not known. iOS tells the app nothing about the radio before the user gave the permission.
    poweredOn: boolean | null;
    adapterState: BluetoothLeAdapterState;
    // null: not known (iOS: known when advertising starts; Android: known while Bluetooth is on)
    canAdvertise: boolean | null;
    scanning: boolean;
    advertising: boolean;
    // device ids of the connections this module made (central role)
    connections: string[];
    // UUIDs of the services this module added (peripheral role)
    services: string[];
    // For diagnosis: exceptions that the native module caught inside itself since it was made (Android; iOS: 0).
    // Not 0 = a fault in the module. The call that it was in got FAILED.
    internalErrors: number;
}

export interface BluetoothLePermissionResult {
    status: BluetoothLePermission;
    // true: the OS does not ask again, only the settings of the phone can change it. iOS: the status is denied or
    // restricted. Android: the second "no", or an answer that came without a question.
    blocked: boolean;
}

export interface BluetoothLeScanOptions {
    // one or more: the scan finds only devices that advertise one of these services
    serviceUuids: string[];
    // true: every advertisement of a device is an event (signal strength over time). Default false.
    allowDuplicates?: boolean;
    // the scan stops after this time. 1000 to 300000, default 30000.
    timeoutMs?: number;
}

export interface BluetoothLeScanResult {
    scanId: number;
    // an opaque value of this phone for the device (iOS: a UUID, Android: an address); it is not the same on
    // another phone and it can change
    deviceId: string;
    // the name in the advertisement
    localName: string | null;
    // localName, or the name that an Android phone advertises as service data (see startAdvertising)
    name: string | null;
    serviceUuids: string[];
    // service UUID to value
    serviceData: { [uuid: string]: HexString };
    manufacturerData: HexString | null;
    // signal strength, dBm
    rssi: number;
    txPower: number | null;
    connectable: boolean | null;
}

export interface BluetoothLeCharacteristicInfo {
    uuid: string;
    properties: BluetoothLeProperty[];
}

export interface BluetoothLeServiceInfo {
    uuid: string;
    characteristics: BluetoothLeCharacteristicInfo[];
}

export interface BluetoothLeCharacteristicRef {
    deviceId: string;
    service: string;
    characteristic: string;
}

export interface BluetoothLeLocalCharacteristic {
    uuid: string;
    properties: BluetoothLeProperty[];
    // a fixed value: the native side answers reads itself, JS gets no readRequest for it
    value?: BluetoothLeBytes;
}

export interface BluetoothLeLocalService {
    uuid: string;
    characteristics: BluetoothLeLocalCharacteristic[];
}

export interface BluetoothLeAdvertiseOptions {
    serviceUuid: string;
    // iOS: the local name of the advertisement. Android has no API for a name of the app's choice: the name
    // goes out as service data of serviceUuid (scan response). `name` of a scan result reads both.
    // PUBLIC: every device near can read it. No account address and no name of the user by default.
    localName?: string;
    // Android only (iOS does not need it and ignores it). 0 or not given: off.
    // Android 14 ends a link 1 second after it was made when the central made no request yet. With this option
    // the module holds every new link for this time (ms, 10 000 at most), so that the first request of a
    // central can come later than that second. A link that made a request stays as always; a link that made
    // none is let go after this time.
    // THE COST: before the first request the module cannot tell a central of this app from another Bluetooth
    // LE link of the phone (a watch, a stranger near). Each of them is held for this time. Use it only while
    // the user is in the screen of the exchange, and stop the advertisement when the screen goes.
    holdNewConnectionsMs?: number;
}

export interface BluetoothLeEvents {
    stateChanged: { adapterState: BluetoothLeAdapterState; poweredOn: boolean | null };
    scanResult: BluetoothLeScanResult;
    // failed: the OS could not scan (Android tells it after startScan answered); `error` has the facts
    scanStopped: {
        scanId: number;
        reason: 'stopped' | 'timeout' | 'failed' | BluetoothLeStopReason;
        error: BluetoothLeError | null;
    };
    connectionState: {
        deviceId: string;
        state: 'connected' | 'disconnected';
        // disconnected: why. local = disconnect() of this side. timeout = an operation got no answer of the OS in
        // its time (10 seconds; 30 for a read and for a write of more than one packet): the module ended the
        // connection (an answer that comes late cannot be told from the answer to the next call)
        reason: 'local' | 'remote' | 'timeout' | BluetoothLeStopReason | null;
        error: BluetoothLeError | null;
    };
    // The scan has events for its limit of devices (256): a device that starts to advertise now gives NO event in
    // this scan. It comes one time for a scan. Stop the scan and start a new one to find such a device. (A place
    // with that many devices of the service is not normal: it can be one sender that changes its address.)
    scanFull: { scanId: number; maxDevices: number };
    // The peer changed its services (or the app of the peer ended and its services went away, while the radio
    // link stays). What discover() gave is of no use: discover again, or disconnect.
    servicesChanged: { deviceId: string };
    // a notification or indication of a characteristic that subscribe() was called for
    valueChanged: BluetoothLeCharacteristicRef & { value: HexString };
    // More than 200 notifications of this connection came in one second: `count` of them did NOT go to JS. It
    // comes one time for each second in which that was so. What JS has can be old (the last value of a burst) or
    // have a hole (a value in several notifications): read the value again, or ask the peer again.
    valuesDropped: { deviceId: string; count: number };
    advertisingStopped: { reason: 'stopped' | BluetoothLeStopReason };
    // Android only. connected: a device made its FIRST request to a characteristic of this module (a read, a
    // write, a subscription); not: a device made a radio link. Not connected: that device left, or the services
    // were removed. iOS does not tell the app about centrals.
    centralConnection: { centralId: string; connected: boolean };
    // answer with respond(requestId, { value }). The value is the WHOLE value: the native side cuts it for
    // the offset of the request and keeps it for the next parts of a long read.
    readRequest: { requestId: number; centralId: string; service: string; characteristic: string; offset: number };
    // requestId null: a write without response, no answer is needed. A long write comes as one request.
    writeRequest: {
        requestId: number | null;
        centralId: string;
        service: string;
        characteristic: string;
        value: HexString;
        responseNeeded: boolean;
    };
    // JS did not answer in time: the native side answered the central with an error
    requestTimedOut: { requestId: number };
    subscriptionChanged: {
        centralId: string;
        service: string;
        characteristic: string;
        subscribed: boolean;
        // the longest value notify() can send to this central
        maxUpdateLength: number;
    };
    // everything of this module ended: scan, advertisement, services, connections
    stopped: { reason: BluetoothLeStopReason };
}

export type BluetoothLeEventName = keyof BluetoothLeEvents;

/* State ==================================================================== */
type Handler = (payload: any) => void;

const listeners: { [name: string]: Set<Handler> } = {};
let nativeSubscription: { remove: () => void } | undefined;
// the number of calls that can start something (activeModule): stopAll() looks at it, see there
let starts = 0;
// start calls that have no answer yet, and: one of them worked since the listener came (startCall)
let startsOpen = 0;
let somethingStarted = false;

/* Helpers ==================================================================== */
const getNativeModule = (): any => {
    return NativeModules.BluetoothLeModule;
};

const requireNativeModule = (): any => {
    const module = getNativeModule();
    if (!module) {
        throw new BluetoothLeError(BluetoothLeErrors.NOT_SUPPORTED, 'This app binary has no Bluetooth LE module', {
            reason: 'noModule',
        });
    }
    return module;
};

const invalid = (text: string) => new BluetoothLeError(BluetoothLeErrors.INVALID_OPTIONS, text);

/**
 * Hex (upper case) of a hex string, a Uint8Array or a number array. Returns undefined when the value is not valid.
 */
const toHex = (value: any): HexString | undefined => {
    if (typeof value === 'string') {
        return HEX.test(value) ? value.toUpperCase() : undefined;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value).toString('hex').toUpperCase();
    }
    if (Array.isArray(value)) {
        if (!value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
            return undefined;
        }
        return Buffer.from(value).toString('hex').toUpperCase();
    }
    return undefined;
};

/**
 * The 128 bit form (upper case) of a 16 bit, 32 bit or 128 bit UUID. Returns undefined when it is not a UUID.
 * The native modules use the same rule.
 */
const normalizeUuid = (value: any): string | undefined => {
    if (typeof value !== 'string') {
        return undefined;
    }
    if (UUID_16.test(value)) {
        return `0000${value.toUpperCase()}${BASE_UUID_TAIL}`;
    }
    if (UUID_32.test(value)) {
        return `${value.toUpperCase()}${BASE_UUID_TAIL}`;
    }
    if (UUID_128.test(value)) {
        return value.toUpperCase();
    }
    return undefined;
};

const checkedUuid = (value: any, what: string): string => {
    const uuid = normalizeUuid(value);
    if (uuid === undefined) {
        throw new BluetoothLeError(BluetoothLeErrors.INVALID_VALUE, `${what} is not a UUID`);
    }
    return uuid;
};

const checkedValue = (value: any, what = 'The value'): HexString => {
    const hex = toHex(value);
    if (hex === undefined) {
        throw new BluetoothLeError(BluetoothLeErrors.INVALID_VALUE, `${what} is not hex`);
    }
    if (hex.length / 2 > MAX_VALUE_BYTES) {
        throw new BluetoothLeError(BluetoothLeErrors.VALUE_TOO_LONG, `${what} is longer than ${MAX_VALUE_BYTES} bytes`);
    }
    return hex;
};

const checkedDeviceId = (value: any): string => {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_DEVICE_ID_LENGTH) {
        throw new BluetoothLeError(BluetoothLeErrors.INVALID_VALUE, 'deviceId is not a device id');
    }
    return value;
};

const checkedObject = (options: any): any => {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
        throw invalid('The options are not an object');
    }
    return options;
};

const checkedNumber = (value: any, name: string, min: number, max: number): number => {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw invalid(`${name} is a whole number from ${min} to ${max}`);
    }
    return value;
};

const checkedRef = (ref: BluetoothLeCharacteristicRef): BluetoothLeCharacteristicRef => {
    checkedObject(ref);
    return {
        deviceId: checkedDeviceId(ref.deviceId),
        service: checkedUuid(ref.service, 'service'),
        characteristic: checkedUuid(ref.characteristic, 'characteristic'),
    };
};

const checkedProperties = (properties: any): BluetoothLeProperty[] => {
    if (
        !Array.isArray(properties) ||
        properties.length === 0 ||
        !properties.every((property) => PROPERTIES.includes(property))
    ) {
        throw invalid(`properties is a list with one or more of ${PROPERTIES.join(', ')}`);
    }
    return Array.from(new Set(properties));
};

const checkedService = (service: BluetoothLeLocalService): any => {
    checkedObject(service);
    const uuid = checkedUuid(service.uuid, 'uuid');
    if (
        !Array.isArray(service.characteristics) ||
        service.characteristics.length === 0 ||
        service.characteristics.length > MAX_CHARACTERISTICS
    ) {
        throw invalid(`characteristics is a list of 1 to ${MAX_CHARACTERISTICS}`);
    }
    const seen = new Set<string>();
    const characteristics = service.characteristics.map((characteristic) => {
        checkedObject(characteristic);
        const characteristicUuid = checkedUuid(characteristic.uuid, 'characteristic uuid');
        if (seen.has(characteristicUuid)) {
            throw invalid('A characteristic UUID is in the service two times');
        }
        seen.add(characteristicUuid);
        const properties = checkedProperties(characteristic.properties);
        const out: any = { uuid: characteristicUuid, properties };
        if (characteristic.value !== undefined && characteristic.value !== null) {
            if (!properties.includes('read')) {
                throw invalid('A characteristic with a fixed value has the read property');
            }
            out.value = checkedValue(characteristic.value, 'The fixed value');
        }
        return out;
    });
    return { uuid, characteristics };
};

const describeFacts = (facts?: BluetoothLeNativeFacts): string | undefined => {
    if (!facts) {
        return undefined;
    }
    const stage = facts.stage ? `${facts.stage}: ` : '';
    if (facts.domain !== undefined) {
        return `${stage}${facts.domain} ${facts.code}`;
    }
    if (facts.gattStatus !== undefined) {
        return `${stage}GATT status ${facts.gattStatus}`;
    }
    if (facts.scanFailure !== undefined) {
        return `${stage}scan failure ${facts.scanFailure}`;
    }
    if (facts.advertiseFailure !== undefined) {
        return `${stage}advertise failure ${facts.advertiseFailure}`;
    }
    if (facts.exception !== undefined) {
        return `${stage}${facts.exception}`;
    }
    return undefined;
};

/**
 * The stable value for an ATT error code (the same numbers on iOS, CBATTErrorDomain, and in an Android GATT
 * status below 0x80).
 */
const valueForAtt = (code: number): BluetoothLeErrors => {
    switch (code) {
        case 0x02: // read not permitted
        case 0x03: // write not permitted
        case 0x05: // insufficient authentication
        case 0x06: // request not supported
        case 0x08: // insufficient authorization
        case 0x0c: // insufficient encryption key size
        case 0x0f: // insufficient encryption
            return BluetoothLeErrors.NOT_PERMITTED;
        case 0x01: // invalid handle
        case 0x0a: // attribute not found
            return BluetoothLeErrors.NOT_FOUND;
        case 0x0d: // invalid attribute value length
            return BluetoothLeErrors.VALUE_TOO_LONG;
        default:
            return BluetoothLeErrors.FAILED;
    }
};

/**
 * The stable value for native facts. This table is JS on purpose: it can change with an OTA update.
 */
const valueForFacts = (facts: BluetoothLeNativeFacts): BluetoothLeErrors => {
    if (facts.domain === IOS_ATT_DOMAIN && typeof facts.code === 'number') {
        return valueForAtt(facts.code);
    }
    if (facts.domain === IOS_CB_DOMAIN) {
        switch (facts.code) {
            case 3: // not connected
                return BluetoothLeErrors.NOT_CONNECTED;
            case 6: // connection timeout
            case 7: // peripheral disconnected
                return facts.stage === 'connect' ? BluetoothLeErrors.CONNECT_FAILED : BluetoothLeErrors.DISCONNECTED;
            case 10: // connection failed
            case 11: // connection limit reached
            case 12: // unknown device
            case 14: // peer removed pairing information
            case 15: // encryption timed out
                return BluetoothLeErrors.CONNECT_FAILED;
            case 9: // already advertising
                return BluetoothLeErrors.BUSY;
            case 13: // operation not supported
                return facts.stage === 'advertise'
                    ? BluetoothLeErrors.ADVERTISE_NOT_SUPPORTED
                    : BluetoothLeErrors.NOT_PERMITTED;
            default:
                return facts.stage === 'advertise' ? BluetoothLeErrors.ADVERTISE_FAILED : BluetoothLeErrors.FAILED;
        }
    }

    if (typeof facts.scanFailure === 'number') {
        switch (facts.scanFailure) {
            case 1: // already started
            case 6: // scanning too frequently (Android: 5 scan starts in 30 seconds)
                return BluetoothLeErrors.BUSY;
            case 4: // feature unsupported
                return BluetoothLeErrors.NOT_SUPPORTED;
            default:
                return BluetoothLeErrors.FAILED;
        }
    }

    if (typeof facts.advertiseFailure === 'number') {
        switch (facts.advertiseFailure) {
            case 3: // already started
                return BluetoothLeErrors.BUSY;
            case 5: // feature unsupported
                return BluetoothLeErrors.ADVERTISE_NOT_SUPPORTED;
            default: // 1 data too large, 2 too many advertisers, 4 internal error
                return BluetoothLeErrors.ADVERTISE_FAILED;
        }
    }

    if (typeof facts.gattStatus === 'number') {
        // a status of the connection itself (Android gives the HCI reason there)
        if (facts.stage === 'connect') {
            return BluetoothLeErrors.CONNECT_FAILED;
        }
        if (facts.stage === 'connection') {
            return BluetoothLeErrors.DISCONNECTED;
        }
        if (facts.gattStatus > 0 && facts.gattStatus < 0x80) {
            return valueForAtt(facts.gattStatus);
        }
        return BluetoothLeErrors.FAILED;
    }

    if (facts.exception === 'java.lang.SecurityException') {
        // the permission went away between the check and the call
        return BluetoothLeErrors.PERMISSION_DENIED;
    }
    return BluetoothLeErrors.FAILED;
};

/**
 * A BluetoothLeError from what the native module gave: a promise rejection ({code, message, userInfo}) or the
 * `error` object of an event.
 */
const toError = (error: any): BluetoothLeError => {
    if (error instanceof BluetoothLeError) {
        return error;
    }

    const nativeCode: string | undefined = typeof error?.code === 'string' ? error.code : undefined;
    const facts: BluetoothLeNativeFacts | undefined =
        error?.userInfo && typeof error.userInfo === 'object' ? error.userInfo : undefined;

    let code: BluetoothLeErrors;
    if (nativeCode === 'NATIVE_ERROR') {
        code = facts ? valueForFacts(facts) : BluetoothLeErrors.FAILED;
    } else {
        code =
            nativeCode && Object.prototype.hasOwnProperty.call(BluetoothLeErrors, nativeCode)
                ? (nativeCode as BluetoothLeErrors)
                : BluetoothLeErrors.FAILED;
    }

    const message = describeFacts(facts) || (typeof error?.message === 'string' ? error.message : undefined);
    return new BluetoothLeError(code, message, facts, nativeCode);
};

const emit = <K extends BluetoothLeEventName>(name: K, payload: BluetoothLeEvents[K]) => {
    const handlers = listeners[name];
    if (!handlers) {
        return;
    }
    Array.from(handlers).forEach((handler) => {
        try {
            handler(payload);
        } catch {
            // a listener must not break the module
        }
    });
};

const unsubscribeNative = () => {
    if (nativeSubscription) {
        nativeSubscription.remove();
        nativeSubscription = undefined;
    }
    somethingStarted = false;
};

const uuidOut = (value: any): string => normalizeUuid(value) || '';
const hexOut = (value: any): HexString => (typeof value === 'string' && toHex(value)) || '';
const textOrNull = (value: any): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const numberOrNull = (value: any): number | null => (typeof value === 'number' ? value : null);

/**
 * A name of an advertisement comes from a stranger and a feature will show it to the user. This is the ONE place
 * that makes it safe to show. Taken out: control characters, characters that change the direction of the text
 * (they can make a name read as another name), characters that show nothing (no width, blank fillers), line
 * breaks, halves of a character pair. Kept: the two "joiner" characters U+200C / U+200D (Persian and other
 * scripts and emoji need them) but not at the ends, and the tag characters of a flag emoji, but only inside a
 * complete flag. 64 characters at most (whole characters). Returns null when nothing that shows is left.
 */
const hiddenInAName = (cp: number): boolean =>
    cp <= 0x1f || // control characters
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x00ad || // soft hyphen
    cp === 0x034f || // combining grapheme joiner
    cp === 0x061c || // text direction
    cp === 0x115f || // blank fillers
    cp === 0x1160 ||
    cp === 0x17b4 || // vowels that show nothing
    cp === 0x17b5 ||
    (cp >= 0x180b && cp <= 0x180f) || // variation selectors that show nothing alone, a vowel separator
    cp === 0x200b || // no width (not U+200C / U+200D)
    cp === 0x200e || // text direction
    cp === 0x200f ||
    cp === 0x2028 || // line and paragraph separators
    cp === 0x2029 ||
    (cp >= 0x202a && cp <= 0x202e) || // text direction
    (cp >= 0x2060 && cp <= 0x206f) || // no width, text direction, old format characters
    cp === 0x2800 || // blank filler (braille)
    cp === 0x3164 || // blank filler (hangul)
    (cp >= 0xd800 && cp <= 0xdfff) || // half of a pair
    cp === 0xfeff || // no width
    cp === 0xffa0 || // blank filler
    (cp >= 0xfff9 && cp <= 0xfffb) || // annotation marks
    (cp >= 0x1d173 && cp <= 0x1d17a) || // format characters of music notation
    (cp >= 0xe0100 && cp <= 0xe01ef); // variation selectors (the second block)

const isTag = (cp: number): boolean => cp >= 0xe0000 && cp <= 0xe007f;
const isJoiner = (cp: number): boolean => cp === 0x200c || cp === 0x200d;
// every kind of space (also U+1680, U+2000 to U+200A, U+202F, U+205F, U+3000)
const isSpace = (cp: number): boolean => /\s/.test(String.fromCodePoint(cp));
// characters that show nothing by themselves: a name of only these is no name
const showsNothing = (cp: number): boolean =>
    isJoiner(cp) || isTag(cp) || isSpace(cp) || (cp >= 0xfe00 && cp <= 0xfe0f);
const MAX_NAME_LENGTH = 64;
const BLACK_FLAG = 0x1f3f4;
const END_OF_TAGS = 0xe007f;

const cleanName = (value: any): string | null => {
    if (typeof value !== 'string') {
        return null;
    }
    const points = Array.from(value).map((character) => character.codePointAt(0) as number);
    const kept: number[] = [];
    for (let i = 0; i < points.length; i++) {
        const cp = points[i];
        if (cp === BLACK_FLAG) {
            // a flag: the black flag, tag letters, the end tag. Tag characters in any other place are not kept.
            let end = i + 1;
            while (end < points.length && points[end] >= 0xe0020 && points[end] < END_OF_TAGS) end += 1;
            const complete = end > i + 1 && points[end] === END_OF_TAGS;
            // a flag that would go over the limit is not started: a cut inside it leaves tag characters alone
            if (complete && kept.length + (end + 1 - i) <= MAX_NAME_LENGTH) {
                kept.push(...points.slice(i, end + 1));
            } else {
                kept.push(cp);
            }
            while (i + 1 < points.length && isTag(points[i + 1])) i += 1;
        } else if (!hiddenInAName(cp) && !isTag(cp)) {
            kept.push(cp);
        }
    }
    let cut = kept.slice(0, MAX_NAME_LENGTH);
    // A space or a joiner at an end is not part of the name (a joiner there joins nothing). Until nothing
    // more goes: a joiner can be next to a space.
    while (cut.length > 0 && (isJoiner(cut[0]) || isSpace(cut[0]))) cut = cut.slice(1);
    while (cut.length > 0 && (isJoiner(cut[cut.length - 1]) || isSpace(cut[cut.length - 1]))) cut = cut.slice(0, -1);
    if (!cut.some((cp) => !showsNothing(cp))) {
        return null;
    }
    return String.fromCodePoint(...cut);
};

const utf8OrNull = (hex: HexString | undefined): string | null => {
    if (!hex) {
        return null;
    }
    const bytes = Buffer.from(hex, 'hex');
    const text = bytes.toString('utf8');
    // not text (the bytes do not come back the same): no name
    // U+FFFD: the bytes were not UTF-8
    return Buffer.from(text, 'utf8').equals(bytes) && !text.includes('\ufffd') ? cleanName(text) : null;
};

const toScanResult = (event: any): BluetoothLeScanResult => {
    const serviceUuids: string[] = (Array.isArray(event.serviceUuids) ? event.serviceUuids : [])
        .map(uuidOut)
        .filter((uuid: string) => uuid.length > 0);

    const serviceData: { [uuid: string]: HexString } = {};
    if (event.serviceData && typeof event.serviceData === 'object') {
        Object.keys(event.serviceData).forEach((key) => {
            const uuid = uuidOut(key);
            if (uuid) {
                serviceData[uuid] = hexOut(event.serviceData[key]);
            }
        });
    }

    const localName = cleanName(event.localName);
    // An Android phone cannot put a name of the app's choice in its advertisement: this module sends it as
    // service data of an advertised service
    let name = localName;
    if (name === null) {
        const carrier = serviceUuids.find((uuid) => serviceData[uuid] !== undefined && serviceData[uuid].length > 0);
        name = carrier ? utf8OrNull(serviceData[carrier]) : null;
    }

    return {
        scanId: event.scanId,
        deviceId: String(event.deviceId),
        localName,
        name,
        serviceUuids,
        serviceData,
        manufacturerData: typeof event.manufacturerData === 'string' ? hexOut(event.manufacturerData) : null,
        rssi: typeof event.rssi === 'number' ? event.rssi : 0,
        txPower: numberOrNull(event.txPower),
        connectable: typeof event.connectable === 'boolean' ? event.connectable : null,
    };
};

const toAdapterState = (value: any): BluetoothLeAdapterState => {
    switch (value) {
        case 'poweredOn':
        case 'poweredOff':
        case 'resetting':
        case 'unauthorized':
        case 'unsupported':
            return value;
        default:
            return 'unknown';
    }
};

const toPermission = (value: any): BluetoothLePermission => {
    switch (value) {
        case 'granted':
        case 'denied':
        case 'restricted':
        case 'notSupported':
            return value;
        default:
            return 'notDetermined';
    }
};

const onNativeEvent = (event: any) => {
    if (!event || typeof event.type !== 'string') {
        return;
    }

    switch (event.type) {
        case 'stateChanged':
            emit('stateChanged', {
                adapterState: toAdapterState(event.adapterState),
                poweredOn: typeof event.poweredOn === 'boolean' ? event.poweredOn : null,
            });
            break;
        case 'scanResult':
            emit('scanResult', toScanResult(event));
            break;
        case 'scanFull':
            emit('scanFull', {
                scanId: event.scanId,
                maxDevices: typeof event.maxDevices === 'number' ? event.maxDevices : 0,
            });
            break;
        case 'scanStopped':
            emit('scanStopped', {
                scanId: event.scanId,
                reason: event.reason,
                error: event.error ? toError(event.error) : null,
            });
            break;
        case 'connectionState':
            emit('connectionState', {
                deviceId: String(event.deviceId),
                state: event.state === 'connected' ? 'connected' : 'disconnected',
                reason: event.reason || null,
                error: event.error ? toError(event.error) : null,
            });
            break;
        case 'servicesChanged':
            emit('servicesChanged', { deviceId: String(event.deviceId) });
            break;
        case 'valueChanged':
            emit('valueChanged', {
                deviceId: String(event.deviceId),
                service: uuidOut(event.service),
                characteristic: uuidOut(event.characteristic),
                value: hexOut(event.value),
            });
            break;
        case 'valuesDropped':
            emit('valuesDropped', {
                deviceId: String(event.deviceId),
                count: typeof event.count === 'number' ? event.count : 0,
            });
            break;
        case 'advertisingStopped':
            emit('advertisingStopped', { reason: event.reason });
            break;
        case 'centralConnection':
            emit('centralConnection', { centralId: String(event.centralId), connected: event.connected === true });
            break;
        case 'readRequest':
            emit('readRequest', {
                requestId: event.requestId,
                centralId: String(event.centralId),
                service: uuidOut(event.service),
                characteristic: uuidOut(event.characteristic),
                offset: typeof event.offset === 'number' ? event.offset : 0,
            });
            break;
        case 'writeRequest':
            emit('writeRequest', {
                requestId: typeof event.requestId === 'number' ? event.requestId : null,
                centralId: String(event.centralId),
                service: uuidOut(event.service),
                characteristic: uuidOut(event.characteristic),
                value: hexOut(event.value),
                responseNeeded: event.responseNeeded === true,
            });
            break;
        case 'requestTimedOut':
            emit('requestTimedOut', { requestId: event.requestId });
            break;
        case 'subscriptionChanged':
            emit('subscriptionChanged', {
                centralId: String(event.centralId),
                service: uuidOut(event.service),
                characteristic: uuidOut(event.characteristic),
                subscribed: event.subscribed === true,
                maxUpdateLength: typeof event.maxUpdateLength === 'number' ? event.maxUpdateLength : 20,
            });
            break;
        case 'stopped':
            // The native side has nothing left that can send an event. The listener stays: a call that starts
            // something again can be on its way, and its events come through the same listener.
            emit('stopped', { reason: event.reason });
            break;
        default:
            break;
    }
};

/**
 * The native module for a call that can start something: the event listener is there before the call.
 */
const activeModule = (): any => {
    const module = requireNativeModule();
    starts += 1;
    if (!nativeSubscription) {
        nativeSubscription = new NativeEventEmitter(module).addListener(NATIVE_EVENT, onNativeEvent);
    }
    return module;
};

const call = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
        return await work();
    } catch (error) {
        throw toError(error);
    }
};

// what the native gate answers when it lets nothing start
const GATE_CODES = [
    BluetoothLeErrors.NOT_SUPPORTED,
    BluetoothLeErrors.PERMISSION_REQUIRED,
    BluetoothLeErrors.PERMISSION_DENIED,
];

/**
 * A call that can start something (a scan, a connection, notifications, a service, an advertisement). The
 * listener for native events is there BEFORE the call, so that no event of the new work is lost.
 * A call that the native gate refused (no support, no permission) started nothing: when no other start is under
 * way and none worked since the listener came, the listener goes again. So a device without support, or a user
 * who did not give the permission, never has a listener.
 */
const startCall = async <T>(work: (module: any) => Promise<T>): Promise<T> => {
    const module = activeModule();
    startsOpen += 1;
    try {
        const result = await call(() => work(module));
        somethingStarted = true;
        return result;
    } catch (error: any) {
        if (GATE_CODES.includes(error?.code) && startsOpen === 1 && !somethingStarted) {
            unsubscribeNative();
        }
        throw error;
    } finally {
        startsOpen -= 1;
    }
};

const toServices = (services: any): BluetoothLeServiceInfo[] => {
    return (Array.isArray(services) ? services : []).map((service: any) => ({
        uuid: uuidOut(service?.uuid),
        characteristics: (Array.isArray(service?.characteristics) ? service.characteristics : []).map(
            (characteristic: any) => ({
                uuid: uuidOut(characteristic?.uuid),
                properties: (Array.isArray(characteristic?.properties) ? characteristic.properties : []).filter(
                    (property: any) => PROPERTIES.includes(property),
                ),
            }),
        ),
    }));
};

const NOT_SUPPORTED_STATE = (reason: string): BluetoothLeState => ({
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
    internalErrors: 0,
});

/* Lib ==================================================================== */
const BluetoothLe = {
    /**
     * Is there Bluetooth LE for the app on this device? False: do not show the feature; getState() has the
     * reason (`unsupportedReason`) and every other call rejects with NOT_SUPPORTED.
     * It never rejects, never shows the permission question and starts nothing (no radio use).
     * True does not say that Bluetooth is on or that the user gave the permission: getState() tells that.
     */
    isSupported: async (): Promise<boolean> => {
        const module = getNativeModule();
        if (!module) {
            return false;
        }
        try {
            return toPermission((await module.getPermissionStatus()).status) !== 'notSupported';
        } catch {
            return false;
        }
    },

    /**
     * What the phone can do and what this module has going. It never shows the permission question.
     * iOS: `poweredOn` is null until the user gave the permission (the OS tells the app nothing before that).
     */
    getState: async (): Promise<BluetoothLeState> => {
        const module = getNativeModule();
        if (!module) {
            return NOT_SUPPORTED_STATE('noModule');
        }
        return call(async () => {
            const state = await module.getState();
            return {
                supported: state.supported === true,
                unsupportedReason: textOrNull(state.unsupportedReason),
                permission: toPermission(state.permission),
                poweredOn: typeof state.poweredOn === 'boolean' ? state.poweredOn : null,
                adapterState: toAdapterState(state.adapterState),
                canAdvertise: typeof state.canAdvertise === 'boolean' ? state.canAdvertise : null,
                scanning: state.scanning === true,
                advertising: state.advertising === true,
                connections: Array.isArray(state.connections) ? state.connections.map(String) : [],
                services: (Array.isArray(state.services) ? state.services : []).map(uuidOut),
                internalErrors: typeof state.internalErrors === 'number' ? state.internalErrors : 0,
            };
        });
    },

    /**
     * The permission of this moment. It never shows the question.
     */
    getPermissionStatus: async (): Promise<BluetoothLePermission> => {
        const module = getNativeModule();
        if (!module) {
            return 'notSupported';
        }
        return call(async () => toPermission((await module.getPermissionStatus()).status));
    },

    /**
     * The ONLY call that can show the permission question of the OS. Call it when the user started something
     * that needs Bluetooth. With the permission given or refused before, it answers without a question.
     */
    requestPermission: async (): Promise<BluetoothLePermissionResult> => {
        const module = getNativeModule();
        if (!module) {
            return { status: 'notSupported', blocked: true };
        }
        return call(async () => {
            const result = await module.requestPermission();
            return { status: toPermission(result.status), blocked: result.blocked === true };
        });
    },

    /* Central role ==================================================================== */

    /**
     * Look for devices that advertise one of the services. Each device comes with the `scanResult` event. The
     * scan stops with stopScan(), after timeoutMs, or with everything else (`scanStopped` has the reason).
     *
     * A new scan starts with an empty list of devices: a `deviceId` of a scan before this one that JS did not
     * connect to is not known any more (connect() gives NOT_FOUND) until this scan finds the device again.
     * Connect with the ids of the scan of now.
     */
    startScan: async (options: BluetoothLeScanOptions): Promise<{ scanId: number }> => {
        checkedObject(options);
        if (
            !Array.isArray(options.serviceUuids) ||
            options.serviceUuids.length === 0 ||
            options.serviceUuids.length > MAX_SCAN_UUIDS
        ) {
            throw invalid(`serviceUuids is a list of 1 to ${MAX_SCAN_UUIDS} UUIDs`);
        }
        const checked: any = {
            serviceUuids: Array.from(new Set(options.serviceUuids.map((uuid) => checkedUuid(uuid, 'serviceUuids')))),
            allowDuplicates: false,
            timeoutMs: 30000,
        };
        if (options.allowDuplicates !== undefined) {
            if (typeof options.allowDuplicates !== 'boolean') throw invalid('allowDuplicates is not a boolean');
            checked.allowDuplicates = options.allowDuplicates;
        }
        if (options.timeoutMs !== undefined) {
            checked.timeoutMs = checkedNumber(options.timeoutMs, 'timeoutMs', 1000, 300000);
        }
        return startCall(async (module) => ({ scanId: (await module.startScan(checked)).scanId }));
    },

    /**
     * Resolves true when a scan was going.
     */
    stopScan: async (): Promise<boolean> => {
        const module = getNativeModule();
        if (!module) {
            return false;
        }
        return call(async () => (await module.stopScan()).stopped === true);
    },

    /**
     * Connect to a device of a scan result. Resolves with the MTU of the connection (the longest write without
     * response is mtu - 3 bytes).
     */
    connect: async (
        deviceId: string,
        options: { timeoutMs?: number } = {},
    ): Promise<{ deviceId: string; mtu: number }> => {
        const id = checkedDeviceId(deviceId);
        checkedObject(options);
        const timeoutMs =
            options.timeoutMs !== undefined ? checkedNumber(options.timeoutMs, 'timeoutMs', 1000, 60000) : 15000;
        return startCall(async (module) => {
            const result = await module.connect(id, { timeoutMs });
            return { deviceId: id, mtu: result.mtu };
        });
    },

    /**
     * Resolves true when there was a connection. The `connectionState` event (reason `local`) comes before the
     * answer.
     */
    disconnect: async (deviceId: string): Promise<boolean> => {
        const id = checkedDeviceId(deviceId);
        const module = getNativeModule();
        if (!module) {
            return false;
        }
        return call(async () => (await module.disconnect(id)).disconnected === true);
    },

    /**
     * The services and characteristics of a connected device. With serviceUuids: only those services.
     */
    discover: async (
        deviceId: string,
        options: { serviceUuids?: string[] } = {},
    ): Promise<BluetoothLeServiceInfo[]> => {
        const id = checkedDeviceId(deviceId);
        checkedObject(options);
        let serviceUuids: string[] = [];
        if (options.serviceUuids !== undefined) {
            if (!Array.isArray(options.serviceUuids)) throw invalid('serviceUuids is a list of UUIDs');
            serviceUuids = options.serviceUuids.map((uuid) => checkedUuid(uuid, 'serviceUuids'));
        }
        const module = requireNativeModule();
        return call(async () => toServices((await module.discover(id, { serviceUuids })).services));
    },

    read: async (ref: BluetoothLeCharacteristicRef): Promise<HexString> => {
        const checked = checkedRef(ref);
        const module = requireNativeModule();
        return call(async () =>
            hexOut((await module.read(checked.deviceId, checked.service, checked.characteristic)).value),
        );
    },

    /**
     * withResponse true (default): the peer confirms; a value longer than one packet goes as a long write
     * (512 bytes at most). withResponse false: one packet, mtu - 3 bytes at most, no confirmation.
     */
    write: async (
        ref: BluetoothLeCharacteristicRef,
        value: BluetoothLeBytes,
        options: { withResponse?: boolean } = {},
    ): Promise<void> => {
        const checked = checkedRef(ref);
        const hex = checkedValue(value);
        checkedObject(options);
        if (options.withResponse !== undefined && typeof options.withResponse !== 'boolean') {
            throw invalid('withResponse is not a boolean');
        }
        const withResponse = options.withResponse !== false;
        const module = requireNativeModule();
        await call(() => module.write(checked.deviceId, checked.service, checked.characteristic, hex, withResponse));
    },

    /**
     * Ask for the notifications (or indications) of a characteristic: they come with the `valueChanged` event.
     */
    subscribe: async (ref: BluetoothLeCharacteristicRef): Promise<void> => {
        const checked = checkedRef(ref);
        await startCall((module) => module.setNotify(checked.deviceId, checked.service, checked.characteristic, true));
    },

    unsubscribe: async (ref: BluetoothLeCharacteristicRef): Promise<void> => {
        const checked = checkedRef(ref);
        const module = requireNativeModule();
        await call(() => module.setNotify(checked.deviceId, checked.service, checked.characteristic, false));
    },

    /**
     * Android: asks the peer for this MTU (23 to 517) and resolves with the value the two sides agreed on.
     * iOS: the OS agrees on the MTU itself at connect; resolves with the value it has.
     */
    requestMtu: async (deviceId: string, mtu = 517): Promise<number> => {
        const id = checkedDeviceId(deviceId);
        const wanted = checkedNumber(mtu, 'mtu', 23, 517);
        const module = requireNativeModule();
        return call(async () => (await module.requestMtu(id, wanted)).mtu);
    },

    /**
     * The signal strength of a connection, dBm.
     */
    readRssi: async (deviceId: string): Promise<number> => {
        const id = checkedDeviceId(deviceId);
        const module = requireNativeModule();
        return call(async () => (await module.readRssi(id)).rssi);
    },

    /* Peripheral role ==================================================================== */

    /**
     * Add a service to the GATT server of this phone. Add the services first, then start the advertisement.
     */
    addService: async (service: BluetoothLeLocalService): Promise<void> => {
        const checked = checkedService(service);
        await startCall((module) => module.addService(checked));
    },

    /**
     * Takes all services of this module out of the GATT server. Open requests get an error answer.
     */
    removeAllServices: async (): Promise<void> => {
        const module = getNativeModule();
        if (!module) {
            return;
        }
        await call(() => module.removeAllServices());
    },

    /**
     * Advertise one service UUID and, when given, a name. Connectable. It goes on until stopAdvertising() or
     * until the module stops everything (`advertisingStopped` has the reason).
     */
    startAdvertising: async (options: BluetoothLeAdvertiseOptions): Promise<void> => {
        checkedObject(options);
        const checked: any = { serviceUuid: checkedUuid(options.serviceUuid, 'serviceUuid') };
        if (options.localName !== undefined) {
            if (
                typeof options.localName !== 'string' ||
                options.localName.length === 0 ||
                Buffer.byteLength(options.localName, 'utf8') > MAX_LOCAL_NAME_BYTES ||
                cleanName(options.localName) !== options.localName
            ) {
                throw invalid(
                    `localName is text of 1 to ${MAX_LOCAL_NAME_BYTES} bytes (UTF-8) that a screen can show as it is`,
                );
            }
            checked.localName = options.localName;
            // Android sends the name as bytes (service data)
            checked.localNameHex = Buffer.from(options.localName, 'utf8').toString('hex').toUpperCase();
        }
        if (options.holdNewConnectionsMs !== undefined) {
            if (
                !Number.isInteger(options.holdNewConnectionsMs) ||
                options.holdNewConnectionsMs < 0 ||
                options.holdNewConnectionsMs > MAX_HOLD_NEW_CONNECTIONS_MS
            ) {
                throw invalid(`holdNewConnectionsMs is a whole number, 0 to ${MAX_HOLD_NEW_CONNECTIONS_MS}`);
            }
            if (options.holdNewConnectionsMs > 0) {
                checked.holdNewConnectionsMs = options.holdNewConnectionsMs;
            }
        }
        await startCall((module) => module.startAdvertising(checked));
    },

    /**
     * Resolves true when an advertisement was going.
     */
    stopAdvertising: async (): Promise<boolean> => {
        const module = getNativeModule();
        if (!module) {
            return false;
        }
        return call(async () => (await module.stopAdvertising()).stopped === true);
    },

    /**
     * The answer to a `readRequest` or a `writeRequest` (with a requestId). A read: give the WHOLE value. The
     * native side answers the central itself, with an error, when JS does not answer in time.
     */
    respond: async (
        requestId: number,
        answer: { status?: BluetoothLeResponseStatus; value?: BluetoothLeBytes } = {},
    ): Promise<void> => {
        if (!Number.isInteger(requestId)) {
            throw new BluetoothLeError(BluetoothLeErrors.INVALID_VALUE, 'requestId is not a request id');
        }
        checkedObject(answer);
        const statusName = answer.status === undefined ? 'success' : answer.status;
        if (!Object.prototype.hasOwnProperty.call(RESPONSE_STATUS, statusName)) {
            throw invalid(`status is one of ${Object.keys(RESPONSE_STATUS).join(', ')}`);
        }
        const hex = answer.value === undefined || answer.value === null ? '' : checkedValue(answer.value);
        const module = requireNativeModule();
        await call(() => module.respond(requestId, RESPONSE_STATUS[statusName], hex));
    },

    /**
     * Send a new value of a characteristic to the centrals that subscribed to it (or to one of them). Resolves
     * with the number of centrals it went to, after the OS took the value. One value fits in one packet: its
     * longest length is `maxUpdateLength` of the subscription.
     */
    notify: async (
        target: { service: string; characteristic: string },
        value: BluetoothLeBytes,
        options: { centralId?: string } = {},
    ): Promise<{ sent: number }> => {
        checkedObject(target);
        const service = checkedUuid(target.service, 'service');
        const characteristic = checkedUuid(target.characteristic, 'characteristic');
        const hex = checkedValue(value);
        checkedObject(options);
        const centralId = options.centralId === undefined ? null : checkedDeviceId(options.centralId);
        const module = requireNativeModule();
        return call(async () => ({ sent: (await module.notify(service, characteristic, hex, centralId)).sent }));
    },

    /* All ==================================================================== */

    /**
     * Ends everything of this module: the scan, the advertisement, the services and every connection. Every
     * call that waits for an answer rejects with STOPPED. The `stopped` event comes before the answer.
     * With nothing going it resolves, also on a device without support or without the permission.
     *
     * The listener for native events goes away after it, but only when no call that can start something came
     * in the meantime: `stopAll()` without `await` (a React clean-up) and a `startScan()` right after it is a
     * normal order, and that scan must get its events.
     */
    stopAll: async (): Promise<void> => {
        const module = getNativeModule();
        if (!module) {
            return;
        }
        const before = starts;
        try {
            await call(() => module.stopAll());
        } finally {
            if (starts === before) {
                unsubscribeNative();
            }
        }
    },

    /**
     * Returns the function that removes the listener. A listener alone starts nothing.
     */
    addListener: <K extends BluetoothLeEventName>(
        name: K,
        handler: (payload: BluetoothLeEvents[K]) => void,
    ): (() => void) => {
        if (!listeners[name]) {
            listeners[name] = new Set();
        }
        listeners[name].add(handler);
        return () => {
            listeners[name]?.delete(handler);
        };
    },

    /* Helpers for JS that uses this module ==================================================================== */
    normalizeUuid,
    toHex,
};

/* Export ==================================================================== */
export { MAX_VALUE_BYTES as BLUETOOTH_LE_MAX_VALUE_BYTES };

export default BluetoothLe;
