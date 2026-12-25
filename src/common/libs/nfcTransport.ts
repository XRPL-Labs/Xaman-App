/* eslint-disable max-classes-per-file */
/**
 * NFC transport
 * Raw NFC for JS through the native NFCTransportModule (docs/nfc-transport.md):
 * iOS Core NFC tag reader session, Android reader mode. APDU exchange (ISO 7816-4, short and extended
 * length) and NDEF read / write.
 *
 * Binary values are hex strings. Input: upper or lower case, no separators (a Uint8Array or a number
 * array is accepted too). Output: upper case.
 *
 * The native side reports facts (iOS: error domain, code, description; Android: exception class and
 * message). The stable error values and the session end reasons are made HERE, from those facts, so
 * that the mapping can change with an OTA update.
 *
 * Nothing here runs at start-up. The native module is looked up at the first call, not at import.
 */
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { Buffer } from 'buffer';

/* Const ==================================================================== */
const NATIVE_EVENT = 'NFCTransportEvent';

// Core NFC error domain (NFCErrorDomain)
const IOS_NFC_DOMAIN = 'NFCError';

const POLL_VALUES = ['iso14443', 'iso15693', 'iso18092'];
const HEX = /^(?:[0-9a-fA-F]{2})*$/;

const APDU_MAX_BYTES = 4 + 3 + 65535 + 2;
// type name formats 0 to 5. 6 ("unchanged") is for a chunk and 7 is reserved: not a record of its own.
const NDEF_TNF_MAX = 5;
const NDEF_TNF_EMPTY = 0;
const NDEF_TNF_UNKNOWN = 5;

// waitForTag: the pause before polling starts again after "more than one tag" or a failed connection
const RESTART_POLLING_MS = 500;
// waitForTag on Android: how often the status is asked for (the native module ends the session and sends
// sessionEnded when it sees there that the Tangem SDK took the reader)
const STATUS_POLL_MS = 1000;

/* Types ==================================================================== */
export enum NfcTransportErrors {
    // this device, this OS version or this app binary has no NFC reader for the app
    NOT_SUPPORTED = 'NOT_SUPPORTED',
    // the device has NFC and it is switched off (Android)
    NOT_ENABLED = 'NOT_ENABLED',
    // the options are not valid; nothing was started
    INVALID_OPTIONS = 'INVALID_OPTIONS',
    // the command is not an ISO 7816-4 command APDU; nothing was sent
    INVALID_APDU = 'INVALID_APDU',
    // the NDEF records are not valid; nothing was sent
    INVALID_NDEF = 'INVALID_NDEF',
    // this module has a session already
    SESSION_ACTIVE = 'SESSION_ACTIVE',
    // another part of the app (the Tangem SDK) has the NFC reader
    OTHER_SESSION_ACTIVE = 'OTHER_SESSION_ACTIVE',
    // there is no session
    NO_SESSION = 'NO_SESSION',
    // the session has no connected tag
    NO_TAG = 'NO_TAG',
    // the tag cannot do this (no ISO 7816 commands, no NDEF)
    TAG_NOT_SUPPORTED = 'TAG_NOT_SUPPORTED',
    // the tag went out of the field, or the connection to it broke
    TAG_LOST = 'TAG_LOST',
    // the command is longer than this phone can send
    APDU_TOO_LONG = 'APDU_TOO_LONG',
    // no answer in time
    TIMEOUT = 'TIMEOUT',
    // the user closed the system sheet (iOS)
    USER_CANCELLED = 'USER_CANCELLED',
    // the OS ended the session because of its time limit (iOS: 60 seconds)
    SESSION_TIMEOUT = 'SESSION_TIMEOUT',
    // the session ended (endSession, app to the background, OS)
    SESSION_ENDED = 'SESSION_ENDED',
    // the OS cannot start a session now (iOS: another session is open, or one closed a moment ago)
    SYSTEM_BUSY = 'SYSTEM_BUSY',
    // NDEF was not asked for at startSession, or the tag has no NDEF
    NDEF_NOT_AVAILABLE = 'NDEF_NOT_AVAILABLE',
    // the tag cannot be written
    NDEF_READ_ONLY = 'NDEF_READ_ONLY',
    // the message does not fit on the tag
    NDEF_TOO_LARGE = 'NDEF_TOO_LARGE',
    // anything else; `native` has the facts
    FAILED = 'FAILED',
}

export type HexString = string;
export type NfcBytes = HexString | Uint8Array | number[];
export type NfcPollTechnology = 'iso14443' | 'iso15693' | 'iso18092';
export type NfcSessionEndReason =
    | 'ended'
    | 'userCancelled'
    | 'timeout'
    | 'systemBusy'
    | 'background'
    | 'otherSession'
    | 'failed';

// What the native side knows about a failure. iOS: domain + code + description. Android: exception + message.
export interface NfcNativeFacts {
    platform?: 'ios' | 'android';
    // where it went wrong: start, session, connect, transceive, ndefQuery, ndefRead, ndefWrite, ...
    stage?: string;
    domain?: string;
    code?: number;
    description?: string;
    exception?: string;
    message?: string;
    [key: string]: any;
}

