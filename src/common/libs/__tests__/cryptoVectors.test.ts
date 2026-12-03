/* eslint-disable max-len, no-bitwise, no-continue, no-restricted-syntax */

/**
 * A check of the known-answer vector files of the native crypto primitives against a third implementation:
 * the crypto module of Node (OpenSSL).
 *
 * scripts/crypto-vectors/vectors.json is what the iOS code (ios/XamanTests/CryptoPrimitivesTest.swift) and the
 * Android code (android/app/src/test/java/libs/security/crypto/CryptoPrimitivesTest.java) must reproduce. This
 * test proves that the expected values in the file are correct, apart from the cases that Node cannot do:
 *   - cases with a note (`n`): a rule of this module (limits, low S, no compressed P-256 point),
 *   - ECDSA with `hash: none` (Node has no call that signs or verifies a given digest),
 *   - ML-KEM and ML-DSA, and Argon2id (not in the Node version of the test runs; build-vectors.js checks the
 *     Argon2id values against Node 24 when it makes the files).
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

type VectorCase = { id: string; p: Record<string, any>; x: 'valid' | 'invalid' | 'either'; r?: any; n?: string };
type VectorGroup = { source: string; op: string; common: Record<string, any>; cases: VectorCase[] };

const VECTOR_DIR = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'crypto-vectors');
const load = (name: string): VectorGroup[] => JSON.parse(fs.readFileSync(path.join(VECTOR_DIR, name), 'utf8')).groups;

const hex = (value: string) => Buffer.from(value, 'hex');

const SKIP = Symbol('skip');
const SECP256K1_HALF_N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141') >> 1n;

const DER = {
    x25519Private: '302e020100300506032b656e04220420',
    x25519Public: '302a300506032b656e032100',
    ed25519Private: '302e020100300506032b657004220420',
    ed25519Public: '302a300506032b6570032100',
    p256Public: '3059301306072a8648ce3d020106082a8648ce3d030107034200',
    secp256k1Public: '3056301006072a8648ce3d020106052b8104000a034200',
    secp256k1PublicCompressed: '3036301006072a8648ce3d020106052b8104000a032200',
};

const privateKey = (prefix: string, raw: string) =>
    crypto.createPrivateKey({ key: hex(prefix + raw), format: 'der', type: 'pkcs8' });
const publicKey = (prefix: string, raw: string) =>
    crypto.createPublicKey({ key: hex(prefix + raw), format: 'der', type: 'spki' });

// the s value of a signature, read without any check of the form
const signatureS = (signature: Buffer, format: string): bigint | undefined => {
    if (format !== 'der') {
        return signature.length === 64 ? BigInt(`0x${signature.subarray(32).toString('hex')}`) : undefined;
    }
    const rLength = signature[3];
    const sLength = signature[5 + rLength];
    const s = signature.subarray(6 + rLength, 6 + rLength + sLength);
    return s.length ? BigInt(`0x${s.toString('hex')}`) : undefined;
};

/**
 * The reference result of one call: a value, or a thrown error for a refusal, or SKIP.
 */
