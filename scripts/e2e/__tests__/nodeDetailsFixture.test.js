/**
 * Issue 719, the audit points of the e2e scenario of the node details warning (feature 31):
 * - the skip step reads the files of the clone, not the environment value;
 * - the runner refuses the fixture for a run that is not 01 + 02 + 31 (with the fixture each request that
 *   has an InvoiceID gets the warning);
 * - the scenario proves "back on the review" and "nothing signed" after "Cancel".
 */
// The babel set-up of the app gives an empty module for `fs` (the app has no file system). The helper under
// test reads real files, as it does in the runner (plain node): give it the real one.
jest.mock('node-libs-browser/mock/empty', () => jest.requireActual('fs'));

const fs = jest.requireActual('fs');
const os = jest.requireActual('os');
const path = jest.requireActual('path');
const { execFileSync } = jest.requireActual('child_process');

const {
    FIXTURE,
    INSTALLED_AS,
    FIXTURE_FEATURES,
    fixtureInstalled,
    nodeDetailsFixtureError,
} = require('../../../e2e/support/nodeDetailsFixture');

const ROOT = path.join(__dirname, '../../..');
const E2E = path.join(ROOT, 'e2e');
const SUPPORT = path.join(E2E, 'support/nodeDetailsFixture.js');

const f = (...numbers) =>
    numbers.map((number) => {
        const file = fs.readdirSync(E2E).find((name) => name.startsWith(`${number}_`) && name.endsWith('.feature'));
        if (!file) throw new Error(`no feature ${number}`);
        return `e2e/${file}`;
    });

