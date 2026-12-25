/**
 * The e2e suite is one story. A selection of features that leaves out a feature that a later one builds on
 * fails in a way that looks like an app fault (issue 660: feature 05 without 04, "This token already
 * exists"). The run must stop before it starts, and a failure must say which alert was on the screen.
 */
// (the jest set-up of the app replaces fs)
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

const {
    NEEDS,
    TEST_PAGE_FEATURES,
    featureNumber,
    selectedFeatures,
    featureOrderProblems,
    featureOrderError,
} = require('../../../e2e/support/featureOrder');
const {
    androidAlertIn,
    noteAndroidDump,
    alertSeenNote,
    iosAlertNote,
    resetAlertSeen,
} = require('../../../e2e/helpers/alertSeen');

const E2E = path.join(__dirname, '../../../e2e');
const TOKEN_EXISTS = 'This token already exists. You cannot add the same token again.';

const f = (...numbers) =>
    numbers.map((number) => {
        const name = fs.readdirSync(E2E).find((file) => file.startsWith(`${number}_`));
        return `e2e/${name}`;
    });

describe('the order of the selected features', () => {
    it('every feature file of the suite has a rule (01 needs nothing)', () => {
        const numbers = fs
            .readdirSync(E2E)
            .filter((file) => file.endsWith('.feature'))
            .map(featureNumber);
        expect(numbers.length).toBeGreaterThan(15);
        numbers.filter((number) => number !== '01').forEach((number) => expect(NEEDS[number]).toBeDefined());
        // a rule never names a feature after its own
        Object.keys(NEEDS).forEach((number) => NEEDS[number].forEach((needed) => expect(needed < number).toBe(true)));
    });

    it('no two feature files have the same number', () => {
        const numbers = fs
            .readdirSync(E2E)
            .filter((file) => file.endsWith('.feature'))
            .map(featureNumber);
        expect(new Set(numbers).size).toBe(numbers.length);
    });

    // issue 745: the test pages are built at the same time, each in its own pull request. A page must not
    // need a change of featureOrder.js (all pages would change the same lines and take the same number).
    // The first six pages have 25 to 30; 31 was taken when the next four came, so they have 32 to 35.
    it('the test pages of the developer panel have their number, file name and rule already', () => {
        const pages = fs
            .readFileSync(
                path.join(E2E, '../src/screens/Settings/Advanced/DeveloperSettings/FeatureTests/pages.ts'),
                'utf8',
            )
            .match(/page\('[a-z-]+'/g)
            .map((text) => text.slice(6, -1));
        expect(pages).toHaveLength(10);
        const numbers = ['25', '26', '27', '28', '29', '30', '32', '33', '34', '35'];
        expect(Object.keys(TEST_PAGE_FEATURES)).toEqual(numbers);
        expect(Object.values(TEST_PAGE_FEATURES)).toEqual(
            pages.map((id, index) => `${numbers[index]}_feature_test_${id.replace(/-/g, '_')}.feature`),
        );
        // 31 is not a page: it is the feature of the node details
        expect(TEST_PAGE_FEATURES['31']).toBeUndefined();
        Object.keys(TEST_PAGE_FEATURES).forEach((number) => {
            expect(featureNumber(`e2e/${TEST_PAGE_FEATURES[number]}`)).toBe(number);
            // only developer mode (01): no other page, and not the feature of the panel
            expect(NEEDS[number]).toEqual(['01']);
            // a file with one of these numbers is the file of that page
            fs.readdirSync(E2E)
                .filter((file) => file.endsWith('.feature') && featureNumber(file) === number)
                .forEach((file) => expect(file).toBe(TEST_PAGE_FEATURES[number]));
        });
        // the rule is there while the file is not: a selection with such a file is checked as every other
        expect(featureOrderProblems(['e2e/25_feature_test_bluetooth.feature'], {})).toEqual([
            '25_feature_test_bluetooth.feature needs feature 01 before it in the same run',
        ]);
        expect(featureOrderProblems([...f('01'), 'e2e/30_feature_test_post_quantum.feature'], {})).toEqual([]);
        expect(featureOrderProblems(['e2e/35_feature_test_screen_facts.feature'], {})).toEqual([
            '35_feature_test_screen_facts.feature needs feature 01 before it in the same run',
        ]);
        expect(featureOrderProblems([...f('01'), 'e2e/32_feature_test_biometrics.feature'], {})).toEqual([]);
    });

    it('reads the number of a feature from its path, with or without a line', () => {
        expect(featureNumber('e2e/05_auth.feature')).toBe('05');
        expect(featureNumber('./e2e/05_auth.feature:46')).toBe('05');
        expect(featureNumber('/abs/clone/e2e/13_multi_sign.feature:12:40')).toBe('13');
        expect(featureNumber('./e2e')).toBeUndefined();
        expect(featureNumber('--require')).toBeUndefined();
    });

    it('the whole suite (a folder, or no path) is not a selection', () => {
        expect(selectedFeatures(['node', 'cucumber-js', './e2e', '--require', './e2e/support'])).toBeUndefined();
        expect(selectedFeatures(['node', 'cucumber-js', '--require', './e2e/support'])).toBeUndefined();
        expect(featureOrderProblems(['./e2e'], {})).toEqual([]);
    });

    it('the runs of issue 660: feature 05 without 04 is refused, with the name of the missing feature', () => {
        expect(featureOrderProblems(f('01', '02', '05', '12', '14'), {})).toEqual([
            '05_auth.feature needs feature 04 before it in the same run',
        ]);
        expect(featureOrderProblems(f('01', '02', '03', '05'), {})).toEqual([
            '05_auth.feature needs feature 04 before it in the same run',
        ]);
        const argv = ['node', 'cucumber-js', ...f('01', '02', '05'), '--require', './e2e/support'];
        const error = featureOrderError(argv, {});
        expect(error).toContain('nothing was run');
        expect(error).toContain('05_auth.feature needs feature 04');
        expect(error).toContain('E2E_FEATURE_ORDER_CHECK=no');
    });

    it.each([
        [['01', '02', '03', '04', '05']],
        [['01', '02', '04', '05']],
        [['01', '02']],
        [['01', '02', '13']],
        [['01', '02', '12', '14']],
        [['01', '20']],
        [['01', '24']],
        [['01', '02', '21']],
        [['01', '02', '22']],
        [['01', '02', '23']],
        [['01', '02', '31']],
        [['01']],
        [['01', '02', '03', '04', '05', '06', '07']],
        [['01', '02', '03', '04', '05', '06', '07', '13', '15', '16', '19']],
    ])('the selection %p can pass', (numbers) => {
        expect(featureOrderProblems(f(...numbers), {})).toEqual([]);
        expect(featureOrderError(f(...numbers), {})).toBeUndefined();
    });

    it.each([
        [['02'], '02_generate_account.feature needs feature 01'],
        [['02', '01'], '02_generate_account.feature needs feature 01'],
        [['01', '13'], '13_multi_sign.feature needs feature 02'],
        [['01', '21'], '21_token_line_side.feature needs feature 02'],
        [['01', '22'], '22_frozen_token_send.feature needs feature 02'],
        [['01', '23'], '23_unfreeze_trust_line.feature needs feature 02'],
        [['01', '31'], '31_node_details.feature needs feature 02'],
        [['24'], '24_developer_panel.feature needs feature 01'],
        [['01', '02', '05', '04'], '05_auth.feature needs feature 04'],
        [['05'], '05_auth.feature needs feature 01 and 02 and 04'],
        // the template is signed with the passcode: the account after 01 and 02 alone has a password
        [['01', '02', '07', '13'], '07_transaction_template.feature needs feature 03 and 04 and 05 and 06'],
        [['01', '02', '03', '07'], '07_transaction_template.feature needs feature 04 and 05 and 06'],
    ])('the selection %p is refused', (numbers, text) => {
        expect(featureOrderProblems(f(...numbers), {}).join('\n')).toContain(text);
    });

    it('one scenario by its line needs the same features', () => {
        expect(featureOrderProblems(['e2e/05_auth.feature:46'], {})).toHaveLength(1);
    });

    it('a run on the app of an earlier run (DETOX_REUSE=yes), or with the check turned off, is not refused', () => {
        expect(featureOrderProblems(f('05'), { DETOX_REUSE: 'yes' })).toEqual([]);
        expect(featureOrderProblems(f('05'), { E2E_FEATURE_ORDER_CHECK: 'no' })).toEqual([]);
        expect(featureOrderProblems(f('05'), { DETOX_REUSE: 'no' })).toHaveLength(1);
    });

    it('the tests refuse such a run at their start, and the runner before it makes anything', () => {
        const init = fs.readFileSync(path.join(E2E, 'support/init.js'), 'utf8');
        expect(init).toMatch(/featureOrderError\(process\.argv\)/);
        const runner = fs.readFileSync(path.join(__dirname, '../run-throwaway.sh'), 'utf8');
        expect(runner.indexOf('featureOrder.js')).toBeGreaterThan(-1);
        // before the clone, the device and the build
        expect(runner.indexOf('featureOrder.js')).toBeLessThan(runner.indexOf('cloning '));
    });
});

describe('the alert that was on the screen before a failure', () => {
    const node = (id, text) =>
        `<node index="0" text="${text}" resource-id="${id}" class="android.widget.TextView" ` +
        'package="com.xrpllabs.xumm" bounds="[1,1][2,2]" />';
    const ALERT =
        '<?xml version="1.0"?><hierarchy rotation="0">' +
        `${node('android:id/alertTitle', 'Error')}` +
        `${node('android:id/message', TOKEN_EXISTS)}` +
        `${node('android:id/button1', 'OK')}</hierarchy>`;
    const NO_ALERT = `<?xml version="1.0"?><hierarchy rotation="0">${node('add-and-sign-button', '')}</hierarchy>`;

    beforeEach(() => resetAlertSeen());

    it('reads the title and the text of a native Android alert from a UI dump', () => {
        expect(androidAlertIn(ALERT)).toEqual({ title: 'Error', message: TOKEN_EXISTS });
        expect(androidAlertIn(NO_ALERT)).toBeUndefined();
        expect(androidAlertIn('')).toBeUndefined();
        expect(androidAlertIn(undefined)).toBeUndefined();
    });

    it('reads a text with escaped characters and line breaks', () => {
        const xml = `<hierarchy>${node('android:id/message', 'A &amp; B &quot;x&quot;&#10;second line')}</hierarchy>`;
        expect(androidAlertIn(xml)).toEqual({ title: '', message: 'A & B "x" second line' });
    });

    it('error.txt gets the last alert, with how long ago it was on the screen', () => {
        expect(alertSeenNote(1000)).toEqual([]);
        noteAndroidDump(ALERT, 100000);
        // later dumps without the alert (it was closed) do not remove the note
        noteAndroidDump(NO_ALERT, 130000);
        expect(alertSeenNote(190000)).toEqual([
            `alert on the screen 90 s before this failure: Error: ${TOKEN_EXISTS}`,
        ]);
    });

    it('an alert of more than 3 minutes ago is not named', () => {
        noteAndroidDump(ALERT, 100000);
        expect(alertSeenNote(100000 + 181000)).toEqual([]);
    });

    it('a dump that can not be read is no reason for a step to fail', () => {
        expect(() => noteAndroidDump({ not: 'a string' }, 1)).not.toThrow();
        expect(alertSeenNote(2)).toEqual([]);
    });

    it('iOS: the labels of the alert on the screen become one line', async () => {
        const labels = ['Error', TOKEN_EXISTS];
        const detox = {
            by: { type: (name) => ({ name, withAncestor: (ancestor) => ({ name, ancestor }) }) },
            element: () => ({
                atIndex: (index) => ({
                    getAttributes: async () => {
                        if (index >= labels.length) throw new Error('no element');
                        return { text: labels[index] };
                    },
                }),
            }),
        };
        expect(await iosAlertNote(detox)).toEqual([`alert on the screen at this failure: Error: ${TOKEN_EXISTS}`]);
    });

    it('iOS: no alert, or a query that fails, gives no line', async () => {
        const detox = {
            by: { type: () => ({ withAncestor: () => ({}) }) },
            element: () => ({
                atIndex: () => ({
                    getAttributes: async () => {
                        throw new Error('no element');
                    },
                }),
            }),
        };
        expect(await iosAlertNote(detox)).toEqual([]);
    });

    it('the failure evidence writes the note into error.txt, and every Android dump is looked at', () => {
        const evidence = fs.readFileSync(path.join(E2E, 'helpers/failureEvidence.js'), 'utf8');
        expect(evidence).toMatch(/alertSeenNote\(\)/);
        expect(evidence).toMatch(/\.\.\.alertNote,/);
        const taps = fs.readFileSync(path.join(E2E, 'helpers/tapById.js'), 'utf8');
        expect(taps).toMatch(/rememberDump\(xml\);\s+noteAndroidDump\(xml\);/);
    });
});