export class NfcTransportError extends Error {
    code: NfcTransportErrors;
    // the value the native module gave (NATIVE_ERROR when the value was made from `native`)
    nativeCode?: string;
    native?: NfcNativeFacts;

    constructor(code: NfcTransportErrors, message?: string, native?: NfcNativeFacts, nativeCode?: string) {
        super(message || code);
        this.name = 'NfcTransportError';
        this.code = code;
        this.native = native;
        this.nativeCode = nativeCode;
    }
}

export interface NfcSessionOptions {
    // iOS: the text of the system sheet. Android has no system sheet: not used.
    message?: string;
    // default: ['iso14443']
    poll?: NfcPollTechnology[];
    // true: ndefRead / ndefWrite can be used in this session (Android then lets the OS look for NDEF on each tag,
    // which sends commands to the tag before the app gets it). Default false.
    ndef?: boolean;
    // Android: time limit of one exchange. iOS: the OS has its own limit. Default 10000.
    timeoutMs?: number;
    // time limit of the blocking call (transceiveSync), 100 to 10000. Default 3000.
    syncTimeoutMs?: number;
    // Android: false = no system sound when a tag is found. Default false.
    platformSounds?: boolean;
}

export interface NfcTagInfo {
    // One list of values on both platforms.
    // iso7816: answers ISO 7816-4 commands (Android: the tag has ISO-DEP).
    // mifare: a MIFARE tag. On iOS also an ISO 14443-4 Type A tag that selected no application of the build's
    // identifier list (commands go through the MIFARE path); Android gives iso7816 for that card.
    type: 'iso7816' | 'mifare' | 'iso15693' | 'felica' | 'unknown';
    uid: HexString | null;
    // Type A: historical bytes of the ATS
    historicalBytes: HexString | null;
    // Type B: application data / higher layer response
    applicationData: HexString | null;
    // iOS: the application identifier of the build's list that the tag selected
    selectedAid: HexString | null;
    // more facts per platform (Android: techs, atqa, sak, maxTransceiveLength, extendedLengthSupported; `family` for
    // a mifare tag: ultralight, classic (Android), plus, desfire, unknown (iOS))
    [key: string]: any;
}

export interface NfcStatus {
    supported: boolean;
    enabled: boolean;
    sessionActive: boolean;
    sessionId: number | null;
    tagConnected: boolean;
    // false: the OS knows that the connected tag is gone (iOS), or its connection is closed (Android).
    // true does not say that the tag is still in the field: that is known after the next exchange.
    tagAvailable: boolean;
    tag: NfcTagInfo | null;
    // 'tangem': a Tangem SDK session has the reader. 'unknown': the module could not read the Tangem state.
    otherSession: 'none' | 'tangem' | 'unknown';
    // where the answer comes from; for 'unknown': what the module could not read
    otherSessionDetail: string | null;
}

export interface NfcApduResponse {
    // response data + SW1 SW2, as one value (what a PC/SC transmit gives)
    response: HexString;
    data: HexString;
    sw1: number;
    sw2: number;
    sw: number;
}

export interface NfcNdefRecord {
    // type name format, 0 to 5 (NFC Forum NDEF). 0 (empty): no type, id, payload. 5 (unknown): no type.
    tnf: number;
    type: HexString;
    id: HexString;
    payload: HexString;
}

export interface NfcNdefMessage {
    status: 'readWrite' | 'readOnly' | 'notSupported' | 'unknown';
    // bytes the tag can hold; 0 when not known
    capacity: number;
    records: NfcNdefRecord[];
}

export interface NfcTransportEvents {
    tagFound: { sessionId: number; tag: NfcTagInfo };
    // made by this wrapper when an exchange fails because the tag is gone (no OS has an event for it)
    tagLost: { sessionId: number | null; error: NfcTransportError };
    // iOS: more than one tag in the field. Nothing is connected: call restartPolling().
    multipleTags: { sessionId: number; count: number };
    // a tag was found and the connection to it failed. Call restartPolling().
    tagConnectFailed: { sessionId: number; error: NfcTransportError };
    sessionEnded: { sessionId: number; reason: NfcSessionEndReason; error: NfcTransportError | null };
}

export type NfcTransportEventName = keyof NfcTransportEvents;

export interface ParsedApdu {
    // ISO 7816-4 case: 1, 2S, 3S, 4S, 2E, 3E, 4E
    case: '1' | '2S' | '3S' | '4S' | '2E' | '3E' | '4E';
    cla: number;
    ins: number;
    p1: number;
    p2: number;
    // number of command data bytes
    lc: number;
    // expected response length; null = no Le field
    le: number | null;
    extended: boolean;
}

/* State ==================================================================== */
type Handler = (payload: any) => void;

