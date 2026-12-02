/* eslint-disable no-console */

/*
   Over-the-air updates: put a root certificate into the build (certificate chain mode).

     node scripts/ota/set-root-certificate.js <root certificate .pem> [--root <checkout>] [--allow-test-certificate]

   After this the native build trusts the root only. Every signed update comes with its signing certificate,
   which the root issued, so a new signing certificate needs no new build. A build made before the switch
   keeps its own certificate: it is another runtime and is not changed by this.

   Writes, for both platforms (scripts/ota/check-config.js then checks the result):
     certs/ota-root-certificate.pem                       the root (public); certs/ota-certificate.pem is removed
     ios/Xaman/Expo.plist                                 certificate, keyid "root", chain flag
     android/app/src/main/res/values/strings.xml          certificate
     android/app/src/main/AndroidManifest.xml             keyid "root", chain flag

   Only the public certificate is read. A file with a private key is refused.
*/

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { describe, rootProblems } = require('./certificate');

const die = (message) => {
    console.error(`ERROR: ${message}`);
    process.exit(1);
};

const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? undefined : args[index + 1];
};
const ROOT = option('root') ? path.resolve(option('root')) : path.join(__dirname, '..', '..');
const ALLOW_TEST = args.includes('--allow-test-certificate');
const source = args.find((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--root');

if (!source) {
    die('usage: node scripts/ota/set-root-certificate.js <root certificate .pem> [--allow-test-certificate]');
}
if (!fs.existsSync(source)) {
    die(`not found: ${source}`);
}

const input = fs.readFileSync(source, 'utf8');
if (/PRIVATE KEY/.test(input)) {
    die(`${source} contains a private key: give the public root certificate only`);
}
const blocks = input.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [];
if (blocks.length !== 1) {
    die(`${source} must hold exactly one certificate, found ${blocks.length}`);
}
const body = blocks[0].replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
const pem = `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`;

const problems = rootProblems(pem, { allowTest: ALLOW_TEST });
if (problems.length) {
    die(`${source} can not be the root:\n${problems.map((problem) => `  - the certificate ${problem}`).join('\n')}`);
}

const file = (name) => path.join(ROOT, name);
const edit = (name, change) => {
    const before = fs.readFileSync(file(name), 'utf8');
    const after = change(before);
    if (after !== before) {
        fs.writeFileSync(file(name), after);
    }
};
const replaceOnce = (text, pattern, replacement, what) => {
    const matches = text.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`)) || [];
    if (matches.length !== 1) {
        die(`${what}: expected one match, found ${matches.length}`);
    }
    return text.replace(pattern, replacement);
};

const COMMENT = 'only updates signed under the OTA root certificate run (certs/ota-root-certificate.pem)';

/* certs ==================================================================== */
fs.writeFileSync(file('certs/ota-root-certificate.pem'), `${pem}\n`);
fs.rmSync(file('certs/ota-certificate.pem'), { force: true });

/* iOS ==================================================================== */
const CHAIN_KEY = 'EXUpdatesCodeSigningIncludeManifestResponseCertificateChain';
edit('ios/Xaman/Expo.plist', (plist) => {
    let out = replaceOnce(
        plist,
        /(<key>EXUpdatesCodeSigningCertificate<\/key>\s*<string>)[^<]*(<\/string>)/,
        `$1${pem}$2`,
        'Expo.plist EXUpdatesCodeSigningCertificate',
    );
    out = replaceOnce(
        out,
        /(<key>EXUpdatesCodeSigningMetadata<\/key>\s*<dict>\s*<key>keyid<\/key>\s*<string>)[^<]*(<\/string>)/,
        '$1root$2',
        'Expo.plist EXUpdatesCodeSigningMetadata keyid',
    );
    out = out.replace(/<!-- only updates signed [^>]*-->/, `<!-- ${COMMENT} -->`);
    if (new RegExp(`<key>${CHAIN_KEY}</key>`).test(out)) {
        out = replaceOnce(
            out,
            new RegExp(`(<key>${CHAIN_KEY}</key>\\s*)<(?:true|false)/>`),
            '$1<true/>',
            `Expo.plist ${CHAIN_KEY}`,
        );
    } else {
        out = replaceOnce(
            out,
            /(<key>EXUpdatesCodeSigningMetadata<\/key>\s*<dict>[\s\S]*?<\/dict>\n)/,
            '$1\t<!-- the signing certificate comes with every signed update and must chain to the root above -->\n' +
                `\t<key>${CHAIN_KEY}</key>\n\t<true/>\n`,
            'Expo.plist EXUpdatesCodeSigningMetadata',
        );
    }
    return out;
});

/* Android ==================================================================== */
edit('android/app/src/main/res/values/strings.xml', (strings) => {
    const out = replaceOnce(
        strings,
        /(<string name="expo_updates_code_signing_certificate"[^>]*>)[^<]*(<\/string>)/,
        `$1${pem.replace(/\n/g, '\\n')}$2`,
        'strings.xml expo_updates_code_signing_certificate',
    );
    return out.replace(
        /<!-- over-the-air updates: [^>]*-->/,
        '<!-- over-the-air updates: the OTA root certificate (certs/ota-root-certificate.pem) -->',
    );
});

const UPDATES = 'expo.modules.updates';
const CHAIN_NAME = `${UPDATES}.CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN`;
edit('android/app/src/main/AndroidManifest.xml', (manifest) => {
    let out = replaceOnce(
        manifest,
        new RegExp(
            `(android:name="${UPDATES.replace(/\./g, '\\.')}\\.CODE_SIGNING_METADATA"\\s*android:value=")[^"]*(")`,
        ),
        '$1{&quot;keyid&quot;:&quot;root&quot;,&quot;alg&quot;:&quot;rsa-v1_5-sha256&quot;}$2',
        'AndroidManifest.xml CODE_SIGNING_METADATA',
    );
    out = out.replace(/<!-- only updates signed [^>]*-->/, `<!-- ${COMMENT} -->`);
    if (out.includes(`android:name="${CHAIN_NAME}"`)) {
        out = replaceOnce(
            out,
            new RegExp(`(android:name="${CHAIN_NAME.replace(/\./g, '\\.')}"\\s*android:value=")[^"]*(")`),
            '$1true$2',
            `AndroidManifest.xml ${CHAIN_NAME}`,
        );
    } else {
        out = replaceOnce(
            out,
            new RegExp(
                `(([ \\t]*)<meta-data\\s*android:name="${UPDATES.replace(/\./g, '\\.')}\\.CODE_SIGNING_METADATA"[^>]*/>\\n)`,
            ),
            '$1$2<!-- the signing certificate comes with every signed update and must chain to the root above -->\n' +
                `$2<meta-data\n$2    android:name="${CHAIN_NAME}"\n$2    android:value="true" />\n`,
            'AndroidManifest.xml CODE_SIGNING_METADATA element',
        );
    }
    return out;
});

/* Check ==================================================================== */
const { fingerprint, subject, daysLeft } = describe(pem);
console.log(`[✓] root certificate ${subject}`);
console.log(`    SHA-256 ${fingerprint}`);
console.log(`    valid for ${daysLeft} more days`);
if (option('skip-check') === undefined && !args.includes('--skip-check')) {
    try {
        execFileSync(
            'node',
            [
                path.join(__dirname, 'check-config.js'),
                '--root',
                ROOT,
                ...(ALLOW_TEST ? ['--allow-test-certificate'] : []),
            ],
            { stdio: 'inherit' },
        );
    } catch (error) {
        process.exit(1);
    }
}
console.log('    Compare the SHA-256 with the one the root machine printed, then commit the changed files.');
