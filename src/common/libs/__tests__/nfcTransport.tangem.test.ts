/**
 * The form of the transport, proven with real protocol code.
 *
 * tests/fixtures/tangem-nfc-cli holds the protocol layer of the Tangem NFC CLI utility (session, encryption,
 * TLV, card parser) WITHOUT ANY CHANGE (the first test compares the files with their SHA-256). That code talks to
 * a card through a PC/SC connection (`conn.transmit(apdu)`: blocking, full response with the status word).
 * Here it runs on top of NfcCardConnection, with a mock of the native NFCTransportModule, and behind that mock a
 * card that is written in this file: it answers READ and OPEN_SESSION as a Tangem card does (plain, fast and strong
 * encryption, security delay, a response above 256 bytes, an extended length command).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { NativeModules } from 'react-native';

import NfcTransport, { NfcCardConnection, NfcTransportError, NfcTransportErrors } from '../nfcTransport';

/* The fixture uses @noble/curves 2 for ECDH; here node's crypto does the same calculation ==================== */
jest.mock(
    '@noble/curves/secp256k1.js',
    () => {
        const nodeCrypto = require('crypto');
        const ecdh = (secretKey: Uint8Array) => {
            const pair = nodeCrypto.createECDH('secp256k1');
            pair.setPrivateKey(Buffer.from(secretKey));
            return pair;
        };
        return {
            secp256k1: {
                utils: {
                    randomSecretKey: () => {
                        const pair = nodeCrypto.createECDH('secp256k1');
                        pair.generateKeys();
                        return new Uint8Array(pair.getPrivateKey());
                    },
                },
                getPublicKey: (secretKey: Uint8Array, compressed = true) =>
                    new Uint8Array(ecdh(secretKey).getPublicKey(null, compressed ? 'compressed' : 'uncompressed')),
                // a compressed point: one prefix byte + X (the fixture drops the prefix)
                getSharedSecret: (secretKey: Uint8Array, peer: Uint8Array) =>
                    new Uint8Array(
                        Buffer.concat([Buffer.from([0x02]), ecdh(secretKey).computeSecret(Buffer.from(peer))]),
                    ),
            },
        };
    },
    { virtual: true },
);

const FIXTURE = path.resolve(__dirname, '../../../../tests/fixtures/tangem-nfc-cli');

/* eslint-disable import/no-dynamic-require */
const { Session, TangemError, frame } = require(`${FIXTURE}/src/session.ts`);
const { INS, TAG, SW, READ_MODE, CARD_SETTINGS } = require(`${FIXTURE}/src/constants.ts`);
const { Tlv, buildTlv } = require(`${FIXTURE}/src/tlv.ts`);
const { parseCard } = require(`${FIXTURE}/src/card.ts`);
const fixtureCrypto = require(`${FIXTURE}/src/crypto.ts`);
/* eslint-enable import/no-dynamic-require */

/* A card ==================================================================== */
const sha256 = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest();
const ZERO_IV = Buffer.alloc(16);

type Mode = 'none' | 'fast' | 'strong';
const MODE_OF_BYTE: { [key: number]: Mode } = { 0: 'none', 1: 'fast', 2: 'strong' };
const ORDER: Mode[] = ['none', 'fast', 'strong'];

class SimulatedCard {
    uid = Buffer.from('04A1B2C3D4E5F6', 'hex');
    cardId = 'AB02000000055357';
    accessCode = '000000';
    // the weakest encryption this card accepts
    minimum: Mode = 'none';
    // READ answers "need pause" this many times first (security delay)
    pauses = 0;

    key?: Buffer;
    keyMode?: Mode;
    // what came in, for the assertions
    commands: Array<{ ins: number; kind: string; lc: number; mode: Mode; apduLength: number }> = [];
    lastReadResponseLength = 0;

    settingsMask() {
        let mask = CARD_SETTINGS.isReusable | CARD_SETTINGS.allowSetPIN1 | CARD_SETTINGS.allowHDWallets;
        if (this.minimum === 'none') mask |= CARD_SETTINGS.allowUnencrypted;
        if (this.minimum !== 'strong') mask |= CARD_SETTINGS.allowFastEncryption;
        return mask;
    }

