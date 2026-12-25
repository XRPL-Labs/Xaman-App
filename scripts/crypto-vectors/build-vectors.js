#!/usr/bin/env node
/* eslint-disable no-console, no-bitwise, no-continue, no-restricted-syntax, max-len */
/**
 * Builds the known-answer vectors for the native crypto primitives (docs/crypto-module.md).
 *
 *   node scripts/crypto-vectors/build-vectors.js <directory with the Wycheproof testvectors_v1 files>
 *
 * Output: scripts/crypto-vectors/vectors.json and vectors-pq.json. The same two files are read by
 *   - ios/XamanTests/CryptoPrimitivesTest.swift            (the iOS native code)
 *   - android/app/src/test/java/libs/security/crypto/...   (the Android native code)
 *   - src/common/libs/__tests__/cryptoVectors.test.ts      (a check of the files against Node's crypto)
 *
 * Sources and their licences: see README.md in this directory.
 *
 * One case = { id, p: params, x: 'valid' | 'invalid' | 'either', r: expected result, n: note }.
 * The call is op(common + p), all binary values in lower case hex.
 *   valid   : the call succeeds and gives r (verify: true)
 *   invalid : the call fails with an error (verify: false or an error)
 *   either  : both are accepted; a result must be r
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SOURCE_DIR = process.argv[2];
if (!SOURCE_DIR || !fs.existsSync(path.join(SOURCE_DIR, 'aes_gcm_test.json'))) {
    console.error('usage: build-vectors.js <directory with the Wycheproof testvectors_v1 files>');
    process.exit(2);
}

// The limits of the module (docs/crypto-module.md). A Wycheproof case outside them must be refused.
const GCM_IV_MIN = 12;
const GCM_IV_MAX = 64;
const SECP256K1_N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
const SECP256K1_HALF_N = SECP256K1_N >> 1n;

const load = (name) => JSON.parse(fs.readFileSync(path.join(SOURCE_DIR, `${name}.json`), 'utf8'));
const groups = [];
const pqGroups = [];
const counters = {};

const add = (target, source, op, common, cases) => {
    if (!cases.length) return;
    target.push({ source, op, common, cases });
    counters[`${source} ${op}`] = cases.length;
};

const scalar32 = (hex) => {
    // Wycheproof writes a private key as a big-endian integer: sometimes with a leading 00, sometimes short
    let value = hex.replace(/^(00)+/, '');
    if (value.length > 64) return null;
    value = value.padStart(64, '0');
    return value;
};

/* AES-256-GCM ==================================================================== */
{
    const file = load('aes_gcm_test');
    const encrypt = [];
    const decrypt = [];
    for (const group of file.testGroups) {
        if (group.keySize !== 256 || group.tagSize !== 128) continue;
        for (const test of group.tests) {
            const ivBytes = test.iv.length / 2;
            const inLimits = ivBytes >= GCM_IV_MIN && ivBytes <= GCM_IV_MAX;
            const id = `aes_gcm_test#${test.tcId}`;
            const note = inLimits ? undefined : 'IV length outside the limits of the module';
            if (test.result === 'valid' || !inLimits) {
                encrypt.push({
                    id,
                    p: { key: test.key, iv: test.iv, data: test.msg, aad: test.aad },
                    x: inLimits ? 'valid' : 'invalid',
                    r: inLimits ? { ciphertext: test.ct, tag: test.tag } : undefined,
                    n: note,
                });
            }
            decrypt.push({
                id,
                p: { key: test.key, iv: test.iv, data: test.ct, tag: test.tag, aad: test.aad },
                x: inLimits && test.result === 'valid' ? 'valid' : 'invalid',
                r: inLimits && test.result === 'valid' ? test.msg : undefined,
                n: note,
            });
        }
    }
    add(groups, 'wycheproof aes_gcm_test', 'aesEncrypt', { mode: 'gcm' }, encrypt);
    add(groups, 'wycheproof aes_gcm_test', 'aesDecrypt', { mode: 'gcm' }, decrypt);
}

/* AES-256-CBC, PKCS#7 ==================================================================== */
{
    const file = load('aes_cbc_pkcs5_test');
    const encrypt = [];
    const decrypt = [];
    for (const group of file.testGroups) {
        if (group.keySize !== 256) continue;
        for (const test of group.tests) {
            const id = `aes_cbc_pkcs5_test#${test.tcId}`;
            if (test.result === 'valid') {
                encrypt.push({ id, p: { key: test.key, iv: test.iv, data: test.msg }, x: 'valid', r: { ciphertext: test.ct } });
            }
            decrypt.push({
                id,
                p: { key: test.key, iv: test.iv, data: test.ct },
                x: test.result === 'valid' ? 'valid' : 'invalid',
                r: test.result === 'valid' ? test.msg : undefined,
            });
        }
    }
    add(groups, 'wycheproof aes_cbc_pkcs5_test', 'aesEncrypt', { mode: 'cbc' }, encrypt);
    add(groups, 'wycheproof aes_cbc_pkcs5_test', 'aesDecrypt', { mode: 'cbc' }, decrypt);
}

/* HMAC ==================================================================== */
for (const hash of ['sha256', 'sha512']) {
    const file = load(`hmac_${hash}_test`);
    const cases = [];
    for (const group of file.testGroups) {
        // only the full-length tag; the module has no truncation and no compare function
        if (group.tagSize !== (hash === 'sha256' ? 256 : 512)) continue;
        for (const test of group.tests) {
            if (test.result !== 'valid') continue;
            cases.push({ id: `hmac_${hash}_test#${test.tcId}`, p: { key: test.key, data: test.msg }, x: 'valid', r: test.tag });
        }
    }
    add(groups, `wycheproof hmac_${hash}_test`, 'hmac', { hash }, cases);
}

/* HKDF ==================================================================== */
for (const hash of ['sha256', 'sha512']) {
    const file = load(`hkdf_${hash}_test`);
    const cases = [];
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            cases.push({
                id: `hkdf_${hash}_test#${test.tcId}`,
                p: { ikm: test.ikm, salt: test.salt, info: test.info, length: test.size },
                x: test.result === 'valid' ? 'valid' : 'invalid',
                r: test.result === 'valid' ? test.okm : undefined,
            });
        }
    }
    add(groups, `wycheproof hkdf_${hash}_test`, 'hkdf', { hash }, cases);
}

