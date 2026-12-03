/**
 * Over-the-air updates: scripts/ota/schema-version.js. The datastore schema version of this checkout must be the
 * one the app code uses, and the rollback check must refuse a step back to a bundle with a lower version.
 * The script runs as a command, as the tooling runs it. The commit cases use a temporary git repository made for
 * the run (skipped without git).
 */
// the repo's Jest setup replaces fs with a mock: the test works on real files
const fs = jest.requireActual('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sortBy } = require('lodash');

const REPO = path.join(__dirname, '..', '..', '..');
const SCRIPT = path.join(REPO, 'scripts/ota/schema-version.js');
const SCHEMAS = 'src/store/models/schemas';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-schema-version-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...args) =>
    spawnSync(
        'git',
        ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args],
        { cwd, encoding: 'utf8' },
    );
const hasGit = git(tmp, '--version').status === 0;
const gitIt = hasGit ? it : it.skip;

const run = (...args) => spawnSync('node', [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8' });

/** a checkout with the schema versions 1..highest, as the app lays them out */
const writeSchemas = (root, highest, { listed = highest, constant = {} } = {}) => {
    fs.rmSync(path.join(root, SCHEMAS), { recursive: true, force: true });
    const numbers = Array.from({ length: highest }, (_, i) => i + 1);
    for (const n of numbers) {
        fs.mkdirSync(path.join(root, SCHEMAS, `v${n}`), { recursive: true });
        fs.writeFileSync(
            path.join(root, SCHEMAS, `v${n}`, 'index.ts'),
            `export const schemaVersion = ${constant[n] ?? n};\n\nexport const schemas = {};\n`,
        );
    }
    fs.writeFileSync(
        path.join(root, SCHEMAS, 'index.ts'),
        `${numbers.map((n) => `import * as v${n} from './v${n}';`).join('\n')}\n\nconst schemas = [\n${numbers
            .filter((n) => n <= listed)
            .map((n) => `    v${n},`)
            .join('\n')}\n];\n\nexport default schemas;\n`,
    );
};

describe('this checkout', () => {
    // eslint-disable-next-line global-require
    const schemas = require('../../../src/store/models/schemas').default;
    const latest = sortBy(schemas, [(v) => v.schemaVersion]).slice(-1)[0].schemaVersion;

    it('prints the schema version that the app code opens the datastore with', () => {
        const text = run();
        expect(text.status).toBe(0);
        expect(Number(text.stdout.trim())).toBe(latest);
    });

    it('prints it as JSON', () => {
        expect(JSON.parse(run('--json').stdout)).toEqual({ commit: null, datastoreSchemaVersion: latest });
    });
});

describe('a checkout that is not in order', () => {
    it('refuses a schema folder that is imported but not in the list', () => {
        const root = path.join(tmp, 'unlisted');
        writeSchemas(root, 3, { listed: 2 });
        const result = run('--root', root);
        expect(result.status).toBe(2);
        expect(result.stderr).toMatch('imported but not in the list: v3');
    });

    it('refuses two folders with the same version', () => {
        const root = path.join(tmp, 'twice');
        writeSchemas(root, 3, { constant: { 3: 2 } });
        const result = run('--root', root);
        expect(result.status).toBe(2);
        expect(result.stderr).toMatch('same schemaVersion');
    });

    it('refuses a checkout without the schema list', () => {
        const root = path.join(tmp, 'empty');
        fs.mkdirSync(path.join(root, SCHEMAS), { recursive: true });
        fs.writeFileSync(path.join(root, SCHEMAS, 'index.ts'), 'export default [];\n');
        const result = run('--root', root);
        expect(result.status).toBe(2);
        expect(result.stderr).toMatch('was not found');
    });
});

describe('commits and the rollback check', () => {
    const root = path.join(tmp, 'repo');
    const commits = {};
    const check = (from, to, ...more) => run('--root', root, '--check-rollback', '--from', from, '--to', to, ...more);

    beforeAll(() => {
        if (!hasGit) {
            return;
        }
        fs.mkdirSync(root, { recursive: true });
        git(root, 'init', '-q');
        for (const [name, highest] of [
            ['store', 23],
            ['update', 24],
            ['fixForward', 24],
            ['back', 23],
        ]) {
            writeSchemas(root, highest);
            fs.writeFileSync(path.join(root, 'marker.txt'), name);
            git(root, 'add', '-A');
            expect(git(root, 'commit', '-q', '-m', name).status).toBe(0);
            commits[name] = git(root, 'rev-parse', 'HEAD').stdout.trim();
        }
    });

    gitIt('reads the version of a commit, whatever is checked out', () => {
        expect(run('--root', root, '--commit', commits.store).stdout.trim()).toBe('23');
        expect(run('--root', root, '--commit', commits.update).stdout.trim()).toBe('24');
        expect(run('--root', root, '--commit', 'HEAD').stdout.trim()).toBe('23');
        expect(JSON.parse(run('--root', root, '--commit', commits.update, '--json').stdout)).toEqual({
            commit: commits.update,
            datastoreSchemaVersion: 24,
        });
    });

    gitIt('an update with a schema change that is revoked: exit code 1, with the reason', () => {
        const result = check(commits.update, commits.store);
        expect(result.status).toBe(1);
        expect(result.stderr).toMatch('DO NOT GO BACK');
        expect(result.stderr).toMatch('Update needed');
        expect(result.stderr).toMatch('v24 or higher');

        const json = check(commits.update, commits.store, '--json');
        expect(json.status).toBe(1);
        expect(JSON.parse(json.stdout)).toMatchObject({ from: 24, to: 23, safe: false });
    });

    gitIt('a newer update that keeps the schema version (fix forward): exit code 0', () => {
        const result = check(commits.update, commits.fixForward);
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch('OK');
    });

    gitIt('a newer update or build with a lower schema version: exit code 1', () => {
        expect(check(commits.fixForward, commits.back).status).toBe(1);
    });

    gitIt('no schema change, or a step up: exit code 0', () => {
        expect(check(commits.store, commits.store).status).toBe(0);
        expect(check(commits.store, commits.update).status).toBe(0);
    });

    gitIt('refuses what is not a commit, and never hands an option to git: exit code 2', () => {
        for (const bad of ['no-such-commit', '--output=x', 'HEAD; echo x']) {
            const result = run('--root', root, '--commit', bad);
            expect(result.status).toBe(2);
            expect(result.stderr).toMatch('not a commit');
        }
        expect(run('--root', root, '--check-rollback', '--from', commits.update).status).toBe(2);
        expect(check(commits.update, 'no-such-commit').status).toBe(2);
    });
});
