/**
 * Feature test, NFC transport (issue 745): the READ of a Tangem card, and the rule "read commands only".
 *
 * READ ONLY. This file can make two commands, and no other:
 *   - READ          00 F2 ..   the card gives its data; nothing on the card changes
 *   - OPEN_SESSION  00 FF ..   the card and the phone agree on a key for the encryption of this NFC session
 *                              (in the memory of the card until the card leaves the field); nothing is stored
 * `checkReadOnlyCommand` is the gate: the page sends a command to a card only after this check, and the
 * check refuses every other class byte and every other instruction (SIGN, CREATE_WALLET, PURGE_WALLET,
 * SET_PIN, personalize, back-up commands, SELECT, ...). The instruction byte of a command is never
 * encrypted, so the check holds for a command with an encrypted body too.
 *
 * The access code is the fixed default value of a card without an access code (the value that every
 * Tangem scan sends first). The page has no field for an access code: it does not try access codes.
 *
 * The protocol is that of the Tangem NFC CLI utility (tests/fixtures/tangem-nfc-cli): frame, TLV, CRC and
 * key rules are the same; a test runs this file against a card simulation that uses Node's own crypto.
 *
 * Nothing runs at import. The calculations (hash, AES, key agreement) are in primitives.ts: plain JavaScript
 * of this page, so that the page adds no package import to the app.
 */
import { Buffer } from 'buffer';

import {
    aes256CbcDecrypt,
    aes256CbcEncrypt,
    oneTimeKeyPair,
    pbkdf2Sha256,
    randomBytes,
    sha256 as hash,
} from './primitives';

/* Constants ==================================================================== */
/** the application identifier of a Tangem card (iOS: `selectedAid` of the tag) */
export const TANGEM_AID = 'A000000812010208';

export const INS_READ = 0xf2;
export const INS_OPEN_SESSION = 0xff;

export type ReadEncryption = 'none' | 'fast' | 'strong';
export const ENCRYPTION_BYTE: Record<ReadEncryption, number> = { none: 0x00, fast: 0x01, strong: 0x02 };

/** what a READ gives: the card data, or the list of the wallets (the long answer) */
export type ReadMode = 'card' | 'wallets';
const INTERACTION_BYTE: Record<ReadMode, string> = { card: '01', wallets: '03' };

export const TAG = {
    CARD_ID: 0x01,
    STATUS: 0x02,
    UID: 0x0b,
    PIN: 0x10,
    SESSION_KEY_A: 0x1a,
    SESSION_KEY_B: 0x1b,
    INTERACTION_MODE: 0x23,
    FIRMWARE_VERSION: 0x80,
};

// the access code of a card that has none
const DEFAULT_ACCESS_CODE = '000000';
const AES_BLOCK = 16;
const ZERO_IV = '00'.repeat(AES_BLOCK);

/* Types ==================================================================== */
export interface TlvEntry {
    tag: number;
    /** hex, upper case */
    value: string;
}

export interface OpenSession {
    /** the OPEN_SESSION command, hex */
    apdu: string;
    /**
     * The key of the session, from the answer of the card.
     * @param answerData the data of the answer (hex, without the status word)
     * @param tagUid the UID of the tag (hex), for a card that gives no UID in its answer
     */
    sessionKey: (answerData: string, tagUid: string | null | undefined) => string;
}

export interface CardSummary {
    bytes: number;
    /** each TLV of the answer: its tag and its number of bytes */
    tags: Array<{ tag: string; bytes: number }>;
    cardId?: string;
    firmware?: string;
    status?: number;
}

/* Helpers ==================================================================== */
const bytes = (hex: string): Buffer => Buffer.from(hex, 'hex');
const toHex = (value: ArrayLike<number>): string => Buffer.from(Array.from(value)).toString('hex').toUpperCase();
const byteHex = (value: number): string => (value & 0xff).toString(16).padStart(2, '0').toUpperCase();
const u16Hex = (value: number): string => byteHex(value >> 8) + byteHex(value);