    readResponse(): Buffer {
        const mask = Buffer.alloc(4);
        mask.writeUInt32BE(this.settingsMask() >>> 0);
        const cardData = buildTlv([
            [TAG.BATCH_ID, Buffer.from('0027', 'hex')],
            [TAG.MANUFACTURE_DATE_TIME, Buffer.from([0x07, 0xe9, 3, 14])],
            [TAG.ISSUER_NAME, Buffer.from('TANGEM AG\0')],
            [TAG.CARD_ID_MANUFACTURER_SIGNATURE, Buffer.alloc(64, 0x5a)],
        ]);
        return buildTlv([
            [TAG.CARD_ID, Buffer.from(this.cardId, 'hex')],
            [TAG.MANUFACTURER_NAME, Buffer.from('TANGEM\0')],
            [TAG.STATUS, Buffer.from([1])],
            [TAG.FIRMWARE_VERSION, Buffer.from('4.52r\0')],
            [TAG.CARD_PUBLIC_KEY, Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 0x11)])],
            [TAG.CARD_SIGNATURE, Buffer.alloc(64, 0x33)],
            [TAG.SETTINGS_MASK, mask],
            [TAG.ISSUER_PUBLIC_KEY, Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 0x22)])],
            [TAG.CARD_DATA, cardData],
            [TAG.HEALTH, Buffer.from([0])],
            [TAG.WALLETS_COUNT, Buffer.from([3])],
            [TAG.PIN_IS_DEFAULT, Buffer.from([1])],
            [TAG.BACKUP_STATUS, Buffer.from([0])],
        ]);
    }

    protocolKey() {
        return crypto.pbkdf2Sync(sha256(this.accessCode), this.uid, 50, 32, 'sha256');
    }

    encrypt(payload: Buffer): Buffer {
        const length = Buffer.from([payload.length >> 8, payload.length & 0xff]);
        const cipher = crypto.createCipheriv('aes-256-cbc', this.key!, ZERO_IV);
        return Buffer.concat([
            cipher.update(Buffer.concat([length, fixtureCrypto.crc16a(payload), payload])),
            cipher.final(),
        ]);
    }

    decrypt(body: Buffer): Buffer | undefined {
        try {
            const decipher = crypto.createDecipheriv('aes-256-cbc', this.key!, ZERO_IV);
            const plain = Buffer.concat([decipher.update(body), decipher.final()]);
            const payload = plain.subarray(4);
            if (
                plain.readUInt16BE(0) !== payload.length ||
                !fixtureCrypto.crc16a(payload).equals(plain.subarray(2, 4))
            ) {
                return undefined;
            }
            return payload;
        } catch {
            return undefined;
        }
    }

    static sw(value: number) {
        return Buffer.from([value >> 8, value & 0xff]);
    }

    /** One command APDU in, response data + SW1 SW2 out. */
    handle(apdu: Buffer): Buffer {
        const parsed = NfcTransport.parseApdu(apdu);
        if (!parsed) {
            throw new Error('the card got bytes that are not a command APDU');
        }
        const body = apdu.subarray(parsed.extended ? 7 : 5, (parsed.extended ? 7 : 5) + parsed.lc);
        const mode = MODE_OF_BYTE[parsed.ins === INS.OPEN_SESSION ? parsed.p2 : parsed.p1];
        this.commands.push({ ins: parsed.ins, kind: parsed.case, lc: parsed.lc, mode, apduLength: apdu.length });

        if (parsed.ins === INS.OPEN_SESSION) {
            const keyA = new Tlv(body).bytes(TAG.SESSION_KEY_A);
            let keyB: Buffer;
            let secret: Buffer;
            if (mode === 'fast') {
                keyB = crypto.randomBytes(16);
                secret = Buffer.concat([keyA, keyB]);
            } else {
                const pair = crypto.createECDH('secp256k1');
                keyB = pair.generateKeys();
                secret = pair.computeSecret(keyA);
            }
            this.key = sha256(Buffer.concat([secret, this.protocolKey()]));
            this.keyMode = mode;
            return Buffer.concat([
                buildTlv([
                    [TAG.SESSION_KEY_B, keyB],
                    [TAG.UID, this.uid],
                ]),
                SimulatedCard.sw(SW.PROCESS_COMPLETED),
            ]);
        }

        if (ORDER.indexOf(mode) < ORDER.indexOf(this.minimum)) {
            return SimulatedCard.sw(SW.NEED_ENCRYPTION);
        }

        let tlv = body;
        if (mode !== 'none') {
            const plain = this.key && this.keyMode === mode ? this.decrypt(body) : undefined;
            if (!plain) {
                return SimulatedCard.sw(SW.INVALID_PARAMS);
            }
            tlv = plain;
        }

        if (parsed.ins !== INS.READ) {
            return SimulatedCard.sw(SW.INS_NOT_SUPPORTED);
        }
        const pin = new Tlv(tlv).bytes(TAG.PIN);
        if (!pin || !pin.equals(sha256(this.accessCode))) {
            return SimulatedCard.sw(SW.INVALID_PARAMS);
        }
        if (this.pauses > 0) {
            this.pauses -= 1;
            // not encrypted, with the time that is left in units of 10 ms
            const left = 100 * (this.pauses + 1);
            return Buffer.concat([
                buildTlv([[TAG.PAUSE, Buffer.from([left >> 8, left & 0xff])]]),
                SimulatedCard.sw(SW.NEED_PAUSE),
            ]);
        }

        const response = this.readResponse();
        this.lastReadResponseLength = response.length;
        return Buffer.concat([
            mode === 'none' ? response : this.encrypt(response),
            SimulatedCard.sw(SW.PROCESS_COMPLETED),
        ]);
    }
}

