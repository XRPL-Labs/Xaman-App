#!/usr/bin/env node
/* eslint-disable no-console, max-len */
/**
 * Makes the known-answer files of the ML-DSA engine (docs/crypto-module.md, "ML-DSA") from the official files:
 *
 *   node build-mldsa-vectors.js <ACVP json-files directory> <Wycheproof testvectors_v1 directory>
 *        [--host-cases <file>]
 *
 * Input (see README.md, "ML-DSA", for the commits and how to get the files):
 *   - NIST ACVP-Server, gen-val/json-files: ML-DSA-keyGen-FIPS204, ML-DSA-sigGen-FIPS204,
 *     ML-DSA-sigGen-FIPS204-tr1, ML-DSA-sigVer-FIPS204 (prompt.json + expectedResults.json of each)
 *   - Wycheproof testvectors_v1: mldsa_{44,65,87}_{verify,sign_seed,sign_noseed}_test.json
 *
 * Output:
 *   - vectors-mldsa.json (next to this script): the file that the iOS and the Android tests read. A fixed
 *     sample of the cases (SAMPLE below), because all cases with their keys and messages are about 30 MB.
 *   - --host-cases <file>: ALL cases, one per line, for the host program mldsa-host/kat.c. Not kept in the
 *     repository: mldsa-host/run.sh makes it for each run.
 *
 * The script needs Node 24.7 or later: it checks the input against a third implementation (OpenSSL 3.5 in
 * Node): every key generation case, and every verification case of plain ML-DSA. It stops when a number of
 * cases is not the number of EXPECTED, so that a changed input cannot silently give another file.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const hostAt = args.indexOf('--host-cases');
const hostFile = hostAt >= 0 ? args.splice(hostAt, 2)[1] : null;
const [acvpDir, wycheproofDir] = args;
if (!acvpDir || !wycheproofDir) {
    console.error('usage: build-mldsa-vectors.js <ACVP json-files dir> <Wycheproof testvectors_v1 dir> [--host-cases <file>]');
    process.exit(2);
}

/* The sample of vectors-mldsa.json ============================================================ */
const SAMPLE = {
    // ACVP key generation: all 75 cases
    // ACVP signature generation, key = seed (FIPS204-tr1): this number of cases of each of the 24 groups
    acvpSignSeed: 6,
    // ACVP signature generation, key = expanded secret key (FIPS204 and FIPS204-tr1, 48 groups)
    acvpSignExpanded: 1,
    // ACVP signature verification: this number of cases of each of the 12 groups
    acvpVerify: 6,
    // Wycheproof: for each parameter set and file, the first cases of each flag (and of each result)
    wycheproofPerFlag: 2,
};

// The numbers of cases that the input of the commits of README.md gives. A changed input, or a changed SAMPLE,
// must change these numbers here (and in the tests that pin them): the script stops when a number is another one.
const EXPECTED = { all: 2473, acvp: 1335, wycheproof: 1138, file: 491, fileKeys: 75, fileSign: 270, fileVerify: 146 };

/* Names ==================================================================== */
// name of the JS API -> [number of the engine (Mldsa.h), ACVP name, Node name, output bytes]
const HASHES = {
    sha224: [1, 'SHA2-224', 'sha224', 28],
    sha256: [2, 'SHA2-256', 'sha256', 32],
    sha384: [3, 'SHA2-384', 'sha384', 48],
    sha512: [4, 'SHA2-512', 'sha512', 64],
    'sha512-224': [5, 'SHA2-512/224', 'sha512-224', 28],
    'sha512-256': [6, 'SHA2-512/256', 'sha512-256', 32],
    'sha3-224': [7, 'SHA3-224', 'sha3-224', 28],
    'sha3-256': [8, 'SHA3-256', 'sha3-256', 32],
    'sha3-384': [9, 'SHA3-384', 'sha3-384', 48],
    'sha3-512': [10, 'SHA3-512', 'sha3-512', 64],
    shake128: [11, 'SHAKE-128', 'shake128', 32],
    shake256: [12, 'SHAKE-256', 'shake256', 64],
};
const hashByAcvpName = Object.fromEntries(Object.entries(HASHES).map(([name, value]) => [value[1], name]));

