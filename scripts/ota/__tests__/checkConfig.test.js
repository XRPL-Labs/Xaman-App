/**
 * Over-the-air updates: scripts/ota/check-config.js and scripts/ota/set-root-certificate.js on good and bad
 * configurations. Each case is a copy of the five configuration files of this checkout in a temporary folder,
 * with one thing changed. The cases work with the checkout in either mode (single certificate or chain).
 * Certificates are made for the run with OpenSSL (skipped without it); no key of the project is used.
 */
// the repo's Jest setup replaces fs with a mock: the test works on real files
const fs = jest.requireActual('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..', '..');
const CHECK = path.join(REPO, 'scripts/ota/check-config.js');
const SET_ROOT = path.join(REPO, 'scripts/ota/set-root-certificate.js');
const FILES = [
    'ios/Xaman/Expo.plist',
    'ios/Xaman.xcodeproj/project.pbxproj',
    'android/app/src/main/AndroidManifest.xml',
    'android/app/src/main/res/values/strings.xml',
    'android/app/build.gradle',
];
const SINGLE = 'certs/ota-certificate.pem';
const ROOT = 'certs/ota-root-certificate.pem';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-check-config-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/* Certificates for the run ==================================================================== */
const openssl = (...args) => spawnSync('openssl', args, { encoding: 'utf8' });

// a self-signed certificate with the given extensions; returns the PEM, or null without OpenSSL
const certificate = (name, extensions, { bits = 3072, commonName = `Unit check ${name}` } = {}) => {
    const conf = path.join(tmp, `${name}.cnf`);
    // the subject is in the file: not every OpenSSL build takes -subj next to a config without a prompt
    fs.writeFileSync(
        conf,
        '[ req ]\ndistinguished_name = s\nprompt = no\nx509_extensions = e\n' +
            `[ s ]\nCN = ${commonName}\nO = XRPL Labs\n[ e ]\n${extensions}\n`,
    );
    const result = openssl(
        ...['req', '-x509', '-newkey', `rsa:${bits}`, '-nodes', '-keyout', path.join(tmp, `${name}.key`)],
        ...['-out', path.join(tmp, `${name}.pem`), '-days', '3650', '-sha256', '-config', conf],
    );
    return result.status === 0 ? fs.readFileSync(path.join(tmp, `${name}.pem`), 'utf8') : null;
};

const ROOT_EXTENSIONS = 'basicConstraints = critical, CA:TRUE, pathlen:0\nkeyUsage = critical, keyCertSign';
const certs = {
    root: certificate('root', ROOT_EXTENSIONS),
    otherRoot: certificate('other-root', ROOT_EXTENSIONS),
    testRoot: certificate('test-root', ROOT_EXTENSIONS, { commonName: 'TEST Xaman OTA updates root' }),
    noPathLen: certificate('no-pathlen', 'basicConstraints = critical, CA:TRUE\nkeyUsage = critical, keyCertSign'),
    notCA: certificate('not-ca', 'keyUsage = critical, digitalSignature\nextendedKeyUsage = critical, codeSigning'),
    signingRoot: certificate(
        'signing-root',
        'basicConstraints = critical, CA:TRUE, pathlen:0\nkeyUsage = critical, keyCertSign, digitalSignature\n' +
            'extendedKeyUsage = codeSigning',
    ),
    smallKey: certificate('small-key', ROOT_EXTENSIONS, { bits: 2048 }),
    noKeyUsage: certificate('no-key-usage', 'basicConstraints = critical, CA:TRUE, pathlen:0'),
};
const haveOpenssl = Object.values(certs).every(Boolean);
const withCerts = haveOpenssl ? test : test.skip;
// the single certificate cases need those certificates only when this checkout is in chain mode (see tree)
const singleTest = haveOpenssl || !fs.existsSync(path.join(REPO, ROOT)) ? test : test.skip;