const listeners: { [name: string]: Set<Handler> } = {};
let nativeSubscription: { remove: () => void } | undefined;
// the session this wrapper started and what was asked for it
// tagLost: an exchange failed because the tag is gone; the native side keeps that tag until restartPolling
let current: { sessionId: number; ndef: boolean; tagPresent: boolean; tagLost: boolean } | undefined;
// startSession calls that wait for their answer: the native listener stays while one is open
let pendingStarts = 0;

/* Helpers ==================================================================== */
const getNativeModule = (): any => {
    return NativeModules.NFCTransportModule;
};

const requireNativeModule = (): any => {
    const module = getNativeModule();
    if (!module) {
        throw new NfcTransportError(NfcTransportErrors.NOT_SUPPORTED, 'This app binary has no NFC transport module');
    }
    return module;
};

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
 * The structure of an ISO 7816-4 command APDU, or undefined when the bytes are not one.
 * The native modules use the same rules (ios NFCTransportApdu, android NFCTransportApdu).
 */
const parseApdu = (apdu: NfcBytes): ParsedApdu | undefined => {
    const hex = toHex(apdu);
    if (hex === undefined) {
        return undefined;
    }
    const bytes = Buffer.from(hex, 'hex');
    const { length } = bytes;
    if (length < 4 || length > APDU_MAX_BYTES) {
        return undefined;
    }

    const header = { cla: bytes[0], ins: bytes[1], p1: bytes[2], p2: bytes[3] };

    if (length === 4) {
        return { case: '1', ...header, lc: 0, le: null, extended: false };
    }
    if (length === 5) {
        return { case: '2S', ...header, lc: 0, le: bytes[4] || 256, extended: false };
    }

    if (bytes[4] !== 0) {
        const lc = bytes[4];
        if (length === 5 + lc) {
            return { case: '3S', ...header, lc, le: null, extended: false };
        }
        if (length === 6 + lc) {
            return { case: '4S', ...header, lc, le: bytes[length - 1] || 256, extended: false };
        }
        return undefined;
    }

    // extended length: 00 + two length bytes
    if (length < 7) {
        return undefined;
    }
    const value = bytes.readUInt16BE(5);
    if (length === 7) {
        return { case: '2E', ...header, lc: 0, le: value || 65536, extended: true };
    }
    if (value === 0) {
        return undefined;
    }
    if (length === 7 + value) {
        return { case: '3E', ...header, lc: value, le: null, extended: true };
    }
    if (length === 9 + value) {
        return { case: '4E', ...header, lc: value, le: bytes.readUInt16BE(length - 2) || 65536, extended: true };
    }
    return undefined;
};

const describeFacts = (facts?: NfcNativeFacts): string | undefined => {
    if (!facts) {
        return undefined;
    }
    if (facts.domain !== undefined) {
        return `${facts.domain} ${facts.code}${facts.description ? `: ${facts.description}` : ''}`;
    }
    if (facts.exception !== undefined) {
        return `${facts.exception}${facts.message ? `: ${facts.message}` : ''}`;
    }
    return undefined;
};

/**
 * The stable value for native facts. This table is JS on purpose: it can change with an OTA update.
 */
const valueForFacts = (facts: NfcNativeFacts): NfcTransportErrors => {
    if (facts.domain === IOS_NFC_DOMAIN) {
        switch (facts.code) {
            case 1: // unsupported feature
            case 2: // security violation (entitlement, identifier list)
                return NfcTransportErrors.NOT_SUPPORTED;
            case 6: // radio disabled
                return NfcTransportErrors.NOT_ENABLED;
            // 102 (tag response error / no response) is what an iPhone 12 gave, after 5 seconds, for a card that
            // was taken away during an exchange
            case 100: // tag connection lost
            case 102:
            case 104: // tag not connected
                return NfcTransportErrors.TAG_LOST;
            case 103: // session invalidated
                return NfcTransportErrors.SESSION_ENDED;
            case 105: // packet too long
                return NfcTransportErrors.APDU_TOO_LONG;
            case 200:
                return NfcTransportErrors.USER_CANCELLED;
            case 201:
                return NfcTransportErrors.SESSION_TIMEOUT;
            case 202: // session terminated unexpectedly
                return NfcTransportErrors.SESSION_ENDED;
            case 203:
                return NfcTransportErrors.SYSTEM_BUSY;
            case 400: // NDEF tag not writable
                return NfcTransportErrors.NDEF_READ_ONLY;
            case 402: // NDEF tag size too small
                return NfcTransportErrors.NDEF_TOO_LARGE;
            default:
                return NfcTransportErrors.FAILED;
        }
    }

    // Android reports "no answer in time" and "the tag left the field" with the same exceptions. The native
    // module gives the time that the exchange took and its limit.
    if (
        facts.stage === 'transceive' &&
        (facts.exception === 'android.nfc.TagLostException' || facts.exception === 'java.io.IOException') &&
        typeof facts.elapsedMs === 'number' &&
        typeof facts.timeoutMs === 'number' &&
        facts.elapsedMs >= facts.timeoutMs * 0.95
    ) {
        return NfcTransportErrors.TIMEOUT;
    }

    // Some Android phones give an empty answer, and no exception, for an exchange that got no answer in its time
    // limit (a Samsung with Android 12: the empty answer comes about 75 ms after the limit, issue 616). With the
    // time facts: an answer of less than a status word at the limit is "no answer in time"; well inside the limit
    // it is a tag that gave a short answer. A native build that gives no times for it keeps FAILED: the cause is
    // not known there.
    if (
        facts.stage === 'transceive' &&
        facts.exception === undefined &&
        typeof facts.responseLength === 'number' &&
        facts.responseLength < 2
    ) {
        return typeof facts.elapsedMs === 'number' &&
            typeof facts.timeoutMs === 'number' &&
            facts.elapsedMs >= facts.timeoutMs * 0.95
            ? NfcTransportErrors.TIMEOUT
            : NfcTransportErrors.FAILED;
    }

    switch (facts.exception) {
        case 'android.nfc.TagLostException':
            return NfcTransportErrors.TAG_LOST;
        case 'java.lang.SecurityException':
            // "Tag ... is out of date": the tag object is of an earlier discovery
            return facts.stage === 'start' ? NfcTransportErrors.FAILED : NfcTransportErrors.TAG_LOST;
        case 'java.io.IOException':
            // the Android NFC stack reports a tag that left the field during an exchange with a plain IOException too
            return facts.stage === 'transceive' || facts.stage === 'connect'
                ? NfcTransportErrors.TAG_LOST
                : NfcTransportErrors.FAILED;
        case 'android.nfc.FormatException':
            return NfcTransportErrors.INVALID_NDEF;
        default:
            return NfcTransportErrors.FAILED;
    }
};