const isHex = (value: unknown): value is string =>
    typeof value === 'string' && value.length % 2 === 0 && /^[0-9a-fA-F]*$/.test(value);

const sha256 = (data: Buffer): string => toHex(hash(data));

/** SHA-256 of the default access code: the value of the PIN field of a READ */
export const defaultAccessCodeHash = (): string => sha256(Buffer.from(DEFAULT_ACCESS_CODE, 'utf8'));

/** CRC-A (ISO 14443-3) of the bytes, low byte first (as the card wants it). */
export const crc16a = (hex: string): string => {
    let crc = 0x6363;
    bytes(hex).forEach((byte: number) => {
        let b = (byte ^ crc) & 0xff;
        b = (b ^ (b << 4)) & 0xff;
        crc = ((crc >> 8) ^ (b << 8) ^ (b << 3) ^ (b >> 4)) & 0xffff;
    });
    return byteHex(crc) + byteHex(crc >> 8);
};

/** One TLV of the card protocol: tag, length (one byte, or FF and two bytes), value. */
export const tlv = (tag: number, value: string): string => {
    const length = value.length / 2;
    const header = length > 0xfe ? `${byteHex(tag)}FF${u16Hex(length)}` : byteHex(tag) + byteHex(length);
    return header + value.toUpperCase();
};

/**
 * The TLV list of a card answer. Throws for a value that is longer than the data.
 * @param strict for the gate: the fields must use all the bytes (no byte after the last field, no cut header)
 */
export const decodeTlv = (hex: string, strict = false): TlvEntry[] => {
    const data = bytes(hex);
    const out: TlvEntry[] = [];
    let i = 0;
    let cut = false;
    while (i + 2 <= data.length) {
        const tag = data[i++];
        let length = data[i++];
        if (length === 0xff) {
            if (i + 2 > data.length) {
                cut = true;
                break;
            }
            length = data[i] * 256 + data[i + 1];
            i += 2;
        }
        if (i + length > data.length) {
            throw new Error(`TLV ${byteHex(tag)}: ${length} bytes wanted, ${data.length - i} left`);
        }
        out.push({ tag, value: toHex(data.slice(i, i + length)) });
        i += length;
    }
    if (strict && (cut || i !== data.length)) {
        throw new Error('TLV: bytes after the last field');
    }
    return out;
};

const findTlv = (entries: TlvEntry[], tag: number): string | undefined =>
    entries.find((entry) => entry.tag === tag)?.value;

/** An ISO 7816-4 command without Le: 00 INS P1 P2 Lc data (Lc in the extended form above 255 bytes). */
const frame = (ins: number, p1: number, p2: number, data: string): string => {
    const length = data.length / 2;
    const lc = length <= 0xff ? byteHex(length) : `00${u16Hex(length)}`;
    return `00${byteHex(ins)}${byteHex(p1)}${byteHex(p2)}${lc}${data}`;
};

const aesEncrypt = (key: string, data: string): string => {
    return toHex(aes256CbcEncrypt(bytes(key), bytes(ZERO_IV), bytes(data)));
};

const aesDecrypt = (key: string, data: string): string => {
    return toHex(aes256CbcDecrypt(bytes(key), bytes(ZERO_IV), bytes(data)));
};

/* Commands ==================================================================== */
/**
 * The fields of a READ.
 * @param cardId for the list of the wallets: the card ID that the READ of the card gave (hex, 8 bytes)
 */
export const readPayload = (mode: ReadMode, cardId?: string): string => {
    if (mode === 'card') {
        return tlv(TAG.PIN, defaultAccessCodeHash()) + tlv(TAG.INTERACTION_MODE, INTERACTION_BYTE.card);
    }
    if (!isHex(cardId) || cardId.length !== 16) {
        throw new Error('The READ of the wallet list needs the card ID of the READ of the card');
    }
    return (
        tlv(TAG.INTERACTION_MODE, INTERACTION_BYTE.wallets) +
        tlv(TAG.PIN, defaultAccessCodeHash()) +
        tlv(TAG.CARD_ID, cardId)
    );
};

