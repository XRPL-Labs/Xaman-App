/**
 * A simulation of a Tangem card for the tests of the NFC transport test page: OPEN_SESSION (fast, strong) and
 * READ (card, wallet list), plain and encrypted. It uses the crypto of Node itself, so the tests also prove
 * that the JavaScript calculations of the page (primitives.ts) give the same values.
 *
 * The card keeps every command it gets (`commands`), so a test can prove what the page sent.
 */

const nodeCrypto = jest.requireActual('node:crypto');

/**
 * The secure random source of the app for a test: the app sets `crypto.getRandomValues` to its native source
 * at its start (global.ts); a test has the source of Node.
 */
export const useNodeRandomSource = () => {
    Object.defineProperty(global, 'crypto', {
        configurable: true,
        writable: true,
        value: { getRandomValues: (array: Uint8Array) => nodeCrypto.randomFillSync(array) },
    });
};

export const CARD_UID = '04A1B2C3D4E5F6';
export const CARD_ID = 'CB79000000018201';
export const FIRMWARE = '4.52r';

const sha256 = (data: Buffer | string): Buffer => nodeCrypto.createHash('sha256').update(data).digest();

export const DEFAULT_ACCESS_CODE_HASH = sha256('000000').toString('hex').toUpperCase();

const crc16a = (data: Buffer): Buffer => {
    let crc = 0x6363;
    data.forEach((byte) => {
        let b = (byte ^ crc) & 0xff;
        b = (b ^ (b << 4)) & 0xff;
        crc = ((crc >> 8) ^ (b << 8) ^ (b << 3) ^ (b >> 4)) & 0xffff;
    });
    return Buffer.from([crc & 0xff, crc >> 8]);
};

const tlv = (tag: number, value: Buffer): Buffer => {
    const header =
        value.length > 0xfe
            ? Buffer.from([tag, 0xff, value.length >> 8, value.length & 0xff])
            : Buffer.from([tag, value.length]);
    return Buffer.concat([header, value]);
};

const decode = (data: Buffer): Array<{ tag: number; value: Buffer }> => {
    const out: Array<{ tag: number; value: Buffer }> = [];
    let i = 0;
    while (i + 2 <= data.length) {
        const tag = data[i++];
        let length = data[i++];
        if (length === 0xff) {
            length = data.readUInt16BE(i);
            i += 2;
        }
        out.push({ tag, value: data.subarray(i, i + length) });
        i += length;
    }
    return out;
};

const IV = Buffer.alloc(16);
const encrypt = (key: Buffer, data: Buffer): Buffer => {
    const cipher = nodeCrypto.createCipheriv('aes-256-cbc', key, IV);
    return Buffer.concat([cipher.update(data), cipher.final()]);
};
const decrypt = (key: Buffer, data: Buffer): Buffer => {
    const decipher = nodeCrypto.createDecipheriv('aes-256-cbc', key, IV);
    return Buffer.concat([decipher.update(data), decipher.final()]);
};

const sw = (value: number): Buffer => Buffer.from([value >> 8, value & 0xff]);

export interface CardOptions {
    /** the card gives its UID in the answer of OPEN_SESSION (a card that does not: the UID of the tag is used) */
    uidInAnswer?: boolean;
    /** the card wants encryption: a plain READ gets 6982 */
    needsEncryption?: boolean;
    /** the access code hash of the card (hex); default: the hash of the default code */
    accessCodeHash?: string;
}

