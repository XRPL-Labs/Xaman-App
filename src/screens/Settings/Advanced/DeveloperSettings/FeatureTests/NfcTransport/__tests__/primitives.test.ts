/**
 * Feature test, NFC transport (issue 745): the JavaScript calculations of the page, each against the crypto
 * of Node.
 */
import {
    aes256CbcDecrypt,
    aes256CbcEncrypt,
    hmacSha256,
    oneTimeKeyPair,
    pbkdf2Sha256,
    randomBytes,
    sha256,
} from '../primitives';

import { useNodeRandomSource } from './cardSimulation';

const node = jest.requireActual('node:crypto');

const hex = (data: Uint8Array): string => Buffer.from(data).toString('hex');
const random = (length: number): Buffer => node.randomBytes(length);

beforeEach(() => {
    useNodeRandomSource();
});

describe('SHA-256', () => {
    it('gives the value of Node for each length from 0 to 200 bytes', () => {
        for (let length = 0; length <= 200; length += 1) {
            const data = random(length);
            expect(`${length}: ${hex(sha256(data))}`).toBe(
                `${length}: ${node.createHash('sha256').update(data).digest('hex')}`,
            );
        }
    });

    it('gives the known value of "abc" and of a long text', () => {
        expect(hex(sha256(Buffer.from('abc')))).toBe(
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        );
        const long = Buffer.alloc(100000, 0x61);
        expect(hex(sha256(long))).toBe(node.createHash('sha256').update(long).digest('hex'));
    });
});

describe('HMAC-SHA-256 and PBKDF2', () => {
    it.each([0, 1, 32, 63, 64, 65, 200])('HMAC with a key of %s bytes', (keyLength) => {
        const key = random(keyLength);
        const data = random(77);
        expect(hex(hmacSha256(key, data))).toBe(node.createHmac('sha256', key).update(data).digest('hex'));
    });

    it.each([
        [50, 32, 32, 7],
        [1, 20, 6, 16],
        [3, 70, 32, 0],
        [2, 64, 100, 33],
    ])('PBKDF2 with %s rounds and %s bytes', (rounds, length, passwordLength, saltLength) => {
        const password = random(passwordLength);
        const salt = random(saltLength);
        expect(hex(pbkdf2Sha256(password, salt, rounds, length))).toBe(
            node.pbkdf2Sync(password, salt, rounds, length, 'sha256').toString('hex'),
        );
    });

    it('refuses rounds or a length that is not valid', () => {
        expect(() => pbkdf2Sha256(random(4), random(4), 0, 32)).toThrow('PBKDF2');
        expect(() => pbkdf2Sha256(random(4), random(4), 1, 0)).toThrow('PBKDF2');
    });
});

describe('AES-256-CBC', () => {
    const nodeEncrypt = (key: Buffer, iv: Buffer, data: Buffer): Buffer => {
        const cipher = node.createCipheriv('aes-256-cbc', key, iv);
        return Buffer.concat([cipher.update(data), cipher.final()]);
    };
    const nodeDecrypt = (key: Buffer, iv: Buffer, data: Buffer): Buffer => {
        const decipher = node.createDecipheriv('aes-256-cbc', key, iv);
        return Buffer.concat([decipher.update(data), decipher.final()]);
    };

    it('has the value of the standard for one block (FIPS 197, C.3)', () => {
        const key = Buffer.from('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f', 'hex');
        const block = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
        const out = aes256CbcEncrypt(key, Buffer.alloc(16), block);
        expect(hex(out.subarray(0, 16))).toBe('8ea2b7ca516745bfeafc49904b496089');
    });

    it('gives the value of Node, and reads what Node made, for each length from 0 to 70 bytes', () => {
        for (let length = 0; length <= 70; length += 1) {
            const key = random(32);
            const iv = length % 2 === 0 ? Buffer.alloc(16) : random(16);
            const data = random(length);

            const encrypted = aes256CbcEncrypt(key, iv, data);
            expect(`${length}: ${hex(encrypted)}`).toBe(`${length}: ${nodeEncrypt(key, iv, data).toString('hex')}`);
            expect(hex(aes256CbcDecrypt(key, iv, nodeEncrypt(key, iv, data)))).toBe(data.toString('hex'));
            expect(nodeDecrypt(key, iv, Buffer.from(encrypted)).toString('hex')).toBe(data.toString('hex'));
        }
    });

    it('reads a long text (the wallet list of a card has some hundred bytes)', () => {
        const key = random(32);
        const iv = Buffer.alloc(16);
        const data = random(1000);
        expect(hex(aes256CbcDecrypt(key, iv, nodeEncrypt(key, iv, data)))).toBe(data.toString('hex'));
    });

    it('refuses data that is not whole blocks, and a key or a start value of a wrong length', () => {
        const key = random(32);
        const iv = Buffer.alloc(16);
        expect(() => aes256CbcDecrypt(key, iv, Buffer.alloc(0))).toThrow('whole number of blocks');
        expect(() => aes256CbcDecrypt(key, iv, random(17))).toThrow('whole number of blocks');
        expect(() => aes256CbcEncrypt(random(16), iv, random(4))).toThrow('32 bytes');
        expect(() => aes256CbcDecrypt(key, random(8), random(16))).toThrow('32 bytes');
    });

    it('does not give the text for another key: an error, or other bytes', () => {
        const iv = Buffer.alloc(16);
        const data = random(40);
        const encrypted = nodeEncrypt(random(32), iv, data);
        let errors = 0;
        for (let i = 0; i < 40; i += 1) {
            try {
                expect(hex(aes256CbcDecrypt(random(32), iv, encrypted))).not.toBe(data.toString('hex'));
            } catch (error: any) {
                expect(error.message).toContain('padding');
                errors += 1;
            }
        }
        expect(errors).toBeGreaterThan(0);
    });
});