/* The native module, with the card behind it ==================================================================== */
const TAG_INFO = {
    type: 'iso7816',
    uid: '04A1B2C3D4E5F6',
    historicalBytes: '80',
    applicationData: null,
    selectedAid: 'A000000812010208',
};

const makeNative = (card: SimulatedCard) => {
    let sessionActive = false;
    const exchange = (hex: string) => {
        if (!sessionActive) {
            return {
                error: {
                    code: 'NO_SESSION',
                    message: 'No session',
                    userInfo: { platform: 'ios', stage: 'transceive' },
                },
            };
        }
        // the native modules take and give upper case hex
        expect(hex).toMatch(/^[0-9A-F]+$/);
        return { response: card.handle(Buffer.from(hex, 'hex')).toString('hex').toUpperCase() };
    };
    return {
        addListener: jest.fn(),
        removeListeners: jest.fn(),
        getStatus: jest.fn(() =>
            Promise.resolve({
                supported: true,
                enabled: true,
                sessionActive,
                sessionId: sessionActive ? 1 : null,
                tagConnected: sessionActive,
                tag: sessionActive ? TAG_INFO : null,
                otherSession: 'none',
            }),
        ),
        startSession: jest.fn(() => {
            sessionActive = true;
            return Promise.resolve({ sessionId: 1 });
        }),
        endSession: jest.fn(() => {
            sessionActive = false;
            return Promise.resolve({ ended: true });
        }),
        transceiveSync: jest.fn(exchange),
        transceive: jest.fn((hex: string) => {
            const result: any = exchange(hex);
            return result.error ? Promise.reject(Object.assign(new Error(), result.error)) : Promise.resolve(result);
        }),
    };
};

const readCommand = (session: any, extra: Array<[number, Buffer]> = []) =>
    session.send(INS.READ, [
        [TAG.PIN, session.accessCodeHash],
        [TAG.INTERACTION_MODE, Buffer.from([READ_MODE.CARD])],
        ...extra,
    ]);