const hex = (value) => Buffer.from(value, 'hex');
const lower = (value) => (value || '').toLowerCase();
const digest = (name, data) => {
    const [, , nodeName, length] = HASHES[name];
    const options = nodeName.startsWith('shake') ? { outputLength: length } : undefined;
    return crypto.createHash(nodeName, options).update(data).digest('hex');
};
const shake256 = (data, length) => crypto.createHash('shake256', { outputLength: length }).update(data).digest();
const sha256 = (hexText) => crypto.createHash('sha256').update(hex(hexText)).digest('hex');

/* The third implementation: OpenSSL ==================================================================== */
const OID = { 44: '11', 65: '12', 87: '13' };
const PUBLIC_BYTES = { 44: 1312, 65: 1952, 87: 2592 };
const SECRET_BYTES = { 44: 2560, 65: 4032, 87: 4896 };

// PKCS#8 with the seed-only form of the private key
const opensslPublicKeyOfSeed = (set, seedHex) => {
    const der = Buffer.concat([hex(`3034020100300b06096086480165030403${OID[set]}04228020`), hex(seedHex)]);
    const key = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    return Buffer.from(crypto.createPublicKey(key).export({ format: 'jwk' }).pub, 'base64url').toString('hex');
};

const derLength = (length) => (length < 128 ? Buffer.from([length]) : Buffer.from([0x82, length >> 8, length & 0xff]));
const opensslVerify = (set, publicKeyHex, messageHex, contextHex, signatureHex) => {
    try {
        const publicKey = hex(publicKeyHex);
        if (publicKey.length !== PUBLIC_BYTES[set]) return false;
        const bits = Buffer.concat([Buffer.from([0x03]), derLength(publicKey.length + 1), Buffer.from([0]), publicKey]);
        const algorithm = hex(`300b06096086480165030403${OID[set]}`);
        const body = Buffer.concat([algorithm, bits]);
        const der = Buffer.concat([Buffer.from([0x30]), derLength(body.length), body]);
        const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
        return crypto.verify(null, hex(messageHex), { key, context: hex(contextHex) }, hex(signatureHex));
    } catch (error) {
        return false;
    }
};

/* Cases ==================================================================== */
// One case: { source, sample (true = also in vectors-mldsa.json), id, kind: 'K' | 'S' | 'V', set, ... }
const cases = [];
const checks = { opensslKeys: 0, opensslVerify: 0 };

const load = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const setOf = (name) => Number(/(\d\d)$/.exec(name)[1]);

/* ACVP */
const acvp = (directory) => {
    const prompt = load(path.join(acvpDir, directory, 'prompt.json'));
    const expected = load(path.join(acvpDir, directory, 'expectedResults.json'));
    const results = new Map();
    for (const group of expected.testGroups) {
        for (const test of group.tests) results.set(`${group.tgId}/${test.tcId}`, test);
    }
    return prompt.testGroups.map((group) => ({
        group,
        tests: group.tests.map((test) => ({ test, result: results.get(`${group.tgId}/${test.tcId}`) })),
    }));
};

// The message representative of ML-DSA.Sign_internal for a message without prefix (ACVP "internal" interface
// with externalMu false): mu = SHAKE256(tr | M, 64), tr = SHAKE256(pk, 64). The engine takes it as external mu.
const muOf = (publicKeyHex, messageHex) =>
    shake256(Buffer.concat([shake256(hex(publicKeyHex), 64), hex(messageHex)]), 64).toString('hex');

// What is signed: { mode, hash, context, data } from an ACVP group and test
const acvpMessage = (group, test, publicKeyHex) => {
    if (group.signatureInterface === 'internal') {
        const mu = group.externalMu ? lower(test.mu) : muOf(publicKeyHex, test.message);
        return { mode: 'mu', hash: null, context: '', data: mu };
    }
    if (group.preHash === 'preHash') {
        const hash = hashByAcvpName[test.hashAlg];
        if (!hash) throw new Error(`unknown hashAlg ${test.hashAlg}`);
        return { mode: 'prehash', hash, context: lower(test.context), data: digest(hash, hex(test.message)) };
    }
    return { mode: 'pure', hash: null, context: lower(test.context), data: lower(test.message) };
};

