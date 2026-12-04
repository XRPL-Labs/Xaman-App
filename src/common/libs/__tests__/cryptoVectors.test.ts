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
 *
 * scripts/crypto-vectors/vectors-uov.json (the UOV engine and SHAKE): the SHAKE values are checked against Node;
 * Node has no UOV, so the UOV cases are checked for their form only. Their values come from the pqov library
 * itself (build-uov-vectors.js checks the published SHA-256 of its response files).
 *
 * scripts/crypto-vectors/vectors-uov-ledger.json (UOV as a ledger implementation uses it): the form of the cases,
 * and the values that need no UOV engine (the seed of a family seed, the address of a key id).
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { uovSizes } from '../cryptoPrimitives';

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

describe('UOV vector file', () => {
    const file = JSON.parse(fs.readFileSync(path.join(VECTOR_DIR, 'vectors-uov.json'), 'utf8'));
    const { groups }: { groups: any[] } = file;
    const katGroups = groups.filter((group) => group.op === 'uovKat');

    it('has the known answers of the 4 parameter sets of pqov in the two public key forms', () => {
        expect(file.pqovCommit).toBe('fac2ec1fe6d8ea508eab4b98eb5341e1eed930a4');
        const published = katGroups.filter((group) => group.source.startsWith('pqov KAT '));
        expect(published.map((group) => `${group.common.params.field},${group.common.params.n},${group.common.params.m}`)).toEqual([
            '16,160,64',
            '256,119,45',
            '256,193,72',
            '256,259,96',
        ]);
        for (const group of published) {
            expect(group.forms).toEqual(['classic', 'compressed']);
            expect(group.cases).toHaveLength(100);
            expect(group.common.params).toMatchObject({ hash: 'shake256', expander: 'aes128ctr', saltBytes: 16, secretSeedBytes: 32 });
        }
        // the options and sizes without a published file: 4-round AES, SHAKE128, other n / m, other lengths
        expect(katGroups).toHaveLength(24);
        expect(katGroups.some((group) => group.common.params.expander === 'aes128ctr-4r')).toBe(true);
        expect(katGroups.some((group) => group.common.params.hash === 'shake128')).toBe(true);
        expect(katGroups.some((group) => group.common.params.saltBytes === 0)).toBe(true);
        expect(katGroups.some((group) => group.common.params.secretSeedBytes === 64)).toBe(true);
    });

    it('has cases of the correct form', () => {
        const names = new Set<string>();
        for (const group of katGroups) {
            const { params } = group.common;
            const { signatureBytes } = uovSizes({ ...params, keyForm: 'compressed' });
            for (const entry of group.cases) {
                const name = `${group.source} | ${entry.id}`;
                expect(names.has(name)).toBe(false);
                names.add(name);
                expect(entry.seed).toMatch(new RegExp(`^[0-9a-f]{${params.secretSeedBytes * 2}}$`));
                expect(entry.sig).toMatch(new RegExp(`^[0-9a-f]{${signatureBytes * 2}}$`));
                expect(entry.msg).toMatch(/^([0-9a-f]{2})+$/);
                // a signature is w | salt
                expect(entry.sig.endsWith(entry.salt)).toBe(true);
                expect(entry.salt).toHaveLength(params.saltBytes * 2);
                expect(Object.keys(entry.pk).sort()).toEqual([...group.forms].sort());
                for (const form of group.forms) expect(entry.pk[form]).toMatch(/^[0-9a-f]{64}$/);
            }
        }
        expect(names.size).toBe(600);
        for (const group of groups.filter((entry) => entry.op !== 'uovKat')) {
            for (const entry of group.cases) {
                const name = `${group.source} | ${group.op} | ${entry.id}`;
                expect(names.has(name)).toBe(false);
                names.add(name);
                expect(['valid', 'invalid']).toContain(entry.x);
            }
        }
    });

    it('has SHAKE values that agree with Node', () => {
        let checked = 0;
        for (const group of groups.filter((entry) => entry.op === 'xof' && entry.common.hash)) {
            for (const entry of group.cases.filter((item: any) => item.x === 'valid')) {
                const output = crypto.createHash(group.common.hash, { outputLength: entry.p.length }).update(hex(entry.p.data)).digest();
                if (entry.rh) expect(crypto.createHash('sha256').update(output).digest('hex')).toBe(entry.rh);
                else expect(output.toString('hex')).toBe(entry.r);
                checked += 1;
            }
        }
        expect(checked).toBe(148);
    });

    it('has a refusal for every limit of the parameters', () => {
        const refusals = groups.find((group) => group.op === 'uovPublicKey' && group.source === 'module rule').cases;
        expect(refusals.length).toBeGreaterThanOrEqual(30);
        for (const entry of refusals) expect(entry).toMatchObject({ x: 'invalid', e: 'INVALID_INPUT' });
    });
});

