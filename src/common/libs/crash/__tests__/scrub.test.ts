import crypto from 'crypto';

import { derive, generate } from 'xrpl-accountlib';
import {
    classicAddressToXAddress,
    encodeAccountPublic,
    encodeNodePublic,
    encodeSeed,
} from 'ripple-address-codec';

import {
    scrubText,
    scrubStack,
    scrubParams,
    sha256,
    xrplBase58Kind,
    looksRandom,
    holdsSeed,
    groupingName,
    describeThrown,
    REDACTED,
    isSensitiveKey,
} from '../scrub';
import { parseFrames } from '../stack';

// Fresh key material on every run, so nothing passes because of a lucky fixture.
const secp = generate.familySeed({ algorithm: 'secp256k1' });
const ed = generate.familySeed({ algorithm: 'ed25519' });
const numbers = generate.secretNumbers();
const mnemonic = generate.mnemonic();
const rows: string[] = numbers.secret.secretNumbers!;
const mnemonicWords = mnemonic.secret.mnemonic!.split(' ');
const randomHex = (bytes: number) => crypto.randomBytes(bytes).toString('hex');
// A fixed address: a random one can contain six digits in a row, which the digit rule redacts.
const ADDRESS = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

const SECRETS: Record<string, string> = {
    secpSeed: secp.secret.familySeed!,
    edSeed: ed.secret.familySeed!,
    secpPrivateKey: secp.keypair.privateKey!,
    secpPublicKey: secp.keypair.publicKey!,
    edPrivateKey: ed.keypair.privateKey!,
    edPublicKey: ed.keypair.publicKey!,
    privateKey64: randomHex(32),
    privateKey64Lower: randomHex(32).toLowerCase(),
    encryptionKey128: randomHex(64),
    secretNumbersSpaced: rows.join(' '),
    secretNumbersDotted: rows.join('.'),
    secretNumbersJson: JSON.stringify(rows),
    secretNumbersLines: rows.join('\n'),
    secretNumbersConcatenated: rows.join(''),
    mnemonic24: mnemonic.secret.mnemonic!,
    mnemonic12: mnemonicWords.slice(0, 12).join(' '),
    mnemonicJson: JSON.stringify(mnemonicWords.slice(0, 12)),
    accountPublicBase58: encodeAccountPublic(Buffer.from(secp.keypair.publicKey!, 'hex') as any),
    nodePublicBase58: encodeNodePublic(Buffer.from(secp.keypair.publicKey!, 'hex') as any),
    base64Key: crypto.randomBytes(32).toString('base64'),
};

const CONTEXTS: Array<(secret: string) => string> = [
    (s) => s,
    (s) => `Invalid secret ${s}`,
    (s) => `Error: unable to import "${s}" into vault`,
    (s) => JSON.stringify({ value: s, other: 1 }),
    (s) => `prefix${s}suffix`,
    (s) => `xumm://xaman.app/detect/${encodeURIComponent(s)}`,
    (s) => `line one\nline two: ${s}\nline three`,
    (s) => `[${s}]`,
    (s) => `(${s}),`,
];