for (const { group, tests } of acvp('ML-DSA-keyGen-FIPS204')) {
    const set = setOf(group.parameterSet);
    tests.forEach(({ test, result }, index) => {
        const seed = lower(test.seed);
        if (opensslPublicKeyOfSeed(set, seed) !== lower(result.pk)) throw new Error(`keyGen ${test.tcId}: OpenSSL gives another public key`);
        checks.opensslKeys += 1;
        cases.push({
            source: 'acvp ML-DSA-keyGen-FIPS204', sample: true, id: `keyGen#${group.tgId}/${test.tcId}`,
            kind: 'K', set, seed, publicKey: lower(result.pk), secretKey: lower(result.sk), withSecretKey: index === 0,
        });
    });
}

for (const directory of ['ML-DSA-sigGen-FIPS204', 'ML-DSA-sigGen-FIPS204-tr1']) {
    for (const { group, tests } of acvp(directory)) {
        const set = setOf(group.parameterSet);
        const seedKey = group.keyFormat === 'seed';
        tests.forEach(({ test, result }, index) => {
            const key = lower(seedKey ? test.seed : test.sk);
            // tr is part of the expanded secret key (rho 32 | K 32 | tr 64 | ...); for a seed the public key
            // comes from OpenSSL
            const needsKey = group.signatureInterface === 'internal' && !group.externalMu;
            let message;
            if (needsKey && !seedKey) {
                const tr = hex(key).subarray(64, 128);
                message = { mode: 'mu', hash: null, context: '', data: shake256(Buffer.concat([tr, hex(test.message)]), 64).toString('hex') };
            } else {
                message = acvpMessage(group, test, needsKey ? opensslPublicKeyOfSeed(set, key) : null);
            }
            cases.push({
                source: `acvp ${directory}`,
                sample: index < (seedKey ? SAMPLE.acvpSignSeed : SAMPLE.acvpSignExpanded),
                id: `${directory.replace('ML-DSA-', '')}#${group.tgId}/${test.tcId}`,
                kind: 'S', set, ...message, keyForm: seedKey ? 'seed' : 'expanded', key,
                deterministic: group.deterministic === true, rnd: group.deterministic ? null : lower(test.rnd),
                signature: lower(result.signature), valid: true,
            });
        });
    }
}

for (const { group, tests } of acvp('ML-DSA-sigVer-FIPS204')) {
    const set = setOf(group.parameterSet);
    tests.forEach(({ test, result }, index) => {
        const publicKey = lower(test.pk);
        const message = acvpMessage(group, test, publicKey);
        const signature = lower(test.signature);
        if (message.mode === 'pure') {
            if (opensslVerify(set, publicKey, message.data, message.context, signature) !== result.testPassed) {
                throw new Error(`sigVer ${group.tgId}/${test.tcId}: OpenSSL does not agree`);
            }
            checks.opensslVerify += 1;
        }
        cases.push({
            source: 'acvp ML-DSA-sigVer-FIPS204', sample: index < SAMPLE.acvpVerify,
            id: `sigVer#${group.tgId}/${test.tcId}`,
            kind: 'V', set, ...message, publicKey, signature, valid: result.testPassed === true,
        });
    });
}
const acvpCount = cases.length;