export const makeCard = (options: CardOptions = {}) => {
    const commands: string[] = [];
    let sessionKey: Buffer | undefined;
    let sessionMode = 0;

    const accessCodeHash = Buffer.from(options.accessCodeHash ?? DEFAULT_ACCESS_CODE_HASH, 'hex');

    // the READ of the card: 216 bytes with a real card; here a card ID, a status, a firmware and public data
    const cardData = Buffer.concat([
        tlv(0x01, Buffer.from(CARD_ID, 'hex')),
        tlv(0x20, Buffer.from('TANGEM\0', 'utf8')),
        tlv(0x02, Buffer.from([0x02])),
        tlv(0x80, Buffer.from(`${FIRMWARE}\0`, 'utf8')),
        tlv(0x03, Buffer.alloc(65, 0x04)),
    ]);
    // the list of the wallets: longer than 256 bytes (4 entries of 100 bytes)
    const walletList = Buffer.concat([0, 1, 2, 3].map((index) => tlv(0x68, Buffer.alloc(98, 0xa0 + index))));

    const read = (fields: Buffer): { status: number; data: Buffer } => {
        const entries = decode(fields);
        const pin = entries.find((entry) => entry.tag === 0x10)?.value;
        const mode = entries.find((entry) => entry.tag === 0x23)?.value;
        if (!pin || !pin.equals(accessCodeHash)) {
            return { status: 0x6a86, data: Buffer.alloc(0) };
        }
        if (mode && mode.equals(Buffer.from([0x03]))) {
            const cardId = entries.find((entry) => entry.tag === 0x01)?.value;
            if (!cardId || cardId.toString('hex').toUpperCase() !== CARD_ID) {
                return { status: 0x6a86, data: Buffer.alloc(0) };
            }
            return { status: 0x9000, data: walletList };
        }
        return { status: 0x9000, data: cardData };
    };

    /** the answer of the card for one command (hex, with the status word) */
    const answer = (apduHex: string): string => {
        commands.push(apduHex.toUpperCase());
        const apdu = Buffer.from(apduHex, 'hex');
        const [cla, ins, p1, p2] = [apdu[0], apdu[1], apdu[2], apdu[3]];
        const body = apdu[4] !== 0 ? apdu.subarray(5, 5 + apdu[4]) : apdu.subarray(7, 7 + apdu.readUInt16BE(5));
        let out: Buffer;

        if (cla !== 0x00) {
            out = sw(0x6e00);
        } else if (ins === 0xff) {
            // OPEN_SESSION
            const keyA = decode(body).find((entry) => entry.tag === 0x1a)!.value;
            let keyB: Buffer;
            let secret: Buffer;
            if (p2 === 0x01) {
                keyB = nodeCrypto.randomBytes(16);
                secret = Buffer.concat([keyA, keyB]);
            } else {
                const ecdh = nodeCrypto.createECDH('secp256k1');
                keyB = ecdh.generateKeys();
                secret = ecdh.computeSecret(keyA);
            }
            const protocolKey = nodeCrypto.pbkdf2Sync(accessCodeHash, Buffer.from(CARD_UID, 'hex'), 50, 32, 'sha256');
            sessionKey = sha256(Buffer.concat([secret, protocolKey]));
            sessionMode = p2;
            const fields = [tlv(0x1b, keyB)];
            if (options.uidInAnswer !== false) fields.push(tlv(0x0b, Buffer.from(CARD_UID, 'hex')));
            out = Buffer.concat([...fields, sw(0x9000)]);
        } else if (ins === 0xf2 && p1 === 0x00) {
            if (options.needsEncryption) {
                out = sw(0x6982);
            } else {
                const result = read(body);
                out = Buffer.concat([result.data, sw(result.status)]);
            }
        } else if (ins === 0xf2 && sessionKey && p1 === sessionMode) {
            const plain = decrypt(sessionKey, body);
            const fields = plain.subarray(4);
            if (plain.readUInt16BE(0) !== fields.length || !crc16a(fields).equals(plain.subarray(2, 4))) {
                out = sw(0x6a86);
            } else {
                const result = read(fields);
                const framed = Buffer.concat([
                    Buffer.from([result.data.length >> 8, result.data.length & 0xff]),
                    crc16a(result.data),
                    result.data,
                ]);
                out =
                    result.status === 0x9000
                        ? Buffer.concat([encrypt(sessionKey, framed), sw(0x9000)])
                        : sw(result.status);
            }
        } else {
            // every other command: the card does not know it (a test fails when the page sends one)
            out = sw(0x6d00);
        }
        return out.toString('hex').toUpperCase();
    };

    return { answer, commands, cardData, walletList };
};

/** the instruction bytes (hex) of the commands that a card got */
export const instructions = (commands: string[]): string[] => commands.map((command) => command.slice(2, 4));