/* A configuration in a folder ================================================================= */
let counter = 0;
// This checkout is in one of the two modes. The cases below start from a single certificate configuration,
// so a checkout in chain mode is turned back first: a code signing certificate of the run in place of the
// root, keyid "main", the chain setting taken out.
const REPO_IS_CHAIN = fs.existsSync(path.join(REPO, ROOT));
const toSingle = (dir) => {
    const rewrite = (file, change) =>
        fs.writeFileSync(path.join(dir, file), change(fs.readFileSync(path.join(dir, file), 'utf8')));
    const pem = certs.notCA.trim();
    fs.rmSync(path.join(dir, ROOT));
    fs.writeFileSync(path.join(dir, SINGLE), `${pem}\n`);
    rewrite('ios/Xaman/Expo.plist', (text) =>
        text
            .replace(/(<key>EXUpdatesCodeSigningCertificate<\/key>\s*<string>)[^<]*(<\/string>)/, `$1${pem}$2`)
            .replace(/(<key>keyid<\/key>\s*<string>)root(<\/string>)/, '$1main$2')
            .replace(
                // eslint-disable-next-line max-len
                /[ \t]*(?:<!--[^>]*-->\s*)?<key>EXUpdatesCodeSigningIncludeManifestResponseCertificateChain<\/key>\s*<true\/>\n/,
                '',
            ),
    );
    rewrite('android/app/src/main/res/values/strings.xml', (text) =>
        text.replace(
            /(<string name="expo_updates_code_signing_certificate"[^>]*>)[^<]*(<\/string>)/,
            `$1${pem.replace(/\n/g, '\\n')}$2`,
        ),
    );
    rewrite('android/app/src/main/AndroidManifest.xml', (text) =>
        text.replace('{&quot;keyid&quot;:&quot;root&quot;', '{&quot;keyid&quot;:&quot;main&quot;').replace(
            // eslint-disable-next-line max-len
            /[ \t]*(?:<!--[^>]*-->\s*)?<meta-data\s*android:name="expo\.modules\.updates\.CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN"[^>]*\/>\n/,
            '',
        ),
    );
};

const tree = () => {
    counter += 1;
    const dir = path.join(tmp, `tree-${counter}`);
    [...FILES, REPO_IS_CHAIN ? ROOT : SINGLE].forEach((file) => {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.copyFileSync(path.join(REPO, file), path.join(dir, file));
    });
    if (REPO_IS_CHAIN) {
        toSingle(dir);
    }
    return dir;
};
const edit = (dir, file, change) => {
    const before = fs.readFileSync(path.join(dir, file), 'utf8');
    const after = change(before);
    expect(after).not.toBe(before);
    fs.writeFileSync(path.join(dir, file), after);
};
const check = (dir, ...flags) => {
    const result = spawnSync('node', [CHECK, '--root', dir, ...flags], { encoding: 'utf8' });
    return { code: result.status, text: `${result.stdout}${result.stderr}` };
};
const setRoot = (dir, pem, ...flags) => {
    const file = path.join(tmp, `input-${counter}-${Math.random().toString(16).slice(2)}.pem`);
    fs.writeFileSync(file, pem);
    const result = spawnSync('node', [SET_ROOT, file, '--root', dir, ...flags], { encoding: 'utf8' });
    return { code: result.status, text: `${result.stdout}${result.stderr}` };
};
const chainTree = () => {
    const dir = tree();
    expect(setRoot(dir, certs.root).code).toBe(0);
    return dir;
};

const PLIST = 'ios/Xaman/Expo.plist';
const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const STRINGS = 'android/app/src/main/res/values/strings.xml';
const CHAIN_KEY = 'EXUpdatesCodeSigningIncludeManifestResponseCertificateChain';
const CHAIN_NAME = 'expo.modules.updates.CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN';

describe('this checkout', () => {
    test('passes the check as it is', () => {
        const result = check(REPO);
        expect(result.text).toMatch(/\[✓\] over-the-air updates: runtime \d+\.\d+\.\d+\.\d+ \(iOS\)/);
        expect(result.code).toBe(0);
    });
});