/* Wycheproof */
for (const set of [44, 65, 87]) {
    for (const kind of ['verify', 'sign_seed', 'sign_noseed']) {
        const name = `mldsa_${set}_${kind}_test`;
        const file = load(path.join(wycheproofDir, `${name}.json`));
        const seen = {};
        for (const group of file.testGroups) {
            for (const test of group.tests) {
                // in the sample: the first cases of each flag and of each result
                let sample = false;
                for (const mark of [...(test.flags || []), `result:${test.result}`]) {
                    seen[mark] = (seen[mark] || 0) + 1;
                    if (seen[mark] <= SAMPLE.wycheproofPerFlag) sample = true;
                }
                const internal = typeof test.mu === 'string' && typeof test.msg !== 'string';
                const context = lower(test.ctx);
                const message = internal
                    ? { mode: 'mu', hash: null, context, data: lower(test.mu) }
                    : { mode: 'pure', hash: null, context, data: lower(test.msg) };
                const base = { source: `wycheproof ${name}`, sample, id: `${name}#${test.tcId}`, set, ...message, note: (test.flags || []).join(',') };
                const signature = lower(test.sig);
                if (kind === 'verify') {
                    const publicKey = lower(group.publicKey);
                    if (!internal) {
                        const accepted = opensslVerify(set, publicKey, message.data, context, signature);
                        if (accepted !== (test.result === 'valid')) throw new Error(`${base.id}: OpenSSL does not agree`);
                        checks.opensslVerify += 1;
                    }
                    cases.push({ ...base, kind: 'V', publicKey, signature, valid: test.result === 'valid' });
                } else {
                    const seedKey = kind === 'sign_seed';
                    const rnd = typeof test.rnd === 'string' ? lower(test.rnd) : null;
                    cases.push({
                        ...base, kind: 'S', keyForm: seedKey ? 'seed' : 'expanded',
                        key: lower(seedKey ? group.privateSeed : group.privateKey),
                        deterministic: rnd === null, rnd, signature, valid: test.result === 'valid',
                    });
                }
            }
        }
    }
}
const wycheproofCount = cases.length - acvpCount;

/* The host file: all cases ==================================================================== */
const MODES = { pure: 0, prehash: 1, mu: 2 };
const field = (value) => value || '-';
const hostLine = (entry) => {
    const id = entry.id.replace(/\s/g, '_');
    if (entry.kind === 'K') return ['K', id, entry.set, entry.seed, entry.publicKey, entry.secretKey].join(' ');
    const mode = MODES[entry.mode];
    const hash = entry.hash ? HASHES[entry.hash][0] : 0;
    if (entry.kind === 'S') {
        return ['S', id, entry.set, mode, hash, entry.keyForm === 'seed' ? 0 : 1, entry.deterministic ? 1 : 0, field(entry.key),
            field(entry.context), field(entry.data), field(entry.rnd), field(entry.signature), entry.valid ? 1 : 0].join(' ');
    }
    return ['V', id, entry.set, mode, hash, field(entry.publicKey), field(entry.context), field(entry.data), field(entry.signature), entry.valid ? 1 : 0].join(' ');
};
if (hostFile) {
    fs.writeFileSync(hostFile, `${cases.map(hostLine).join('\n')}\n`);
}