/**
 * An NfcTransportError from what the native module gave: a promise rejection ({code, message, userInfo}) or the
 * `error` object of a synchronous call or an event.
 */
const toError = (error: any): NfcTransportError => {
    if (error instanceof NfcTransportError) {
        return error;
    }

    const nativeCode: string | undefined = typeof error?.code === 'string' ? error.code : undefined;
    const facts: NfcNativeFacts | undefined =
        error?.userInfo && typeof error.userInfo === 'object' ? error.userInfo : undefined;

    let code: NfcTransportErrors;
    switch (nativeCode) {
        case 'NATIVE_ERROR':
            code = facts ? valueForFacts(facts) : NfcTransportErrors.FAILED;
            break;
        case 'SYNC_TIMEOUT':
            code = NfcTransportErrors.TIMEOUT;
            break;
        case 'NO_ACTIVITY':
            code = NfcTransportErrors.FAILED;
            break;
        default:
            code =
                nativeCode && Object.prototype.hasOwnProperty.call(NfcTransportErrors, nativeCode)
                    ? (nativeCode as NfcTransportErrors)
                    : NfcTransportErrors.FAILED;
    }

    const message = describeFacts(facts) || (typeof error?.message === 'string' ? error.message : undefined);
    return new NfcTransportError(code, message, facts, nativeCode);
};

const emit = <K extends NfcTransportEventName>(name: K, payload: NfcTransportEvents[K]) => {
    const handlers = listeners[name];
    if (!handlers) {
        return;
    }
    Array.from(handlers).forEach((handler) => {
        try {
            handler(payload);
        } catch {
            // a listener must not break the transport
        }
    });
};

const unsubscribeNative = () => {
    if (nativeSubscription) {
        nativeSubscription.remove();
        nativeSubscription = undefined;
    }
};

/**
 * Why a session ended, from the facts of the native event.
 */
const endReason = (event: any): NfcSessionEndReason => {
    // the native module ended it for a reason of its own
    if (event?.cause === 'app') return 'ended';
    if (event?.cause === 'background') return 'background';
    if (event?.cause === 'otherSession') return 'otherSession';

    const facts: NfcNativeFacts | undefined = event?.error?.userInfo;
    if (facts?.domain === IOS_NFC_DOMAIN) {
        if (facts.code === 200) return 'userCancelled';
        if (facts.code === 201) return 'timeout';
        if (facts.code === 203) return 'systemBusy';
    }
    return 'failed';
};

const onNativeEvent = (event: any) => {
    if (!event || typeof event.type !== 'string') {
        return;
    }
    const { sessionId }: { sessionId: number } = event;

    switch (event.type) {
        case 'tagFound':
            if (current && current.sessionId === sessionId) {
                current.tagPresent = true;
                current.tagLost = false;
            }
            emit('tagFound', { sessionId, tag: event.tag });
            break;
        case 'multipleTags':
            emit('multipleTags', { sessionId, count: event.count });
            break;
        case 'tagConnectFailed':
            emit('tagConnectFailed', { sessionId, error: toError(event.error) });
            break;
        case 'sessionEnded':
            // the end of another session (an older one, whose event comes late) changes nothing here
            if (current && current.sessionId === sessionId) {
                current = undefined;
                // a new start can be on its way already: it needs the listener
                if (pendingStarts === 0) {
                    unsubscribeNative();
                }
            }
            emit('sessionEnded', {
                sessionId,
                reason: endReason(event),
                error: event.error ? toError(event.error) : null,
            });
            break;
        default:
            break;
    }
};