const reference = (op: string, p: Record<string, any>): any => {
    switch (op) {
        case 'digest':
            return crypto.createHash(p.hash).update(hex(p.data)).digest('hex');
        case 'hmac':
            return crypto.createHmac(p.hash, hex(p.key)).update(hex(p.data)).digest('hex');
        case 'aesEncrypt': {
            if (p.mode === 'gcm') {
                const cipher = crypto.createCipheriv('aes-256-gcm', hex(p.key), hex(p.iv));
                cipher.setAAD(hex(p.aad || ''));
                const ciphertext = Buffer.concat([cipher.update(hex(p.data)), cipher.final()]).toString('hex');
                return { ciphertext, tag: cipher.getAuthTag().toString('hex') };
            }
            const cipher = crypto.createCipheriv('aes-256-cbc', hex(p.key), hex(p.iv));
            return { ciphertext: Buffer.concat([cipher.update(hex(p.data)), cipher.final()]).toString('hex') };
        }
        case 'aesDecrypt': {
            if (p.mode === 'gcm') {
                const decipher = crypto.createDecipheriv('aes-256-gcm', hex(p.key), hex(p.iv));
                decipher.setAAD(hex(p.aad || ''));
                decipher.setAuthTag(hex(p.tag));
                return Buffer.concat([decipher.update(hex(p.data)), decipher.final()]).toString('hex');
            }
            const decipher = crypto.createDecipheriv('aes-256-cbc', hex(p.key), hex(p.iv));
            return Buffer.concat([decipher.update(hex(p.data)), decipher.final()]).toString('hex');
        }
        case 'pbkdf2':
            return crypto.pbkdf2Sync(hex(p.password), hex(p.salt), p.iterations, p.length, p.hash).toString('hex');
        case 'hkdf': {
            // crypto.hkdfSync takes an info of at most 1024 bytes: the cases above that are not checked here
            if ((p.info || '').length > 2048) return SKIP;
            return Buffer.from(crypto.hkdfSync(p.hash, hex(p.ikm), hex(p.salt || ''), hex(p.info || ''), p.length)).toString('hex');
        }
        case 'scrypt':
            return crypto
                .scryptSync(hex(p.password), hex(p.salt), p.length, { N: p.N, r: p.r, p: p.p, maxmem: 128 * 1024 * 1024 })
                .toString('hex');
        case 'argon2id': {
            // Node has Argon2 from version 24.7
            const { argon2Sync } = crypto as any;
            if (typeof argon2Sync !== 'function') return SKIP;
            return argon2Sync('argon2id', {
                message: hex(p.password),
                nonce: hex(p.salt),
                parallelism: p.parallelism,
                tagLength: p.length,
                memory: p.memoryKiB,
                passes: p.iterations,
                ...(p.secret ? { secret: hex(p.secret) } : {}),
                ...(p.associatedData ? { associatedData: hex(p.associatedData) } : {}),
            }).toString('hex');
        }
        case 'getPublicKey': {
            if (p.algorithm === 'x25519' || p.algorithm === 'ed25519') {
                const key = privateKey(p.algorithm === 'x25519' ? DER.x25519Private : DER.ed25519Private, p.privateKey);
                return crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
            }
            if (p.algorithm === 'p256' || p.algorithm === 'secp256k1') {
                if (p.privateKey.length !== 64) throw new Error('length');
                const ecdh = crypto.createECDH(p.algorithm === 'p256' ? 'prime256v1' : 'secp256k1');
                ecdh.setPrivateKey(hex(p.privateKey));
                const compressed = p.algorithm === 'secp256k1' && p.compressed !== false;
                return ecdh.getPublicKey('hex', compressed ? 'compressed' : 'uncompressed');
            }
            return SKIP;
        }
        case 'keyAgreement': {
            if (p.algorithm === 'x25519') {
                return crypto
                    .diffieHellman({
                        privateKey: privateKey(DER.x25519Private, p.privateKey),
                        publicKey: publicKey(DER.x25519Public, p.publicKey),
                    })
                    .toString('hex');
            }
            const ecdh = crypto.createECDH(p.algorithm === 'p256' ? 'prime256v1' : 'secp256k1');
            ecdh.setPrivateKey(hex(p.privateKey));
            return ecdh.computeSecret(hex(p.publicKey)).toString('hex').padStart(64, '0');
        }
        case 'sign': {
            if (p.algorithm === 'ed25519') {
                return crypto.sign(null, hex(p.data), privateKey(DER.ed25519Private, p.privateKey)).toString('hex');
            }
            return SKIP;
        }
        case 'verify': {
            if (p.algorithm === 'ed25519') {
                return crypto.verify(null, hex(p.data), publicKey(DER.ed25519Public, p.publicKey), hex(p.signature));
            }
            if (p.algorithm !== 'p256' && p.algorithm !== 'secp256k1') return SKIP;
            if (p.hash === 'none') return SKIP;
            const signature = hex(p.signature);
            if (p.algorithm === 'secp256k1') {
                const s = signatureS(signature, p.format);
                if (s !== undefined && s > SECP256K1_HALF_N) return false;
            }
            let prefix = DER.p256Public;
            if (p.algorithm === 'secp256k1') {
                prefix = p.publicKey.length === 66 ? DER.secp256k1PublicCompressed : DER.secp256k1Public;
            }
            return crypto.verify(
                'sha256',
                hex(p.data),
                { key: publicKey(prefix, p.publicKey), dsaEncoding: p.format === 'der' ? 'der' : 'ieee-p1363' },
                signature,
            );
        }
        default:
            return SKIP;
    }
};

