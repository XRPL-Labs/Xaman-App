/**
 * Feature test, Vault store: the JavaScript checks of the test hardware keys (p256.ts), against the crypto of
 * Node.
 */
import crypto from 'crypto';

import { asciiBytes, bytesOf, hexOf, publicKeyOf, sha256, sharedSecretOf, verifySignature } from '../p256';

const nodeKeyPair = () => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const privateKey = crypto.createPrivateKey({
        key: {
            kty: 'EC',
            crv: 'P-256',
            d: ecdh.getPrivateKey().toString('base64url'),
            x: ecdh.getPublicKey().subarray(1, 33).toString('base64url'),
            y: ecdh.getPublicKey().subarray(33, 65).toString('base64url'),
        },
        format: 'jwk',
    });
    return { ecdh, privateKey, publicKeyHex: ecdh.getPublicKey('hex') };
};

const nodeSign = (privateKey: crypto.KeyObject, messageHex: string): string =>
    crypto
        .sign('sha256', Buffer.from(messageHex, 'hex'), { key: privateKey, dsaEncoding: 'ieee-p1363' })
        .toString('hex');

describe('p256.ts of the Vault store test page', () => {
    it('SHA-256: the same as Node, for lengths around the block size', () => {
        for (const length of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 200]) {
            const data = crypto.randomBytes(length);
            expect(hexOf(sha256(new Uint8Array(data)))).toBe(crypto.createHash('sha256').update(data).digest('hex'));
        }
        expect(hexOf(sha256(asciiBytes('abc')))).toBe(
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        );
    });

    it('hex and ASCII helpers refuse what they can not convert', () => {
        expect(hexOf(bytesOf('00ff10'))).toBe('00ff10');
        expect(() => bytesOf('abc')).toThrow();
        expect(() => bytesOf('zz')).toThrow();
        expect(() => asciiBytes('é')).toThrow();
        expect(() => asciiBytes('a\nb')).toThrow();
    });

    it('accepts a signature of Node for its public key, 20 times (random nonces, high and low s)', () => {
        for (let i = 0; i < 20; i++) {
            const { privateKey, publicKeyHex } = nodeKeyPair();
            const message = hexOf(new Uint8Array(crypto.randomBytes(1 + i * 7)));
            const signature = nodeSign(privateKey, message);
            expect(verifySignature(publicKeyHex, message, signature)).toBe(true);
        }
    });

    it('refuses a signature of another message, of another key, and a changed signature', () => {
        const { privateKey, publicKeyHex } = nodeKeyPair();
        const other = nodeKeyPair();
        const message = hexOf(asciiBytes('Xaman feature test'));
        const signature = nodeSign(privateKey, message);

        expect(verifySignature(publicKeyHex, hexOf(asciiBytes('Xaman feature tesT')), signature)).toBe(false);
        expect(verifySignature(other.publicKeyHex, message, signature)).toBe(false);
        const changed = `${signature.slice(0, 10)}${signature[10] === '0' ? '1' : '0'}${signature.slice(11)}`;
        expect(verifySignature(publicKeyHex, message, changed)).toBe(false);
        // r or s out of range
        expect(verifySignature(publicKeyHex, message, `${'00'.repeat(32)}${signature.slice(64)}`)).toBe(false);
        expect(verifySignature(publicKeyHex, message, `${signature.slice(0, 64)}${'ff'.repeat(32)}`)).toBe(false);
    });

    it('throws for a public key or a signature in a wrong form', () => {
        const { privateKey, publicKeyHex } = nodeKeyPair();
        const signature = nodeSign(privateKey, '00');
        expect(() => verifySignature(publicKeyHex.slice(2), '00', signature)).toThrow('65 bytes');
        // a point that is not on the curve
        const offCurve = `${publicKeyHex.slice(0, 129)}${publicKeyHex[129] === '0' ? '1' : '0'}`;
        expect(offCurve).toHaveLength(130);
        expect(() => verifySignature(offCurve, '00', signature)).toThrow('not a point');
        expect(() => verifySignature(publicKeyHex, '00', signature.slice(2))).toThrow('64 bytes');
    });

    it('the public key of a number and the ECDH value are the same as in Node', () => {
        for (let i = 0; i < 5; i++) {
            const mine = crypto.createECDH('prime256v1');
            mine.generateKeys();
            const other = nodeKeyPair();
            const scalar = mine.getPrivateKey().toString('hex').padStart(64, '0');

            expect(publicKeyOf(scalar)).toBe(mine.getPublicKey('hex'));
            expect(sharedSecretOf(scalar, other.publicKeyHex)).toBe(
                mine.computeSecret(Buffer.from(other.publicKeyHex, 'hex')).toString('hex'),
            );
        }
        expect(() => publicKeyOf('00'.repeat(32))).toThrow('between 1 and n - 1');
        expect(() => publicKeyOf('01')).toThrow('32 bytes');
    });
});