const subscribeNative = (module: any) => {
    if (nativeSubscription) {
        return;
    }
    nativeSubscription = new NativeEventEmitter(module).addListener(NATIVE_EVENT, onNativeEvent);
};

/**
 * A failed exchange: the error to throw. A tag that is gone is also told to the `tagLost` listeners.
 */
const exchangeError = (nativeError: any): NfcTransportError => {
    const error = toError(nativeError);
    if (error.code === NfcTransportErrors.TAG_LOST) {
        const wasPresent = !current || current.tagPresent;
        if (current) {
            current.tagPresent = false;
            current.tagLost = true;
        }
        if (wasPresent) {
            emit('tagLost', { sessionId: current ? current.sessionId : null, error });
        }
    }
    return error;
};

const toApduResponse = (response: any): NfcApduResponse => {
    const hex = typeof response === 'string' ? toHex(response) : undefined;
    if (hex === undefined || hex.length < 4) {
        throw new NfcTransportError(NfcTransportErrors.FAILED, 'The native module gave no status word');
    }
    const sw1 = parseInt(hex.slice(-4, -2), 16);
    const sw2 = parseInt(hex.slice(-2), 16);
    return { response: hex, data: hex.slice(0, -4), sw1, sw2, sw: sw1 * 256 + sw2 };
};

const checkedApdu = (apdu: NfcBytes): HexString => {
    if (!parseApdu(apdu)) {
        throw new NfcTransportError(NfcTransportErrors.INVALID_APDU, 'Not an ISO 7816-4 command APDU');
    }
    return toHex(apdu)!;
};

const checkedRecords = (records: any): NfcNdefRecord[] => {
    if (!Array.isArray(records) || records.length === 0) {
        throw new NfcTransportError(NfcTransportErrors.INVALID_NDEF, 'An NDEF message has one record or more');
    }
    // The native modules use the same rules (ios NFCTransportNdef.isRecord, android NFCTransportApdu.isNdefRecord)
    return records.map((record, index) => {
        // no value and null are "empty"
        const type = toHex(record?.type ?? '');
        const id = toHex(record?.id ?? '');
        const payload = toHex(record?.payload ?? '');
        const tnf = record?.tnf;
        if (
            !Number.isInteger(tnf) ||
            tnf < 0 ||
            tnf > NDEF_TNF_MAX ||
            type === undefined ||
            id === undefined ||
            payload === undefined ||
            type.length > 510 ||
            id.length > 510 ||
            (tnf === NDEF_TNF_EMPTY && (type.length > 0 || id.length > 0 || payload.length > 0)) ||
            (tnf === NDEF_TNF_UNKNOWN && type.length > 0)
        ) {
            throw new NfcTransportError(NfcTransportErrors.INVALID_NDEF, `NDEF record ${index} is not valid`);
        }
        return { tnf, type, id, payload };
    });
};

const checkedOptions = (options: NfcSessionOptions): NfcSessionOptions => {
    const invalid = (text: string) => new NfcTransportError(NfcTransportErrors.INVALID_OPTIONS, text);

    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
        throw invalid('The options are not an object');
    }
    const out: NfcSessionOptions = {};

    if (options.message !== undefined) {
        if (typeof options.message !== 'string') throw invalid('message is not a string');
        out.message = options.message;
    }
    if (options.poll !== undefined) {
        if (
            !Array.isArray(options.poll) ||
            options.poll.length === 0 ||
            !options.poll.every((value) => POLL_VALUES.includes(value))
        ) {
            throw invalid(`poll is a list with one or more of ${POLL_VALUES.join(', ')}`);
        }
        out.poll = Array.from(new Set(options.poll));
    }
    if (options.ndef !== undefined) {
        if (typeof options.ndef !== 'boolean') throw invalid('ndef is not a boolean');
        out.ndef = options.ndef;
    }
    if (options.timeoutMs !== undefined) {
        if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 100 || options.timeoutMs > 600000) {
            throw invalid('timeoutMs is a whole number from 100 to 600000');
        }
        out.timeoutMs = options.timeoutMs;
    }
    if (options.syncTimeoutMs !== undefined) {
        if (!Number.isInteger(options.syncTimeoutMs) || options.syncTimeoutMs < 100 || options.syncTimeoutMs > 10000) {
            throw invalid('syncTimeoutMs is a whole number from 100 to 10000');
        }
        out.syncTimeoutMs = options.syncTimeoutMs;
    }
    if (options.platformSounds !== undefined) {
        if (typeof options.platformSounds !== 'boolean') throw invalid('platformSounds is not a boolean');
        out.platformSounds = options.platformSounds;
    }
    return out;
};

const requireNdef = () => {
    if (current && !current.ndef) {
        throw new NfcTransportError(
            NfcTransportErrors.NDEF_NOT_AVAILABLE,
            'Start the session with ndef: true to use NDEF',
        );
    }
};