describe('crypto vector files', () => {
    const groups = load('vectors.json');
    const pqGroups = load('vectors-pq.json');

    it('have the cases of every primitive', () => {
        const count = (list: VectorGroup[], op: string, filter?: (group: VectorGroup) => boolean) =>
            list.filter((group) => group.op === op && (!filter || filter(group))).reduce((sum, group) => sum + group.cases.length, 0);
        const algorithm = (name: string) => (group: VectorGroup) => group.common.algorithm === name;

        expect(count(groups, 'digest')).toBeGreaterThanOrEqual(4);
        expect(count(groups, 'hmac')).toBeGreaterThanOrEqual(60);
        expect(count(groups, 'aesEncrypt', (group) => group.common.mode === 'gcm')).toBeGreaterThanOrEqual(70);
        expect(count(groups, 'aesDecrypt', (group) => group.common.mode === 'gcm')).toBeGreaterThanOrEqual(100);
        expect(count(groups, 'aesEncrypt', (group) => group.common.mode === 'cbc')).toBeGreaterThanOrEqual(20);
        expect(count(groups, 'aesDecrypt', (group) => group.common.mode === 'cbc')).toBeGreaterThanOrEqual(70);
        expect(count(groups, 'pbkdf2')).toBeGreaterThanOrEqual(100);
        expect(count(groups, 'hkdf')).toBeGreaterThanOrEqual(160);
        expect(count(groups, 'scrypt')).toBeGreaterThanOrEqual(5);
        expect(count(groups, 'argon2id')).toBeGreaterThanOrEqual(15);
        expect(count(groups, 'keyAgreement', algorithm('x25519'))).toBeGreaterThanOrEqual(500);
        expect(count(groups, 'keyAgreement', algorithm('p256'))).toBeGreaterThanOrEqual(350);
        expect(count(groups, 'keyAgreement', algorithm('secp256k1'))).toBeGreaterThanOrEqual(500);
        expect(count(groups, 'verify', algorithm('ed25519'))).toBeGreaterThanOrEqual(200);
        expect(count(groups, 'verify', algorithm('p256'))).toBeGreaterThanOrEqual(740);
        expect(count(groups, 'verify', algorithm('secp256k1'))).toBeGreaterThanOrEqual(700);
        expect(count(groups, 'sign', algorithm('secp256k1'))).toBeGreaterThanOrEqual(50);
        expect(count(groups, 'sign', algorithm('ed25519'))).toBeGreaterThanOrEqual(3);
        for (const name of ['mlkem768', 'mlkem1024']) {
            expect(count(pqGroups, 'getPublicKey', algorithm(name))).toBeGreaterThanOrEqual(4);
            expect(count(pqGroups, 'kemDecapsulate', algorithm(name))).toBeGreaterThanOrEqual(10);
            expect(count(pqGroups, 'kemEncapsulate', algorithm(name))).toBeGreaterThanOrEqual(4);
        }
        for (const name of ['mldsa65', 'mldsa87']) {
            expect(count(pqGroups, 'getPublicKey', algorithm(name))).toBeGreaterThanOrEqual(3);
            expect(count(pqGroups, 'verify', algorithm(name))).toBeGreaterThanOrEqual(20);
        }
    });

    it('have unique case names and known expectations', () => {
        const names = new Set<string>();
        for (const group of [...groups, ...pqGroups]) {
            for (const entry of group.cases) {
                const name = `${group.source} | ${group.op} | ${entry.id}`;
                expect(names.has(name)).toBe(false);
                names.add(name);
                expect(['valid', 'invalid', 'either']).toContain(entry.x);
            }
        }
        expect(names.size).toBeGreaterThan(3900);
    });

    it('agree with the crypto module of Node', () => {
        const problems: string[] = [];
        let checked = 0;
        let skipped = 0;
        for (const group of groups) {
            for (const entry of group.cases) {
                const params = { ...group.common, ...entry.p };
                const name = `${group.source} | ${group.op} | ${entry.id}`;
                // a rule of this module, not of the algorithm
                if (entry.n && entry.x === 'invalid') {
                    skipped += 1;
                    continue;
                }
                let result: any;
                let failed = false;
                try {
                    result = reference(group.op, params);
                } catch {
                    failed = true;
                }
                if (result === SKIP) {
                    skipped += 1;
                    continue;
                }
                checked += 1;
                if (group.op === 'verify' && result === false) failed = true;
                if (entry.x === 'valid') {
                    if (failed) problems.push(`${name}: Node refuses`);
                    else if (entry.r !== undefined && JSON.stringify(result) !== JSON.stringify(entry.r)) {
                        problems.push(`${name}: Node gives another result`);
                    }
                } else if (entry.x === 'invalid') {
                    if (!failed) problems.push(`${name}: Node accepts`);
                } else if (!failed && group.op !== 'verify' && entry.r !== undefined && JSON.stringify(result) !== JSON.stringify(entry.r)) {
                    problems.push(`${name}: Node gives another result`);
                }
            }
        }
        expect(problems).toEqual([]);
        expect(checked).toBeGreaterThan(3500);
        // the skipped cases: rules of this module, and ECDSA of a given digest
        expect(skipped).toBeLessThan(350);
    });
});