describe('random bytes', () => {
    it('come from crypto.getRandomValues, and from no other source', () => {
        const getRandomValues = jest.fn((array: Uint8Array) => array.fill(7));
        (global as any).crypto = { getRandomValues };
        expect(hex(randomBytes(4))).toBe('07070707');
        expect(getRandomValues).toHaveBeenCalledTimes(1);

        (global as any).crypto = {};
        expect(() => randomBytes(4)).toThrow('no secure random source');
        (global as any).crypto = undefined;
        expect(() => randomBytes(4)).toThrow('no secure random source');
    });
});

describe('secp256k1', () => {
    const N = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';

    it('has the public key of the private key 1 (the base point)', () => {
        const one = Buffer.from('01'.padStart(64, '0'), 'hex');
        expect(hex(oneTimeKeyPair(one).publicKey)).toBe(
            '04' +
                '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' +
                '483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8',
        );
    });

    it('gives the public key and the ECDH value of Node (8 key pairs)', () => {
        for (let i = 0; i < 8; i += 1) {
            const own = node.createECDH('secp256k1');
            own.generateKeys();
            const other = node.createECDH('secp256k1');
            other.generateKeys();

            // Node gives a private key with a zero first byte as 31 bytes (1 in 256): always pass 32 bytes.
            const pair = oneTimeKeyPair(Buffer.from(own.getPrivateKey('hex').padStart(64, '0'), 'hex'));
            expect(hex(pair.publicKey)).toBe(own.getPublicKey().toString('hex'));
            expect(hex(pair.sharedSecret(other.getPublicKey()))).toBe(
                own.computeSecret(other.getPublicKey()).toString('hex'),
            );
        }
    });

    it('makes a key pair of its own that Node agrees with', () => {
        const pair = oneTimeKeyPair();
        const other = node.createECDH('secp256k1');
        other.generateKeys();
        expect(pair.publicKey).toHaveLength(65);
        expect(hex(pair.sharedSecret(other.getPublicKey()))).toBe(
            other.computeSecret(Buffer.from(pair.publicKey)).toString('hex'),
        );
        // another key pair each time
        expect(hex(oneTimeKeyPair().publicKey)).not.toBe(hex(pair.publicKey));
    });

    it('refuses a key of the other side that is not a point of the curve', () => {
        const pair = oneTimeKeyPair();
        const other = node.createECDH('secp256k1');
        other.generateKeys();
        const good: Buffer = other.getPublicKey();

        const changed = Buffer.from(good);
        changed[64] ^= 0x01;
        expect(() => pair.sharedSecret(changed)).toThrow('not a point of the curve');
        expect(() => pair.sharedSecret(Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]))).toThrow('not a point');
        expect(() => pair.sharedSecret(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 0xff)]))).toThrow(
            'not a point',
        );
        // the short form and a wrong length
        expect(() => pair.sharedSecret(other.getPublicKey(undefined, 'compressed'))).toThrow('65 bytes');
        expect(() => pair.sharedSecret(good.subarray(0, 64))).toThrow('65 bytes');
        expect(() => pair.sharedSecret(Buffer.concat([Buffer.from([6]), good.subarray(1)]))).toThrow('65 bytes');
    });

    it('refuses a private key that is not valid', () => {
        expect(() => oneTimeKeyPair(Buffer.alloc(32))).toThrow('private key is not valid');
        expect(() => oneTimeKeyPair(Buffer.from(N, 'hex'))).toThrow('private key is not valid');
        expect(() => oneTimeKeyPair(Buffer.alloc(31, 1))).toThrow('private key is not valid');
    });

    it('stops when the random source gives no valid key', () => {
        (global as any).crypto = { getRandomValues: (array: Uint8Array) => array.fill(0) };
        expect(() => oneTimeKeyPair()).toThrow('gave no valid key');
    });

    it('says so when the JavaScript engine has no BigInt', () => {
        const original = (global as any).BigInt;
        try {
            jest.isolateModules(() => {
                const fresh = require('../primitives');
                (global as any).BigInt = undefined;
                expect(() => fresh.oneTimeKeyPair()).toThrow('no BigInt');
            });
        } finally {
            (global as any).BigInt = original;
        }
    });
});