/* Lib ==================================================================== */
const NfcTransport = {
    /**
     * Can this device read NFC tags for the app? False on a simulator, on a device without NFC and when the
     * binary has no module.
     */
    isSupported: async (): Promise<boolean> => {
        const module = getNativeModule();
        if (!module) {
            return false;
        }
        try {
            return (await module.getStatus()).supported === true;
        } catch {
            return false;
        }
    },

    /**
     * Is NFC switched on? iOS has no switch for it: the same as isSupported.
     */
    isEnabled: async (): Promise<boolean> => {
        const module = getNativeModule();
        if (!module) {
            return false;
        }
        try {
            const status = await module.getStatus();
            return status.supported === true && status.enabled === true;
        } catch {
            return false;
        }
    },

    getStatus: async (): Promise<NfcStatus> => {
        const module = requireNativeModule();
        try {
            const status = await module.getStatus();
            return {
                supported: status.supported === true,
                enabled: status.enabled === true,
                sessionActive: status.sessionActive === true,
                sessionId: typeof status.sessionId === 'number' ? status.sessionId : null,
                tagConnected: status.tagConnected === true,
                tagAvailable: status.tagAvailable === true,
                tag: status.tag || null,
                otherSession:
                    status.otherSession === 'tangem' || status.otherSession === 'none'
                        ? status.otherSession
                        : 'unknown',
                otherSessionDetail: typeof status.otherSessionDetail === 'string' ? status.otherSessionDetail : null,
            };
        } catch (error) {
            throw toError(error);
        }
    },

    /**
     * Start a session: iOS shows the system sheet, Android starts reader mode. Resolves when the reader looks
     * for tags. The tag comes with the `tagFound` event (or use waitForTag / connect).
     */
    startSession: async (options: NfcSessionOptions = {}): Promise<{ sessionId: number }> => {
        const checked = checkedOptions(options);
        const module = requireNativeModule();

        // before the native call: the first event can come before the promise resolves
        subscribeNative(module);
        pendingStarts += 1;
        try {
            const { sessionId } = await module.startSession(checked);
            current = { sessionId, ndef: checked.ndef === true, tagPresent: false, tagLost: false };
            // the end event of the session before this one can have come while this start waited
            subscribeNative(module);
            return { sessionId };
        } catch (error) {
            throw toError(error);
        } finally {
            pendingStarts -= 1;
            if (!current && pendingStarts === 0) {
                unsubscribeNative();
            }
        }
    },

    /**
     * The connected tag, or the next tag the session finds. Rejects when the session ends first, or after
     * timeoutMs (the session stays open then).
     *
     * While it waits it does what the native side leaves to JS:
     * - a tag that was lost (an exchange gave TAG_LOST) is not given again: polling starts again first;
     * - after "more than one tag" and after a failed connection polling starts again (restart: false = not);
     * - Android: it asks for the status one time each second. When the Tangem SDK took the reader, the native
     *   module ends the session there and this call rejects with OTHER_SESSION_ACTIVE.
     */
    waitForTag: (options: { timeoutMs?: number; restart?: boolean } = {}): Promise<NfcTagInfo> => {
        const module = requireNativeModule();
        const restart = options.restart !== false;

        // the session of this call: events of another session (an older one, whose end comes late) are not for it
        const waitingFor = current ? current.sessionId : undefined;
        const mine = (sessionId: number) => waitingFor === undefined || sessionId === waitingFor;

        return new Promise<NfcTagInfo>((resolve, reject) => {
            let done = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let restartTimer: ReturnType<typeof setTimeout> | undefined;
            let poll: ReturnType<typeof setInterval> | undefined;
            const offs: Array<() => void> = [];

            const finish = (action: () => void) => {
                if (done) return;
                done = true;
                if (timer) clearTimeout(timer);
                if (restartTimer) clearTimeout(restartTimer);
                if (poll) clearInterval(poll);
                offs.forEach((off) => off());
                action();
            };

            const restartSoon = () => {
                if (!restart || done || restartTimer) return;
                restartTimer = setTimeout(() => {
                    restartTimer = undefined;
                    if (done) return;
                    // a failure here is not the answer of this call: the session end, or the time limit, is
                    NfcTransport.restartPolling().catch(() => {});
                }, RESTART_POLLING_MS);
            };

            offs.push(
                NfcTransport.addListener('tagFound', ({ sessionId, tag }) => {
                    if (mine(sessionId)) finish(() => resolve(tag));
                }),
            );
            offs.push(
                NfcTransport.addListener('multipleTags', ({ sessionId }) => {
                    if (mine(sessionId)) restartSoon();
                }),
            );
            offs.push(
                NfcTransport.addListener('tagConnectFailed', ({ sessionId }) => {
                    if (mine(sessionId)) restartSoon();
                }),
            );
            offs.push(
                NfcTransport.addListener('sessionEnded', ({ sessionId, reason, error }) => {
                    if (!mine(sessionId)) return;
                    finish(() => {
                        let code = NfcTransportErrors.SESSION_ENDED;
                        if (reason === 'userCancelled') code = NfcTransportErrors.USER_CANCELLED;
                        if (reason === 'timeout') code = NfcTransportErrors.SESSION_TIMEOUT;
                        if (reason === 'systemBusy') code = NfcTransportErrors.SYSTEM_BUSY;
                        if (reason === 'otherSession') code = NfcTransportErrors.OTHER_SESSION_ACTIVE;
                        reject(new NfcTransportError(code, error?.message, error?.native, error?.nativeCode));
                    });
                }),
            );

            if (options.timeoutMs !== undefined) {
                timer = setTimeout(
                    () => finish(() => reject(new NfcTransportError(NfcTransportErrors.TIMEOUT, 'No tag in time'))),
                    options.timeoutMs,
                );
            }

            // the status: a tag that was found before this call; no session
            const look = (first: boolean) =>
                module
                    .getStatus()
                    .then((status: any) => {
                        if (done) return;
                        if (status.sessionActive !== true) {
                            // a session that ended tells it with its event; without an event: there was none
                            if (first || !current) {
                                finish(() => reject(new NfcTransportError(NfcTransportErrors.NO_SESSION)));
                            }
                            return;
                        }
                        if (!first) return;
                        const lost = !!current && current.sessionId === status.sessionId && current.tagLost;
                        // the OS knows that the connected tag is gone (seen on a phone: a card that is taken
                        // away gives a blocking exchange no error in time, only this)
                        const gone = status.tagConnected === true && status.tagAvailable === false;
                        if (lost || gone) {
                            // the native side still has the tag that is gone: look again
                            if (restart) NfcTransport.restartPolling().catch(() => {});
                        } else if (status.tagConnected === true && status.tag) {
                            if (current && current.sessionId === status.sessionId) {
                                current.tagPresent = true;
                            }
                            finish(() => resolve(status.tag));
                        }
                    })
                    .catch((error: any) => {
                        if (first) finish(() => reject(toError(error)));
                    });

            look(true);
            if (Platform.OS === 'android') {
                poll = setInterval(() => look(false), STATUS_POLL_MS);
            }
        });
    },

    /**
     * startSession + waitForTag. When no tag comes (time limit, session end) the session is ended.
     */
    connect: async (
        options: NfcSessionOptions & { tagTimeoutMs?: number } = {},
    ): Promise<{ sessionId: number; tag: NfcTagInfo }> => {
        const { tagTimeoutMs, ...sessionOptions } = options;
        const { sessionId } = await NfcTransport.startSession(sessionOptions);
        try {
            const tag = await NfcTransport.waitForTag({ timeoutMs: tagTimeoutMs });
            return { sessionId, tag };
        } catch (error) {
            await NfcTransport.endSession().catch(() => {});
            throw error;
        }
    },

    /**
     * Send one command APDU (ISO 7816-4, short or extended length) to the connected tag.
     * The response can be longer than 256 bytes.
     */
    transceive: async (apdu: NfcBytes): Promise<NfcApduResponse> => {
        const hex = checkedApdu(apdu);
        const module = requireNativeModule();

        let result;
        try {
            result = await module.transceive(hex);
        } catch (error) {
            throw exchangeError(error);
        }
        return toApduResponse(result?.response);
    },

    /**
     * The same as transceive, as a blocking call: the JS thread waits for the answer of the tag.
     * For protocol code written for a synchronous transport (PC/SC). Not available with a remote JS debugger.
     */
    transceiveSync: (apdu: NfcBytes): NfcApduResponse => {
        const hex = checkedApdu(apdu);
        const module = requireNativeModule();

        const result = module.transceiveSync(hex);
        if (!result || result.error) {
            throw exchangeError(result?.error);
        }
        return toApduResponse(result.response);
    },

    /**
     * iOS: change the text of the system sheet. Android: no system sheet, resolves with false.
     */
    setMessage: async (text: string): Promise<boolean> => {
        if (typeof text !== 'string') {
            throw new NfcTransportError(NfcTransportErrors.INVALID_OPTIONS, 'The message is not a string');
        }
        const module = requireNativeModule();
        try {
            return (await module.setMessage(text)) === true;
        } catch (error) {
            throw toError(error);
        }
    },

    /**
     * Let go of the connected tag and look for tags again (the same tag is found again when it is still there).
     */
    restartPolling: async (): Promise<void> => {
        const module = requireNativeModule();
        try {
            await module.restartPolling();
            if (current) {
                current.tagPresent = false;
                current.tagLost = false;
            }
        } catch (error) {
            throw toError(error);
        }
    },

    /**
     * End the session. errorMessage (iOS): the sheet closes with this text as an error. No session: resolves.
     */
    endSession: async (options: { errorMessage?: string } = {}): Promise<void> => {
        const module = getNativeModule();
        if (!module) {
            return;
        }
        const nativeOptions: { errorMessage?: string } = {};
        if (typeof options?.errorMessage === 'string' && options.errorMessage.length > 0) {
            nativeOptions.errorMessage = options.errorMessage;
        }
        try {
            await module.endSession(nativeOptions);
        } catch (error) {
            throw toError(error);
        }
    },

    /**
     * Read the NDEF message of the connected tag. A tag with NDEF and no message gives no records.
     * The session must be started with ndef: true.
     */
    ndefRead: async (): Promise<NfcNdefMessage> => {
        requireNdef();
        const module = requireNativeModule();

        let result;
        try {
            result = await module.ndefRead();
        } catch (nativeError: any) {
            const facts: NfcNativeFacts | undefined = nativeError?.userInfo;
            // iOS reports "no message on the tag" as an error (403, zero length message)
            if (facts?.stage === 'ndefRead' && facts.domain === IOS_NFC_DOMAIN && facts.code === 403) {
                return {
                    status: facts.ndefStatus === 'readOnly' ? 'readOnly' : 'readWrite',
                    capacity: typeof facts.capacity === 'number' ? facts.capacity : 0,
                    records: [],
                };
            }
            throw exchangeError(nativeError);
        }

        if (result?.status === 'notSupported') {
            throw new NfcTransportError(NfcTransportErrors.NDEF_NOT_AVAILABLE, 'The tag has no NDEF');
        }
        return {
            status: result?.status === 'readWrite' || result?.status === 'readOnly' ? result.status : 'unknown',
            capacity: typeof result?.capacity === 'number' ? result.capacity : 0,
            records: Array.isArray(result?.records) ? result.records : [],
        };
    },

    /**
     * Write an NDEF message to the connected tag (it takes the place of the message on the tag).
     * The session must be started with ndef: true.
     */
    ndefWrite: async (records: NfcNdefRecord[]): Promise<void> => {
        const checked = checkedRecords(records);
        requireNdef();
        const module = requireNativeModule();
        try {
            await module.ndefWrite(checked);
        } catch (error) {
            throw exchangeError(error);
        }
    },

    /**
     * Listen to an event. Returns the function that removes the listener.
     * Events only come for a session that was started through this wrapper.
     */
    addListener: <K extends NfcTransportEventName>(
        name: K,
        handler: (payload: NfcTransportEvents[K]) => void,
    ): (() => void) => {
        if (!listeners[name]) {
            listeners[name] = new Set();
        }
        listeners[name].add(handler);
        return () => {
            listeners[name].delete(handler);
        };
    },

    parseApdu,
    toHex,
    toError,
};