describe('single certificate (the store builds up to now)', () => {
    singleTest('a copy of the configuration passes', () => {
        const result = check(tree());
        expect(result.code).toBe(0);
        expect(result.text).toMatch(/certificate [0-9A-F:]{11}…, \d+ days left/);
        expect(result.text).not.toMatch(/certificate chain/);
    });

    singleTest.each([
        [
            'another update URL on iOS',
            PLIST,
            (t) => t.replace('https://xaman.app/api', 'https://example.org/api'),
            /iOS EXUpdatesURL/,
        ],
        [
            'another update URL on Android',
            MANIFEST,
            (t) => t.replace('https://xaman.app/api/v1/app/ota', 'http://localhost:1/x'),
            /Android EXPO_UPDATE_URL/,
        ],
        [
            'a runtime that is not version.build',
            PLIST,
            (t) => t.replace(/(<key>EXUpdatesRuntimeVersion<\/key>\s*<string>)[^<]*/, '$19.9.9.1'),
            /iOS EXUpdatesRuntimeVersion/,
        ],
        [
            'the native side checks on launch',
            PLIST,
            (t) => t.replace('<string>NEVER</string>', '<string>ALWAYS</string>'),
            /EXUpdatesCheckOnLaunch/,
        ],
        [
            'another keyid on iOS',
            PLIST,
            (t) => t.replace('<string>main</string>', '<string>root</string>'),
            /iOS EXUpdatesCodeSigningMetadata must be \{"keyid":"main"/,
        ],
        [
            'another keyid on Android',
            MANIFEST,
            (t) => t.replace('&quot;main&quot;', '&quot;root&quot;'),
            /Android CODE_SIGNING_METADATA must be \{"keyid":"main"/,
        ],
        [
            'unsigned manifests allowed on iOS',
            PLIST,
            (t) =>
                t.replace(
                    '</dict>\n</plist>',
                    '<key>EXUpdatesCodeSigningAllowUnsignedManifests</key>\n<true/>\n</dict>\n</plist>',
                ),
            /AllowUnsignedManifests must not be enabled/,
        ],
        [
            'unsigned manifests allowed on Android',
            MANIFEST,
            (t) =>
                t.replace(
                    '</application>',
                    '<meta-data android:name="expo.modules.updates.CODE_SIGNING_ALLOW_UNSIGNED_MANIFESTS" ' +
                        'android:value="true" />\n</application>',
                ),
            /CODE_SIGNING_ALLOW_UNSIGNED_MANIFESTS must not be enabled/,
        ],
        // a chain from the server next to a certificate that can sign by itself: refused
        [
            'the chain flag on iOS',
            PLIST,
            (t) => t.replace('</dict>\n</plist>', `<key>${CHAIN_KEY}</key>\n<true/>\n</dict>\n</plist>`),
            new RegExp(`iOS ${CHAIN_KEY} must not be enabled with certs/ota-certificate.pem`),
        ],
        [
            'the chain flag on Android',
            MANIFEST,
            (t) =>
                t.replace(
                    '</application>',
                    `<meta-data android:name="${CHAIN_NAME}" android:value="true" />\n</application>`,
                ),
            /Android CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN must not be enabled/,
        ],
        [
            'another certificate in the Android build',
            STRINGS,
            (t) =>
                t.replace(/(expo_updates_code_signing_certificate"[^>]*>-----BEGIN CERTIFICATE-----\\n.{10})./, '$1x'),
            /Android CODE_SIGNING_CERTIFICATE differs from certs\/ota-certificate.pem/,
        ],
        [
            'a private key in the certificate file',
            SINGLE,
            (t) => `${t}\n-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n`,
            /contains a private key/,
        ],
    ])('refused: %s', (name, file, change, message) => {
        const dir = tree();
        edit(dir, file, change);
        const result = check(dir);
        expect(result.text).toMatch(message);
        expect(result.code).toBe(1);
    });

    withCerts('refused: a certificate file that is not a code signing certificate (a root left there)', () => {
        const dir = tree();
        fs.writeFileSync(path.join(dir, SINGLE), certs.root);
        const result = check(dir);
        expect(result.text).toMatch(/ota-certificate.pem keyUsage must have digitalSignature/);
        expect(result.text).toMatch(/ota-certificate.pem extendedKeyUsage must have codeSigning/);
        expect(result.code).toBe(1);
    });

    singleTest('refused: no certificate file, and both files', () => {
        const none = tree();
        fs.rmSync(path.join(none, SINGLE));
        expect(check(none)).toMatchObject({
            code: 1,
            text: expect.stringMatching(/expected exactly one of .* found 0/),
        });
        const both = tree();
        fs.copyFileSync(path.join(both, SINGLE), path.join(both, ROOT));
        expect(check(both)).toMatchObject({
            code: 1,
            text: expect.stringMatching(/expected exactly one of .* found 2/),
        });
    });
});

describe('certificate chain (scripts/ota/set-root-certificate.js)', () => {
    withCerts('the switch writes both platforms, and the check passes', () => {
        const dir = tree();
        const result = setRoot(dir, certs.root);
        expect(result.text).toMatch(/\[✓\] root certificate CN=Unit check root/);
        expect(result.text).toMatch(/certificate chain, root [0-9A-F:]{11}…/);
        expect(result.code).toBe(0);

        expect(fs.existsSync(path.join(dir, SINGLE))).toBe(false);
        expect(fs.readFileSync(path.join(dir, ROOT), 'utf8').trim()).toBe(certs.root.trim());
        const plist = fs.readFileSync(path.join(dir, PLIST), 'utf8');
        expect(plist).toContain(certs.root.trim());
        expect(plist).toMatch(new RegExp(`<key>${CHAIN_KEY}</key>\\s*<true/>`));
        expect(plist).toMatch(/<key>keyid<\/key>\s*<string>root<\/string>/);
        const manifest = fs.readFileSync(path.join(dir, MANIFEST), 'utf8');
        expect(manifest).toMatch(
            new RegExp(`android:name="${CHAIN_NAME.replace(/\./g, '\\.')}"\\s*android:value="true"`),
        );
        expect(manifest).toContain('{&quot;keyid&quot;:&quot;root&quot;,&quot;alg&quot;:&quot;rsa-v1_5-sha256&quot;}');
        expect(fs.readFileSync(path.join(dir, STRINGS), 'utf8')).toContain(certs.root.trim().replace(/\n/g, '\\n'));
        // nothing else of the update configuration moved
        ['EXUpdatesURL', 'EXUpdatesRuntimeVersion', 'EXUpdatesCheckOnLaunch', 'EXUpdatesLaunchWaitMs'].forEach(
            (key) => {
                const value = (text) => text.match(new RegExp(`<key>${key}</key>\\s*<[a-z]+>([^<]*)<`))[1];
                expect(value(plist)).toBe(value(fs.readFileSync(path.join(REPO, PLIST), 'utf8')));
            },
        );

        // a second run (the same or another root) leaves one flag and one certificate
        expect(setRoot(dir, certs.otherRoot).code).toBe(0);
        const again = fs.readFileSync(path.join(dir, PLIST), 'utf8');
        expect(again.split(`<key>${CHAIN_KEY}</key>`)).toHaveLength(2);
        expect(again).toContain(certs.otherRoot.trim());
        expect(again).not.toContain(certs.root.trim());
        expect(fs.readFileSync(path.join(dir, MANIFEST), 'utf8').split(CHAIN_NAME)).toHaveLength(2);
        expect(check(dir).code).toBe(0);
    });

    withCerts.each([
        ['a certificate that is not a CA', 'notCA', /must be self-signed|basicConstraints must say CA:TRUE/],
        [
            'a root without pathlen 0 (it could have an intermediate)',
            'noPathLen',
            /basicConstraints must say pathlen:0/,
        ],
        ['a root that could sign updates itself', 'signingRoot', /keyUsage must not have digitalSignature/],
        ['a root with a 2048 bit key', 'smallKey', /RSA key of 3072 bits or more/],
        ['a root without keyUsage', 'noKeyUsage', /keyUsage must have keyCertSign/],
        ['a TEST root', 'testRoot', /is a TEST certificate/],
    ])('the switch refuses %s, and changes nothing', (name, key, message) => {
        const dir = tree();
        const before = FILES.map((file) => fs.readFileSync(path.join(dir, file), 'utf8'));
        const result = setRoot(dir, certs[key]);
        expect(result.text).toMatch(message);
        expect(result.code).toBe(1);
        expect(FILES.map((file) => fs.readFileSync(path.join(dir, file), 'utf8'))).toEqual(before);
        expect(fs.existsSync(path.join(dir, ROOT))).toBe(false);
        expect(check(dir).code).toBe(0); // still the single certificate configuration
    });

    withCerts('the switch refuses a file with a private key, and more than one certificate', () => {
        const dir = tree();
        const key = fs.readFileSync(path.join(tmp, 'root.key'), 'utf8');
        expect(setRoot(dir, `${certs.root}${key}`)).toMatchObject({
            code: 1,
            text: expect.stringMatching(/contains a private key/),
        });
        expect(setRoot(dir, `${certs.root}${certs.otherRoot}`)).toMatchObject({
            code: 1,
            text: expect.stringMatching(/exactly one certificate, found 2/),
        });
        expect(check(dir).code).toBe(0);
    });

    withCerts('a TEST root passes only with the test flag (test builds), never in the normal check', () => {
        const dir = tree();
        expect(setRoot(dir, certs.testRoot, '--allow-test-certificate').code).toBe(0);
        expect(check(dir, '--allow-test-certificate').code).toBe(0);
        expect(check(dir)).toMatchObject({
            code: 1,
            text: expect.stringMatching(/ota-root-certificate.pem is a TEST certificate/),
        });
    });

    withCerts.each([
        [
            'the chain flag gone on iOS',
            PLIST,
            (t) => t.replace(new RegExp(`<key>${CHAIN_KEY}</key>\\s*<true/>`), ''),
            new RegExp(`iOS ${CHAIN_KEY} must be true`),
        ],
        [
            'the chain flag false on iOS',
            PLIST,
            (t) => t.replace(new RegExp(`(<key>${CHAIN_KEY}</key>\\s*)<true/>`), '$1<false/>'),
            new RegExp(`iOS ${CHAIN_KEY} must be true`),
        ],
        [
            'the chain flag false on Android',
            MANIFEST,
            (t) => t.replace(new RegExp(`(${CHAIN_NAME.replace(/\./g, '\\.')}"\\s*android:value=")true`), '$1false'),
            /Android CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN must be true/,
        ],
        [
            'the old keyid on iOS',
            PLIST,
            (t) => t.replace('<string>root</string>', '<string>main</string>'),
            /iOS EXUpdatesCodeSigningMetadata must be \{"keyid":"root"/,
        ],
        [
            'the old keyid on Android',
            MANIFEST,
            (t) => t.replace('&quot;root&quot;', '&quot;main&quot;'),
            /Android CODE_SIGNING_METADATA must be \{"keyid":"root"/,
        ],
        [
            'unsigned manifests allowed',
            PLIST,
            (t) =>
                t.replace(
                    '</dict>\n</plist>',
                    '<key>EXUpdatesCodeSigningAllowUnsignedManifests</key>\n<true/>\n</dict>\n</plist>',
                ),
            /AllowUnsignedManifests must not be enabled/,
        ],
        [
            'another root in the Android build than in the file',
            STRINGS,
            (t) =>
                t.replace(/(expo_updates_code_signing_certificate"[^>]*>-----BEGIN CERTIFICATE-----\\n.{10})./, '$1x'),
            /Android CODE_SIGNING_CERTIFICATE differs from certs\/ota-root-certificate.pem/,
        ],
    ])('refused: %s', (name, file, change, message) => {
        const dir = chainTree();
        edit(dir, file, change);
        const result = check(dir);
        expect(result.text).toMatch(message);
        expect(result.code).toBe(1);
    });

    withCerts.each([
        ['a root file that is a code signing certificate', 'notCA', /basicConstraints must say CA:TRUE/],
        ['a root file without pathlen 0', 'noPathLen', /basicConstraints must say pathlen:0/],
        ['a root file that could sign updates itself', 'signingRoot', /keyUsage must not have digitalSignature/],
    ])('refused: %s put there by hand', (name, key, message) => {
        const dir = chainTree();
        fs.writeFileSync(path.join(dir, ROOT), certs[key]);
        const result = check(dir);
        expect(result.text).toMatch(message);
        expect(result.code).toBe(1);
    });
});
