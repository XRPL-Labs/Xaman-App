/* eslint-disable max-len */

/**
 * The ML-DSA engine of the native crypto module (docs/crypto-module.md, "ML-DSA"): checks of the files that
 * need no device.
 *
 * - scripts/crypto-vectors/vectors-mldsa.json (the file that the iOS and the Android tests read) has the cases
 *   of every parameter set, operation and option: a file that lost cases fails here.
 * - The vendored library is the one of the hash list (a changed vendored file fails here).
 * - No test function of the engine can be in a shipped build: the functions that take random bytes of the
 *   caller, or that give an expanded secret key, are inside the test-only parts of the sources, and nothing
 *   in the build files of the app turns those parts on.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { MLDSA_PARAMETER_NAMES } from '../cryptoPrimitives';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const CRYPTO_DIR = path.join(ROOT, 'ios', 'Xaman', 'Libs', 'Security', 'Crypto');
const read = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const exists = (...parts: string[]) => fs.existsSync(path.join(ROOT, ...parts));

type VectorCase = { id: string; p: Record<string, any>; x: string; r?: any; rh?: string; e?: string | null; rnd?: string; skh?: string; sk?: string };
type VectorGroup = { source: string; op: string; common: Record<string, any>; cases: VectorCase[] };

const HASH_BYTES: Record<string, number> = {
    sha224: 28,
    sha256: 32,
    sha384: 48,
    sha512: 64,
    'sha512-224': 28,
    'sha512-256': 32,
    'sha3-224': 28,
    'sha3-256': 32,
    'sha3-384': 48,
    'sha3-512': 64,
    shake128: 32,
    shake256: 64,
};
const SIZES: Record<number, { publicKey: number; secretKey: number }> = {
    44: { publicKey: 1312, secretKey: 2560 },
    65: { publicKey: 1952, secretKey: 4032 },
    87: { publicKey: 2592, secretKey: 4896 },
};

describe('ML-DSA vector file', () => {
    const { groups }: { groups: VectorGroup[] } = JSON.parse(read('scripts', 'crypto-vectors', 'vectors-mldsa.json'));
    const all = groups.flatMap((group) => group.cases.map((entry) => ({ group, entry, params: { ...group.common, ...entry.p } })));

    // The file is pinned: a file that lost a case, or got another one, fails here. To change the file on
    // purpose: scripts/crypto-vectors/build-mldsa-vectors.js (its EXPECTED numbers), then this hash and the
    // numbers below and in ios/XamanTests/CryptoPrimitivesTest.swift.
    it('is the file of the pinned SHA-256', () => {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'scripts', 'crypto-vectors', 'vectors-mldsa.json'))).digest('hex');
        expect(hash).toBe('203f649ff4beddf04c0bc77a9ee81a273cde8f3628cfc125dddf9011f1a9be02');
    });

    it('has the exact numbers of cases of every parameter set, operation, option and source', () => {
        const numbers: Record<string, number> = {};
        const add = (name: string) => {
            numbers[name] = (numbers[name] || 0) + 1;
        };
        for (const { group, entry, params } of all) {
            add('all');
            add(`${group.op} ${params.parameterSet}`);
            add(group.source.startsWith('wycheproof') ? 'wycheproof' : group.source);
            for (const option of ['preHash', 'externalMu', 'context', 'secretKey']) {
                if (params[option] !== undefined) add(option);
            }
            if (group.op === 'mldsaSign' && entry.x === 'valid') add(params.deterministic ? 'sign deterministic' : 'sign hedged');
            if (entry.x === 'invalid') add(`${group.op} invalid`);
            if (entry.sk) add('key pair with the expanded key');
        }
        expect(numbers).toEqual({
            all: 491,
            'mldsaPublicKey 44': 25,
            'mldsaPublicKey 65': 25,
            'mldsaPublicKey 87': 25,
            'mldsaSign 44': 90,
            'mldsaSign 65': 90,
            'mldsaSign 87': 90,
            'mldsaVerify 44': 48,
            'mldsaVerify 65': 48,
            'mldsaVerify 87': 50,
            'acvp ML-DSA-keyGen-FIPS204': 75,
            'acvp ML-DSA-sigGen-FIPS204': 24,
            'acvp ML-DSA-sigGen-FIPS204-tr1': 168,
            'acvp ML-DSA-sigVer-FIPS204': 72,
            wycheproof: 152,
            preHash: numbers.preHash,
            externalMu: numbers.externalMu,
            context: numbers.context,
            secretKey: numbers.secretKey,
            'sign deterministic': numbers['sign deterministic'],
            'sign hedged': 102,
            'mldsaSign invalid': numbers['mldsaSign invalid'],
            'mldsaVerify invalid': numbers['mldsaVerify invalid'],
            'key pair with the expanded key': 3,
        });
        // the same numbers as the iOS test
        expect([numbers.preHash, numbers.externalMu, numbers.context, numbers.secretKey]).toEqual([66, 144, 131, 90]);
        // every pre-hash function of FIPS 204 has a case
        const hashes = new Set(all.map((item) => item.params.preHash).filter(Boolean));
        expect([...hashes].sort()).toEqual(Object.keys(HASH_BYTES).sort());
    });

    it('has unique names, and cases of the form that the tests read', () => {
        const names = new Set<string>();
        for (const { group, entry, params } of all) {
            const name = `${group.source} | ${group.op} | ${entry.id}`;
            expect(names.has(name)).toBe(false);
            names.add(name);
            expect(['mldsaPublicKey', 'mldsaSign', 'mldsaVerify']).toContain(group.op);
            expect(['valid', 'invalid']).toContain(entry.x);
            expect([44, 65, 87]).toContain(params.parameterSet);
            if (params.preHash && entry.x === 'valid') expect(params.data.length).toBe(HASH_BYTES[params.preHash] * 2);
            if (params.externalMu && entry.x === 'valid') expect(params.data.length).toBe(128);
            if (group.op === 'mldsaPublicKey') {
                expect(entry.r.length).toBe(SIZES[params.parameterSet].publicKey * 2);
                expect(entry.skh).toMatch(/^[0-9a-f]{64}$/);
                if (entry.sk) {
                    expect(entry.sk.length).toBe(SIZES[params.parameterSet].secretKey * 2);
                    expect(crypto.createHash('sha256').update(Buffer.from(entry.sk, 'hex')).digest('hex')).toBe(entry.skh);
                }
            }
            if (group.op === 'mldsaSign' && entry.x === 'valid') {
                expect(entry.rh).toMatch(/^[0-9a-f]{64}$/);
                expect(Boolean(entry.rnd)).toBe(params.deterministic === false);
            }
            if (group.op === 'mldsaSign' && entry.x === 'invalid') expect(['INVALID_INPUT', 'INVALID_KEY']).toContain(entry.e);
            if (group.op === 'mldsaVerify' && entry.x === 'valid') expect(entry.r).toBe(true);
        }
    });
});

describe('ML-DSA engine: the vendored library', () => {
    const readme = fs.readFileSync(path.join(CRYPTO_DIR, 'vendor', 'README.md'), 'utf8');
    const listed = new Map<string, string>();
    for (const match of readme.matchAll(/^([0-9a-f]{64}) {2}(mldsa-native\/\S+)$/gm)) listed.set(match[2], match[1]);

    const files: string[] = [];
    const walk = (directory: string) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name);
            if (entry.isDirectory()) walk(full);
            else files.push(path.relative(path.join(CRYPTO_DIR, 'vendor'), full).split(path.sep).join('/'));
        }
    };
    walk(path.join(CRYPTO_DIR, 'vendor', 'mldsa-native'));

    it('is the set of files of the hash list, unchanged', () => {
        expect(files.length).toBeGreaterThanOrEqual(36);
        expect([...listed.keys()].sort()).toEqual([...files].sort());
        for (const file of files) {
            const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(CRYPTO_DIR, 'vendor', file))).digest('hex');
            expect(`${file} ${hash}`).toBe(`${file} ${listed.get(file)}`);
        }
        expect(readme).toMatch(/pq-code-package\/mldsa-native, commit `[0-9a-f]{40}`/);
    });

    it('is built with every function static, without its own random bytes, in portable C', () => {
        const config = fs.readFileSync(path.join(CRYPTO_DIR, 'MldsaConfig.h'), 'utf8');
        const defines = [...config.matchAll(/^#define (\S+)(?: (.*))?$/gm)].map((match) => `${match[1]}=${match[2] ?? ''}`);
        expect(defines.sort()).toEqual(
            [
                'XAMAN_MLDSA_CONFIG_H=',
                'MLD_CONFIG_MULTILEVEL_BUILD=',
                'MLD_CONFIG_NAMESPACE_PREFIX=xaman_mldsa',
                'MLD_CONFIG_INTERNAL_API_QUALIFIER=static',
                'MLD_CONFIG_EXTERNAL_API_QUALIFIER=static',
                'MLD_CONFIG_NO_RANDOMIZED_API=',
            ].sort(),
        );
    });
});

describe('ML-DSA engine: no test function in a shipped build', () => {
    // the text of a C or Swift source without the parts that only a test build compiles
    const withoutTestParts = (source: string, open: RegExp) => {
        const lines = source.split('\n');
        const kept: string[] = [];
        let depth = 0;
        let removed = 0;
        for (const line of lines) {
            if (depth === 0 && open.test(line)) {
                depth = 1;
                removed += 1;
            } else if (depth > 0) {
                if (/^\s*#if/.test(line)) depth += 1;
                else if (/^\s*#endif/.test(line)) depth -= 1;
            } else {
                kept.push(line);
            }
        }
        expect(depth).toBe(0);
        return { text: kept.join('\n'), removed };
    };
    const TEST_NAMES = /ForTests|testRandom|test_marker|TEST_HOOKS_PRESENT/;

    it('Mldsa.c and Mldsa.h have their test functions only inside XAMAN_MLDSA_TEST_HOOKS', () => {
        for (const file of ['Mldsa.c', 'Mldsa.h']) {
            const source = fs.readFileSync(path.join(CRYPTO_DIR, file), 'utf8');
            // the test: the source has test functions, and the rest of the file has no trace of them
            expect(source).toMatch(TEST_NAMES);
            const { text, removed } = withoutTestParts(source, /^#if defined\(XAMAN_MLDSA_TEST_HOOKS\)$/);
            expect(removed).toBeGreaterThanOrEqual(1);
            expect(text.replace(/\/\/.*$/gm, '')).not.toMatch(TEST_NAMES);
        }
        // the functions of the app take no random bytes: the declaration of XamanMldsaSign has no such parameter
        const header = fs.readFileSync(path.join(CRYPTO_DIR, 'Mldsa.h'), 'utf8');
        const declaration = /int XamanMldsaSign\(([^;]*)\);/.exec(header)![1];
        expect(declaration).not.toMatch(/rnd|random/i);
        // the random bytes come from the platform layer inside the engine, with the failure checked
        const engine = fs.readFileSync(path.join(CRYPTO_DIR, 'Mldsa.c'), 'utf8');
        expect(engine).toContain('XamanMldsaPlatformRandom(out, MLDSA_RNDBYTES) != 0');
        expect(engine).not.toMatch(/arc4random|getentropy|\brand\(|\/dev\/urandom/);
        // only a DEBUG build of the iOS app turns the test functions on by itself
        expect(header).toContain('#if !defined(XAMAN_MLDSA_TEST_HOOKS) && defined(__APPLE__) && defined(DEBUG) && DEBUG');
        expect(header.match(/#define XAMAN_MLDSA_TEST_HOOKS/g)).toHaveLength(1);
    });

    it('the iOS module has its test functions only inside #if DEBUG', () => {
        const source = read('ios', 'Xaman', 'Libs', 'Security', 'Crypto', 'CryptoPrimitives.swift');
        expect(source).toMatch(/ForTests/);
        const { text, removed } = withoutTestParts(source, /^\s*#if DEBUG$/);
        expect(removed).toBeGreaterThanOrEqual(1);
        expect(text).not.toMatch(/ForTests/);
        // no method of the React Native module is a test function
        expect(read('ios', 'Xaman', 'Libs', 'Security', 'Crypto', 'Crypto.m')).not.toMatch(/ForTests|rnd/);
        // the three functions refuse a parameter name that the build does not know; no other function of the
        // module has that check (the functions of the other engines keep every name that their JS sends)
        expect(text.match(/try input\.allow\((keyNames|signNames|verifyNames)\)/g)).toHaveLength(3);
        expect(source.match(/\.allow\(/g)).toHaveLength(3);
        // the names of the native check are the names of the JS check
        const set = (name: string) => {
            const match = new RegExp(`private static let ${name}: Set<String> = \\[([^\\]]*)\\]`).exec(source);
            return match ? [...match[1].matchAll(/"([A-Za-z]+)"/g)].map((item) => item[1]) : [];
        };
        const keyNames = set('keyNames');
        const messageNames = set('messageNames');
        expect(keyNames.length).toBe(4);
        expect(messageNames.length).toBe(4);
        expect(source).toContain('private static let signNames = keyNames.union(messageNames).union(["deterministic"])');
        expect(source).toContain(
            'private static let verifyNames = messageNames.union(["encoding", "parameterSet", "publicKey", "signature"])',
        );
        const sorted = (list: string[]) => [...list].sort();
        expect(sorted(MLDSA_PARAMETER_NAMES.mldsaPublicKey)).toEqual(sorted(keyNames));
        expect(sorted(MLDSA_PARAMETER_NAMES.mldsaSign)).toEqual(sorted([...keyNames, ...messageNames, 'deterministic']));
        expect(sorted(MLDSA_PARAMETER_NAMES.mldsaVerify)).toEqual(
            sorted([...messageNames, 'encoding', 'parameterSet', 'publicKey', 'signature']),
        );
        // the engine file keeps its per-file flags: -O2 in every configuration (the stack scrub is sized for it)
        expect(read('ios', 'Xaman.xcodeproj', 'project.pbxproj')).toMatch(/Mldsa\.c in Sources \*\/ = \{[^}]*COMPILER_FLAGS = "-O2 -iquote /);
    });

    it('no build file of the app turns the test functions on', () => {
        const buildFiles = [
            ['ios', 'Xaman.xcodeproj', 'project.pbxproj'],
            ['ios', 'Podfile'],
            ['android', 'app', 'build.gradle'],
            ['android', 'build.gradle'],
            ['android', 'app', 'src', 'main', 'cpp', 'CMakeLists.txt'],
        ];
        let checked = 0;
        for (const parts of buildFiles) {
            if (!exists(...parts)) continue;
            checked += 1;
            expect(`${parts.join('/')}: ${/XAMAN_MLDSA_TEST_HOOKS/.test(read(...parts))}`).toBe(`${parts.join('/')}: false`);
        }
        expect(checked).toBeGreaterThanOrEqual(5);
        // The Android unit tests build the engine for the build machine WITH the test functions. That is the
        // one script that sets the macro, and its output goes to the directory of the tests, not into the app.
        const scripts = fs.readdirSync(path.join(ROOT, 'scripts', 'crypto-vectors')).filter((name) => name.endsWith('.sh'));
        const setters = scripts.filter((name) => /-DXAMAN_MLDSA_TEST_HOOKS/.test(read('scripts', 'crypto-vectors', name)));
        expect(setters).toEqual(['build-uov-host-library.sh']);
        expect(read('android', 'app', 'build.gradle')).toContain('new File(buildDir, \'uov-host\')');
    });

    it('the Android module has no test function: they are in the test sources and in the host library only', () => {
        const main = path.join('android', 'app', 'src', 'main');
        const java = (file: string) => read(main, 'java', 'libs', 'security', 'crypto', file);
        for (const file of ['Mldsa.java', 'CryptoPrimitives.java', 'CryptoModule.java']) {
            const code = java(file).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
            expect(`${file}: ${/ForTests|TestHooks|WithRandom|nativeKeyPair/.test(code)}`).toBe(`${file}: false`);
        }
        expect(exists(main, 'java', 'libs', 'security', 'crypto', 'MldsaTestHooks.java')).toBe(false);
        expect(exists('android', 'app', 'src', 'test', 'java', 'libs', 'security', 'crypto', 'MldsaTestHooks.java')).toBe(true);
        // the JNI layer: the functions for the test class are inside the test-only part, and it has no
        // thread-local variable (docs/crypto-module.md, "Traps for the JNI layer")
        const jni = read(main, 'cpp', 'xaman_mldsa_jni.c');
        expect(jni).toMatch(/Java_libs_security_crypto_MldsaTestHooks_/);
        const { text, removed } = withoutTestParts(jni, /^#if defined\(XAMAN_MLDSA_TEST_HOOKS\)$/);
        expect(removed).toBe(1);
        const code = text.replace(/\/\/.*$/gm, '');
        expect(code).not.toMatch(/MldsaTestHooks|ForTests/);
        expect(code).not.toMatch(/_Thread_local|__thread/);
        expect(code).toContain('java/security/SecureRandom');
        // the library of the app: the two engines in one library, hidden symbols, 16 KB pages
        const cmake = read(main, 'cpp', 'CMakeLists.txt');
        expect(cmake).toContain('xaman_mldsa_jni.c');
        expect(cmake).toContain('/Mldsa.c"');
        expect(cmake.match(/add_library\(/g)).toHaveLength(1);
        expect(cmake).toContain('-fvisibility=hidden');
        expect(cmake).toContain('max-page-size=16384');
        // the three functions have the name check, with the names of the JS check
        const primitives = java('CryptoPrimitives.java');
        expect(primitives.match(/in\.allow\(MLDSA_(KEY|SIGN|VERIFY)_NAMES\)/g)).toHaveLength(3);
        expect(primitives.match(/\.allow\(/g)).toHaveLength(3);
        const names = (constant: string) => {
            const match = new RegExp(`${constant} = new java\\.util\\.HashSet<>\\(Arrays\\.asList\\(([^)]*)\\)`).exec(primitives);
            return match ? [...match[1].matchAll(/"([A-Za-z]+)"/g)].map((item) => item[1]).sort() : [];
        };
        expect(names('MLDSA_KEY_NAMES')).toEqual([...MLDSA_PARAMETER_NAMES.mldsaPublicKey].sort());
        expect(names('MLDSA_SIGN_NAMES')).toEqual([...MLDSA_PARAMETER_NAMES.mldsaSign].sort());
        expect(names('MLDSA_VERIFY_NAMES')).toEqual([...MLDSA_PARAMETER_NAMES.mldsaVerify].sort());
    });

    it('the JS layer has no parameter for random bytes or for a test', () => {
        const source = read('src', 'common', 'libs', 'cryptoPrimitives.ts');
        const start = source.indexOf('type MldsaKey');
        const end = source.indexOf('/* Errors');
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        expect(source.slice(start, end).replace(/\/\/.*$/gm, '')).not.toMatch(/rnd|random|ForTests/i);
    });
});
