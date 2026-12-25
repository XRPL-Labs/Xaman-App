#!/usr/bin/env node

// This check deliberately uses only Node built-ins: it also runs before npm ci.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const MANIFEST = 'vendor/tangem/manifest.json';
const ANDROID_REPO = 'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android';
// The one text field component of the iOS SDK (the access code and passcode screens use it).
const IOS_CODE_FIELD = 'vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/UI/Views/Common/FloatingTextField.swift';
const REQUIRED_FILES = [
    `${ANDROID_REPO}/android/3.7.2/android-3.7.2.aar`,
    `${ANDROID_REPO}/core/3.7.2/core-3.7.2.jar`,
    'vendor/tangem/ios/TangemSdk/TangemSdk.podspec.json',
    // a snapshot without this file must not pass: the check of its autofill guard would have nothing to read
    IOS_CODE_FIELD,
];

// No autofill on the screens where the user types the access code or the passcode of a card.
//   iOS: the one text field component of the SDK has the text content type oneTimeCode (a change in the vendored
//        source; the manifest holds its hash, but a new snapshot with a new manifest would drop the line unseen).
//   Android: the app has its own copy of the two code-entry layouts of the SDK, with importantForAutofill off on
//        the root. A layout of the app takes the place of the layout with the same name in the archive, so a copy
//        that loses an id or a view makes the SDK fail at the moment the user must type the code.
const ANDROID_ARCHIVE = `${ANDROID_REPO}/android/3.7.2/android-3.7.2.aar`;
const APP_LAYOUTS = 'android/app/src/main/res/layout';
const CODE_LAYOUTS = ['pin_code_request_layout.xml', 'pin_code_change_layout.xml'];
const AUTOFILL_ATTRIBUTE = '    android:importantForAutofill="noExcludeDescendants"\n';
// The modifier must be on the field itself: the first modifier after `textField` in the view. A line in a comment,
// or the modifier on another view of the file, does not count.
const IOS_CODE_FIELD_GUARD = /\n[ \t]*textField[ \t]*\n[ \t]*\.textContentType\(\.oneTimeCode\)[ \t]*\n/;
const withoutSwiftComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*\n/gm, '');
// The text fields of the iOS SDK: the SwiftUI and UIKit kinds. FloatingTextField (the guarded component) shows a
// FocusableTextField on iOS 15 and later; no other file of the SDK may make a text field.
const IOS_SDK_SOURCES = 'vendor/tangem/ios/TangemSdk';
const IOS_TEXT_FIELD_FILES = ['FloatingTextField.swift', 'FocusableTextField.swift'];
const IOS_SWIFTUI_FIELD = /(^|[^A-Za-z0-9_])(SecureField|TextField|TextEditor)\s*\(/;
const IOS_UIKIT_FIELD = /(^|[^A-Za-z0-9_])(UITextField|UITextView|UISearchBar)\b/;
const IOS_TEXT_FIELD = { test: (source) => IOS_SWIFTUI_FIELD.test(source) || IOS_UIKIT_FIELD.test(source) };

function swiftFiles(root, relative) {
    const found = [];
    let entries;
    try {
        entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch (error) {
        return found;
    }
    for (const entry of entries) {
        const child = `${relative}/${entry.name}`;
        if (entry.isDirectory()) found.push(...swiftFiles(root, child));
        else if (entry.isFile() && entry.name.endsWith('.swift')) found.push(child);
    }
    return found;
}

// The files of a zip archive (an .aar is one): name -> content. Node has no reader for it.
function readZip(data) {
    // the "end of central directory" record is at the end, before an optional comment
    let end = data.length - 22;
    while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end -= 1;
    if (end < 0) throw new Error('not a zip archive');
    const count = data.readUInt16LE(end + 10);
    let entry = data.readUInt32LE(end + 16);
    const files = {};
    for (let i = 0; i < count; i++) {
        if (data.readUInt32LE(entry) !== 0x02014b50) throw new Error('bad zip directory');
        const method = data.readUInt16LE(entry + 10);
        const packedSize = data.readUInt32LE(entry + 20);
        const nameLength = data.readUInt16LE(entry + 28);
        const extraLength = data.readUInt16LE(entry + 30);
        const commentLength = data.readUInt16LE(entry + 32);
        const local = data.readUInt32LE(entry + 42);
        const name = data.toString('utf8', entry + 46, entry + 46 + nameLength);
        // the local header has its own name and extra lengths
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const packed = data.subarray(start, start + packedSize);
        if (method === 0) files[name] = Buffer.from(packed);
        else if (method === 8) files[name] = zlib.inflateRawSync(packed);
        entry += 46 + nameLength + extraLength + commentLength;
    }
    return files;
}

const idsOf = (xml) => [...xml.matchAll(/android:id="@\+id\/([A-Za-z0-9_]+)"/g)].map((match) => match[1]);
const viewsOf = (xml) => [...xml.matchAll(/<([A-Za-z][A-Za-z0-9_.]*)/g)].map((match) => match[1]);

// What is wrong with the app's copy of one code-entry layout, against the layout of the SDK archive.
function codeLayoutProblems(name, ofSdk, ofApp) {
    const problems = [];
    const file = `${APP_LAYOUTS}/${name}`;
    const withoutComment = ofApp.replace(/<!--[\s\S]*?-->\n?/g, '');
    const afterDeclaration = withoutComment.indexOf('?>') + 2;
    const root = withoutComment.slice(afterDeclaration, withoutComment.indexOf('>', afterDeclaration));
    if (withoutComment.split(AUTOFILL_ATTRIBUTE).length - 1 !== 1 || !root.includes(AUTOFILL_ATTRIBUTE)) {
        problems.push(`${file}: the root must have android:importantForAutofill="noExcludeDescendants", once`);
    }
    if (withoutComment.replace(AUTOFILL_ATTRIBUTE, '') !== ofSdk) {
        const missing = idsOf(ofSdk).filter((id) => !idsOf(withoutComment).includes(id));
        const views = viewsOf(ofSdk).join(' ') === viewsOf(withoutComment).join(' ');
        const detail = [
            missing.length ? `ids not in the copy: ${missing.join(', ')}` : null,
            views ? null : 'the views differ',
        ].filter(Boolean).join('; ');
        problems.push(`${file}: differs from the layout of the SDK archive${detail ? ` (${detail})` : ''}`);
    }
    return problems;
}

function autofillGuardProblems(root) {
    const problems = [];
    const readText = (relative) => {
        try {
            return fs.readFileSync(path.join(root, relative), 'utf8');
        } catch (error) {
            return null;
        }
    };

    const field = readText(IOS_CODE_FIELD);
    if (field === null) {
        problems.push(`${IOS_CODE_FIELD}: missing (the code field of the SDK; its autofill guard cannot be checked)`);
    } else if (!IOS_CODE_FIELD_GUARD.test(withoutSwiftComments(field))) {
        problems.push(`${IOS_CODE_FIELD}: the code field has no .textContentType(.oneTimeCode) (no autofill for a card code)`);
    }

    // Every text field of the iOS SDK must be in the two files of that one component: a field in another file
    // would have no content type (as the Android rule for other layouts with a text field).
    for (const file of swiftFiles(root, IOS_SDK_SOURCES)) {
        if (!IOS_TEXT_FIELD_FILES.includes(path.basename(file))) {
            const source = withoutSwiftComments(readText(file) || '');
            if (IOS_TEXT_FIELD.test(source)) {
                problems.push(`${file}: a text field outside ${IOS_TEXT_FIELD_FILES.join(' / ')}; it has no autofill guard`);
            }
        }
    }

    let archive;
    try {
        archive = readZip(fs.readFileSync(path.join(root, ANDROID_ARCHIVE)));
    } catch (error) {
        // not silent: without the archive the layouts of the app cannot be compared with it
        problems.push(`${ANDROID_ARCHIVE}: cannot be read as an archive (${error.message}); the code-entry layouts are not checked`);
        return problems;
    }
    const layouts = Object.keys(archive).filter((name) => /^res\/layout[^/]*\/.+\.xml$/.test(name));
    for (const name of CODE_LAYOUTS) {
        const ofSdk = archive[`res/layout/${name}`];
        const ofApp = readText(`${APP_LAYOUTS}/${name}`);
        if (!ofSdk) {
            problems.push(`${ANDROID_ARCHIVE}: no res/layout/${name}; review the code-entry layouts of the app`);
        } else if (ofApp === null) {
            problems.push(`${APP_LAYOUTS}/${name}: missing (the copy of the SDK layout that is closed to autofill)`);
        } else {
            problems.push(...codeLayoutProblems(name, ofSdk.toString('utf8'), ofApp));
        }
    }
    // a layout of the SDK with a text field and no copy in the app would be open to autofill; so would a variant of
    // a code-entry layout in another folder (res/layout-land, ...), which the copy in res/layout does not replace
    for (const name of layouts) {
        const known = CODE_LAYOUTS.some((layout) => name === `res/layout/${layout}`);
        if (!known && CODE_LAYOUTS.some((layout) => name.endsWith(`/${layout}`))) {
            problems.push(`${ANDROID_ARCHIVE}: ${name} is a variant of a code-entry layout that the app's copy does not replace`);
            continue;
        }
        if (!known && /EditText|TextInputLayout|AutoCompleteTextView/.test(archive[name].toString('utf8'))) {
            problems.push(`${ANDROID_ARCHIVE}: ${name} has a text field and the app has no copy that is closed to autofill`);
        }
    }
    return problems;
}

function verifyTangemSdk(root = DEFAULT_ROOT, { requireInstalled = false } = {}) {
    const problems = [];
    const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
    const manifest = JSON.parse(read(MANIFEST));
    if (manifest.schema !== 1 || !Array.isArray(manifest.files) || manifest.files.length < 2) {
        throw new Error('Invalid Tangem recovery manifest');
    }

    // The archives and the pod spec have to be in the list: a shortened manifest must not pass.
    const listed = new Set(manifest.files.map((entry) => entry && entry.path));
    for (const required of REQUIRED_FILES) {
        if (!listed.has(required)) {
            throw new Error(`Invalid Tangem recovery manifest: ${required} is not listed`);
        }
    }

    // Everything under vendor/tangem has to be a listed regular file. An extra Swift file would be compiled into
    // the app (the pod takes every .swift file of its tree), and a symlinked folder would read files from elsewhere.
    for (const component of ['vendor', 'vendor/tangem']) {
        if (!fs.lstatSync(path.join(root, component)).isDirectory()) {
            throw new Error(`Tangem SDK recovery check failed: ${component} is not a real directory`);
        }
    }
    const walk = (relative) => {
        for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
            const child = `${relative}/${entry.name}`;
            if (entry.isDirectory()) {
                walk(child);
            } else if (!entry.isFile()) {
                problems.push(`${child}: not a regular file or directory`);
            } else if (child !== MANIFEST && !listed.has(child)) {
                problems.push(`${child}: not in the manifest`);
            }
        }
    };
    walk('vendor/tangem');

    const seen = new Set();
    for (const entry of manifest.files) {
        const relative = entry.path;
        if (typeof relative !== 'string' || !relative.startsWith('vendor/tangem/') ||
            relative.split('/').includes('..') || path.isAbsolute(relative) || seen.has(relative)) {
            throw new Error(`Invalid Tangem recovery path: ${relative}`);
        }
        seen.add(relative);
        try {
            const file = path.join(root, relative);
            if (!fs.lstatSync(file).isFile()) throw new Error('not a regular file');
            const contents = fs.readFileSync(file);
            const sha256 = crypto.createHash('sha256').update(contents).digest('hex');
            if (contents.length !== entry.bytes || sha256 !== entry.sha256) {
                problems.push(`${relative}: checksum differs`);
            }
        } catch (error) {
            problems.push(`${relative}: missing or unreadable`);
        }
    }

    problems.push(...autofillGuardProblems(root));

    const packageJson = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    const wrapperVersion = manifest.wrapper.version;
    if (packageJson.dependencies['tangem-sdk-react-native'] !== wrapperVersion ||
        lock.packages['node_modules/tangem-sdk-react-native'].version !== wrapperVersion) {
        problems.push('Tangem React Native wrapper version changed; review the recovery snapshot');
    }

    const installed = path.join(root, 'node_modules/tangem-sdk-react-native');
    if (requireInstalled || fs.existsSync(installed)) {
        try {
            const wrapper = JSON.parse(read('node_modules/tangem-sdk-react-native/package.json'));
            const properties = read('node_modules/tangem-sdk-react-native/android/gradle.properties');
            const podspec = read('node_modules/tangem-sdk-react-native/RNTangemSdk.podspec');
            const androidVersion = properties.match(/^RNTangemSdk_tangemSdkVersion=(.+)$/m)?.[1].trim();
            const iosVersion = podspec.match(/dependency\s+['"]TangemSdk['"]\s*,\s*['"]([^'"]+)['"]/)?.[1];
            if (wrapper.version !== wrapperVersion || androidVersion !== manifest.android.version ||
                iosVersion !== manifest.ios.version) {
                problems.push('Installed Tangem native versions differ from the recovery snapshot');
            }
        } catch (error) {
            problems.push('Installed Tangem wrapper is missing or unreadable; run npm ci');
        }
    }

    if (problems.length) {
        throw new Error(`Tangem SDK recovery check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}\nRestore vendor/tangem from Git. Do not replace it with a newer SDK or delete it during cleanup.`);
    }
    return { files: manifest.files.length, android: manifest.android.version, ios: manifest.ios.version };
}

if (require.main === module) {
    try {
        const result = verifyTangemSdk(DEFAULT_ROOT, {
            requireInstalled: process.argv.includes('--require-installed'),
        });
        process.stdout.write(`Tangem recovery verified: ${result.files} files; Android ${result.android}; iOS ${result.ios}\n`);
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    }
}

module.exports = { verifyTangemSdk, readZip, codeLayoutProblems };
