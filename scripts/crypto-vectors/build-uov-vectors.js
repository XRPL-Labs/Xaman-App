#!/usr/bin/env node
/* eslint-disable no-console, no-continue, no-restricted-syntax, max-len */
/**
 * Builds the known-answer vectors of the UOV engine and of the SHAKE functions (docs/crypto-module.md, "UOV").
 *
 *   node scripts/crypto-vectors/build-uov-vectors.js <pqov checkout> [--openssl <prefix>] [--work <directory>]
 *
 * <pqov checkout>: a clone of https://github.com/pqov/pqov at the commit PQOV_COMMIT (the commit of the vendored
 * files in ios/Xaman/Libs/Security/Crypto/vendor/pqov). The script needs make, a C compiler and OpenSSL 3 (the
 * library uses it for SHAKE and for the random bytes of its KAT program). macOS: `--openssl $(brew --prefix openssl@3)`.
 *
 * What it does:
 *   1. Checks that the vendored files are byte for byte the files of the checkout.
 *   2. Builds the KAT program of the library (PQCgenKAT_sign) for the 4 parameter sets x 3 key forms, runs it, and
 *      checks the SHA-256 of each response file against the file SHA256SUMS of the library.
 *   3. Builds it again for the options and sizes that have no published KAT: 4-round AES and SHAKE128 (build
 *      options of the library), and other sizes / seed lengths / salt lengths (a scratch copy whose params.h takes
 *      n, m, the field and the lengths from -D macros; no other change).
 *   4. Writes scripts/crypto-vectors/vectors-uov.json, and the response files with a list of them
 *      (<work>/kat/*.rsp, <work>/kat/manifest.tsv) for the host check (uov-host/run.sh).
 *
 * Output format: the groups of vectors.json (README.md), plus
 *   - a case can have `rh` in place of `r`: the SHA-256 of the result bytes (a public key, 1 MiB of SHAKE output);
 *   - groups with op `uovKat`: { source, op, common: { params }, forms, cases: [{ id, seed, msg, salt, sig, pk }] }.
 *     For each key form in `forms`: uovPublicKey(params, seed) has the SHA-256 pk[form]; a signature of msg with
 *     the salt is sig; uovVerify accepts it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const PQOV_COMMIT = 'fac2ec1fe6d8ea508eab4b98eb5341e1eed930a4';
const REPO = path.join(__dirname, '..', '..');
const VENDOR = path.join(REPO, 'ios', 'Xaman', 'Libs', 'Security', 'Crypto', 'vendor', 'pqov');
const OUTPUT = path.join(__dirname, 'vectors-uov.json');

const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(name);
    if (index < 0) return undefined;
    const value = args[index + 1];
    args.splice(index, 2);
    return value;
};
const OPENSSL = option('--openssl');
const WORK = option('--work') || fs.mkdtempSync(path.join(os.tmpdir(), 'uov-vectors-'));
const PQOV = args[0];
if (!PQOV || !fs.existsSync(path.join(PQOV, 'src', 'params.h'))) {
    console.error('usage: build-uov-vectors.js <pqov checkout> [--openssl <prefix>] [--work <directory>]');
    process.exit(2);
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const fail = (text) => {
    console.error(`ERROR: ${text}`);
    process.exit(1);
};

/* 1. The checkout and the vendored files ==================================================================== */