describe('NfcTransport under the protocol code of the Tangem NFC CLI utility', () => {
    let card: SimulatedCard;
    let native: ReturnType<typeof makeNative>;
    let connection: NfcCardConnection;

    beforeAll(() => {
        // the fixture calls Bun.sleep(0) between the answers of a security delay
        (global as any).Bun = {
            sleep: (ms: number) =>
                new Promise((resolve) => {
                    setTimeout(resolve, ms);
                }),
        };
    });

    afterAll(() => {
        delete (global as any).Bun;
    });

    beforeEach(async () => {
        card = new SimulatedCard();
        native = makeNative(card);
        NativeModules.NFCTransportModule = native;
        connection = await NfcCardConnection.open({ message: 'Hold your card near the phone' });
    });

    afterEach(() => {
        connection.disconnect();
        delete NativeModules.NFCTransportModule;
    });

    it('runs the protocol files without any change', () => {
        const expected: { [file: string]: string } = {
            'src/card.ts': '376280ebf341a0e8e849e775f417c38f68c78b6246c8d197567a0ede470331e6',
            'src/constants.ts': 'a0cc98e274b92599ab73f483423a6cd1729c0a38d1258869dd31b823425da65e',
            'src/crypto.ts': '32ebd729ac94dc250c419bb3957671a0f06ce67b775bbb37f00c89bff3375f8f',
            'src/session.ts': 'a8eeaad0891d379c8005b7ce54b9f0e3474154bf70b1d503e5cb9095974f4cc4',
            'src/tlv.ts': '2b4cb9ed20b59488ff430eb762cc582eee6d84566d81f6a43f38868d69d686ba',
        };
        Object.keys(expected).forEach((file) => {
            const hash = crypto
                .createHash('sha256')
                .update(fs.readFileSync(path.join(FIXTURE, file)))
                .digest('hex');
            expect(`${file} ${hash}`).toBe(`${file} ${expected[file]}`);
        });
        // every source file of the fixture is in the list
        expect(fs.readdirSync(path.join(FIXTURE, 'src')).sort()).toEqual(Object.keys(expected).map((f) => f.slice(4)));
    });

    it('the connection has the members the protocol code uses', () => {
        expect(typeof connection.transmit).toBe('function');
        expect(typeof connection.uid).toBe('function');
        expect(typeof connection.present).toBe('function');
        expect(typeof connection.disconnect).toBe('function');
        expect(typeof connection.reader).toBe('string');
        expect(Buffer.isBuffer(connection.uid())).toBe(true);
        expect(native.startSession).toHaveBeenCalledWith({ message: 'Hold your card near the phone' });
    });

    it('READ without encryption: one blocking exchange, a response above 256 bytes, parsed complete', async () => {
        const session = new Session(connection, { encryption: 'none' });
        session.uid = connection.uid();

        const response = await readCommand(session);

        expect(native.transceiveSync).toHaveBeenCalledTimes(1);
        expect(native.transceive).not.toHaveBeenCalled();
        // the command the utility documents for the default access code, plus the interaction mode
        expect(native.transceiveSync.mock.calls[0][0]).toBe(
            '00F2000025102091B4D142823F7D20C5F08DF69122DE43F35F057A988D9619F6D3138485C9A203230101',
        );
        expect(card.commands).toEqual([{ ins: INS.READ, kind: '3S', lc: 37, mode: 'none', apduLength: 42 }]);

        expect(response.sw).toBe(0x9000);
        expect(card.lastReadResponseLength).toBeGreaterThan(256);
        expect(response.data.length).toBe(card.lastReadResponseLength);
        expect(response.data.equals(card.readResponse())).toBe(true);

        const info = parseCard(response.tlv, true);
        expect(info.cardId).toBe('AB02000000055357');
        expect(info.cardIdValid).toBe(true);
        expect(info.manufacturer).toBe('TANGEM');
        expect(info.issuer).toBe('TANGEM AG');
        expect(info.firmware.toString()).toBe('4.52r');
        expect(info.manufactureDate).toBe('2025-03-14');
        expect(info.maxWallets).toBe(3);
        expect(info.encryptionAllowed).toEqual(['none', 'fast', 'strong']);
        expect(info.cardPublicKey).toHaveLength(130);
    });

    it.each([['fast'], ['strong']])(
        'READ with %s encryption: OPEN_SESSION, then the encrypted exchange',
        async (mode) => {
            const session = new Session(connection, { encryption: mode });

            const response = await readCommand(session);

            expect(card.commands.map((c) => [c.ins, c.mode])).toEqual([
                [INS.OPEN_SESSION, mode],
                [INS.READ, mode],
            ]);
            // the session key was made on both sides from the exchange: the card could read the command, the
            // protocol code could read the answer
            expect(session.uid.equals(card.uid)).toBe(true);
            expect(response.sw).toBe(0x9000);
            expect(response.data.equals(card.readResponse())).toBe(true);
            expect(response.data.length).toBeGreaterThan(256);
            // on the wire the answer was encrypted: longer than the plain data, and not the plain data
            const wire = Buffer.from(native.transceiveSync.mock.results[1].value.response, 'hex');
            expect(wire.length).toBeGreaterThan(card.lastReadResponseLength + 2);
            expect(wire.includes(Buffer.from('TANGEM'))).toBe(false);
            expect(parseCard(response.tlv, true).cardId).toBe('AB02000000055357');

            // a second command uses the same session key: no second OPEN_SESSION
            await readCommand(session);
            expect(card.commands.filter((c) => c.ins === INS.OPEN_SESSION)).toHaveLength(1);
        },
    );

    it('goes from no encryption to fast to strong when the card asks for it', async () => {
        card.minimum = 'strong';
        const session = new Session(connection, {});
        session.uid = connection.uid();

        const response = await readCommand(session);

        expect(card.commands.map((c) => [c.ins, c.mode])).toEqual([
            [INS.READ, 'none'],
            [INS.OPEN_SESSION, 'fast'],
            [INS.READ, 'fast'],
            [INS.OPEN_SESSION, 'strong'],
            [INS.READ, 'strong'],
        ]);
        expect(session.encryption).toBe('strong');
        expect(parseCard(response.tlv, true).encryptionAllowed).toEqual(['strong']);
    });

    it('sends the same command again while the card is in its security delay', async () => {
        card.pauses = 3;
        const delays: number[] = [];
        const session = new Session(connection, {
            encryption: 'none',
            onSecurityDelay: (seconds: number) => delays.push(seconds),
        });

        const response = await readCommand(session);

        expect(native.transceiveSync).toHaveBeenCalledTimes(4);
        const sent = native.transceiveSync.mock.calls.map((call) => call[0]);
        expect(new Set(sent).size).toBe(1);
        expect(delays).toEqual([3, 2, 1]);
        expect(response.sw).toBe(0x9000);
    });

    it('sends a command above 255 data bytes with an extended length, plain and encrypted', async () => {
        const large: [number, Buffer] = [0x71, Buffer.alloc(300, 0x07)];

        const plain = new Session(connection, { encryption: 'none' });
        await readCommand(plain, [large]);
        expect(card.commands[0]).toEqual({
            ins: INS.READ,
            kind: '3E',
            lc: 37 + 4 + 300,
            mode: 'none',
            apduLength: 7 + 341,
        });
        expect(native.transceiveSync.mock.calls[0][0].slice(0, 14)).toBe('00F20000000155');

        const strong = new Session(connection, { encryption: 'strong' });
        const response = await readCommand(strong, [large]);
        const encrypted = card.commands[card.commands.length - 1];
        expect(encrypted.kind).toBe('3E');
        // 2 length + 2 CRC + 341 data = 345, padded to the AES block size
        expect(encrypted.lc).toBe(352);
        expect(response.data.equals(card.readResponse())).toBe(true);
    });

    it('the frame of the protocol code is a command for the transport, short and extended', () => {
        [0, 1, 3, 37, 255, 256, 300, 4096, 65535].forEach((length) => {
            const apdu: Buffer = frame(INS.READ, 0, 0, Buffer.alloc(length, 0xab));
            const parsed = NfcTransport.parseApdu(apdu);
            expect(parsed).toBeDefined();
            expect(parsed!.lc).toBe(length);
            expect(parsed!.le).toBeNull();
            expect(parsed!.extended).toBe(length > 255);
        });
    });

    it('a wrong access code is an error of the protocol code, not of the transport', async () => {
        const session = new Session(connection, { encryption: 'none', accessCode: '123456' });
        const error = await readCommand(session).then(
            () => undefined,
            (e: any) => e,
        );
        expect(error).toBeInstanceOf(TangemError);
        expect(error.sw).toBe(SW.INVALID_PARAMS);
    });

    it('a card that goes away in the middle of a command: a clean error, the next session reads', async () => {
        const lost = jest.fn();
        const off = NfcTransport.addListener('tagLost', lost);
        const session = new Session(connection, { encryption: 'fast' });

        // OPEN_SESSION gets its answer; the card leaves the field during the READ
        native.transceiveSync
            .mockImplementationOnce((hex: string) => ({
                response: card.handle(Buffer.from(hex, 'hex')).toString('hex').toUpperCase(),
            }))
            .mockImplementationOnce(() => ({
                error: {
                    code: 'NATIVE_ERROR',
                    message: 'Tag connection lost',
                    userInfo: {
                        platform: 'ios',
                        stage: 'transceive',
                        domain: 'NFCError',
                        code: 100,
                        description: 'Tag connection lost',
                    },
                },
            }));

        const error = await readCommand(session).then(
            () => undefined,
            (e: any) => e,
        );
        expect(error).toBeInstanceOf(NfcTransportError);
        expect(error.code).toBe(NfcTransportErrors.TAG_LOST);
        expect(error.native.code).toBe(100);
        expect(lost).toHaveBeenCalledTimes(1);
        expect(connection.present()).toBe(false);
        off();

        connection.disconnect();
        expect(native.endSession).toHaveBeenCalledTimes(1);

        // the next session
        connection = await NfcCardConnection.open();
        expect(native.startSession).toHaveBeenCalledTimes(2);
        const next = new Session(connection, { encryption: 'fast' });
        const response = await readCommand(next);
        expect(parseCard(response.tlv, true).cardId).toBe('AB02000000055357');
    });

    it('the session ended (user closed the sheet): the protocol code gets the value of the transport', async () => {
        const session = new Session(connection, { encryption: 'none' });
        await readCommand(session);

        await NfcTransport.endSession();
        const error = await readCommand(session).then(
            () => undefined,
            (e: any) => e,
        );
        expect(error).toBeInstanceOf(NfcTransportError);
        expect(error.code).toBe(NfcTransportErrors.NO_SESSION);
    });
});