/**
 * The READ command (hex).
 * @param sessionKey for `fast` and `strong`: the key that `openSession().sessionKey()` gave
 */
export const readCommand = (payload: string, encryption: ReadEncryption, sessionKey?: string): string => {
    if (encryption === 'none') {
        return frame(INS_READ, 0x00, 0x00, payload);
    }
    if (!isHex(sessionKey) || sessionKey.length !== 64) {
        throw new Error('A READ with encryption needs the key of OPEN_SESSION');
    }
    const body = aesEncrypt(sessionKey, u16Hex(payload.length / 2) + crc16a(payload) + payload);
    return frame(INS_READ, ENCRYPTION_BYTE[encryption], 0x00, body);
};

/**
 * OPEN_SESSION for one NFC session: the command, and the function that makes the key from the answer.
 * - fast: 16 random bytes; the key material is those bytes and the bytes of the card.
 * - strong: a one-time secp256k1 key pair; the key material is the ECDH value with the key of the card.
 * The key: SHA-256( key material | PBKDF2-SHA256( SHA-256(access code), UID, 50 rounds, 32 bytes ) ).
 */
export const openSession = (encryption: 'fast' | 'strong'): OpenSession => {
    let keyA: string;
    let secret: (keyB: string) => string;

    if (encryption === 'fast') {
        keyA = toHex(randomBytes(16));
        secret = (keyB) => keyA + keyB;
    } else {
        const pair = oneTimeKeyPair();
        keyA = toHex(pair.publicKey);
        secret = (keyB) => toHex(pair.sharedSecret(bytes(keyB)));
    }

    return {
        apdu: frame(INS_OPEN_SESSION, 0x00, ENCRYPTION_BYTE[encryption], tlv(TAG.SESSION_KEY_A, keyA)),
        sessionKey: (answerData, tagUid) => {
            const entries = decodeTlv(answerData);
            const keyB = findTlv(entries, TAG.SESSION_KEY_B);
            const uid = findTlv(entries, TAG.UID) ?? (isHex(tagUid) && tagUid.length > 0 ? tagUid : undefined);
            if (!keyB || !uid) {
                throw new Error('OPEN_SESSION: the answer has no session key or no UID');
            }
            const protocolKey = toHex(pbkdf2Sha256(bytes(defaultAccessCodeHash()), bytes(uid), 50, 32));
            return sha256(bytes(secret(keyB) + protocolKey));
        },
    };
};

/**
 * The fields of an encrypted answer. Throws when the key does not fit (a card with an access code of its
 * own) or when the length or the CRC of the answer is wrong.
 */
export const decryptAnswer = (sessionKey: string, data: string): string => {
    let plain: string;
    try {
        plain = aesDecrypt(sessionKey, data);
    } catch (error: any) {
        throw new Error(`The answer can not be decrypted with the key of this session (${error?.message})`);
    }
    const length = parseInt(plain.slice(0, 4), 16);
    const payload = plain.slice(8);
    if (plain.length < 8 || length !== payload.length / 2 || crc16a(payload) !== plain.slice(4, 8)) {
        throw new Error('The decrypted answer has a wrong length or a wrong CRC');
    }
    return payload;
};

/** What a READ answer holds: the tags with their lengths, and the three values to compare with a normal scan. */
export const summarize = (payload: string): CardSummary => {
    const entries = decodeTlv(payload);
    const firmware = findTlv(entries, TAG.FIRMWARE_VERSION);
    const status = findTlv(entries, TAG.STATUS);
    return {
        bytes: payload.length / 2,
        tags: entries.map((entry) => ({ tag: byteHex(entry.tag), bytes: entry.value.length / 2 })),
        cardId: findTlv(entries, TAG.CARD_ID),
        firmware: firmware ? bytes(firmware).toString('utf8').replace(/\0+$/, '') : undefined,
        status: status ? parseInt(status, 16) : undefined,
    };
};