describe('UOV ledger vector file', () => {
    const file = JSON.parse(fs.readFileSync(path.join(VECTOR_DIR, 'vectors-uov-ledger.json'), 'utf8'));
    const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest();
    const sha512Half = (data: Buffer) => crypto.createHash('sha512').update(data).digest().subarray(0, 32);
    // Base58Check of the XRP Ledger: a type byte, the payload, 4 bytes of a double SHA-256
    const base58Check = (type: number, payload: Buffer) => {
        const alphabet = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';
        const body = Buffer.concat([Buffer.from([type]), payload]);
        const bytes = Buffer.concat([body, sha256(sha256(body)).subarray(0, 4)]);
        let number = BigInt(`0x${bytes.toString('hex')}`);
        let text = '';
        while (number > 0n) {
            text = alphabet[Number(number % 58n)] + text;
            number /= 58n;
        }
        for (const byte of bytes) {
            if (byte !== 0) break;
            text = alphabet[0] + text;
        }
        return text;
    };

    it('is for the parameter set of the ledger proposals, with the library commit of the engine', () => {
        expect(file.pqovCommit).toBe('fac2ec1fe6d8ea508eab4b98eb5341e1eed930a4');
        expect(file.params).toEqual({
            field: 256,
            n: 119,
            m: 45,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        });
        expect(uovSizes(file.params)).toMatchObject({ publicKeyBytes: 46591, signatureBytes: 135 });
        expect(file.keyFormPrefix).toBe('f001');
    });

    it('has cases of the correct form, and the values that need no UOV engine are correct', () => {
        const { signatureBytes } = uovSizes(file.params);
        const ids = new Set<number>();
        let seeds = 0;
        let keys = 0;
        let signatures = 0;
        for (const entry of file.cases) {
            expect(ids.has(entry.id)).toBe(false);
            ids.add(entry.id);
            expect(entry.where).toMatch(/^src\/test/);
            expect(entry.seed).toMatch(/^[0-9a-f]{64}$/);
            if (entry.familySeed) {
                seeds += 1;
                expect(entry.familySeed).toMatch(/^[0-9a-f]{32}$/);
                // the seed rule: the first half of SHA-512 of the 16 bytes
                expect(sha512Half(hex(entry.familySeed)).toString('hex')).toBe(entry.seed);
                if (entry.familySeedText) expect(base58Check(0x21, hex(entry.familySeed))).toBe(entry.familySeedText);
            }
            if (entry.keyFormSha256) {
                keys += 1;
                expect(entry.keyFormSha256).toMatch(/^[0-9a-f]{64}$/);
                expect(entry.keyHash).toMatch(/^[0-9a-f]{64}$/);
                expect(entry.keyId).toMatch(/^[0-9a-f]{40}$/);
                // the key id is RIPEMD-160 of the SHA-256 of the key form
                expect(crypto.createHash('ripemd160').update(hex(entry.keyFormSha256)).digest('hex')).toBe(entry.keyId);
                if (entry.address) expect(base58Check(0x00, hex(entry.keyId))).toBe(entry.address);
            }
            if (entry.sig) {
                signatures += 1;
                expect(entry.sig).toMatch(new RegExp(`^[0-9a-f]{${signatureBytes * 2}}$`));
                expect(entry.msg).toMatch(/^([0-9a-f]{2})+$/);
                expect(entry.salt).toHaveLength(file.params.saltBytes * 2);
                expect(entry.sig.endsWith(entry.salt)).toBe(true);
            }
        }
        expect([seeds, keys, signatures]).toEqual([2, 4, 3]);
    });
});