const compact = (text: string): string => text.replace(/[\s.,"[\]\n]/g, '');

// A text without its secrets: what is in the output whatever the secrets are.
const withoutSecrets = (text: string, secrets: string[]): string =>
    secrets.reduce((rest, secret) => rest.split(secret).join(''), text);

// Every 10-character piece of the secret (ignoring separators) must be gone.
// A piece that is also in `fixedText` (the text around the secret, without the secret) is not counted:
// it is in the output whatever the secret is. Mnemonic words can make such a piece: "speed address"
// gives "eedaddress", and the JSON of an account has "familySeed","address". The words around that
// piece are not in the fixed text, so a mnemonic that really stays is still found.
const leaks = (output: string, secret: string, fixedText = ''): string[] => {
    const pieces = compact(secret);
    const haystack = compact(output);
    const fixed = compact(fixedText);
    const found: string[] = [];
    for (let i = 0; i + 10 <= pieces.length; i++) {
        const piece = pieces.slice(i, i + 10);
        if (haystack.includes(piece) && !fixed.includes(piece)) {
            found.push(piece);
        }
    }
    return found;
};

describe('scrubText: secrets never survive', () => {
    Object.keys(SECRETS).forEach((name) => {
        CONTEXTS.forEach((context, index) => {
            // a mnemonic glued to other words loses its first and last word to them: accepted
            if (name.startsWith('mnemonic') && index === 4) {
                return;
            }
            it(`${name} in context ${index}`, () => {
                const secret = SECRETS[name];
                const output = scrubText(context(secret), 10000);
                expect(leaks(output, secret, context(''))).toEqual([]);
                expect(output).toContain(REDACTED);
            });
        });
    });

    it('removes every secret number row, also a single row on its own', () => {
        rows.forEach((row) => {
            expect(scrubText(`row ${row}`)).not.toContain(row);
            expect(scrubText(rows.join(' '))).not.toContain(row);
        });
    });

    it('removes a whole account object', () => {
        const output = scrubText(JSON.stringify(secp), 10000);
        [secp.secret.familySeed!, secp.keypair.privateKey!, secp.keypair.publicKey!].forEach((secret) => {
            expect(leaks(output, secret)).toEqual([]);
        });
    });

    it('removes the passcode-sized number', () => {
        expect(scrubText('passcode 123456 rejected')).toBe(`passcode ${REDACTED} rejected`);
    });

    it('removes a PIN after any punctuation, but keeps decimals', () => {
        [
            'Invalid PIN:123456',
            'PIN=123456',
            'PIN.123456',
            'PIN#123456',
            'pin(123456)',
            'pin "123456"',
            'PIN: 123456',
            'PIN-123456',
            'PIN_123456',
            '[123456]',
            'code:123456;',
        ].forEach((text) => {
            expect({ text, output: scrubText(text) }).toEqual({ text, output: expect.not.stringContaining('123456') });
        });
        expect(scrubText('amount 1.123456 XRP')).toBe('amount 1.123456 XRP');
    });

    it('removes a mnemonic in any case and with other separators', () => {
        const words = mnemonic.secret.mnemonic!;
        const titleCase = words
            .split(' ')
            .map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
            .join(' ');
        [
            words.toUpperCase(),
            titleCase,
            words.split(' ').join('.'),
            words.split(' ').join('-'),
            words.split(' ').join('_'),
        ].forEach((variant) => {
            expect(leaks(scrubText(`recovery: ${variant}`, 10000), variant)).toEqual([]);
        });
    });

    it('keeps addresses, also X-addresses', () => {
        const xAddress = classicAddressToXAddress(ADDRESS, false, false);
        const xTest = classicAddressToXAddress(ADDRESS, 99, true);
        expect(xrplBase58Kind(ADDRESS)).toBe('address');
        expect(scrubText(`destination ${ADDRESS} not found`)).toBe(`destination ${ADDRESS} not found`);
        expect(scrubText(`to ${xAddress}`)).toBe(`to ${xAddress}`);
        expect(scrubText(`to ${xTest}`)).toBe(`to ${xTest}`);
        expect(scrubText(`{"Account":"${ADDRESS}","Destination":"${xAddress}"}`)).toBe(
            `{"Account":"${ADDRESS}","Destination":"${xAddress}"}`,
        );
    });

    it('redacts a corrupted seed (bad checksum) too', () => {
        const seed = SECRETS.secpSeed;
        const corrupted = `${seed.slice(0, 10)}${seed[10] === 'a' ? 'b' : 'a'}${seed.slice(11)}`;
        expect(xrplBase58Kind(corrupted)).toBeUndefined();
        expect(leaks(scrubText(`seed ${corrupted}`), corrupted)).toEqual([]);
    });

    it('redacts sensitive key values', () => {
        expect(scrubText('{"accessToken":"0b2d6f3e-1c2a-4b5d-8e9f-0a1b2c3d4e5f","x":1}')).toBe(
            `{"accessToken":"${REDACTED}","x":1}`,
        );
        expect(scrubText('password=hunter2&next=1')).toBe(`password=${REDACTED}&next=1`);
        expect(scrubText('passphrase: \'correct horse\'')).toBe(`passphrase: '${REDACTED}'`);
        expect(scrubText('{"oldKey":"x","seedPhrase":"abc def"}')).toContain(`"seedPhrase":"${REDACTED}"`);
    });

    it('redacts credentials, JWTs and URL queries', () => {
        expect(scrubText('Authorization: Bearer abc.def.ghi-12345678')).not.toContain('ghi-12345678');
        const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N';
        expect(scrubText(`token ${jwt}`)).not.toContain(
            'eyJhbGci',
        );
        expect(scrubText('GET https://xaman.app/api/v1/app/ping?ott=abcdef&x=1 failed')).toBe(
            `GET https://xaman.app/api/v1/app/ping?${REDACTED} failed`,
        );
        expect(scrubText('open xumm://xapp/sandbox?xAppToken=123#frag')).toBe(`open xumm://xapp/sandbox?${REDACTED}`);
    });
});

describe('scrubText: useful details survive', () => {
    const KEEP = [
        'TypeError: Cannot read property \'amount\' of undefined',
        'undefined is not a function',
        'storageEncryptionKeyExist is not a function',
        'setServiceFeeSubmitCondition failed',
        'Request failed with status 502',
        'payload 0b2d6f3e-1c2a-4b5d-8e9f-0a1b2c3d4e5f expired',
        'ledger 93123456 not validated',
        'at 1793809423811',
        'amount 1.123456 XRP',
        'card CB79000000018201 not supported',
        'network MAINNET (id 0)',
        'tecPATH_DRY: Path could not send partial amount',
        'Realm file decryption failed',
        'https://xaman.app/api/v1/app/ping',
        'The user cancelled the operation',
    ];

    KEEP.forEach((text) => {
        it(`keeps "${text}"`, () => {
            expect(scrubText(text)).toBe(text);
        });
    });

    it('is idempotent', () => {
        Object.values(SECRETS).forEach((secret) => {
            const once = scrubText(`x ${secret} y`);
            expect(scrubText(once)).toBe(once);
        });
    });

    it('truncates after scrubbing', () => {
        const output = scrubText(`${'Error: '.repeat(10)} ${SECRETS.privateKey64}`, 40);
        expect(output.length).toBeLessThanOrEqual(40);
        expect(output.endsWith('…')).toBe(true);
    });

    it('handles non-string input', () => {
        expect(scrubText(undefined)).toBe('undefined');
        expect(scrubText(123456)).toBe(REDACTED);
        expect(scrubText({ toString: () => SECRETS.edSeed })).toBe(REDACTED);
    });

    it('scrubs 64 KB of input quickly', () => {
        const big = crypto.randomBytes(48 * 1024).toString('base64');
        const started = Date.now();
        scrubText(big);
        expect(Date.now() - started).toBeLessThan(1000);
    });
});

describe('scrubStack', () => {
    const APP_ID = '0B2D6F3E-1C2A-4B5D-8E9F-0A1B2C3D4E5F';
    const hermesStack = [
        `Error: failed for ${SECRETS.secpSeed} and ${SECRETS.secpPrivateKey}`,
        '    at signWithPrivateKey (address at index.android.bundle:1:1234567)',
        `    at anonymous (address at /private/var/containers/Bundle/Application/${APP_ID}/Xaman.app/main.jsbundle:1:123456)`,
        '    at apply (native)',
        '    at tryCallOne (address at index.android.bundle:1:2345)',
    ].join('\n');

    it('scrubs the message and keeps frame names, files and positions', () => {
        const output = scrubStack(hermesStack);
        const lines = output.split('\n');
        const input = hermesStack.split('\n');
        expect(leaks(lines[0], SECRETS.secpSeed)).toEqual([]);
        expect(leaks(lines[0], SECRETS.secpPrivateKey)).toEqual([]);
        expect([lines[1], lines[3], lines[4]]).toEqual([input[1], input[3], input[4]]);
        // the per-install container path looks like base64 and may go; the bundle name and position stay
        expect(lines[2]).toMatch(/^ {4}at anonymous \(address at .*\/Xaman\.app\/main\.jsbundle:1:123456\)$/);
        expect(parseFrames(output)[1]).toEqual({ fn: 'anonymous', file: 'main.jsbundle', line: 1, col: 123456 });
    });

    it('scrubs lines in the frame part that are not frames', () => {
        const output = scrubStack(`Error: x\n    at foo (address at index.android.bundle:1:1)\n${SECRETS.mnemonic12}`);
        expect(output).not.toContain(`${mnemonicWords[0]  } ${  mnemonicWords[1]}`);
    });

    it('scrubs runtime data in frame-shaped lines and keeps their positions', () => {
        // a multiline message or a stack set by code can contain lines that look like frames
        Object.entries(SECRETS).forEach(([name, secret]) => {
            [
                `    at ${secret} (address at index.android.bundle:1:23)`,
                `    at load (address at ${secret}:1:23)`,
                `    at ${secret} (native)`,
                `${secret}@main.jsbundle:1:23`,
                `load@${secret}:1:23`,
                `    at ${secret}:1:23`,
            ].forEach((line) => {
                const output = scrubStack(
                    `Error: Import failed\n${line}\n    at onPress (address at index.android.bundle:1:768112)`,
                );
                expect({ name, leaks: leaks(output, secret) }).toEqual({ name, leaks: [] });
                expect(output.endsWith('    at onPress (address at index.android.bundle:1:768112)')).toBe(true);
            });
        });
        expect(scrubStack(`Error: x\n    at ${SECRETS.secpSeed} (address at index.android.bundle:1:23)`)).toBe(
            `Error: x\n    at ${REDACTED} (address at index.android.bundle:1:23)`,
        );
    });

    it('keeps multi-line messages scrubbed', () => {
        const output = scrubStack(`Error: first\n${SECRETS.edSeed}\n    at foo (address at main.jsbundle:1:10)`);
        expect(output).toBe(`Error: first\n${REDACTED}\n    at foo (address at main.jsbundle:1:10)`);
    });
});

describe('parseFrames', () => {
    it('parses Hermes, native and JSC frames to basenames', () => {
        expect(
            parseFrames(
                [
                    'Error: x',
                    '    at onPress (address at /private/var/x/Xaman.app/main.jsbundle:1:4242)',
                    '    at apply (native)',
                    '    at index.android.bundle:1:7',
                    'render@http://localhost:8081/index.bundle?platform=ios:120:30',
                ].join('\n'),
            ),
        ).toEqual([
            { fn: 'onPress', file: 'main.jsbundle', line: 1, col: 4242 },
            { fn: 'apply', file: 'native', line: 0, col: 0 },
            { fn: '', file: 'index.android.bundle', line: 1, col: 7 },
            { fn: 'render', file: 'index.bundle', line: 120, col: 30 },
        ]);
    });
});

describe('scrubParams', () => {
    it('redacts params named like secrets whatever their value', () => {
        expect(
            scrubParams({
                passphrase: 'correct horse battery staple',
                token: 'abc123xyz',
                pinCode: 1234,
                pin: 'x',
                hasPassphrase: true,
                pinned: 3,
                spinner: 'on',
            }),
        ).toEqual({
            passphrase: REDACTED,
            token: REDACTED,
            pinCode: REDACTED,
            pin: REDACTED,
            hasPassphrase: true,
            pinned: 3,
            spinner: 'on',
        });
    });

    it('knows secret key names, and not their look-alikes', () => {
        ['pin', 'PIN', 'pinCode', 'user_pin', 'accessToken', 'passphrase', 'privateKey', 'seed'].forEach((key) => {
            expect({ key, sensitive: isSensitiveKey(key) }).toEqual({ key, sensitive: true });
        });
        ['pinned', 'spinner', 'mapping', 'screen', 'network_id', 'developer_mode'].forEach((key) => {
            expect({ key, sensitive: isSensitiveKey(key) }).toEqual({ key, sensitive: false });
        });
    });

    it('scrubs strings, keeps safe numbers and booleans, drops objects', () => {
        expect(
            scrubParams({
                transactionType: 'Payment',
                preferredSigner: ADDRESS,
                card: 'CB79000000018201',
                message: `failed ${SECRETS.edPrivateKey}`,
                tabsLength: 5,
                pin: 123456,
                ok: true,
                nested: { seed: SECRETS.secpSeed },
            }),
        ).toEqual({
            transactionType: 'Payment',
            preferredSigner: ADDRESS,
            card: 'CB79000000018201',
            message: `failed ${REDACTED}`,
            tabsLength: 5,
            pin: REDACTED,
            ok: true,
        });
    });
});

describe('helpers', () => {
    it('sha256 matches node crypto', () => {
        for (let length = 0; length < 200; length += 7) {
            const input = crypto.randomBytes(length);
            expect(Buffer.from(sha256(Array.from(input))).toString('hex')).toBe(
                crypto.createHash('sha256').update(input).digest('hex'),
            );
        }
    });

    it('classifies base58check tokens', () => {
        expect(xrplBase58Kind(secp.address!)).toBe('address');
        expect(xrplBase58Kind(SECRETS.secpSeed)).toBe('other');
        expect(xrplBase58Kind(SECRETS.edSeed)).toBe('other');
        expect(xrplBase58Kind('storageEncryptionKeyExist')).toBeUndefined();
    });

    it('tells random tokens from identifiers', () => {
        expect(looksRandom('storageEncryptionKeyExist')).toBe(false);
        expect(looksRandom('setServiceFeeSubmitCondition')).toBe(false);
        expect(looksRandom(SECRETS.secpSeed)).toBe(true);
    });

    it('describes non-Error throwables without dumping them', () => {
        expect(describeThrown('plain')).toBe('plain');
        expect(describeThrown(undefined)).toBe('undefined');
        expect(describeThrown({ code: 'E_X', message: 'boom', secret: 'x' })).toBe(
            'Object thrown, code: E_X, message: boom',
        );
        expect(describeThrown({ secret: 'x', other: 1 })).toBe('Object thrown, keys: secret,other');
    });

    it('groups the same bug under one stable name', () => {
        const frames = parseFrames(
            'Error\n    at tryCallOne (address at a:1:1)\n    at fetchRates (address at a:1:99)',
        );
        const first = groupingName({
            errorName: 'Error',
            message: 'HTTP 502 for 0b2d6f3e-1c2a-4b5d-8e9f-0a1b2c3d4e5f',
            frames,
        });
        const second = groupingName({
            errorName: 'Error',
            message: 'HTTP 504 for 1c2d6f3e-1c2a-4b5d-8e9f-0a1b2c3d4e5f',
            frames,
        });
        expect(first).toBe(second);
        expect(first).toBe('Error: HTTP <n> for <uuid> @ fetchRates');
        expect(groupingName({ context: 'Vault sign', errorName: 'TypeError', message: 'x', frames: [] })).toBe(
            'Vault sign: TypeError: x',
        );
    });
});

// Throwaway seeds for the tests of a given shape: a real checksum, the entropy is the hash of a fixed text
// and a counter. The tests keep the counter, not the seed.
type SeedType = 'ed25519' | 'secp256k1';
const shapeSeed = (type: SeedType, index: number): string =>
    encodeSeed(crypto.createHash('sha256').update(`scrub-shape-${type}-${index}`).digest().subarray(0, 16), type);

// Seeds without a digit and without two capitals in a row (about 1 seed in 20000 secp256k1, 1 in 45000
// ed25519). WORD_LIKE: also 25% vowels or more, so looksRandom() says no for the seed alone and for the seed
// with one more letter (about 1 seed in 170000). The fuzz test below found one: its report ends with the seed
// and an "x", that token has no valid checksum, and the whole seed stayed in the output.
const WORD_LIKE: Array<[SeedType, number]> = [
    ['secp256k1', 153997],
    ['secp256k1', 165123],
    ['ed25519', 335912],
    ['ed25519', 656840],
];
const LETTERS_ONLY: Array<[SeedType, number]> = [
    ['secp256k1', 17116],
    ['secp256k1', 26984],
    ['ed25519', 15756],
    ['ed25519', 229071],
];

// A rule that takes a piece out of a text (six digits, a run of words) must not get to a secret before the
// rule that takes the whole token. Seen in the fuzz test below: a seed with exactly six digits in a row lost
// those six digits only, and the 16 characters before them and the 9 after them stayed in the text. Six
// base58 digits are 531441 possibilities: with the checksum that is the whole seed.
describe('a secret with a piece that another rule also takes', () => {
    // seeds with a real checksum and a given shape, found by counting up the entropy (no key is derived)
    const seedsWith = (shape: RegExp, type: SeedType, count: number): string[] => {
        const found: string[] = [];
        for (let i = 0; found.length < count && i < 2000000; i++) {
            const seed = shapeSeed(type, i);
            if (shape.test(seed)) {
                found.push(seed);
            }
        }
        expect(found).toHaveLength(count);
        return found;
    };
    const contexts = (secret: string) => [
        secret,
        `failed: ${secret}`,
        `failed: ${secret}.`,
        `could not import ${secret} for the account`,
        `{"value":"${secret}"}`,
        `[${secret}]`,
        `${secret}x`,
        `x${secret}`,
    ];
    const expectGone = (secret: string) => {
        contexts(secret).forEach((text) => {
            const output = scrubText(text, 100000);
            expect(leaks(output, secret)).toEqual([]);
            // not even a short piece next to the marker: the whole token went
            expect(output).not.toContain(secret.slice(0, 8));
            expect(output).not.toContain(secret.slice(-8));
        });
    };

    it.each(['ed25519', 'secp256k1'] as const)('%s seed with exactly six digits in a row', (type) => {
        seedsWith(/[^0-9][0-9]{6}[^0-9]/, type, 5).forEach(expectGone);
    });

    it.each(['ed25519', 'secp256k1'] as const)('%s seed that ends with six digits', (type) => {
        seedsWith(/[^0-9][0-9]{6}$/, type, 2).forEach(expectGone);
    });

    it('seed with two groups of six digits', () => {
        // rare as a real seed: made from a seed with one group, the checksum is then wrong (random base58)
        const [seed] = seedsWith(/[^0-9][0-9]{6}[^0-9]/, 'ed25519', 1);
        expectGone(`${seed.slice(0, 5)}123456${seed.slice(11)}`);
    });

    it('seed with a run of letters that looks like words', () => {
        seedsWith(/[a-z]{6,}/, 'secp256k1', 3).forEach(expectGone);
    });

    it('a public key in base58 with six digits in a row', () => {
        for (let i = 0, found = 0; found < 3; i++) {
            const key = encodeAccountPublic(
                Buffer.concat([Buffer.from([2]), crypto.createHash('sha256').update(`scrub-public-${i}`).digest()]),
            );
            if (/[^0-9][0-9]{6}[^0-9]/.test(key)) {
                found += 1;
                expectGone(key);
            }
        }
    });

    it('unchanged: six digits alone, in a group, and in a word are taken; an address stays', () => {
        expect(scrubText('code 123456 was typed')).not.toContain('123456');
        expect(scrubText('rows 123456 234567 345678')).not.toMatch(/[0-9]{6}/);
        expect(scrubText('passcode123456')).not.toContain('123456');
        const address = 'rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ';
        expect(scrubText(`account ${address} failed`)).toContain(address);
    });
});

// A seed that is glued to other base58 characters is one token with them. That token has no valid checksum,
// so only looksRandom() was left to catch it, and a seed without a digit and without two capitals in a row
// does not look random when it has enough vowels, or when the text glued to it brings them.
describe('a seed glued to other text', () => {
    const glued = (seed: string) => [
        `${seed}x`,
        `x${seed}`,
        `failed: ${seed}x`,
        `prefix${seed}suffix`,
        `seed${seed}`,
        `${seed}${seed}`,
        `could not import${seed}into the vault`,
        `{"value":"account${seed}"}`,
        `an${seed}`,
    ];
    const expectGone = (seed: string, text: string) => {
        const output = scrubText(text, 100000);
        expect(leaks(output, seed)).toEqual([]);
        // the whole token went, not only the seed in it
        expect(output).not.toContain(seed.slice(0, 8));
        expect(output).not.toContain(seed.slice(-8));
        expect(output).toContain(REDACTED);
    };

    it.each(WORD_LIKE)('%s seed that reads like a word (counter %i)', (type, index) => {
        const seed = shapeSeed(type, index);
        // the shape this case is about: a valid seed that the heuristic takes for a word
        expect(xrplBase58Kind(seed)).toBe('other');
        expect(looksRandom(seed)).toBe(false);
        expect(looksRandom(`${seed}x`)).toBe(false);
        glued(seed).forEach((text) => expectGone(seed, text));
    });

    it.each(LETTERS_ONLY)('%s seed of letters only, glued to a word with vowels (counter %i)', (type, index) => {
        const seed = shapeSeed(type, index);
        expect(xrplBase58Kind(seed)).toBe('other');
        expect(seed).not.toMatch(/[0-9]|[A-Z]{2}/);
        // alone it looks random (few vowels); the words around it change that
        expect(looksRandom(seed)).toBe(true);
        const texts = [
            `areyouaneasyaudienceoraneagereditor${seed}`,
            `${seed}isaneasyideaforanaudioareaguide`,
            `ouraudioidea${seed}isaneeriearea`,
        ];
        texts.forEach((text) => {
            expect(looksRandom(text)).toBe(false);
            expectGone(seed, text);
        });
    });

    it('a seed in a very long run of base58 characters', () => {
        const [type, index] = WORD_LIKE[0];
        const seed = shapeSeed(type, index);
        expectGone(seed, `${'na'.repeat(400)}${seed}${'an'.repeat(400)}`);
        // more possible seed positions than the scrubber tests: the run goes without the test
        expectGone(seed, `${'sa'.repeat(20000)}${seed}`);
        expect(scrubText('sa'.repeat(20000), 100000)).toBe(REDACTED);
    });

    it('finds a seed at any position of a run, and only a seed', () => {
        WORD_LIKE.forEach(([type, index]) => {
            const seed = shapeSeed(type, index);
            expect(holdsSeed(seed)).toBe(true);
            expect(holdsSeed(`${seed}x`)).toBe(true);
            expect(holdsSeed(`these${seed}`)).toBe(true);
            expect(holdsSeed(`these${seed}words`)).toBe(true);
            // one character less or another last character: no valid checksum, no seed
            expect(holdsSeed(seed.slice(0, -1))).toBe(false);
            expect(holdsSeed(`${seed.slice(0, -1)}${seed.endsWith('a') ? 'b' : 'a'}`)).toBe(false);
        });
        expect(holdsSeed('storageEncryptionKeyExistsOnThisDevice')).toBe(false);
        expect(holdsSeed(ADDRESS)).toBe(false);
        // no tests left: the answer is yes for a run with a possible seed position, no for one without
        expect(holdsSeed('storageEncryptionKeyExistsOnThisDevice', { left: 0 })).toBe(true);
        expect(holdsSeed('noCharacterToBeginWithAnywhereInHere', { left: 0 })).toBe(false);
    });

    it('64 KB of words without a separator is scrubbed quickly', () => {
        const started = Date.now();
        scrubText('seasons'.repeat(9362), 100000);
        // 2000 runs with two possible seed positions each
        scrubText('submittransactionresponsequeues '.repeat(2000), 100000);
        expect(Date.now() - started).toBeLessThan(1000);
    });

    it('unchanged: identifiers and words of 25+ characters stay, also with an "s" in them', () => {
        [
            'storageEncryptionKeyExist',
            'setServiceFeeSubmitCondition',
            'accessibilityElementsHiddenDidChange',
            'supercalifragilisticexpiadocious',
            'sEdsEdsEdsEdsEdsEdsEdsEdsEdsEdsEdsEd',
        ].forEach((word) => {
            expect(scrubText(`at ${word} (file)`)).toBe(`at ${word} (file)`);
        });
        expect(scrubText(`account ${ADDRESS} failed`)).toContain(ADDRESS);
    });
});

describe('fuzz', () => {
    type Account = ReturnType<typeof generate.familySeed>;

    // the report of the fuzz test, its secrets, and the same report without them
    const accountReport = (account: Account, secretNumbers: string[], words: string) => {
        const secrets = [
            account.secret.familySeed!,
            account.keypair.privateKey!,
            account.keypair.publicKey!,
            secretNumbers.join(' '),
            words,
        ];
        const text = `failed: ${secrets.join(' | ')} ${JSON.stringify(account)} ${account.secret.familySeed}x`;
        return { secrets, text, fixedText: withoutSecrets(text, secrets) };
    };

    // the mnemonic, checked without the pieces: the pairs of words that follow each other and are in the output
    const wordPairsLeft = (output: string, words: string): string[] => {
        const list = words.split(' ');
        return list
            .slice(0, -1)
            .map((word, index) => `${word} ${list[index + 1]}`)
            .filter((pair) => output.includes(pair));
    };

    const expectAccountGone = (account: Account, secretNumbers: string[], words: string) => {
        const { secrets, text, fixedText } = accountReport(account, secretNumbers, words);
        const output = scrubText(text, 100000);
        secrets.forEach((secret) => {
            expect(leaks(output, secret, fixedText)).toEqual([]);
        });
        secretNumbers.forEach((row) => expect(output).not.toContain(row));
        expect(wordPairsLeft(output, words)).toEqual([]);
    };

    it('200 fresh accounts: no seed, key, secret number or mnemonic survives', () => {
        for (let i = 0; i < 200; i++) {
            expectAccountGone(
                generate.familySeed({ algorithm: i % 2 ? 'ed25519' : 'secp256k1' }),
                generate.secretNumbers().secret.secretNumbers!,
                generate.mnemonic().secret.mnemonic!,
            );
        }
    });

    // The input of the run that failed, as a fixed case: the same report with a seed of that shape.
    it.each(WORD_LIKE)('the same report with a %s seed that reads like a word (counter %i)', (type, index) => {
        expectAccountGone(
            derive.familySeed(shapeSeed(type, index)),
            generate.secretNumbers().secret.secretNumbers!,
            generate.mnemonic().secret.mnemonic!,
        );
    });

    describe('mnemonic words that are also in the text around the secrets', () => {
        // Not a real mnemonic (no valid checksum). "speed address" gives the piece "eedaddress" and
        // "pass phrase" gives "passphrase": both are in the JSON of every account ("familySeed","address"
        // and the key "passphrase"). About 1 run in 180 of the fuzz test made such a mnemonic, and the
        // check then reported a leak although every word was gone.
        const WORDS = [
            'abandon ability able about above speed address absent absorb abstract absurd abuse',
            'access accident account accuse achieve pass phrase acid acoustic acquire across act',
        ].join(' ');
        const account = generate.familySeed({ algorithm: 'secp256k1' });
        const secretNumbers = generate.secretNumbers().secret.secretNumbers!;

        it('the pieces are in the report whatever the mnemonic is', () => {
            const { text, fixedText } = accountReport(account, secretNumbers, WORDS);
            const output = scrubText(text, 100000);
            // without the fixed text the check sees two leaks: exactly the two pieces
            expect(leaks(output, WORDS)).toEqual(['eedaddress', 'passphrase']);
            expect(compact(fixedText)).toContain('eedaddress');
            expect(compact(fixedText)).toContain('passphrase');
        });

        it('such a mnemonic is gone and is not reported as a leak', () => {
            expectAccountGone(account, secretNumbers, WORDS);
        });

        it('such a mnemonic that stays is still found', () => {
            const { text, fixedText } = accountReport(account, secretNumbers, WORDS);
            // the report as it is, not scrubbed: every piece but the two of the fixed text is found
            const found = leaks(text, WORDS, fixedText);
            expect(found).toContain('speedaddre');
            expect(found).toContain('edaddressa');
            expect(found).toContain('epassphras');
            expect(found).toContain('assphrasea');
            expect(found).toHaveLength(compact(WORDS).length - 9 - 2);
            // with only one word pair left: "speed address" is longer than a piece, so pieces find it
            expect(leaks(`failed: speed address ${fixedText}`, WORDS, fixedText)).toEqual(['speedaddre', 'peedaddres']);
            // "pass phrase" is exactly the piece of the fixed text: only the word pair check finds it
            expect(leaks(`failed: pass phrase ${fixedText}`, WORDS, fixedText)).toEqual([]);
            expect(wordPairsLeft(`failed: pass phrase ${fixedText}`, WORDS)).toEqual(['pass phrase']);
            expect(wordPairsLeft(text, WORDS)).toHaveLength(23);
        });
    });
});