export const cardIdOf = (payload: string): string | undefined => findTlv(decodeTlv(payload), TAG.CARD_ID);

/* The gate ==================================================================== */
/**
 * Is this command one of the read commands of this page?
 * @returns undefined when the command can go to a card, else the reason of the refusal (English)
 */
export const checkReadOnlyCommand = (apdu: unknown): string | undefined => {
    if (!isHex(apdu) || apdu.length < 10) {
        return 'not a command with data';
    }
    const data = bytes(apdu);
    const [cla, ins, p1, p2] = [data[0], data[1], data[2], data[3]];

    if (cla !== 0x00) {
        return `class byte ${byteHex(cla)}: only 00`;
    }
    if (ins !== INS_READ && ins !== INS_OPEN_SESSION) {
        return `instruction ${byteHex(ins)}: only READ (F2) and OPEN_SESSION (FF)`;
    }

    // the data, and nothing after it (no Le)
    let body: Buffer;
    if (data[4] !== 0x00) {
        body = data.slice(5);
        if (body.length !== data[4]) return 'the length byte does not fit the data';
    } else {
        if (data.length < 8) return 'the length bytes do not fit the data';
        body = data.slice(7);
        if (body.length === 0 || body.length !== data[5] * 256 + data[6]) {
            return 'the length bytes do not fit the data';
        }
    }

    let entries: TlvEntry[];

    if (ins === INS_OPEN_SESSION) {
        if (p1 !== 0x00 || (p2 !== ENCRYPTION_BYTE.fast && p2 !== ENCRYPTION_BYTE.strong)) {
            return 'OPEN_SESSION: P1 is 00 and P2 is 01 (fast) or 02 (strong)';
        }
        try {
            entries = decodeTlv(toHex(body), true);
        } catch {
            return 'OPEN_SESSION: the data is not a TLV list';
        }
        const keyBytes = p2 === ENCRYPTION_BYTE.fast ? 16 : 65;
        if (entries.length !== 1 || entries[0].tag !== TAG.SESSION_KEY_A || entries[0].value.length !== keyBytes * 2) {
            return 'OPEN_SESSION: the data is one session key and nothing else';
        }
        return undefined;
    }

    // READ
    if (p2 !== 0x00) {
        return 'READ: P2 is 00';
    }
    if (p1 === ENCRYPTION_BYTE.fast || p1 === ENCRYPTION_BYTE.strong) {
        // the body is encrypted: the instruction byte, which is not, says what the card does
        return body.length % AES_BLOCK === 0 ? undefined : 'READ: the encrypted data is not a number of AES blocks';
    }
    if (p1 !== ENCRYPTION_BYTE.none) {
        return 'READ: P1 is 00, 01 (fast) or 02 (strong)';
    }
    try {
        entries = decodeTlv(toHex(body), true);
    } catch {
        return 'READ: the data is not a TLV list';
    }
    const allowed = [TAG.PIN, TAG.INTERACTION_MODE, TAG.CARD_ID];
    const tags = entries.map((entry) => entry.tag);
    if (tags.some((tag) => allowed.indexOf(tag) === -1) || new Set(tags).size !== tags.length) {
        return 'READ: a field that this page does not send';
    }
    if (findTlv(entries, TAG.PIN) !== defaultAccessCodeHash()) {
        return 'READ: the access code field is not the default value';
    }
    const mode = findTlv(entries, TAG.INTERACTION_MODE);
    const cardId = findTlv(entries, TAG.CARD_ID);
    if (mode === INTERACTION_BYTE.card && cardId === undefined) {
        return undefined;
    }
    if (mode === INTERACTION_BYTE.wallets && cardId !== undefined && cardId.length === 16) {
        return undefined;
    }
    return 'READ: not the READ of the card and not the READ of the wallet list';
};