/**
 * A card connection with the form of a PC/SC connection (transmit, present, uid, disconnect), on top of the
 * session of this module. Protocol code written for a PC/SC reader can use it as its transport.
 */
class NfcCardConnection {
    readonly reader = 'NFCTransport';
    // T=1 (PC/SC SCARD_PROTOCOL_T1): ISO 14443-4 is block oriented
    readonly protocol = 2;
    readonly sessionId: number;
    readonly tag: NfcTagInfo;
    private connected = true;

    constructor(sessionId: number, tag: NfcTagInfo) {
        this.sessionId = sessionId;
        this.tag = tag;
    }

    /**
     * Start a session and wait for a tag.
     */
    static open = async (options: NfcSessionOptions & { tagTimeoutMs?: number } = {}): Promise<NfcCardConnection> => {
        const { sessionId, tag } = await NfcTransport.connect(options);
        return new NfcCardConnection(sessionId, tag);
    };

    /**
     * Send a raw APDU, returns the full response including SW1 SW2. Blocking.
     */
    transmit = (apdu: Uint8Array): Buffer => {
        if (!this.connected) {
            throw new NfcTransportError(NfcTransportErrors.NO_SESSION, 'Card connection closed');
        }
        return Buffer.from(NfcTransport.transceiveSync(apdu).response, 'hex');
    };

    /**
     * Send a raw APDU, returns the full response including SW1 SW2. Not blocking.
     */
    transmitAsync = async (apdu: Uint8Array): Promise<Buffer> => {
        if (!this.connected) {
            throw new NfcTransportError(NfcTransportErrors.NO_SESSION, 'Card connection closed');
        }
        return Buffer.from((await NfcTransport.transceive(apdu)).response, 'hex');
    };

    /**
     * Is the tag still there, as far as this session knows? Nothing is sent to the tag: a tag that left the
     * field is known after the next exchange.
     */
    present = (): boolean => {
        return this.connected && !!current && current.sessionId === this.sessionId && current.tagPresent;
    };

    uid = (): Buffer | undefined => {
        return this.tag.uid ? Buffer.from(this.tag.uid, 'hex') : undefined;
    };

    /**
     * Close the connection: the session of the module ends.
     */
    disconnect = (): void => {
        if (!this.connected) {
            return;
        }
        this.connected = false;
        if (current && current.sessionId === this.sessionId) {
            NfcTransport.endSession().catch(() => {});
        }
    };
}

/* Export ==================================================================== */
export { NfcCardConnection };

export default NfcTransport;