/* PBKDF2 ==================================================================== */
for (const hash of ['sha256', 'sha512']) {
    const file = load(`pbkdf2_hmac${hash}_test`);
    const cases = [];
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            const emptyPassword = test.password.length === 0;
            cases.push({
                id: `pbkdf2_hmac${hash}_test#${test.tcId}`,
                p: { password: test.password, salt: test.salt, iterations: test.iterationCount, length: test.dkLen },
                x: emptyPassword ? 'invalid' : 'valid',
                r: emptyPassword ? undefined : test.dk,
                n: emptyPassword ? 'an empty password is outside the limits of the module' : undefined,
            });
        }
    }
    add(groups, `wycheproof pbkdf2_hmac${hash}_test`, 'pbkdf2', { hash }, cases);
}

/* X25519 ==================================================================== */
{
    const file = load('x25519_test');
    const cases = [];
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            const zero = /^0+$/.test(test.shared);
            cases.push({
                id: `x25519_test#${test.tcId}`,
                p: { privateKey: test.private, publicKey: test.public },
                // RFC 7748 section 6.1: the all-zero output may be refused; this module refuses it
                x: zero ? 'invalid' : 'valid',
                r: zero ? undefined : test.shared,
                n: zero ? 'all-zero shared secret (low order public key): refused' : undefined,
            });
        }
    }
    add(groups, 'wycheproof x25519_test', 'keyAgreement', { algorithm: 'x25519' }, cases);
}

/* Ed25519 verify ==================================================================== */
{
    const file = load('ed25519_test');
    const cases = [];
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            // A public key of small order (the identity included): a signature can verify for any message.
            // Wycheproof accepts both answers; this module refuses such a key on both platforms.
            const smallOrder = (test.flags || []).includes('SmallOrderPublicKey');
            let expect = test.result === 'acceptable' ? 'either' : test.result;
            if (smallOrder) expect = 'invalid';
            cases.push({
                id: `ed25519_test#${test.tcId}`,
                p: { publicKey: group.publicKey.pk, data: test.msg, signature: test.sig },
                x: expect,
                r: expect === 'valid' ? true : undefined,
                n: smallOrder ? 'public key of small order: refused' : undefined,
            });
        }
    }
    add(groups, 'wycheproof ed25519_test', 'verify', { algorithm: 'ed25519' }, cases);
}

/* ECDSA verify ==================================================================== */
const ecdsa = (name, algorithm, format, lowSOnly) => {
    const file = load(name);
    const cases = [];
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            let expect = test.result;
            let note;
            if (lowSOnly && expect === 'valid' && format === 'raw' && test.sig.length === 128) {
                const s = BigInt(`0x${test.sig.slice(64)}`);
                if (s > SECP256K1_HALF_N) {
                    expect = 'invalid';
                    note = 'high S: refused by this module (secp256k1 signatures must be canonical)';
                }
            }
            cases.push({
                id: `${name}#${test.tcId}`,
                p: { publicKey: group.publicKey.uncompressed, data: test.msg, signature: test.sig },
                x: expect,
                r: expect === 'valid' ? true : undefined,
                n: note,
            });
        }
    }
    add(groups, `wycheproof ${name}`, 'verify', { algorithm, hash: 'sha256', format }, cases);
};
ecdsa('ecdsa_secp256r1_sha256_test', 'p256', 'der', false);
ecdsa('ecdsa_secp256r1_sha256_p1363_test', 'p256', 'raw', false);
ecdsa('ecdsa_secp256k1_sha256_bitcoin_test', 'secp256k1', 'der', true);
ecdsa('ecdsa_secp256k1_sha256_p1363_test', 'secp256k1', 'raw', true);

/* ECDH P-256 (raw points) ==================================================================== */
{
    const file = load('ecdh_secp256r1_ecpoint_test');
    const cases = [];
    let skipped = 0;
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            const privateKey = scalar32(test.private);
            if (!privateKey) {
                skipped += 1;
                continue;
            }
            const uncompressed = test.public.length === 130 && test.public.startsWith('04');
            let expect = test.result === 'acceptable' ? 'either' : test.result;
            let note;
            if (!uncompressed && expect !== 'invalid') {
                expect = 'invalid';
                note = 'P-256 public keys must be the 65-byte uncompressed point';
            }
            cases.push({
                id: `ecdh_secp256r1_ecpoint_test#${test.tcId}`,
                p: { privateKey, publicKey: test.public },
                x: expect,
                r: expect === 'valid' || expect === 'either' ? test.shared : undefined,
                n: note,
            });
        }
    }
    counters['ecdh_secp256r1_ecpoint_test skipped'] = skipped;
    add(groups, 'wycheproof ecdh_secp256r1_ecpoint_test', 'keyAgreement', { algorithm: 'p256' }, cases);
}

/* ECDH secp256k1 (the point is taken out of the X.509 structure) ============================== */
{
    const file = load('ecdh_secp256k1_test');
    const UNCOMPRESSED = '3056301006072a8648ce3d020106052b8104000a034200';
    const COMPRESSED = '3036301006072a8648ce3d020106052b8104000a032200';
    const cases = [];
    let skipped = 0;
    for (const group of file.testGroups) {
        for (const test of group.tests) {
            const privateKey = scalar32(test.private);
            let point;
            if (test.public.startsWith(UNCOMPRESSED) && test.public.length === UNCOMPRESSED.length + 130) {
                point = test.public.slice(UNCOMPRESSED.length);
            } else if (test.public.startsWith(COMPRESSED) && test.public.length === COMPRESSED.length + 66) {
                point = test.public.slice(COMPRESSED.length);
            }
            // the other cases test the ASN.1 parser of an X.509 key: this module takes the raw point
            if (!privateKey || !point) {
                skipped += 1;
                continue;
            }
            // acceptable + compressed point: this module takes compressed points. acceptable + InvalidAsn with the
            // normal structure: the point itself was changed, and a point that is not on the curve must be refused.
            const changedPoint = (test.flags || []).includes('InvalidAsn');
            let expect = test.result === 'acceptable' ? 'valid' : test.result;
            if (changedPoint) expect = 'invalid';
            cases.push({
                id: `ecdh_secp256k1_test#${test.tcId}`,
                p: { privateKey, publicKey: point },
                x: expect,
                r: expect === 'valid' ? test.shared : undefined,
                n: changedPoint ? 'the point was changed: not on the curve' : undefined,
            });
        }
    }
    counters['ecdh_secp256k1_test skipped (X.509 parser cases)'] = skipped;
    add(groups, 'wycheproof ecdh_secp256k1_test', 'keyAgreement', { algorithm: 'secp256k1' }, cases);
}