// a checkout with the two files: the fixture, and the file of the app (the fixture itself, or its own text)
const checkouts = [];
const checkout = (installed) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'node-details-fixture-'));
    checkouts.push(root);
    const write = (file, text) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
    };
    write(FIXTURE, 'export const fixture = true;\n');
    if (installed !== undefined) {
        write(INSTALLED_AS, installed ? 'export const fixture = true;\n' : 'export default {};\n');
    }
    return root;
};
afterAll(() => {
    checkouts.forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe('is the fixture in the build? The files of the checkout say it', () => {
    it('the source checkout does not have the fixture in the place of the file of the app', () => {
        expect(fs.existsSync(path.join(ROOT, FIXTURE))).toBe(true);
        expect(fs.existsSync(path.join(ROOT, INSTALLED_AS))).toBe(true);
        expect(fixtureInstalled(ROOT)).toBe(false);
    });

    it('a clone that the runner copied the fixture into has it', () => {
        expect(fixtureInstalled(checkout(true))).toBe(true);
    });

    it('a clone that was made without the fixture does not, whatever the environment value is', () => {
        const before = process.env.E2E_NODE_DETAILS_FIXTURE;
        process.env.E2E_NODE_DETAILS_FIXTURE = 'yes';
        try {
            expect(fixtureInstalled(checkout(false))).toBe(false);
        } finally {
            if (before === undefined) delete process.env.E2E_NODE_DETAILS_FIXTURE;
            else process.env.E2E_NODE_DETAILS_FIXTURE = before;
        }
    });

    it('a file that is not there, or a folder that is not there, is "no"', () => {
        expect(fixtureInstalled(checkout(undefined))).toBe(false);
        expect(fixtureInstalled(path.join(os.tmpdir(), 'node-details-fixture-not-there'))).toBe(false);
    });

    it('the skip step of the scenario reads the files of its clone, not the environment value', () => {
        const steps = fs.readFileSync(path.join(E2E, 'step_definitions/nodeDetails.js'), 'utf8');
        const start = steps.indexOf('Given(\'the node details fixture is installed\'');
        expect(start).toBeGreaterThan(-1);
        const step = steps.slice(start, steps.indexOf('Then(', start));
        expect(step).toContain('fixtureInstalled(path.resolve(__dirname, \'../..\'))');
        expect(step).toContain('\'skipped\'');
        expect(steps).not.toContain('process.env.E2E_NODE_DETAILS_FIXTURE');
    });
});

describe('a run with the fixture has the features 01, 02 and 31 only', () => {
    it('01 + 02 + 31 is the run of the fixture', () => {
        expect(FIXTURE_FEATURES).toEqual(['01', '02', '31']);
        expect(nodeDetailsFixtureError(f('01', '02', '31'), true)).toBeUndefined();
    });

    it('the story of a rerun (the first features of that run) is accepted too', () => {
        expect(nodeDetailsFixtureError(f('01', '02'), true)).toBeUndefined();
        expect(nodeDetailsFixtureError(f('01'), true)).toBeUndefined();
    });

    it('each other feature is refused, and the text names it', () => {
        const error = nodeDetailsFixtureError(f('01', '02', '15', '31'), true);
        expect(error).toContain('only for a run of the features 01, 02 and 31');
        expect(error).toContain(`Not for this run: ${f('15')[0].replace('e2e/', '')}.`);
        // a feature with a service fee request
        expect(nodeDetailsFixtureError(f('01', '02', '03', '31'), true)).toContain('Not for this run: 03_');
    });

    it('the whole suite (a folder, or no path) is refused', () => {
        expect(nodeDetailsFixtureError(['./e2e'], true)).toContain('no plain list of feature files');
        expect(nodeDetailsFixtureError([], true)).toContain('no plain list of feature files');
    });

    it('a run with no fixture is never refused', () => {
        expect(nodeDetailsFixtureError(['./e2e'], false)).toBeUndefined();
        expect(nodeDetailsFixtureError(f('01', '02', '15'), false)).toBeUndefined();
        expect(nodeDetailsFixtureError(f('01', '02', '31'), false)).toBeUndefined();
    });
});

describe('the runner refuses such a run before it makes anything', () => {
    const runner = fs.readFileSync(path.join(__dirname, '../run-throwaway.sh'), 'utf8');
    // the node program of the check, as the runner has it
    const program = () => {
        /* eslint-disable no-template-curly-in-string */
        const start = 'FIXTURE_ERROR="$(E2E_NODE_DETAILS_FIXTURE="${E2E_NODE_DETAILS_FIXTURE:-no}" node -e \'';
        const end = '\' "$ROOT/e2e/support/nodeDetailsFixture.js" "$CLONE" "${FEATURES[@]}"';
        /* eslint-enable no-template-curly-in-string */
        const from = runner.indexOf(start);
        const to = runner.indexOf(end, from);
        if (from < 0 || to < 0) throw new Error('the runner has no check of the node details fixture');
        return runner.slice(from + start.length, to);
    };
    const check = (value, clone, features) =>
        execFileSync(process.execPath, ['-e', program(), SUPPORT, clone, ...features], {
            cwd: ROOT,
            env: { ...process.env, E2E_NODE_DETAILS_FIXTURE: value },
            encoding: 'utf8',
        }).trim();

    it('the check is before the clone, the device and the build, and its text stops the run', () => {
        expect(runner.indexOf('nodeDetailsFixture.js')).toBeGreaterThan(-1);
        expect(runner.indexOf('nodeDetailsFixture.js')).toBeLessThan(runner.indexOf('cloning '));
        expect(runner).toContain('[ -z "$FIXTURE_ERROR" ] || die "$FIXTURE_ERROR"');
    });

    it('the value "yes" with the whole suite, or with another feature: refused', () => {
        const noClone = path.join(os.tmpdir(), 'node-details-fixture-not-there');
        expect(check('yes', noClone, ['./e2e'])).toContain('only for a run of the features 01, 02 and 31');
        expect(check('yes', noClone, f('01', '02', '05', '31'))).toContain('Not for this run: 05_');
    });

    it('the value "yes" with 01 + 02 + 31: no text', () => {
        expect(check('yes', path.join(os.tmpdir(), 'node-details-fixture-not-there'), f('01', '02', '31'))).toBe('');
    });

    it('no value: no text, also for the whole suite', () => {
        expect(check('no', path.join(os.tmpdir(), 'node-details-fixture-not-there'), ['./e2e'])).toBe('');
        expect(check('no', checkout(false), ['./e2e'])).toBe('');
    });

    it('no value, and the clone of an earlier run that has the fixture is used again: refused', () => {
        expect(check('no', checkout(true), ['./e2e'])).toContain('only for a run of the features 01, 02 and 31');
        expect(check('no', checkout(true), f('01', '02', '31'))).toBe('');
    });
});

describe('the scenario proves "back on the review" and "nothing signed"', () => {
    const feature = fs.readFileSync(path.join(E2E, '31_node_details.feature'), 'utf8');
    const steps = fs.readFileSync(path.join(E2E, 'step_definitions/nodeDetails.js'), 'utf8');
    const lines = feature.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));

    it('after "Cancel": the question is gone, no signing step, the review is there', () => {
        const cancel = lines.indexOf('Then I tap \'node-details-confirm-cancel-button\'');
        expect(cancel).toBeGreaterThan(-1);
        expect(lines.slice(cancel + 1, cancel + 3)).toEqual([
            'Given the node details question is gone and no signing started',
            'Given I should have \'review-transaction-modal\'',
        ]);
        const start = steps.indexOf('Given(\'the node details question is gone and no signing started\'');
        expect(start).toBeGreaterThan(-1);
        const step = steps.slice(start, steps.indexOf('\n});', start));
        expect(step).toContain('has(\'node-details-confirm\'');
        // the passcode keys, the password field, the signer list
        expect(step).toContain('[\'virtual-keyboard\', \'passphrase-input\', \'sign-button\']');
    });

    it('at the end: the platform says the request is resolved and not signed', () => {
        expect(lines[lines.length - 1]).toBe('Given the node details request is declined, not signed');
        const start = steps.indexOf('Given(\'the node details request is declined, not signed\'');
        expect(start).toBeGreaterThan(-1);
        const step = steps.slice(start, steps.indexOf('\n});', start));
        expect(step).toContain('signRequestMeta(state.uuid)');
        expect(step).toContain('assert.strictEqual(meta.signed, false');
        expect(step).toContain('assert.strictEqual(meta.resolved, true');
        // the request of the scenario is the one that is read
        expect(steps).toContain('state.uuid = uuid;');
    });

    it('each step of the feature is defined one time', () => {
        const all = fs
            .readdirSync(path.join(E2E, 'step_definitions'))
            .map((name) => fs.readFileSync(path.join(E2E, 'step_definitions', name), 'utf8'))
            .join('\n');
        ['the node details question is gone and no signing started', 'the node details request is declined, not signed']
            .forEach((text) => {
                expect(all.split(`('${text}'`).length - 1).toBe(1);
            });
    });
});
