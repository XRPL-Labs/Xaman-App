const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const script = path.resolve(__dirname, '../check-workflow-runners.sh');

// Runs the check on a folder with the given workflow files (name -> text).
function check(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-runners-'));
    try {
        for (const [name, text] of Object.entries(files)) {
            fs.writeFileSync(path.join(dir, name), text);
        }
        const result = spawnSync('bash', [script, dir], { encoding: 'utf8' });
        return { code: result.status, out: result.stdout + result.stderr };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const job = (runsOn) => `name: x\non: push\njobs:\n  a:\n${runsOn}\n    steps:\n      - run: echo ok\n`;

test('the workflow files of this repository pass', () => {
    const result = spawnSync('bash', [script], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('our own runner passes, in the forms that are in use', () => {
    for (const line of [
        '    runs-on: [ self-hosted, macOS, ARM64 ]',
        '    runs-on: [self-hosted, macOS, ARM64, xaman]',
        '    runs-on: self-hosted',
        '    runs-on: [ \'self-hosted\', macOS ]  # our runner',
    ]) {
        const result = check({ 'a.yml': job(line) });
        assert.equal(result.code, 0, `${line}\n${result.out}`);
    }
});

test('a machine of GitHub fails', () => {
    for (const line of [
        '    runs-on: ubuntu-latest',
        '    runs-on: macos-latest',
        '    runs-on: [ macos-15 ]',
        '    runs-on: windows-latest',
        '    runs-on: ubuntu-latest # self-hosted',
        '    runs-on: [ self-hosted-like ]',
        '    runs-on: { group: large }',
    ]) {
        const result = check({ 'a.yml': job(line) });
        assert.equal(result.code, 1, `${line}\n${result.out}`);
        assert.match(result.out, /a\.yml:5: runs-on does not name self-hosted/);
    }
});

test('a value that the check can not read fails', () => {
    const cases = {
        // eslint-disable-next-line no-template-curly-in-string
        '    runs-on: ${{ matrix.os }}': /runs-on is an expression/,
        '    runs-on:\n      - self-hosted': /runs-on has no value on its line/,
        '    "runs-on": ubuntu-latest': /runs-on is not a plain key/,
        '    <<: { runs-on: ubuntu-latest }': /runs-on is not a plain key/,
    };
    for (const [line, message] of Object.entries(cases)) {
        const result = check({ 'a.yml': job(line) });
        assert.equal(result.code, 1, `${line}\n${result.out}`);
        assert.match(result.out, message);
    }
});

test('one wrong job in a file with a good job fails, and a second file is read too', () => {
    const two = `${job('    runs-on: [ self-hosted, macOS, ARM64 ]')}  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n`;
    assert.equal(check({ 'a.yml': two }).code, 1);
    const result = check({ 'a.yml': job('    runs-on: self-hosted'), 'b.yaml': job('    runs-on: ubuntu-latest') });
    assert.equal(result.code, 1);
    assert.match(result.out, /b\.yaml:5/);
});

test('a call of a reusable workflow file fails', () => {
    for (const uses of ['other/repo/.github/workflows/build.yml@main', './.github/workflows/build.yml']) {
        const result = check({ 'a.yml': `${job('    runs-on: self-hosted')}  b:\n    uses: ${uses}\n` });
        assert.equal(result.code, 1, uses);
        assert.match(result.out, /a\.yml:9: a call of a reusable workflow file/);
    }
});

test('a file without a job that the check can read fails, as does an empty folder', () => {
    const result = check({ 'a.yml': 'name: x\non: push\n' });
    assert.equal(result.code, 1);
    assert.match(result.out, /no runs-on line found/);
    assert.equal(check({}).code, 1);
});

test('a comment with the word does not count', () => {
    const text = job('    # runs-on: ubuntu-latest was here before\n    runs-on: [ self-hosted, macOS, ARM64 ]');
    assert.equal(check({ 'a.yml': text }).code, 0);
});