/* vectors-mldsa.json: the sample, in the format of README.md ================================================ */
const groups = [];
const groupOf = (source, op, common) => {
    const key = `${source}|${op}|${JSON.stringify(common)}`;
    let group = groups.find((g) => g.key === key);
    if (!group) {
        group = { key, source, op, common, cases: [] };
        groups.push(group);
    }
    return group;
};
const messageParams = (entry) => {
    const params = { data: entry.data };
    if (entry.context) params.context = entry.context;
    if (entry.mode === 'prehash') params.preHash = entry.hash;
    if (entry.mode === 'mu') params.externalMu = true;
    return params;
};
// a call that the engine must refuse, by the rule of the module
const lengthProblem = (entry) => {
    if (entry.context.length / 2 > 255) return 'INVALID_INPUT';
    if (entry.kind === 'V' && entry.publicKey.length / 2 !== PUBLIC_BYTES[entry.set]) return 'INVALID_INPUT';
    if (entry.kind === 'S') {
        const wanted = entry.keyForm === 'seed' ? 32 : SECRET_BYTES[entry.set];
        if (entry.key.length / 2 !== wanted) return 'INVALID_INPUT';
        return 'INVALID_KEY';
    }
    return null;
};
let sampled = 0;
for (const entry of cases) {
    if (!entry.sample) continue;
    sampled += 1;
    const common = { parameterSet: entry.set };
    const out = { id: entry.id };
    if (entry.kind === 'K') {
        out.p = { seed: entry.seed };
        out.x = 'valid';
        out.r = entry.publicKey;
        // SHA-256 of the expanded secret key: a test build checks it with the test function of the engine
        out.skh = sha256(entry.secretKey);
        // the first case of each set also has the expanded secret key itself: a seed and its expanded key that
        // every build can use (a build without the test functions cannot make the expanded key of a seed)
        if (entry.withSecretKey) out.sk = entry.secretKey;
        groupOf(entry.source, 'mldsaPublicKey', common).cases.push(out);
    } else if (entry.kind === 'S') {
        out.p = { ...messageParams(entry), [entry.keyForm === 'seed' ? 'seed' : 'secretKey']: entry.key, deterministic: entry.deterministic };
        out.x = entry.valid ? 'valid' : 'invalid';
        if (entry.valid) {
            // SHA-256 of the signature (a signature is up to 4627 bytes)
            out.rh = sha256(entry.signature);
            // hedged: the random bytes of the case, for a test build; a Release build verifies its own signature
            if (entry.rnd) out.rnd = entry.rnd;
        } else {
            out.e = lengthProblem(entry);
        }
        if (entry.note) out.n = entry.note;
        groupOf(entry.source, 'mldsaSign', common).cases.push(out);
    } else {
        out.p = { ...messageParams(entry), publicKey: entry.publicKey, signature: entry.signature };
        out.x = entry.valid ? 'valid' : 'invalid';
        if (entry.valid) out.r = true;
        const problem = lengthProblem(entry);
        if (problem) out.e = problem;
        if (entry.note) out.n = entry.note;
        groupOf(entry.source, 'mldsaVerify', common).cases.push(out);
    }
}

/* Counts and floors ==================================================================== */
const count = (kind, list) => list.filter((entry) => entry.kind === kind).length;
const sampleList = cases.filter((entry) => entry.sample);
console.log(`all cases: ${cases.length} (ACVP ${acvpCount}, Wycheproof ${wycheproofCount}): key generation ${count('K', cases)}, sign ${count('S', cases)}, verify ${count('V', cases)}`);
console.log(`vectors-mldsa.json: ${sampled} cases: key generation ${count('K', sampleList)}, sign ${count('S', sampleList)}, verify ${count('V', sampleList)}`);
console.log(`checked against OpenSSL ${process.versions.openssl}: ${checks.opensslKeys} public keys, ${checks.opensslVerify} verifications`);
const exactly = (name, value, wanted) => {
    if (value !== wanted) {
        console.error(`FAILED: ${name} = ${value}, expected ${wanted}`);
        process.exit(1);
    }
};
exactly('all cases', cases.length, EXPECTED.all);
exactly('ACVP cases', acvpCount, EXPECTED.acvp);
exactly('Wycheproof cases', wycheproofCount, EXPECTED.wycheproof);
exactly('cases of vectors-mldsa.json', sampled, EXPECTED.file);
exactly('key generation cases of vectors-mldsa.json', count('K', sampleList), EXPECTED.fileKeys);
exactly('sign cases of vectors-mldsa.json', count('S', sampleList), EXPECTED.fileSign);
exactly('verify cases of vectors-mldsa.json', count('V', sampleList), EXPECTED.fileVerify);
for (const set of [44, 65, 87]) {
    for (const mode of ['pure', 'prehash', 'mu']) {
        if (sampleList.filter((entry) => entry.set === set && entry.mode === mode).length < 10) {
            console.error(`FAILED: fewer than 10 cases of ML-DSA-${set} ${mode} in the sample`);
            process.exit(1);
        }
    }
}

const output = { schema: 1, groups: groups.map(({ source, op, common, cases: list }) => ({ source, op, common, cases: list })) };
const target = path.join(__dirname, 'vectors-mldsa.json');
fs.writeFileSync(target, `${JSON.stringify(output)}\n`);
console.log(`${target}: ${(fs.statSync(target).size / 1024 / 1024).toFixed(2)} MB`);