const head = execFileSync('git', ['-C', PQOV, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== PQOV_COMMIT) fail(`the checkout is at ${head}, not at ${PQOV_COMMIT}`);
if (execFileSync('git', ['-C', PQOV, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim()) {
    fail('the checkout has changed files');
}

const walk = (directory, prefix = '') =>
    fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        return entry.isDirectory() ? walk(path.join(directory, entry.name), relative) : [relative];
    });
const vendored = walk(VENDOR).sort();
for (const file of vendored) {
    const upstream = path.join(PQOV, file);
    if (!fs.existsSync(upstream)) fail(`vendored file ${file} is not in the checkout`);
    if (sha256(fs.readFileSync(upstream)) !== sha256(fs.readFileSync(path.join(VENDOR, file)))) {
        fail(`vendored file ${file} differs from the checkout`);
    }
}
console.log(`vendored files: ${vendored.length}, all the same as the checkout at ${PQOV_COMMIT.slice(0, 8)}`);

/* 2 + 3. The KAT program of the library ==================================================================== */

const PARAMS_PATCH_FROM = '#if defined _OV16_160_64\n#define _USE_GF16';
const PARAMS_PATCH_TO = '#define _O (_PUB_M)';

// A scratch copy whose params.h takes the sizes from -D macros. Nothing else changes.
const patchParams = (directory) => {
    const file = path.join(directory, 'src', 'params.h');
    let text = fs.readFileSync(file, 'utf8');
    const from = text.indexOf(PARAMS_PATCH_FROM);
    const to = text.indexOf(PARAMS_PATCH_TO);
    if (from < 0 || to < from) fail('params.h does not have the expected form');
    const block = [
        '#ifdef XGF16',
        '#define _USE_GF16',
        '#endif',
        '#define _GFSIZE XGF',
        '#define _PUB_N XN',
        '#define _PUB_M XM',
        '#define _HASH_LEN 32',
        '#define PQOV_NAMESPACE_PARAM X',
        '',
        '',
    ].join('\n');
    text = text.slice(0, from) + block + text.slice(to);
    if (!text.includes('#define LEN_SKSEED 32') || !text.includes('#define _SALT_BYTE 16')) {
        fail('params.h does not have the expected seed and salt lines');
    }
    text = text.replace('#define LEN_SKSEED 32', '#define LEN_SKSEED XSK').replace('#define _SALT_BYTE 16', '#define _SALT_BYTE XSALT');
    fs.writeFileSync(file, text);
};

const copyCheckout = (target) => {
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(PQOV, target, { recursive: true, filter: (source) => !source.split(path.sep).includes('.git') });
};

/**
 * Builds and runs the KAT program for one configuration. Returns the path of the response file.
 * A response file that is already in <work>/kat is used again.
 */
const katResponse = (name, makeArgs, cflags, patched) => {
    const saved = path.join(WORK, 'kat', `${name}.rsp`);
    if (fs.existsSync(saved)) return saved;
    const build = path.join(WORK, 'build', name);
    copyCheckout(build);
    if (patched) patchParams(build);
    const extra = [OPENSSL ? `-I${OPENSSL}/include` : '', '-Wno-error', ...cflags].filter(Boolean).join(' ');
    const make = [...makeArgs, 'KAT=1', 'PQCgenKAT_sign', `EXTRA_CFLAGS=${extra}`];
    if (OPENSSL) make.push(`LIBPATH=-L${OPENSSL}/lib`);
    execFileSync('make', make, { cwd: build, stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync(path.join(build, 'PQCgenKAT_sign'), [], { cwd: build, stdio: 'ignore' });
    const files = fs.readdirSync(build).filter((file) => /^PQCsignKAT_\d+\.rsp$/.test(file));
    if (files.length !== 1) fail(`${name}: no response file`);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(path.join(build, files[0]), saved);
    fs.rmSync(build, { recursive: true, force: true });
    return saved;
};

// A response file of the largest set is above 1 GB (100 public and secret keys in hex): read it in parts.
const readParts = (file, onPart) => {
    const descriptor = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(1 << 22);
    for (;;) {
        const count = fs.readSync(descriptor, buffer, 0, buffer.length, null);
        if (count <= 0) break;
        onPart(buffer.subarray(0, count));
    }
    fs.closeSync(descriptor);
};

const sha256File = (file) => {
    const hash = crypto.createHash('sha256');
    readParts(file, (part) => hash.update(part));
    return hash.digest('hex');
};

/**
 * The cases of a response file: [{ count, msg, sm, seed, pkHash, pkBytes }]. msg, sm, seed are hex strings;
 * the public key is kept as its SHA-256 and its length; of the secret key only the seed (its first bytes).
 */
const parseResponse = (file, seedBytes) => {
    const cases = [];
    let current = null;
    let pending = [];
    const onLine = (line) => {
        const space = line.indexOf(0x20);
        if (space < 0) return;
        const key = line.subarray(0, space).toString('latin1');
        if (!['count', 'msg', 'pk', 'sk', 'sm'].includes(key) || line.subarray(space, space + 3).toString('latin1') !== ' = ') return;
        const value = line.subarray(space + 3);
        if (key === 'count') {
            current = { count: Number(value.toString('latin1').trim()) };
            cases.push(current);
        } else if (!current) {
            fail(`${file}: a value before the first count`);
        } else if (key === 'pk') {
            const bytes = Buffer.from(value.toString('latin1').trim(), 'hex');
            current.pkHash = sha256(bytes);
            current.pkBytes = bytes.length;
        } else if (key === 'sk') {
            current.seed = value.subarray(0, seedBytes * 2).toString('latin1').toLowerCase();
        } else {
            current[key] = value.toString('latin1').trim().toLowerCase();
        }
    };
    readParts(file, (part) => {
        let start = 0;
        for (;;) {
            const end = part.indexOf(0x0a, start);
            if (end < 0) break;
            pending.push(Buffer.from(part.subarray(start, end)));
            onLine(pending.length === 1 ? pending[0] : Buffer.concat(pending));
            pending = [];
            start = end + 1;
        }
        if (start < part.length) pending.push(Buffer.from(part.subarray(start)));
    });
    if (pending.length) onLine(Buffer.concat(pending));
    return cases;
};

const sizes = ({ field, n, m, saltBytes }) => {
    const v = n - m;
    const bytes = (count) => (field === 16 ? count / 2 : count);
    const p3 = bytes(m) * ((m * (m + 1)) / 2);
    return {
        classic: bytes(m) * ((n * (n + 1)) / 2),
        compressed: 16 + p3,
        signature: bytes(n) + saltBytes,
        v,
    };
};

const groups = [];
const summary = [];
const manifest = [];

/**
 * One group of uovKat cases from the response files of one parameter choice.
 * files: { classic?: path, compressed?: [path, ...] } of response files; the same seeds are in each file, so the signatures must be
 * the same in all of them (the key form does not change a signature).
 */
const addKatGroup = (source, params, files, limit) => {
    const size = sizes(params);
    const forms = [];
    const parsed = {};
    const seedBytes = params.secretSeedBytes;
    if (files.classic) {
        forms.push('classic');
        parsed.classic = parseResponse(files.classic, seedBytes);
    }
    if (files.compressed) {
        forms.push('compressed');
        parsed.compressed = parseResponse(files.compressed[0], seedBytes);
        for (const other of files.compressed.slice(1)) {
            const again = parseResponse(other, seedBytes);
            parsed.compressed.forEach((entry, index) => {
                if (entry.pkHash !== again[index].pkHash || entry.sm !== again[index].sm || entry.msg !== again[index].msg) {
                    fail(`${source}: the two compressed key forms do not agree at case ${index}`);
                }
            });
        }
    }
    const first = parsed[forms[0]];
    if (first.length !== 100) fail(`${source}: ${first.length} cases, expected 100`);
    const cases = [];
    first.slice(0, limit).forEach((entry, index) => {
        const signatureHex = entry.sm.slice(entry.msg.length);
        if (signatureHex.length !== size.signature * 2) fail(`${source}: signature length`);
        // the secret key of the library starts with the secret seed (in the compressed secret key form it is the seed)
        if (entry.seed.length !== seedBytes * 2) fail(`${source}: seed length`);
        const pk = {};
        for (const form of forms) {
            const other = parsed[form][index];
            if (other.msg !== entry.msg || other.sm !== entry.sm) fail(`${source}: the key forms do not agree at case ${index}`);
            if (other.seed !== entry.seed) fail(`${source}: seeds differ at case ${index}`);
            if (other.pkBytes !== size[form]) fail(`${source}: public key length (${form})`);
            pk[form] = other.pkHash;
        }
        cases.push({
            id: String(entry.count),
            seed: entry.seed,
            msg: entry.msg,
            salt: signatureHex.slice(signatureHex.length - params.saltBytes * 2),
            sig: signatureHex,
            pk,
        });
    });
    groups.push({ source, op: 'uovKat', common: { params }, forms, cases });
    summary.push(`${source}: ${cases.length} cases, key forms ${forms.join(' + ')}`);
    // one line for each response file, for the host check (uov-host/run.sh)
    const line = (file, compressed) =>
        [
            path.basename(file),
            params.field,
            params.n,
            params.m,
            compressed,
            params.hash === 'shake128' ? 128 : 256,
            params.expander === 'aes128ctr' ? 10 : 4,
            params.secretSeedBytes,
            params.saltBytes,
        ].join('\t');
    if (files.classic) manifest.push(line(files.classic, 0));
    for (const file of files.compressed || []) manifest.push(line(file, 1));
};

const baseParams = (field, n, m, more = {}) => ({
    field,
    n,
    m,
    hash: 'shake256',
    expander: 'aes128ctr',
    saltBytes: 16,
    secretSeedBytes: 32,
    publicSeedBytes: 16,
    ...more,
});

// The 4 parameter sets of the library, 3 key forms each, with the published SHA-256 of the response file.
const published = fs.readFileSync(path.join(PQOV, 'SHA256SUMS'), 'utf8');
const SETS = [
    { name: 'Is', param: 1, field: 16, n: 160, m: 64 },
    { name: 'Ip', param: 3, field: 256, n: 119, m: 45 },
    { name: 'III', param: 4, field: 256, n: 193, m: 72 },
    { name: 'V', param: 5, field: 256, n: 259, m: 96 },
];
const VARIANTS = ['', '-pkc', '-pkc-skc'];
for (const set of SETS) {
    const texts = VARIANTS.map((suffix, index) => {
        const name = `${set.name}${suffix}`;
        const text = katResponse(name, [`PARAM=${set.param}`, `VARIANT=${index + 1}`], [], false);
        const line = `${sha256File(text)} ${set.param} ${index + 1} KAT/${name}`;
        if (!published.split('\n').includes(line)) fail(`${name}: the response file does not have the published SHA-256`);
        console.log(`${name}: SHA-256 of the response file is the published one`);
        return text;
    });
    addKatGroup(
        `pqov KAT OV(${set.field},${set.n},${set.m})`,
        baseParams(set.field, set.n, set.m),
        { classic: texts[0], compressed: [texts[1], texts[2]] },
        100,
    );
}

// Build options of the library without a published hash: 4-round AES, SHAKE128. 10 cases each.
const OPTION_BUILDS = [
    { name: 'Ip-pkc-4r', set: SETS[1], variant: 5, form: 'compressed', more: { expander: 'aes128ctr-4r' } },
    { name: 'Is-4r', set: SETS[0], variant: 4, form: 'classic', more: { expander: 'aes128ctr-4r' } },
    { name: 'III-pkc-4r', set: SETS[2], variant: 5, form: 'compressed', more: { expander: 'aes128ctr-4r' } },
    { name: 'Ip-pkc-s128', set: SETS[1], variant: 2, form: 'compressed', more: { hash: 'shake128' }, cflags: ['-D_HASH_SHAKE128_'] },
    { name: 'Is-pkc-s128', set: SETS[0], variant: 2, form: 'compressed', more: { hash: 'shake128' }, cflags: ['-D_HASH_SHAKE128_'] },
    { name: 'Ip-4r-s128', set: SETS[1], variant: 4, form: 'classic', more: { hash: 'shake128', expander: 'aes128ctr-4r' }, cflags: ['-D_HASH_SHAKE128_'] },
];
for (const build of OPTION_BUILDS) {
    const text = katResponse(build.name, [`PARAM=${build.set.param}`, `VARIANT=${build.variant}`], build.cflags || [], false);
    addKatGroup(
        `pqov build option ${build.name}`,
        baseParams(build.set.field, build.set.n, build.set.m, build.more),
        build.form === 'classic' ? { classic: text } : { compressed: [text] },
        10,
    );
}

// Other sizes and lengths: the library with params.h values from -D macros. 10 cases each.
const SIZE_BUILDS = [
    // the parameter set of the round before (the set changed between the rounds of the library)
    { field: 256, n: 112, m: 44, forms: ['classic', 'compressed'] },
    // the smallest and the largest values of the limits (the engine takes only sets with n - m above m)
    { field: 256, n: 18, m: 2, forms: ['classic', 'compressed'] },
    { field: 256, n: 100, m: 37, forms: ['compressed'] },
    { field: 256, n: 179, m: 16, forms: ['compressed'] },
    { field: 256, n: 193, m: 96, forms: ['compressed'] },
    { field: 16, n: 18, m: 2, forms: ['classic', 'compressed'] },
    { field: 16, n: 112, m: 44, forms: ['compressed'] },
    { field: 16, n: 98, m: 2, forms: ['compressed'] },
    { field: 16, n: 130, m: 64, forms: ['compressed'] },
    // other seed and salt lengths
    { field: 256, n: 119, m: 45, forms: ['compressed'], seed: 48, salt: 24 },
    { field: 256, n: 119, m: 45, forms: ['compressed'], seed: 64, salt: 64 },
    { field: 256, n: 119, m: 45, forms: ['compressed'], seed: 16, salt: 8 },
    { field: 16, n: 160, m: 64, forms: ['classic'], seed: 16, salt: 1 },
    { field: 256, n: 119, m: 45, forms: ['compressed'], seed: 32, salt: 0 },
];
for (const build of SIZE_BUILDS) {
    const seed = build.seed === undefined ? 32 : build.seed;
    const salt = build.salt === undefined ? 16 : build.salt;
    const label = `${build.field}-${build.n}-${build.m}-seed${seed}-salt${salt}`;
    const cflags = [`-DXGF=${build.field}`, `-DXN=${build.n}`, `-DXM=${build.m}`, `-DXSK=${seed}`, `-DXSALT=${salt}`];
    if (build.field === 16) cflags.push('-DXGF16');
    const files = {};
    if (build.forms.includes('classic')) files.classic = katResponse(`x${label}`, ['VARIANT=1'], cflags, true);
    if (build.forms.includes('compressed')) files.compressed = [katResponse(`x${label}-pkc`, ['VARIANT=2'], cflags, true)];
    addKatGroup(
        `pqov with sizes OV(${build.field},${build.n},${build.m}) seed ${seed} salt ${salt}`,
        baseParams(build.field, build.n, build.m, { secretSeedBytes: seed, saltBytes: salt }),
        files,
        10,
    );
}

/* SHAKE ==================================================================== */

const pattern = (length) => Buffer.from(Array.from({ length }, (_, index) => (index * 7 + 3) & 0xff));
{
    // FIPS 202: the output of an empty input
    const known = {
        shake128: '7f9c2ba4e88f827d616045507605853ed73b8093f6efbc88eb1a6eacfa66ef26',
        shake256: '46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f',
    };
    for (const hash of ['shake128', 'shake256']) {
        const cases = [];
        const xof = (data, length) => crypto.createHash(hash, { outputLength: length }).update(data).digest('hex');
        if (xof(Buffer.alloc(0), 32) !== known[hash]) fail(`${hash}: Node does not give the value of FIPS 202`);
        // the block lengths of the two functions are 168 and 136 bytes
        for (const inputLength of [0, 1, 135, 136, 137, 167, 168, 169, 1000]) {
            for (const length of [1, 32, 135, 136, 137, 168, 169, 500]) {
                const data = pattern(inputLength);
                cases.push({ id: `in${inputLength}-out${length}`, p: { data: data.toString('hex'), length }, x: 'valid', r: xof(data, length) });
            }
        }
        const large = pattern(100000);
        cases.push({ id: 'in100000-out64', p: { data: large.toString('hex'), length: 64 }, x: 'valid', r: xof(large, 64) });
        cases.push({
            id: 'out-limit',
            p: { data: '616263', length: 1048576 },
            x: 'valid',
            rh: sha256(crypto.createHash(hash, { outputLength: 1048576 }).update('abc').digest()),
            n: 'the output limit',
        });
        cases.push({ id: 'out-above-limit', p: { data: '616263', length: 1048577 }, x: 'invalid', e: 'INVALID_INPUT', n: 'the output limit' });
        cases.push({ id: 'out-0', p: { data: '616263', length: 0 }, x: 'invalid', e: 'INVALID_INPUT', n: 'the output limit' });
        groups.push({ source: `FIPS 202 ${hash} (values of Node / OpenSSL)`, op: 'xof', common: { hash }, cases });
        summary.push(`xof ${hash}: ${cases.length} cases`);
    }
    groups.push({
        source: 'module rule',
        op: 'xof',
        common: {},
        cases: [
            { id: 'hash-sha256', p: { hash: 'sha256', data: '00', length: 32 }, x: 'invalid', e: 'INVALID_INPUT', n: 'not a SHAKE function' },
            { id: 'hash-missing', p: { data: '00', length: 32 }, x: 'invalid', e: 'INVALID_INPUT', n: 'no hash' },
            { id: 'length-text', p: { hash: 'shake256', data: '00', length: '32' }, x: 'invalid', e: 'INVALID_INPUT', n: 'length is not a number' },
            { id: 'length-fraction', p: { hash: 'shake256', data: '00', length: 1.5 }, x: 'invalid', e: 'INVALID_INPUT', n: 'length is not a whole number' },
            { id: 'data-not-hex', p: { hash: 'shake256', data: 'zz', length: 32 }, x: 'invalid', e: 'INVALID_INPUT', n: 'data is not hex' },
        ],
    });
}

/* Parameters outside the limits: every call must refuse with INVALID_INPUT ============================================ */
{
    const good = { ...baseParams(256, 119, 45), keyForm: 'compressed' };
    const seed = '00'.repeat(32);
    const broken = [
        ['field-2', { field: 2 }],
        ['field-65536', { field: 65536 }],
        ['field-text', { field: '256' }],
        ['m-0', { m: 0, n: 74 }],
        ['m-1', { m: 1, n: 75 }],
        ['m-97', { m: 97, n: 171 }],
        ['m-fraction', { m: 45.5 }],
        ['m-negative', { m: -45 }],
        ['n-equal-m', { n: 45 }],
        ['n-below-m', { n: 44 }],
        ['v-15', { n: 60 }],
        ['v-164', { n: 209 }],
        // not more vinegar than oil variables: such a set is always broken
        ['v-equal-m', { n: 90 }],
        ['v-below-m', { n: 89 }],
        ['v-equal-m-largest', { m: 96, n: 192 }],
        ['gf16-v-equal-m', { field: 16, m: 64, n: 128 }],
        ['gf16-v-below-m', { field: 16, m: 64, n: 126 }],
        ['n-huge', { n: 4294967295 }],
        ['n-2^32+119', { n: 4294967415 }],
        ['gf16-m-65', { field: 16, m: 65, n: 161 }],
        ['gf16-m-66', { field: 16, m: 66, n: 162 }],
        ['gf16-v-98', { field: 16, m: 64, n: 162 }],
        ['gf16-m-odd', { field: 16, m: 45, n: 119 }],
        ['gf16-v-odd', { field: 16, m: 44, n: 119 }],
        ['hash-sha256', { hash: 'sha256' }],
        ['hash-missing', { hash: null }],
        ['expander-aes256', { expander: 'aes256ctr' }],
        ['salt-65', { saltBytes: 65 }],
        ['salt-negative', { saltBytes: -1 }],
        ['seed-15', { secretSeedBytes: 15 }],
        ['seed-65', { secretSeedBytes: 65 }],
        ['public-seed-15', { publicSeedBytes: 15 }],
        ['public-seed-32', { publicSeedBytes: 32 }],
        ['key-form-other', { keyForm: 'compressed-secret' }],
        ['key-form-missing', { keyForm: null }],
    ];
    const cases = [];
    for (const [id, change] of broken) {
        const params = { ...good, ...change };
        for (const key of Object.keys(params)) if (params[key] === null) delete params[key];
        cases.push({ id, p: { params, secretSeed: seed }, x: 'invalid', e: 'INVALID_INPUT', n: 'a parameter outside the limits' });
    }
    cases.push({ id: 'params-missing', p: { secretSeed: seed }, x: 'invalid', e: 'INVALID_INPUT', n: 'no parameters' });
    cases.push({ id: 'params-text', p: { params: 'OV(256,119,45)', secretSeed: seed }, x: 'invalid', e: 'INVALID_INPUT', n: 'parameters are not an object' });
    cases.push({ id: 'seed-31-bytes', p: { params: good, secretSeed: '00'.repeat(31) }, x: 'invalid', e: 'INVALID_INPUT', n: 'seed length' });
    cases.push({ id: 'seed-33-bytes', p: { params: good, secretSeed: '00'.repeat(33) }, x: 'invalid', e: 'INVALID_INPUT', n: 'seed length' });
    cases.push({ id: 'seed-missing', p: { params: good }, x: 'invalid', e: 'INVALID_INPUT', n: 'no seed' });
    groups.push({ source: 'module rule', op: 'uovPublicKey', common: {}, cases });

    const signCases = cases
        .filter((entry) => entry.id !== 'seed-missing')
        .map((entry) => ({ ...entry, p: { ...entry.p, message: '616263' } }));
    signCases.push({ id: 'seed-missing', p: { params: good, message: '616263' }, x: 'invalid', e: 'INVALID_INPUT', n: 'no seed' });
    signCases.push({ id: 'message-missing', p: { params: good, secretSeed: seed }, x: 'invalid', e: 'INVALID_INPUT', n: 'no message' });
    // a small parameter set for the length checks, so that the file does not carry long keys:
    // OV(256,18,2) has a compressed public key of 22 bytes and a signature of 34 bytes
    const small = { ...baseParams(256, 18, 2), keyForm: 'compressed' };
    signCases.push({
        id: 'public-key-length',
        p: { params: small, secretSeed: seed, message: '616263', publicKey: '00'.repeat(21) },
        x: 'invalid',
        e: 'INVALID_INPUT',
        n: 'public key length',
    });
    groups.push({ source: 'module rule', op: 'uovSign', common: {}, cases: signCases });

    // the parameters are checked before the key: a short key is sufficient for these cases
    const verifyCases = broken.map(([id, change]) => {
        const params = { ...good, ...change };
        for (const key of Object.keys(params)) if (params[key] === null) delete params[key];
        return {
            id,
            p: { params, publicKey: '00'.repeat(22), message: '616263', signature: '00'.repeat(34) },
            x: 'invalid',
            e: 'INVALID_INPUT',
            n: 'a parameter outside the limits',
        };
    });
    for (const length of [0, 21, 23, 189]) {
        verifyCases.push({
            id: `public-key-${length}-bytes`,
            p: { params: small, publicKey: '00'.repeat(length), message: '616263', signature: '00'.repeat(34) },
            x: 'invalid',
            e: 'INVALID_INPUT',
            n: 'public key length',
        });
    }
    // a signature that is not valid is `false`, also with the wrong length (the tests of the two platforms
    // check that the answer is `false` and not an error)
    for (const length of [0, 33, 34, 35]) {
        verifyCases.push({
            id: `signature-${length}-bytes`,
            p: { params: small, publicKey: '01'.repeat(22), message: '616263', signature: '00'.repeat(length) },
            x: 'invalid',
            n: 'a signature that is not valid',
        });
    }
    groups.push({ source: 'module rule', op: 'uovVerify', common: {}, cases: verifyCases });
    summary.push(`parameter refusals: ${cases.length} + ${signCases.length} + ${verifyCases.length} cases`);
}

fs.writeFileSync(OUTPUT, `${JSON.stringify({ schema: 1, pqovCommit: PQOV_COMMIT, groups })}\n`);
fs.writeFileSync(path.join(WORK, 'kat', 'manifest.tsv'), `${manifest.join('\n')}\n`);
summary.forEach((line) => console.log(line));
const total = groups.reduce((sum, group) => sum + group.cases.length, 0);
console.log(`${path.relative(REPO, OUTPUT)}: ${groups.length} groups, ${total} cases, ${fs.statSync(OUTPUT).size} bytes`);
console.log(`response files (for the host check, scripts/crypto-vectors/uov-host/run.sh): ${path.join(WORK, 'kat')}`);