/* Hand-written cases from the RFCs and NIST documents ============================================ */
const utf8 = (text) => Buffer.from(text, 'utf8').toString('hex');
const rep = (byte, count) => byte.repeat(count);

add(groups, 'FIPS 180-4 examples', 'digest', {}, [
    { id: 'sha256-abc', p: { hash: 'sha256', data: utf8('abc') }, x: 'valid', r: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
    { id: 'sha512-abc', p: { hash: 'sha512', data: utf8('abc') }, x: 'valid', r: 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f' },
    { id: 'sha256-empty', p: { hash: 'sha256', data: '' }, x: 'valid', r: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    { id: 'sha512-empty', p: { hash: 'sha512', data: '' }, x: 'valid', r: 'cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e' },
]);

add(groups, 'RFC 4231', 'hmac', {}, [
    { id: 'rfc4231-1-sha256', p: { hash: 'sha256', key: rep('0b', 20), data: utf8('Hi There') }, x: 'valid', r: 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7' },
    { id: 'rfc4231-1-sha512', p: { hash: 'sha512', key: rep('0b', 20), data: utf8('Hi There') }, x: 'valid', r: '87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854' },
    { id: 'rfc4231-2-sha256', p: { hash: 'sha256', key: utf8('Jefe'), data: utf8('what do ya want for nothing?') }, x: 'valid', r: '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843' },
    { id: 'rfc4231-2-sha512', p: { hash: 'sha512', key: utf8('Jefe'), data: utf8('what do ya want for nothing?') }, x: 'valid', r: '164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737' },
]);

// HKDF (RFC 5869) with HMAC of Node: crypto.hkdfSync does not take an info above 1024 bytes
const plainHkdf = (hash, ikm, salt, info, length) => {
    const hashLength = hash === 'sha256' ? 32 : 64;
    const prk = crypto.createHmac(hash, salt.length ? salt : Buffer.alloc(hashLength)).update(ikm).digest();
    const blocks = [];
    let previous = Buffer.alloc(0);
    for (let i = 1; blocks.length * hashLength < length; i++) {
        previous = crypto.createHmac(hash, prk).update(previous).update(info).update(Buffer.from([i])).digest();
        blocks.push(previous);
    }
    return Buffer.concat(blocks).subarray(0, length).toString('hex');
};
if (plainHkdf('sha256', Buffer.from('0b'.repeat(22), 'hex'), Buffer.from('000102030405060708090a0b0c', 'hex'), Buffer.from('f0f1f2f3f4f5f6f7f8f9', 'hex'), 42) !== '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865') {
    throw new Error('plainHkdf does not give RFC 5869 test case 1');
}
add(groups, 'the limits of the module', 'hkdf', { hash: 'sha256' }, [
    { id: 'hkdf-info-hashed-at-limit', p: { ikm: rep('0b', 22), info: rep('a5', 263172), length: 8160 }, x: 'valid', r: plainHkdf('sha256', Buffer.alloc(22, 0x0b), Buffer.alloc(0), Buffer.alloc(263172, 0xa5), 8160), n: '255 blocks x info length = 67,108,860 bytes: inside the 64 MiB of the module' },
    { id: 'hkdf-info-hashed-over-limit', p: { ikm: rep('0b', 22), info: rep('a5', 263173), length: 8160 }, x: 'invalid', n: '255 blocks x info length above 64 MiB' },
]);
add(groups, 'RFC 5869', 'hkdf', { hash: 'sha256' }, [
    { id: 'rfc5869-a1', p: { ikm: rep('0b', 22), salt: '000102030405060708090a0b0c', info: 'f0f1f2f3f4f5f6f7f8f9', length: 42 }, x: 'valid', r: '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865' },
    { id: 'rfc5869-a3', p: { ikm: rep('0b', 22), salt: '', info: '', length: 42 }, x: 'valid', r: '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8' },
]);

add(groups, 'RFC 7914 section 11', 'pbkdf2', { hash: 'sha256' }, [
    { id: 'pbkdf2-empty-salt', p: { password: utf8('passwd'), salt: '', iterations: 1000, length: 64 }, x: 'valid', r: crypto.pbkdf2Sync(Buffer.from('passwd'), Buffer.alloc(0), 1000, 64, 'sha256').toString('hex') },
    { id: 'pbkdf2-work-over-limit', p: { password: utf8('passwd'), salt: utf8('salt'), iterations: 5000001, length: 64 }, x: 'invalid', n: 'iterations x output blocks above the work limit of the module' },
    { id: 'pbkdf2-work-over-limit-many-blocks', p: { password: utf8('passwd'), salt: utf8('salt'), iterations: 312501, length: 1024 }, x: 'invalid', n: 'iterations x output blocks above the work limit of the module' },
    { id: 'rfc7914-pbkdf2-1', p: { password: utf8('passwd'), salt: utf8('salt'), iterations: 1, length: 64 }, x: 'valid', r: '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783' },
    { id: 'rfc7914-pbkdf2-2', p: { password: utf8('Password'), salt: utf8('NaCl'), iterations: 80000, length: 64 }, x: 'valid', r: '4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56a1d425a1225833549adb841b51c9b3176a272bdebba1d078478f62b397f33c8d' },
]);

// the value of Node / OpenSSL for the cases at a limit of the module (the RFC has no such case)
const nodeScrypt = (password, salt, N, r, p, length) =>
    crypto.scryptSync(Buffer.from(password), Buffer.from(salt), length, { N, r, p, maxmem: 256 * 1024 * 1024 }).toString('hex');
add(groups, 'RFC 7914 section 12', 'scrypt', {}, [
    { id: 'rfc7914-scrypt-2', p: { password: utf8('password'), salt: utf8('NaCl'), N: 1024, r: 8, p: 16, length: 64 }, x: 'valid', r: 'fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640' },
    { id: 'rfc7914-scrypt-3', p: { password: utf8('pleaseletmein'), salt: utf8('SodiumChloride'), N: 16384, r: 8, p: 1, length: 64 }, x: 'valid', r: '7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887' },
    { id: 'rfc7914-scrypt-4-over-limit', p: { password: utf8('pleaseletmein'), salt: utf8('SodiumChloride'), N: 1048576, r: 8, p: 1, length: 64 }, x: 'invalid', n: '1 GiB of memory: above the limit of the module' },
    { id: 'scrypt-n-not-power-of-2', p: { password: utf8('password'), salt: utf8('NaCl'), N: 1000, r: 8, p: 1, length: 32 }, x: 'invalid' },
    { id: 'scrypt-r1-n-65536', p: { password: utf8('password'), salt: utf8('NaCl'), N: 65536, r: 1, p: 1, length: 32 }, x: 'invalid', n: 'RFC 7914: N is less than 2^(128 * r / 8)' },
    { id: 'scrypt-r1-n-32768', p: { password: utf8('password'), salt: utf8('NaCl'), N: 32768, r: 1, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('password', 'NaCl', 32768, 1, 1, 32) },
    { id: 'scrypt-p-17', p: { password: utf8('password'), salt: utf8('NaCl'), N: 16, r: 8, p: 17, length: 32 }, x: 'invalid', n: 'p above the limit of the module' },
    { id: 'scrypt-work-at-limit', p: { password: utf8('password'), salt: utf8('NaCl'), N: 32768, r: 8, p: 16, length: 32 }, x: 'valid', r: nodeScrypt('password', 'NaCl', 32768, 8, 16, 32), n: 'N x r x p = the work limit of the module' },
    { id: 'scrypt-work-over-limit', p: { password: utf8('password'), salt: utf8('NaCl'), N: 65536, r: 8, p: 16, length: 32 }, x: 'invalid', n: 'N x r x p above the work limit of the module' },
    { id: 'scrypt-r-64', p: { password: utf8('pass'), salt: utf8('salt'), N: 4, r: 64, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 4, 64, 1, 32), n: 'r = the limit of the module' },
    { id: 'scrypt-r-65', p: { password: utf8('pass'), salt: utf8('salt'), N: 4, r: 65, p: 1, length: 32 }, x: 'invalid', n: 'r above the limit of the module' },
    { id: 'scrypt-r-1024', p: { password: utf8('pass'), salt: utf8('salt'), N: 8, r: 1024, p: 1, length: 32 }, x: 'invalid', n: 'r above the limit of the module (BouncyCastle fails for r above 512)' },
    { id: 'scrypt-memory-at-limit', p: { password: utf8('pass'), salt: utf8('salt'), N: 65536, r: 8, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 65536, 8, 1, 32), n: '128 x r x N + 128 x r x p + 256 x r = 64 MiB + 3 KiB: inside the 65 MiB of the module' },
    { id: 'scrypt-memory-r-64', p: { password: utf8('pass'), salt: utf8('salt'), N: 8192, r: 64, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 8192, 64, 1, 32), n: 'the largest N for r = 64' },
    { id: 'scrypt-memory-over-limit-r-9', p: { password: utf8('pass'), salt: utf8('salt'), N: 65536, r: 9, p: 1, length: 32 }, x: 'invalid', n: '72 MiB: above the memory limit of the module' },
    { id: 'scrypt-memory-over-limit-r-64', p: { password: utf8('pass'), salt: utf8('salt'), N: 16384, r: 64, p: 1, length: 32 }, x: 'invalid', n: '128 MiB: above the memory limit of the module' },
    { id: 'scrypt-empty-salt', p: { password: utf8('pass'), salt: '', N: 16, r: 8, p: 1, length: 64 }, x: 'valid', r: nodeScrypt('pass', '', 16, 8, 1, 64) },
    // the edges of the limits of the module, with the values of Node
    { id: 'scrypt-n-2', p: { password: utf8('pass'), salt: utf8('salt'), N: 2, r: 8, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 2, 8, 1, 32) },
    { id: 'scrypt-n-262144-r-2', p: { password: utf8('pass'), salt: utf8('salt'), N: 262144, r: 2, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 262144, 2, 1, 32), n: 'the largest N of the module' },
    { id: 'scrypt-65536-8-8', p: { password: utf8('pass'), salt: utf8('salt'), N: 65536, r: 8, p: 8, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 65536, 8, 8, 32), n: 'at the memory limit and at the work limit' },
    { id: 'scrypt-8192-64-8', p: { password: utf8('pass'), salt: utf8('salt'), N: 8192, r: 64, p: 8, length: 32 }, x: 'valid', r: nodeScrypt('pass', 'salt', 8192, 64, 8, 32), n: 'the largest memory that the module accepts (67,190,784 bytes)' },
    { id: 'scrypt-length-1', p: { password: utf8('pass'), salt: utf8('salt'), N: 16, r: 8, p: 1, length: 1 }, x: 'valid', r: nodeScrypt('pass', 'salt', 16, 8, 1, 1) },
    { id: 'scrypt-length-1024', p: { password: utf8('pass'), salt: utf8('salt'), N: 16, r: 8, p: 1, length: 1024 }, x: 'valid', r: nodeScrypt('pass', 'salt', 16, 8, 1, 1024) },
    { id: 'scrypt-password-65-bytes', p: { password: utf8('p'.repeat(65)), salt: utf8('salt'), N: 16, r: 8, p: 1, length: 32 }, x: 'valid', r: nodeScrypt('p'.repeat(65), 'salt', 16, 8, 1, 32), n: 'a password above the block size of SHA-256' },
    { id: 'scrypt-salt-hashed-at-limit', p: { password: utf8('pass'), salt: rep('5a', 16384), N: 2, r: 64, p: 16, length: 32 }, x: 'valid', r: crypto.scryptSync(Buffer.from('pass'), Buffer.alloc(16384, 0x5a), 32, { N: 2, r: 64, p: 16, maxmem: 256 * 1024 * 1024 }).toString('hex'), n: '4 x r x p x salt length = 64 MiB: the limit of the module for the salt bytes that are hashed' },
    { id: 'scrypt-salt-hashed-over-limit', p: { password: utf8('pass'), salt: rep('5a', 16385), N: 2, r: 64, p: 16, length: 32 }, x: 'invalid', n: '4 x r x p x salt length above 64 MiB' },
    { id: 'scrypt-empty-password', p: { password: '', salt: '', N: 16, r: 1, p: 1, length: 64 }, x: 'invalid', n: 'RFC 7914 case 1 has an empty password: outside the limits of the module' },
]);

{
    // Argon2id, version 1.3. RFC 9106 section 5.3 (with a secret and associated data) and the test values of the
    // reference implementation (phc-winner-argon2, src/test.c): password "password", salt "somesalt", 32 bytes.
    const ref = (id, password, salt, iterations, memoryKiB, parallelism, result) => ({
        id,
        p: { password: utf8(password), salt: utf8(salt), iterations, memoryKiB, parallelism, length: 32 },
        x: 'valid',
        r: result,
    });
    const cases = [
        {
            id: 'rfc9106-5.3',
            p: { password: rep('01', 32), salt: rep('02', 16), secret: rep('03', 8), associatedData: rep('04', 12), iterations: 3, memoryKiB: 32, parallelism: 4, length: 32 },
            x: 'valid',
            r: '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659',
        },
        ref('ref-t2-m65536-p1', 'password', 'somesalt', 2, 65536, 1, '09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7'),
        ref('ref-t2-m256-p1', 'password', 'somesalt', 2, 256, 1, '9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe'),
        ref('ref-t2-m256-p2', 'password', 'somesalt', 2, 256, 2, '6d093c501fd5999645e0ea3bf620d7b8be7fd2db59c20d9fff9539da2bf57037'),
        ref('ref-t1-m65536-p1', 'password', 'somesalt', 1, 65536, 1, 'f6a5adc1ba723dddef9b5ac1d464e180fcd9dffc9d1cbf76cca2fed795d9ca98'),
        ref('ref-t4-m65536-p1', 'password', 'somesalt', 4, 65536, 1, '9025d48e68ef7395cca9079da4c4ec3affb3c8911fe4f86d1a2520856f63172c'),
        ref('ref-other-password', 'differentpassword', 'somesalt', 2, 65536, 1, '0b84d652cf6b0c4beaef0dfe278ba6a80df6696281d7e0d2891b817d8c458fde'),
        ref('ref-other-salt', 'password', 'diffsalt', 2, 65536, 1, 'bdf32b05ccc42eb15d58fd19b1f856b113da1e9a5874fdcc544308565aa8141c'),
    ];
    // every value above against the Argon2 of Node (OpenSSL), when this Node has it
    if (typeof crypto.argon2Sync === 'function') {
        for (const entry of cases) {
            const { p } = entry;
            const tag = crypto
                .argon2Sync('argon2id', {
                    message: Buffer.from(p.password, 'hex'),
                    nonce: Buffer.from(p.salt, 'hex'),
                    parallelism: p.parallelism,
                    tagLength: p.length,
                    memory: p.memoryKiB,
                    passes: p.iterations,
                    ...(p.secret ? { secret: Buffer.from(p.secret, 'hex') } : {}),
                    ...(p.associatedData ? { associatedData: Buffer.from(p.associatedData, 'hex') } : {}),
                })
                .toString('hex');
            if (tag !== entry.r) throw new Error(`argon2id ${entry.id} does not match Node`);
        }
        counters['argon2id cases checked against Node'] = cases.length;
    }
    const base = { password: utf8('password'), salt: utf8('somesalt'), iterations: 2, memoryKiB: 256, parallelism: 1, length: 32 };
    cases.push(
        { id: 'ref-t2-m262144-over-limit', p: { ...base, memoryKiB: 262144 }, x: 'invalid', n: '256 MiB of memory: above the limit of the module' },
        { id: 'salt-7-bytes', p: { ...base, salt: rep('02', 7) }, x: 'invalid' },
        { id: 'memory-below-8-per-lane', p: { ...base, memoryKiB: 15, parallelism: 2 }, x: 'invalid' },
        { id: 'iterations-0', p: { ...base, iterations: 0 }, x: 'invalid' },
        { id: 'parallelism-17', p: { ...base, parallelism: 17, memoryKiB: 1024 }, x: 'invalid', n: 'above the limit of the module' },
        { id: 'length-3', p: { ...base, length: 3 }, x: 'invalid' },
        { id: 'work-over-limit', p: { ...base, iterations: 17, memoryKiB: 65536 }, x: 'invalid', n: 'iterations x memoryKiB above the work limit of the module' },
        { id: 'empty-password', p: { ...base, password: '' }, x: 'invalid', n: 'an empty password is outside the limits of the module' },
    );
    // Output lengths other than 32: up to 64 bytes the tag is one BLAKE2b call, above it the tag is a chain of
    // calls. No published vector has such a length: the values are those of the Argon2 of Node 24 (OpenSSL), a
    // third implementation.
    if (typeof crypto.argon2Sync !== 'function') {
        throw new Error('this Node has no crypto.argon2Sync (Node 24 is required to make the Argon2id length cases)');
    }
    for (const length of [4, 64, 65, 96, 128, 1023, 1024]) {
        const tag = crypto
            .argon2Sync('argon2id', {
                message: Buffer.from('password'),
                nonce: Buffer.from('somesalt'),
                parallelism: 1,
                tagLength: length,
                memory: 256,
                passes: 2,
            })
            .toString('hex');
        cases.push({ id: `node-t2-m256-p1-length-${length}`, p: { ...base, length }, x: 'valid', r: tag });
    }
    // the edges of the parameters, with the values of Node 24
    const node = (id, change, note) => {
        const p = { ...base, ...change };
        const tag = crypto
            .argon2Sync('argon2id', {
                message: Buffer.from(p.password, 'hex'),
                nonce: Buffer.from(p.salt, 'hex'),
                parallelism: p.parallelism,
                tagLength: p.length,
                memory: p.memoryKiB,
                passes: p.iterations,
                ...(p.secret ? { secret: Buffer.from(p.secret, 'hex') } : {}),
                ...(p.associatedData ? { associatedData: Buffer.from(p.associatedData, 'hex') } : {}),
            })
            .toString('hex');
        cases.push({ id, p, x: 'valid', r: tag, ...(note ? { n: note } : {}) });
    };
    node('node-parallelism-16-memory-128', { parallelism: 16, memoryKiB: 128 }, 'the largest parallelism, with the smallest memory for it (8 x parallelism)');
    node('node-memory-not-a-multiple-of-4p', { parallelism: 3, memoryKiB: 37 }, 'the algorithm rounds the memory down to a multiple of 4 x parallelism');
    node('node-iterations-64', { iterations: 64, memoryKiB: 64 }, 'the largest number of passes');
    node('node-secret-only', { secret: rep('03', 8) });
    node('node-associated-data-only', { associatedData: rep('04', 12) });
    node('node-parallelism-4-length-128', { parallelism: 4, memoryKiB: 64, length: 128 });
    add(groups, 'RFC 9106 section 5.3 and the Argon2 reference implementation', 'argon2id', {}, cases);
}

add(groups, 'NIST GCM specification, test case 16', 'aesEncrypt', { mode: 'gcm' }, [
    {
        id: 'gcm-spec-16',
        p: {
            key: 'feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308',
            iv: 'cafebabefacedbaddecaf888',
            data: 'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39',
            aad: 'feedfacedeadbeeffeedfacedeadbeefabaddad2',
        },
        x: 'valid',
        r: {
            ciphertext: '522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662',
            tag: '76fc6ece0f4e1768cddf8853bb2d551b',
        },
    },
]);

{
    // SP 800-38A F.2.5 (CBC-AES256.Encrypt): 4 blocks without padding. With PKCS#7 the module adds a fifth block.
    const key = '603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4';
    const iv = '000102030405060708090a0b0c0d0e0f';
    const data = '6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710';
    const nist = 'f58c4c04d6e5f1ba779eabfb5f7bfbd69cfc4e967edb808d679f777bc6702c7d39f23369a9d9bacfa530e26304231461b2eb05e2c39be9fcda6c19078c6a9d1b';
    const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(key, 'hex'), Buffer.from(iv, 'hex'));
    const full = Buffer.concat([cipher.update(Buffer.from(data, 'hex')), cipher.final()]).toString('hex');
    if (!full.startsWith(nist) || full.length !== nist.length + 32) throw new Error('SP 800-38A F.2.5 does not match');
    add(groups, 'NIST SP 800-38A F.2.5 + the PKCS#7 block', 'aesEncrypt', { mode: 'cbc' }, [
        { id: 'sp800-38a-f25', p: { key, iv, data }, x: 'valid', r: { ciphertext: full } },
    ]);
    add(groups, 'NIST SP 800-38A F.2.6 + the PKCS#7 block', 'aesDecrypt', { mode: 'cbc' }, [
        { id: 'sp800-38a-f26', p: { key, iv, data: full }, x: 'valid', r: data },
    ]);
}

{
    // RFC 8032 section 7.1. Ed25519 signatures of CryptoKit are randomized: `sign` cases carry
    // det: true, and a platform with randomized signatures checks its own signature with verify.
    const tests = [
        ['1', '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', '', 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'],
        ['2', '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c', '72', '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00'],
        ['3', 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7', 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025', 'af82', '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a'],
    ];
    add(groups, 'RFC 8032 section 7.1', 'getPublicKey', { algorithm: 'ed25519' }, tests.map(([n, sk, pk]) => ({ id: `rfc8032-${n}`, p: { privateKey: sk }, x: 'valid', r: pk })));
    add(groups, 'RFC 8032 section 7.1', 'sign', { algorithm: 'ed25519' }, tests.map(([n, sk, pk, msg, sig]) => ({ id: `rfc8032-${n}`, p: { privateKey: sk, data: msg }, x: 'valid', r: sig, det: true, pub: pk })));
    add(groups, 'RFC 8032 section 7.1', 'verify', { algorithm: 'ed25519' }, tests.map(([n, , pk, msg, sig]) => ({ id: `rfc8032-${n}`, p: { publicKey: pk, data: msg, signature: sig }, x: 'valid', r: true })));
}

add(groups, 'RFC 7748 sections 5.2 and 6.1', 'keyAgreement', { algorithm: 'x25519' }, [
    { id: 'rfc7748-5.2-1', p: { privateKey: 'a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4', publicKey: 'e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c' }, x: 'valid', r: 'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552' },
    { id: 'rfc7748-6.1-alice', p: { privateKey: '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', publicKey: 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f' }, x: 'valid', r: '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742' },
    { id: 'rfc7748-6.1-bob', p: { privateKey: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb', publicKey: '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a' }, x: 'valid', r: '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742' },
]);
add(groups, 'RFC 7748 section 6.1', 'getPublicKey', { algorithm: 'x25519' }, [
    { id: 'rfc7748-6.1-alice', p: { privateKey: '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a' }, x: 'valid', r: '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a' },
    { id: 'rfc7748-6.1-bob', p: { privateKey: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb' }, x: 'valid', r: 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f' },
]);

{
    // RFC 6979 appendix A.2.5 (P-256). ECDSA of the system libraries is randomized: the RFC signatures are
    // used as verify cases, the private key as a getPublicKey case.
    const x = 'c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721';
    const pub = '0460fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb67903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299';
    add(groups, 'RFC 6979 appendix A.2.5', 'getPublicKey', { algorithm: 'p256' }, [{ id: 'rfc6979-p256', p: { privateKey: x }, x: 'valid', r: pub }]);
    add(groups, 'RFC 6979 appendix A.2.5', 'verify', { algorithm: 'p256', hash: 'sha256', format: 'raw' }, [
        { id: 'rfc6979-p256-sha256-sample', p: { publicKey: pub, data: utf8('sample'), signature: 'efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8' }, x: 'valid', r: true },
        { id: 'rfc6979-p256-sha256-test', p: { publicKey: pub, data: utf8('test'), signature: 'f1abb023518351cd71d881567b1ea663ed3efcf6c5132b354f28d3b0b7d38367019f4113742a2b14bd25926b49c649155f267e60d3814b4c0cc84250e46f0083' }, x: 'valid', r: true },
        { id: 'rfc6979-p256-sha256-wrong-message', p: { publicKey: pub, data: utf8('Sample'), signature: 'efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8' }, x: 'invalid' },
    ]);
    // the same signature with the digest given by the caller (hash: none)
    add(groups, 'RFC 6979 appendix A.2.5, digest given by the caller', 'verify', { algorithm: 'p256', hash: 'none', format: 'raw' }, [
        { id: 'rfc6979-p256-prehashed', p: { publicKey: pub, data: crypto.createHash('sha256').update('sample').digest('hex'), signature: 'efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8' }, x: 'valid', r: true },
    ]);
}

/* secp256k1: deterministic signatures (RFC 6979 nonce, low S) =================================== */
{
    // Reference: the `elliptic` package (the library under ripple-keypairs, which signs the XRPL transactions of
    // the app in JS) with canonical: true. The native code must give the same bytes on both platforms.
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    const { ec: EC } = require('elliptic');
    const curve = new EC('secp256k1');
    const keys = [
        '0000000000000000000000000000000000000000000000000000000000000001',
        'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140',
        'c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721',
        '1acaaedece405b2a958212629e16f2eb46b153eee94cdd350fdeff52795525b7',
        'e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35',
    ];
    const messages = ['', 'sample', 'test', 'Satoshi Nakamoto', 'All those moments will be lost in time, like tears in rain. Time to die...'];
    const publicCases = [];
    const signCases = [];
    const verifyCases = [];
    const agreementCases = [];
    keys.forEach((privateKey, keyIndex) => {
        const pair = curve.keyFromPrivate(privateKey, 'hex');
        const compressed = pair.getPublic(true, 'hex');
        const uncompressed = pair.getPublic(false, 'hex');
        publicCases.push({ id: `secp256k1-key${keyIndex}-compressed`, p: { privateKey }, x: 'valid', r: compressed });
        publicCases.push({ id: `secp256k1-key${keyIndex}-uncompressed`, p: { privateKey, compressed: false }, x: 'valid', r: uncompressed });
        messages.forEach((message, messageIndex) => {
            // the first 32 bytes of SHA-512: the digest of an XRPL transaction
            const digest = crypto.createHash('sha512').update(message).digest('hex').slice(0, 64);
            const signature = pair.sign(digest, { canonical: true });
            const raw = signature.r.toString('hex', 64) + signature.s.toString('hex', 64);
            const der = Buffer.from(signature.toDER()).toString('hex');
            const id = `secp256k1-key${keyIndex}-msg${messageIndex}`;
            signCases.push({ id: `${id}-der`, p: { privateKey, data: digest, format: 'der' }, x: 'valid', r: der, det: true, pub: compressed });
            signCases.push({ id: `${id}-raw`, p: { privateKey, data: digest, format: 'raw' }, x: 'valid', r: raw, det: true, pub: compressed });
            verifyCases.push({ id: `${id}-der-compressed-key`, p: { publicKey: compressed, data: digest, signature: der, format: 'der' }, x: 'valid', r: true });
            verifyCases.push({ id: `${id}-raw-uncompressed-key`, p: { publicKey: uncompressed, data: digest, signature: raw, format: 'raw' }, x: 'valid', r: true });
            // the same r with n - s: a correct ECDSA signature that is not canonical
            const highS = signature.r.toString('hex', 64) + (SECP256K1_N - BigInt(`0x${signature.s.toString('hex')}`)).toString(16).padStart(64, '0');
            verifyCases.push({ id: `${id}-high-s`, p: { publicKey: compressed, data: digest, signature: highS, format: 'raw' }, x: 'invalid', n: 'high S' });
        });
        keys.forEach((other, otherIndex) => {
            if (otherIndex === keyIndex) return;
            const otherPair = curve.keyFromPrivate(other, 'hex');
            const shared = pair.derive(otherPair.getPublic()).toString('hex', 64);
            agreementCases.push({ id: `secp256k1-ecdh-${keyIndex}-${otherIndex}`, p: { privateKey, publicKey: otherPair.getPublic(true, 'hex') }, x: 'valid', r: shared });
        });
    });
    const invalidKeys = [
        ['zero', '0000000000000000000000000000000000000000000000000000000000000000'],
        ['n', 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'],
        ['above-n', 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'],
        ['short', '01'],
    ];
    invalidKeys.forEach(([name, privateKey]) => {
        publicCases.push({ id: `secp256k1-key-${name}`, p: { privateKey }, x: 'invalid' });
        signCases.push({ id: `secp256k1-sign-key-${name}`, p: { privateKey, data: rep('11', 32), format: 'der' }, x: 'invalid' });
    });
    // A digest of n or above (the caller gives the digest with hash none). RFC 6979 reduces it mod n before it
    // makes the nonce; an implementation that does not reduce gives another, also valid, signature.
    [
        ['all-ff', rep('ff', 32)],
        ['n', 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'],
        ['n-plus-1', 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364142'],
        ['n-minus-1', 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140'],
    ].forEach(([name, digest]) => {
        [2, 4].forEach((keyIndex) => {
            const pair = curve.keyFromPrivate(keys[keyIndex], 'hex');
            const signature = pair.sign(digest, { canonical: true });
            const raw = signature.r.toString('hex', 64) + signature.s.toString('hex', 64);
            const compressed = pair.getPublic(true, 'hex');
            const id = `secp256k1-key${keyIndex}-digest-${name}`;
            signCases.push({ id: `${id}-raw`, p: { privateKey: keys[keyIndex], data: digest, format: 'raw' }, x: 'valid', r: raw, det: true, pub: compressed });
            verifyCases.push({ id: `${id}-raw`, p: { publicKey: compressed, data: digest, signature: raw, format: 'raw' }, x: 'valid', r: true });
        });
    });
    signCases.push({ id: 'secp256k1-sign-digest-31', p: { privateKey: keys[2], data: rep('11', 31), format: 'der' }, x: 'invalid', n: 'hash none: the data must be a 32-byte digest' });
    add(groups, 'elliptic (reference of the JS signing code)', 'getPublicKey', { algorithm: 'secp256k1' }, publicCases);
    add(groups, 'elliptic (reference of the JS signing code)', 'sign', { algorithm: 'secp256k1', hash: 'none' }, signCases);
    add(groups, 'elliptic (reference of the JS signing code)', 'verify', { algorithm: 'secp256k1', hash: 'none' }, verifyCases);
    add(groups, 'elliptic (reference of the JS signing code)', 'keyAgreement', { algorithm: 'secp256k1' }, agreementCases);
}

/* Post-quantum: ML-KEM (FIPS 203) and ML-DSA (FIPS 204), a sample of the Wycheproof cases ========= */
const sample = (tests, perKind) => {
    // keep the first cases of every (result, flags) combination: the files are several MB each
    const seen = {};
    return tests.filter((test) => {
        const kind = `${test.result}|${(test.flags || []).join(',')}`;
        seen[kind] = (seen[kind] || 0) + 1;
        return seen[kind] <= perKind;
    });
};

for (const set of ['768', '1024']) {
    const algorithm = `mlkem${set}`;
    {
        const file = load(`mlkem_${set}_keygen_seed_test`);
        const cases = file.testGroups.flatMap((group) => group.tests).slice(0, 4).map((test) => ({
            id: `mlkem_${set}_keygen_seed_test#${test.tcId}`,
            p: { privateKey: test.seed },
            x: 'valid',
            r: test.ek,
        }));
        add(pqGroups, `wycheproof mlkem_${set}_keygen_seed_test`, 'getPublicKey', { algorithm }, cases);
    }
    {
        const file = load(`mlkem_${set}_test`);
        const cases = sample(file.testGroups.flatMap((group) => group.tests), 4).map((test) => ({
            id: `mlkem_${set}_test#${test.tcId}`,
            p: { privateKey: test.seed, ciphertext: test.c },
            x: test.result,
            r: test.result === 'valid' ? test.K : undefined,
            n: (test.flags || []).join(',') || undefined,
        }));
        add(pqGroups, `wycheproof mlkem_${set}_test`, 'kemDecapsulate', { algorithm }, cases);
    }
    {
        // the valid cases need a chosen random value, which the system API does not take: only the refused keys
        const file = load(`mlkem_${set}_encaps_test`);
        const cases = sample(file.testGroups.flatMap((group) => group.tests).filter((test) => test.result === 'invalid'), 4).map((test) => ({
            id: `mlkem_${set}_encaps_test#${test.tcId}`,
            p: { publicKey: test.ek },
            x: 'invalid',
            n: (test.flags || []).join(',') || undefined,
        }));
        add(pqGroups, `wycheproof mlkem_${set}_encaps_test`, 'kemEncapsulate', { algorithm }, cases);
    }
}

for (const set of ['65', '87']) {
    const algorithm = `mldsa${set}`;
    {
        const file = load(`mldsa_${set}_verify_test`);
        const cases = [];
        for (const group of file.testGroups) {
            for (const test of sample(group.tests, 1)) {
                cases.push({
                    id: `mldsa_${set}_verify_test#${test.tcId}`,
                    p: { publicKey: group.publicKey, data: test.msg, signature: test.sig, ...(test.ctx !== undefined ? { context: test.ctx } : {}) },
                    x: test.result,
                    r: test.result === 'valid' ? true : undefined,
                    n: (test.flags || []).join(',') || undefined,
                });
            }
        }
        add(pqGroups, `wycheproof mldsa_${set}_verify_test`, 'verify', { algorithm }, cases.slice(0, 20));
    }
    {
        const file = load(`mldsa_${set}_sign_seed_test`);
        const publicCases = [];
        const verifyCases = [];
        for (const group of file.testGroups.slice(0, 3)) {
            if (!group.privateSeed || group.privateSeed.length !== 64 || !group.publicKey) continue;
            publicCases.push({ id: `mldsa_${set}_sign_seed_test#seed-${publicCases.length}`, p: { privateKey: group.privateSeed }, x: 'valid', r: group.publicKey });
            const test = group.tests.find((entry) => entry.result === 'valid' && entry.msg !== undefined && entry.sig);
            if (test) {
                verifyCases.push({
                    id: `mldsa_${set}_sign_seed_test#${test.tcId}`,
                    p: { publicKey: group.publicKey, data: test.msg, signature: test.sig, ...(test.ctx !== undefined ? { context: test.ctx } : {}) },
                    x: 'valid',
                    r: true,
                });
            }
        }
        add(pqGroups, `wycheproof mldsa_${set}_sign_seed_test`, 'getPublicKey', { algorithm }, publicCases);
        add(pqGroups, `wycheproof mldsa_${set}_sign_seed_test`, 'verify', { algorithm }, verifyCases);
    }
}

// A key derivation case that the module refuses: the refusal is INVALID_INPUT (the test runners check it, so
// that an exception of a library is not taken for the refusal of the module).
for (const group of groups) {
    if (['pbkdf2', 'hkdf', 'scrypt', 'argon2id'].includes(group.op)) {
        for (const entry of group.cases) {
            if (entry.x === 'invalid') entry.e = 'INVALID_INPUT';
        }
    }
}

/* Write ==================================================================== */
const clean = (list) =>
    list.map((group) => ({
        ...group,
        cases: group.cases.map((entry) => JSON.parse(JSON.stringify(entry))),
    }));

const write = (name, list) => {
    const lines = ['{', '"schema": 1,', '"groups": ['];
    clean(list).forEach((group, groupIndex) => {
        lines.push(`{"source": ${JSON.stringify(group.source)}, "op": ${JSON.stringify(group.op)}, "common": ${JSON.stringify(group.common)}, "cases": [`);
        group.cases.forEach((entry, index) => lines.push(`${JSON.stringify(entry)}${index === group.cases.length - 1 ? '' : ','}`));
        lines.push(`]}${groupIndex === list.length - 1 ? '' : ','}`);
    });
    lines.push(']', '}');
    const file = path.join(__dirname, name);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    const total = list.reduce((sum, group) => sum + group.cases.length, 0);
    console.log(`${name}: ${list.length} groups, ${total} cases, ${fs.statSync(file).size} bytes`);
};

write('vectors.json', groups);
write('vectors-pq.json', pqGroups);
Object.keys(counters).forEach((key) => console.log(`  ${key}: ${counters[key]}`));
