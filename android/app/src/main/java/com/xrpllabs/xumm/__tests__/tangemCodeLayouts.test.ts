/**
 * The screens of the Tangem SDK where the user types the access code or the passcode of a card must not be open
 * to autofill (a password manager must not be given a card code, to fill it or to save it).
 *
 * Android: the app has its own copy of the two code-entry layouts of the SDK, with one more attribute on the root
 * (`android:importantForAutofill="noExcludeDescendants"`). A layout of the app takes the place of a layout with
 * the same name in a library. This test reads the layouts from the vendored SDK archive and fails when
 *   - a copy differs from the layout of the archive in anything but that attribute and its comment,
 *   - a copy has lost the attribute,
 *   - the archive has a text field in a layout that has no copy here (a new SDK version).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { inflateRawSync } from 'zlib';

const ROOT = join(__dirname, '../../../../../../../../..');
const ARCHIVE = join(
    ROOT,
    'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/android/3.7.2/android-3.7.2.aar',
);
const APP_LAYOUTS = join(ROOT, 'android/app/src/main/res/layout');
const CODE_LAYOUTS = ['pin_code_request_layout.xml', 'pin_code_change_layout.xml'];
const GUARD = '    android:importantForAutofill="noExcludeDescendants"\n';

// The files of a zip archive (an .aar is one): name -> content. Node has no reader for it.
const readArchive = (path: string): Record<string, Buffer> => {
    const data = readFileSync(path);
    // the "end of central directory" record is at the end, before an optional comment
    let end = data.length - 22;
    while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) {
        end -= 1;
    }
    if (end < 0) {
        throw new Error('not a zip archive');
    }
    const count = data.readUInt16LE(end + 10);
    let entry = data.readUInt32LE(end + 16);
    const files: Record<string, Buffer> = {};
    for (let i = 0; i < count; i++) {
        if (data.readUInt32LE(entry) !== 0x02014b50) {
            throw new Error('bad zip directory');
        }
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
        if (method === 0) {
            files[name] = Buffer.from(packed);
        } else if (method === 8) {
            files[name] = inflateRawSync(packed);
        }
        entry += 46 + nameLength + extraLength + commentLength;
    }
    return files;
};

describe('Tangem code-entry screens on Android: no autofill', () => {
    const archive = readArchive(ARCHIVE);
    const layoutsOfSdk = Object.keys(archive).filter((name) => /^res\/layout[^/]*\/.+\.xml$/.test(name));

    it('reads the layouts of the vendored SDK archive', () => {
        expect(layoutsOfSdk.length).toBeGreaterThan(5);
        CODE_LAYOUTS.forEach((name) => expect(layoutsOfSdk).toContain(`res/layout/${name}`));
    });

    it.each(CODE_LAYOUTS)('%s of the app is the layout of the SDK plus the autofill attribute', (name) => {
        const ofSdk = archive[`res/layout/${name}`].toString('utf8');
        const ofApp = readFileSync(join(APP_LAYOUTS, name), 'utf8');

        // the attribute, once, on the root element (before the first child element)
        expect(ofApp.split(GUARD).length - 1).toBe(1);
        const root = ofApp.slice(ofApp.indexOf('-->') + 3, ofApp.indexOf('>', ofApp.indexOf('-->') + 3));
        expect(root).toContain(GUARD);
        expect(ofSdk).not.toContain('importantForAutofill');

        // without the comment and the attribute: the layout of the SDK, to the byte
        const withoutGuard = ofApp.replace(/<!--[\s\S]*?-->\n/, '').replace(GUARD, '');
        expect(withoutGuard).toBe(ofSdk);
    });

    it('has a copy for every layout of the SDK with a text field', () => {
        const withTextField = layoutsOfSdk
            .filter((name) => /EditText|TextInputLayout|AutoCompleteTextView/.test(archive[name].toString('utf8')))
            .sort();
        expect(withTextField).toEqual(CODE_LAYOUTS.map((name) => `res/layout/${name}`).sort());
    });

    it('has no other variant of these layouts in the SDK (another folder would not be replaced)', () => {
        const variants = layoutsOfSdk.filter(
            (name) => CODE_LAYOUTS.some((layout) => name.endsWith(`/${layout}`)) && !name.startsWith('res/layout/'),
        );
        expect(variants).toEqual([]);
    });
});
