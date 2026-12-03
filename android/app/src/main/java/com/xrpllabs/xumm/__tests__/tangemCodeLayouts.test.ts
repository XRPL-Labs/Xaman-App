/**
 * The screens of the Tangem SDK where the user types the access code or the passcode of a card must not be open
 * to autofill (a password manager must not be given a card code, to fill it or to save it).
 *
 * Android: the app has its own copy of the two code-entry layouts of the SDK, with one more attribute on the root
 * (`android:importantForAutofill="noExcludeDescendants"`). A layout of the app takes the place of a layout with
 * the same name in a library.
 *
 * The check itself is in `scripts/check-tangem-sdk.js`, which also runs in the Gradle build, in `pod install` and
 * in the Tangem workflow (`scripts/tests/tangem-recovery.test.cjs` has its failure cases). This test runs the
 * same check with the unit tests.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '../../../../../../../../..');
const { verifyTangemSdk, readZip, codeLayoutProblems } = jest.requireActual(join(ROOT, 'scripts/check-tangem-sdk.js'));

const ARCHIVE = 'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/android/3.7.2/android-3.7.2.aar';
const APP_LAYOUTS = 'android/app/src/main/res/layout';
const CODE_LAYOUTS = ['pin_code_request_layout.xml', 'pin_code_change_layout.xml'];

describe('Tangem code-entry screens: no autofill', () => {
    it('passes the check of the vendored SDK, with the layouts of the app and the iOS code field', () => {
        expect(verifyTangemSdk(ROOT).files).toBeGreaterThan(250);
    });

    it.each(CODE_LAYOUTS)('%s of the app is the layout of the SDK archive plus the autofill attribute', (name) => {
        const archive = readZip(readFileSync(join(ROOT, ARCHIVE)));
        const ofSdk = archive[`res/layout/${name}`].toString('utf8');
        const ofApp = readFileSync(join(ROOT, APP_LAYOUTS, name), 'utf8');
        expect(codeLayoutProblems(name, ofSdk, ofApp)).toEqual([]);
        expect(ofSdk).not.toContain('importantForAutofill');

        // the check sees a copy that lost the attribute, an id or a view
        expect(codeLayoutProblems(name, ofSdk, ofSdk).join(' ')).toMatch(
            /the root must have android:importantForAutofill/,
        );
        const id = /android:id="@\+id\/(et[A-Za-z]+)"/.exec(ofApp)![1];
        expect(codeLayoutProblems(name, ofSdk, ofApp.replace(`@+id/${id}"`, '@+id/other"')).join(' ')).toContain(
            `ids not in the copy: ${id}`,
        );
        expect(codeLayoutProblems(name, ofSdk, ofApp.replace('<View', '<Space')).join(' ')).toMatch(
            /differs from the layout of the SDK archive/,
        );
    });
});
