#!/usr/bin/env node
/**
 * The list behind Settings > Open Source Licenses (issue 645).
 *
 *   node scripts/oss-licenses.js generate [--only js,ios,android] [--maps <dir>] [--classpath <file>] [--online]
 *   node scripts/oss-licenses.js check [--strict] [--maps <dir>] [--classpath <file>] [--online]
 *   node scripts/oss-licenses.js report
 *
 * generate  makes the data file of the app and the state file from what is installed:
 *             js       the npm packages that Metro puts in the iOS and the Android bundle (it makes both bundles)
 *             ios      the pods of ios/Podfile.lock (needs ios/Pods)
 *             android  the release runtime classpath (needs Gradle and the Android SDK)
 *           and from the hand-kept file scripts/oss-licenses/manual.json (always).
 *           With --only, the other sources stay as they are in the state file.
 * check     fails (exit 1) when the committed files are not what generate gives, when a component that ships has no
 *           entry or no licence text, or when the hand-kept file names something that is no longer there.
 *           Without --strict it needs only node_modules: it makes the npm and the hand-kept part again, and for the
 *           bundle list, the pods and the Android libraries it checks that their inputs did not change (lock files,
 *           Gradle files, patches, the packages that src/ imports). The pre-commit hook and the unit tests run it.
 *           With --strict it makes everything again (Metro, ios/Pods, Gradle) and compares: for a pull request
 *           that changes a dependency, and before a store build.
 * report    prints the numbers and the lists for a pull request.
 *
 * --maps <dir>        use <dir>/ios.map and <dir>/android.map (Metro source maps) and do not make the bundles
 * --classpath <file>  use this output of classpath.init.gradle and do not start Gradle
 * --online            let Gradle use the network (default: --offline)
 *
 * Files:
 *   scripts/oss-licenses/manual.json                         hand-kept: vendored code, fonts, data, missing texts
 *   scripts/oss-licenses/texts/                              licence texts for manual.json
 *   scripts/oss-licenses/state.json                          made by generate: what was found, and the input marks
 *   src/screens/Settings/OpenSourceLicenses/licenses.json    made by generate: what the app shows
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { hashText, normalizeText } = require('./oss-licenses/text');
const collect = require('./oss-licenses/collect');
const { buildData, serialize, textOf } = require('./oss-licenses/build');
const scopeOf = require('./oss-licenses/scope');

const ROOT = path.join(__dirname, '..');
const FILES = {
    manual: 'scripts/oss-licenses/manual.json',
    scope: 'scripts/oss-licenses/scope.json',
    state: 'scripts/oss-licenses/state.json',
    data: 'src/screens/Settings/OpenSourceLicenses/licenses.json',
};
const SOURCES = ['js', 'ios', 'android'];

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
const shaFile = (root, file) =>
    fs.existsSync(path.join(root, file)) ? sha(fs.readFileSync(path.join(root, file))) : 'none';
const readJson = (root, file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

/**
 * The entries of a folder, sorted by name. The order that the system (and Node or Bun) gives them in is not the
 * same on every machine, and a mark or a list must never follow it.
 */
const listDir = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => collect.compareText(a.name, b.name));

/** JSON of an object with its keys in a fixed order: the text for a mark. */
const stableJson = (object) =>
    JSON.stringify(
        Object.keys(object)
            .sort(collect.compareText)
            .map((key) => [key, object[key]]),
    );

/* input marks ==================================================================== */

/** Every package of package-lock.json that is not only for development: `path@version`. */
const productionClosure = (root) => {
    const lock = readJson(root, 'package-lock.json');
    return Object.keys(lock.packages)
        .filter((name) => name !== '' && !lock.packages[name].dev && !lock.packages[name].link)
        .map((name) => `${name}@${lock.packages[name].version}`)
        .sort(collect.compareText);
};

const patchMarks = (root) => {
    const dir = path.join(root, 'patches');
    const marks = {};
    if (fs.existsSync(dir)) {
        listDir(dir)
            .map((entry) => entry.name)
            .filter((file) => file.endsWith('.patch'))
            .forEach((file) => {
                marks[file] = shaFile(root, `patches/${file}`);
            });
    }
    return marks;
};

const walk = (dir, visit) => {
    listDir(dir).forEach((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === '__tests__' || entry.name === '__mocks__' || entry.name === 'node_modules') return;
            walk(full, visit);
        } else if (/\.(?:tsx?|jsx?)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
            visit(full);
        }
    });
};

// An import or export statement with `from`, an import for its effect, require() and import().
// `from` counts only inside a statement: the words 'global.from' in a string are not an import.
const IMPORTS = [
    /(?:^|[;{}\n])\s*(?:import|export)\s[^;'"`]*?\bfrom\s*['"]([^'"\n]+)['"]/g,
    /(?:^|[;{}\n])\s*import\s*['"]([^'"\n]+)['"]/g,
    /\b(?:require|import)\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];

/** `lodash/get` → `lodash`, `@scope/name/file` → `@scope/name` */
const packageNameOf = (specifier) => {
    const parts = specifier.split('/');
    return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

/** The names that Babel gives another module for (rewrite-require of babel.config.js): `crypto` → a package. */
const rewriteAliases = (root) => {
    const file = path.join(root, 'babel.config.js');
    if (!fs.existsSync(file)) {
        return {};
    }
    try {
        // eslint-disable-next-line global-require, import/no-dynamic-require
        const config = require(file);
        const plugin = (config.plugins || []).find((entry) => Array.isArray(entry) && entry[0] === 'rewrite-require');
        return (plugin && plugin[1] && plugin[1].aliases) || {};
    } catch (error) {
        return {};
    }
};

/**
 * What the app code imports from packages: every import specifier whose package is in package-lock.json
 * (`lodash/get`, `react-native`). Paths of the app itself (`./x`, `@services/x`) are not in it: a new file of the
 * app does not change the bundle packages. The whole specifier counts, because another entry file of a package
 * can bring other packages into the bundle.
 */
const importedPackages = (root) => {
    const lock = readJson(root, 'package-lock.json').packages;
    const aliases = rewriteAliases(root);
    const specifiers = new Set();
    const read = (file) => {
        const source = fs.readFileSync(file, 'utf8');
        IMPORTS.forEach((pattern) => {
            [...source.matchAll(pattern)].forEach((hit) => {
                const specifier = aliases[hit[1]] || hit[1];
                if (!specifier.startsWith('.') && lock[`node_modules/${packageNameOf(specifier)}`]) {
                    specifiers.add(specifier);
                }
            });
        });
    };
    if (fs.existsSync(path.join(root, 'src'))) {
        walk(path.join(root, 'src'), read);
    }
    ['index.js', 'global.ts', 'debug.ts'].forEach((file) => {
        if (fs.existsSync(path.join(root, file))) read(path.join(root, file));
    });
    return [...specifiers].sort(collect.compareText);
};

/* what decides the Android classpath ------------------------------------------------ */

/**
 * A Gradle file without its comments. Strings stay as they are: a file pattern with a slash and a star in it, or
 * an address with two slashes, is not a comment.
 */
const SINGLE_QUOTE = String.fromCharCode(39);

const withoutGradleComments = (text) => {
    let out = '';
    let state = 'code';
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        const next = text[i + 1];
        if (state === 'line') {
            if (char === '\n') {
                state = 'code';
                out += char;
            }
        } else if (state === 'block') {
            if (char === '*' && next === '/') {
                state = 'code';
                i += 1;
            } else if (char === '\n') {
                out += char;
            }
        } else if (state === 'single' || state === 'double') {
            out += char;
            if (char === '\\') {
                out += next === undefined ? '' : next;
                i += 1;
            } else if (
                (state === 'single' && char === SINGLE_QUOTE) ||
                (state === 'double' && char === '"') ||
                char === '\n'
            ) {
                state = 'code';
            }
        } else if (char === '/' && next === '/') {
            state = 'line';
            i += 1;
        } else if (char === '/' && next === '*') {
            state = 'block';
            i += 1;
        } else {
            if (char === SINGLE_QUOTE) state = 'single';
            if (char === '"') state = 'double';
            out += char;
        }
    }
    return out;
};

// A statement that is only the version of the app: every store build changes the build number, and it never
// decides a dependency. A line with more on it (`versionCode 5; implementation '…'`) is not such a statement.
const VERSION_STATEMENT = /^(?:def\s+)?(?:canonicalVersion(?:Code|Name)|versionCode|versionName)\b[^;]*;?$/;

/** What is left of a Gradle file for the mark: no comments, no empty lines, no version of the app. */
const gradleContent = (root, file) =>
    withoutGradleComments(fs.readFileSync(path.join(root, file), 'utf8'))
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '' && !VERSION_STATEMENT.test(line))
        .join('\n');

/** The Gradle files of android/ and android/app, and the Maven files that live in this repository. */
const classpathInputs = (root) => {
    const files = [];
    ['android', 'android/app'].forEach((dir) => {
        if (!fs.existsSync(path.join(root, dir))) return;
        listDir(path.join(root, dir))
            .filter((entry) => entry.isFile())
            .map((entry) => entry.name)
            .filter((name) => /^[^.].*\.gradle(?:\.kts)?$/.test(name) || name === 'gradle.properties')
            .forEach((name) => files.push(`${dir}/${name}`));
    });
    const marks = {};
    files.sort(collect.compareText).forEach((file) => {
        marks[file] = sha(
            file.endsWith('.properties') ? fs.readFileSync(path.join(root, file)) : gradleContent(root, file),
        );
    });
    // a Maven repository inside the repository (vendor/): its POM and module files decide dependencies too
    const visit = (dir) => {
        listDir(path.join(root, dir)).forEach((entry) => {
            const relative = `${dir}/${entry.name}`;
            if (entry.isDirectory()) {
                visit(relative);
            } else if (/\.(?:pom|module)$/.test(entry.name)) {
                marks[relative] = shaFile(root, relative);
            }
        });
    };
    if (fs.existsSync(path.join(root, 'vendor'))) {
        visit('vendor');
    }
    return marks;
};

/**
 * What decides the result of a source, as short marks. When a mark changes, that source must be made again.
 * js: Metro picks the bundle packages from the installed production packages, the patches, the Metro / Babel
 * configuration, and from what the app code imports.
 */
const inputMarks = (root) => {
    const closure = sha(JSON.stringify(productionClosure(root)));
    const patches = sha(stableJson(patchMarks(root)));
    return {
        js: {
            packages: closure,
            patches,
            config: sha(
                ['metro.config.js', 'babel.config.js', 'index.js'].map((file) => shaFile(root, file)).join(' '),
            ),
            imports: sha(JSON.stringify(importedPackages(root))),
            // which components the screen shows (issue 678): a change of a rule is a change of the list
            scope: sha([FILES.scope, FILES.manual].map((file) => shaFile(root, file)).join(' ')),
        },
        ios: { podfileLock: shaFile(root, 'ios/Podfile.lock'), packages: closure },
        android: {
            gradle: sha(stableJson(classpathInputs(root))),
            packages: closure,
            patches,
        },
    };
};

const MARK_HINTS = {
    'js.packages': 'package-lock.json has other production packages',
    'js.patches': 'patches/ changed',
    'js.config': 'metro.config.js, babel.config.js or index.js changed',
    'js.imports': 'the app code has other imports from packages',
    'js.scope': 'scripts/oss-licenses/scope.json or manual.json changed',
    'ios.podfileLock': 'ios/Podfile.lock changed',
    'ios.packages': 'package-lock.json has other production packages (local pods take their licence from them)',
    'android.gradle': 'a Gradle file in android/ or a Maven file in vendor/ changed (not counted: the app version)',
    'android.packages': 'package-lock.json has other production packages (they bring Android libraries)',
    'android.patches': 'patches/ changed (a patch can change the Gradle file of a package)',
};

/* the tools that give the inputs ==================================================================== */

const bundledPackages = (root, options) => {
    const temporary = options.maps ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-oss-maps-'));
    const dir = options.maps || temporary;
    try {
        if (temporary) {
            ['ios', 'android'].forEach((platform) => {
                process.stderr.write(`oss-licenses: making the ${platform} bundle to read its module list…\n`);
                execFileSync(
                    process.execPath,
                    [
                        path.join(root, 'node_modules/@expo/cli/build/bin/cli'),
                        'export:embed',
                        '--platform',
                        platform,
                        '--dev',
                        'false',
                        '--entry-file',
                        'index.js',
                        '--bundle-output',
                        path.join(dir, `${platform}.jsbundle`),
                        '--sourcemap-output',
                        path.join(dir, `${platform}.map`),
                        '--assets-dest',
                        path.join(dir, `assets-${platform}`),
                    ],
                    {
                        cwd: root,
                        env: { ...process.env, NODE_ENV: 'production' },
                        stdio: ['ignore', 'ignore', 'inherit'],
                    },
                );
            });
        }
        const bundled = {};
        ['ios', 'android'].forEach((platform) => {
            const map = JSON.parse(fs.readFileSync(path.join(dir, `${platform}.map`), 'utf8'));
            collect.packagesOfSourceMap(map).forEach((packagePath) => {
                bundled[packagePath] = bundled[packagePath] && bundled[packagePath] !== platform ? 'both' : platform;
            });
        });
        return bundled;
    } finally {
        if (temporary) {
            fs.rmSync(temporary, { recursive: true, force: true });
        }
    }
};

const androidClasspath = (root, options) => {
    if (options.classpath) return JSON.parse(fs.readFileSync(options.classpath, 'utf8'));
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-oss-gradle-'));
    const output = path.join(temporary, 'classpath.json');
    try {
        process.stderr.write('oss-licenses: asking Gradle for the release runtime classpath…\n');
        const args = [
            '--init-script',
            path.join(root, 'scripts/oss-licenses/classpath.init.gradle'),
            ':app:xamanOssClasspath',
            `-PxamanOssOutput=${output}`,
            '--quiet',
        ];
        if (!options.online) args.unshift('--offline');
        execFileSync('./gradlew', args, { cwd: path.join(root, 'android'), stdio: ['ignore', 'ignore', 'inherit'] });
        return JSON.parse(fs.readFileSync(output, 'utf8'));
    } finally {
        fs.rmSync(temporary, { recursive: true, force: true });
    }
};

/* state ==================================================================== */

const NOTICES = '!third_party_licenses.txt';

/**
 * A record without its texts: the state file keeps where a text came from and its hash.
 * The notices inside the Google libraries are many: each one is a short line,
 * { b: [library, version, name, hash] }.
 */
const slim = (record) => {
    const { texts, ...rest } = record;
    if (record.kind === 'bundled') {
        const from = texts[0].from.slice(0, -NOTICES.length);
        const line = [record.inside, from.slice(record.inside.length + 1), record.name, hashText(texts[0].text)];
        // a fixed licence text that goes with the notice: [file, hash]
        texts.slice(1).forEach((entry) => line.push([entry.from, hashText(entry.text)]));
        return { b: line };
    }
    const out = { ...rest };
    Object.keys(out).forEach((key) => {
        if (out[key] === null || out[key] === undefined) {
            delete out[key];
        }
    });
    if (texts) {
        out.texts = texts.map((entry) => ({ from: entry.from, hash: hashText(entry.text) }));
    }
    return out;
};

const unslim = (record) => {
    if (!record.b) {
        return record;
    }
    const [inside, version, name, hash, ...more] = record.b;
    return {
        id: `maven:${inside}#${name}`,
        name,
        version: '',
        declared: null,
        texts: [
            { from: `${inside}:${version}${NOTICES}`, hash },
            ...more.map(([from, extraHash]) => ({ from, hash: extraHash })),
        ],
        kind: 'bundled',
        platform: 'android',
        inside,
    };
};

/** A text that comes from a file of this repository (not from node_modules, ios/Pods or inside an archive). */
const isRepositoryFile = (root, from) =>
    !from.includes('!') &&
    !from.startsWith('node_modules/') &&
    !from.startsWith('ios/Pods/') &&
    !from.includes(' (') &&
    fs.existsSync(path.join(root, from));

/**
 * Records of the state file get their texts back from the data file (by hash).
 * A text from a file of this repository is read again: a changed text file is a problem, also for a pod or an
 * Android library, which are not made again in the fast check.
 */
const fatten = (root, records, textByHash, problems, source) =>
    records.map(unslim).map((record) => {
        if (!record.texts) {
            return record;
        }
        const texts = [];
        record.texts.forEach((entry) => {
            if (isRepositoryFile(root, entry.from)) {
                const now = hashText(normalizeText(fs.readFileSync(path.join(root, entry.from), 'utf8')));
                if (now !== entry.hash) {
                    problems.push({
                        id: record.id,
                        message: `${entry.from} changed, and ${record.name} uses it. Run: node scripts/oss-licenses.js generate --only ${source}`,
                    });
                }
            }
            if (!textByHash.has(entry.hash)) {
                // the data file holds only the texts of what it shows (issue 678): a problem only when this
                // component is shown (scopeRecords)
                texts.push({ from: entry.from, text: null, hash: entry.hash });
                return;
            }
            texts.push({ from: entry.from, text: textByHash.get(entry.hash) });
        });
        return { ...record, texts };
    });

const textsOfData = (data) => {
    const byHash = new Map();
    Object.keys((data && data.texts) || {}).forEach((key) => {
        const text = textOf(data, key);
        byHash.set(hashText(text), text);
    });
    return byHash;
};

/** A committed file that is not JSON, or JSON of another shape, is the same as a file that is not there. */
const readCommitted = (root, file, problems, read) => {
    try {
        return read();
    } catch (error) {
        problems.push({
            id: file,
            message: `${file} can not be read (${String(error.message).slice(0, 100)}): it is not a file of the generator. Run: node scripts/oss-licenses.js generate`,
        });
        return null;
    }
};

/** One package and one record on a line. */
const serializeState = (state) => {
    const lines = (items) => items.map((item) => `  ${JSON.stringify(item)}`).join(',\n');
    // one mark on a line: a branch that changes a dependency and a branch that adds an import change other lines
    const marks = SOURCES.filter((source) => state.marks[source]).map((source) =>
        Object.keys(state.marks[source])
            .sort(collect.compareText)
            .map((key) => `  ${JSON.stringify(`${source}.${key}`)}: ${JSON.stringify(state.marks[source][key])}`)
            .join(',\n'),
    );
    return [
        '{',
        '"marks": {',
        marks.join(',\n'),
        '},',
        `"android": ${JSON.stringify({ files: state.android.files, noFile: state.android.noFile })},`,
        // the first-level dependencies of :app and the edges of the release runtime classpath (scope.js)
        `"androidDirect": ${JSON.stringify(state.android.direct)},`,
        '"androidEdges": [',
        lines(
            Object.keys(state.android.edges)
                .sort(collect.compareText)
                .map((key) => [key, state.android.edges[key]]),
        ),
        '],',
        // direct components that the licence rule leaves out: their texts are not in the data file (scope.js)
        '"noNotice": [',
        lines(state.noNotice),
        '],',
        '"imports": [',
        lines(state.imports),
        '],',
        '"bundle": [',
        lines(
            Object.keys(state.bundle)
                .sort(collect.compareText)
                .map((packagePath) => [packagePath, state.bundle[packagePath]]),
        ),
        '],',
        '"ios": [',
        lines(state.records.ios),
        '],',
        '"androidRecords": [',
        lines(state.records.android),
        ']',
        '}',
        '',
    ].join('\n');
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const need = (ok, what) => {
    if (!ok) throw new Error(`${what} is not as the generator writes it`);
};

/** The state file, checked: a file that is JSON and has another shape (a hand edit, a bad merge) is refused here. */
const readState = (root) => {
    const raw = readJson(root, FILES.state);
    need(isObject(raw) && isObject(raw.marks), '"marks"');
    need(isObject(raw.android) && Array.isArray(raw.android.files), '"android"');
    need(Array.isArray(raw.imports) && raw.imports.every((item) => typeof item === 'string'), '"imports"');
    need(
        Array.isArray(raw.noNotice) &&
            raw.noNotice.every(
                (item) =>
                    isObject(item) &&
                    typeof item.id === 'string' &&
                    typeof item.licence === 'string' &&
                    Array.isArray(item.texts) &&
                    item.texts.every((entry) => Array.isArray(entry) && typeof entry[0] === 'string'),
            ),
        '"noNotice"',
    );
    need(
        Array.isArray(raw.androidDirect) && raw.androidDirect.every((item) => typeof item === 'string'),
        '"androidDirect"',
    );
    need(
        Array.isArray(raw.androidEdges) &&
            raw.androidEdges.every(
                (item) =>
                    Array.isArray(item) && item.length === 2 && typeof item[0] === 'string' && Array.isArray(item[1]),
            ),
        '"androidEdges"',
    );
    need(
        Array.isArray(raw.bundle) &&
            raw.bundle.every((item) => Array.isArray(item) && item.length === 2 && typeof item[0] === 'string'),
        '"bundle"',
    );
    ['ios', 'androidRecords'].forEach((key) => {
        need(
            Array.isArray(raw[key]) &&
                raw[key].every(
                    (record) => isObject(record) && (Array.isArray(record.b) || typeof record.id === 'string'),
                ),
            `"${key}"`,
        );
    });
    const marks = {};
    Object.keys(raw.marks).forEach((name) => {
        const [source, key] = name.split('.');
        marks[source] = marks[source] || {};
        marks[source][key] = raw.marks[name];
    });
    return {
        marks,
        android: {
            files: raw.android.files,
            noFile: raw.android.noFile || [],
            direct: raw.androidDirect,
            edges: Object.fromEntries(raw.androidEdges),
        },
        noNotice: raw.noNotice,
        imports: raw.imports,
        bundle: Object.fromEntries(raw.bundle),
        records: { ios: raw.ios, android: raw.androidRecords },
    };
};

/** The data file, checked in the same way. */
const readData = (root) => {
    const raw = readJson(root, FILES.data);
    need(isObject(raw) && isObject(raw.chunks) && isObject(raw.texts) && Array.isArray(raw.components), 'the file');
    need(
        Object.values(raw.chunks).every((chunk) => typeof chunk === 'string'),
        '"chunks"',
    );
    need(
        Object.values(raw.texts).every(
            (parts) => Array.isArray(parts) && parts.every((id) => typeof raw.chunks[id] === 'string'),
        ),
        '"texts"',
    );
    return raw;
};

/* the checks on the hand-kept file ==================================================================== */

const FONT_FOLDERS = ['ios/Xaman', 'android/app/src/main'];
const FONT_FILE = /\.(?:otf|ttf|ttc|woff2?)$/i;

/** Every font file that goes into an app: repository paths, sorted. */
const fontFiles = (root) => {
    const found = [];
    const visit = (dir) => {
        listDir(dir).forEach((entry) => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                visit(full);
            } else if (FONT_FILE.test(entry.name)) {
                found.push(path.relative(root, full).split(path.sep).join('/'));
            }
        });
    };
    FONT_FOLDERS.forEach((folder) => {
        if (fs.existsSync(path.join(root, folder))) {
            visit(path.join(root, folder));
        }
    });
    return found.sort(collect.compareText);
};

/**
 * (c) of issue 645: an entry of the hand-kept file must still be about something that is there.
 * `present` of a component: paths of this repository, or `text:<file>::<words>` (the file has these words).
 */
const checkManual = (root, manual, records, classpath, problems) => {
    (manual.components || []).forEach((entry) => {
        if (!Array.isArray(entry.present) || entry.present.length === 0) {
            problems.push({
                id: `manual:${entry.name}`,
                message: `${entry.name}: manual.json must say in "present" where this component is in the repository`,
            });
            return;
        }
        entry.present.forEach((mark) => {
            if (mark.startsWith('text:')) {
                const [file, words] = mark.slice('text:'.length).split('::');
                const full = path.join(root, file);
                if (!fs.existsSync(full) || !fs.readFileSync(full, 'utf8').includes(words)) {
                    problems.push({
                        id: `manual:${entry.name}`,
                        message: `${entry.name} is in manual.json, and ${file} no longer has "${words}". Remove the entry or correct it`,
                    });
                }
            } else if (!fs.existsSync(path.join(root, mark))) {
                problems.push({
                    id: `manual:${entry.name}`,
                    message: `${entry.name} is in manual.json, and ${mark} is no longer there. Remove the entry or correct it`,
                });
            }
        });
    });

    const ids = records.map((record) => record.id);
    const names = { npm: new Set(), pod: new Set(), maven: new Set() };
    records.forEach((record) => {
        const [kind, rest] = record.id.split(/:(.*)/);
        if (names[kind]) names[kind].add(rest.split('#')[0]);
    });
    const stale = (table, kind, label) => {
        Object.keys(table || {}).forEach((pattern) => {
            if (![...names[kind]].some((name) => collect.matches(pattern, name))) {
                problems.push({
                    id: `${kind}:${pattern}`,
                    message: `manual.json ("${label}") names ${pattern}, and no such component ships. Remove the entry`,
                });
            }
        });
    };
    // a font file has no lock file: each one must be a font of a component ("fonts": file names, a name can end
    // with *) or be under notListed as font:<file name>
    const fonts = fontFiles(root);
    const fontPatterns = (manual.components || []).flatMap((entry) => entry.fonts || []);
    fonts.forEach((file) => {
        const name = path.basename(file);
        ids.push(`font:${name}`);
        const listed = fontPatterns.some((pattern) => collect.matches(pattern, name));
        if (!listed && !collect.notListed(manual, `font:${name}`)) {
            problems.push({
                id: `font:${name}`,
                message: `the font file ${file} ships and is not in the licence list: name it in "fonts" of a component of manual.json (with its licence text), or under "notListed"`,
            });
        }
    });
    fontPatterns.forEach((pattern) => {
        if (!fonts.some((file) => collect.matches(pattern, path.basename(file)))) {
            problems.push({
                id: `font:${pattern}`,
                message: `manual.json names the font ${pattern} ("fonts"), and no such font file ships. Remove it`,
            });
        }
    });

    stale(manual.npm, 'npm', 'npm');
    stale(manual.pods, 'pod', 'pods');
    stale(manual.maven, 'maven', 'maven');
    (manual.notListed || []).forEach((entry) => {
        if (!ids.some((id) => collect.matches(entry.match, id.split('#')[0]))) {
            problems.push({
                id: entry.match,
                message: `manual.json ("notListed") names ${entry.match}, and no such component ships. Remove the entry`,
            });
        }
    });

    // a prebuilt file on the classpath has no POM: the hand-kept file must say what is inside
    const covered = (manual.components || []).flatMap((entry) => entry.covers || []);
    ((classpath && classpath.files) || []).forEach((file) => {
        const name = path.basename(file);
        if (!covered.includes(name)) {
            problems.push({
                id: `file:${name}`,
                message: `the prebuilt file ${name} is on the Android classpath, and no component of manual.json covers it ("covers")`,
            });
        }
    });
};

/* generate / check ==================================================================== */

const parseArgs = (argv) => {
    const options = {
        command: argv[0],
        only: null,
        strict: false,
        online: false,
        maps: null,
        classpath: null,
        root: ROOT,
    };
    for (let i = 1; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--strict') options.strict = true;
        else if (arg === '--online') options.online = true;
        else if (arg === '--only') options.only = argv[++i].split(',');
        else if (arg === '--maps') options.maps = path.resolve(argv[++i]);
        else if (arg === '--classpath') options.classpath = path.resolve(argv[++i]);
        else if (arg === '--root') options.root = path.resolve(argv[++i]);
        else throw new Error(`unknown option ${arg}`);
    }
    if (options.only && options.only.some((source) => !SOURCES.includes(source))) {
        throw new Error(`--only takes ${SOURCES.join(', ')}`);
    }
    return options;
};

/* scope (issue 678) ==================================================================== */

/** The npm package path of each local pod of ios/Podfile.lock (a :path or a :podspec inside node_modules). */
const podPackages = (root, problems) => {
    const lock = collect.parsePodfileLock(fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8'));
    const out = {};
    Object.keys(lock.external).forEach((name) => {
        const source = lock.external[name];
        const place = source.path || (source.podspec && path.posix.dirname(source.podspec));
        if (!place) return;
        const packagePath = collect.npmPackageOfDir(root, path.join('ios', place));
        if (packagePath) {
            out[name] = packagePath;
        } else if (/(?:^|\/)node_modules\//.test(place)) {
            // a pod of an npm package that is not installed: its scope would be a guess
            problems.push({
                id: `pod:${name}`,
                message: `the pod ${name} comes from ${place}, and that npm package is not installed. Run: npm ci`,
            });
        }
    });
    return out;
};

/**
 * Every record with its scope (direct, base, transitive). A local pod of an npm package that we declare is that
 * npm package: it becomes the npm record (on iOS), so the package is one row with the platforms it is on.
 */
/**
 * A direct component that the licence rule leaves out, with what that was decided from: its licence and, for each
 * text, [hash, 1 when recognised, the licences found]. The fast check decides again from this (scope.js).
 */
const noNoticeEntry = (record, licence) => ({
    id: record.id,
    licence,
    texts: record.texts.map((entry) => {
        const findings = scopeOf.textFindings(entry.text);
        return [hashText(entry.text), findings.recognised ? 1 : 0, ...findings.found];
    }),
});

/**
 * Every record with its scope (direct, base, transitive). A local pod of an npm package that we declare is that
 * npm package: it becomes the npm record (on iOS, with the id of the pod), so the package is one row with the
 * platforms it is on. A pod or an Android library of the state file whose text is not in the data file is right only
 * when the licence rule left it out before, from the same texts, and still leaves it out.
 */
const scopeRecords = (root, records, state, manual, problems, noNoticeBefore) => {
    const scope = readJson(root, FILES.scope);
    const upstream = scopeOf.upstreamMark(root, scope.base.maven.from, sha);
    if (upstream !== scope.base.maven.mark) {
        problems.push({
            id: FILES.scope,
            message: `React Native changed (${scope.base.maven.from.join(', ')}): read the dependencies that it declares, correct "base.maven.roots" in ${FILES.scope}, then set "mark" to ${upstream}`,
        });
    }
    const pods = podPackages(root, problems);
    const classified = scopeOf.classify(records, {
        root,
        scope,
        lock: readJson(root, 'package-lock.json').packages,
        packageJson: readJson(root, 'package.json'),
        imports: state.imports,
        podLock: fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8'),
        podPackages: pods,
        androidGraph: { direct: state.android.direct || [], edges: state.android.edges || {} },
    });
    problems.push(...classified.problems);
    const shown = (record) => record.scope === 'direct' && !record.notListed;
    const textMissing = (record) => (record.texts || []).some((entry) => entry.text === null);
    return classified.records
        .map((record) => {
            if (record.kind === 'pod' && shown(record) && pods[record.name]) {
                return {
                    ...collect.describeNpmPackage(root, pods[record.name], manual, problems),
                    id: record.id,
                    platform: 'ios',
                    scope: 'direct',
                };
            }
            return record;
        })
        .map((record) => {
            if (!shown(record) || !textMissing(record)) return record;
            const hashes = record.texts.map((entry) => entry.hash || hashText(entry.text));
            const before = noNoticeBefore.find((entry) => entry.id === record.id);
            const same = before && JSON.stringify(before.texts.map((entry) => entry[0])) === JSON.stringify(hashes);
            if (!same) {
                record.texts
                    .filter((entry) => entry.text === null)
                    .forEach((entry) => {
                        problems.push({
                            id: record.id,
                            message: `${record.name}: its licence text (${entry.from}) is not in ${FILES.data}`,
                        });
                    });
                return record;
            }
            const findings = before.texts.map(([, recognised, ...found]) => ({ recognised: recognised === 1, found }));
            if (scopeOf.noticeNeededByFindings(before.licence, findings, scope.noticeNotNeeded)) {
                problems.push({
                    id: record.id,
                    message: `${record.name}: the licence rule shows it now, and its text is not in ${FILES.data}. Run: node scripts/oss-licenses.js generate`,
                });
                return record;
            }
            return { ...record, noNoticeBefore: before };
        });
};

/**
 * Makes everything in memory. `fresh` names the sources to collect from the installed files; the other sources
 * come from the committed state file and data file.
 * Returns { dataText, stateText, state, report, problems }.
 */
const make = (options, fresh) => {
    const { root } = options;
    const problems = [];
    const manual = readJson(root, FILES.manual);
    const empty = {
        marks: {},
        imports: [],
        bundle: {},
        android: { files: [], noFile: [], direct: [], edges: {} },
        noNotice: [],
        records: { ios: [], android: [] },
    };
    const hasState = fs.existsSync(path.join(root, FILES.state));
    // a full generate makes every part again: what the old files hold does not count then
    const readProblems = fresh.length === SOURCES.length ? [] : problems;
    const oldState = (hasState && readCommitted(root, FILES.state, readProblems, () => readState(root))) || empty;
    const oldData = fs.existsSync(path.join(root, FILES.data))
        ? readCommitted(root, FILES.data, readProblems, () => readData(root))
        : null;
    const textByHash = textsOfData(oldData);
    const marks = inputMarks(root);

    const state = {
        marks: {},
        imports: oldState.imports,
        bundle: oldState.bundle,
        android: oldState.android,
        records: {},
    };

    // npm packages of the JS bundles: the list comes from Metro, the texts always from node_modules
    if (fresh.includes('js')) {
        state.bundle = bundledPackages(root, options);
        state.imports = importedPackages(root);
        state.marks.js = marks.js;
    } else {
        state.marks.js = oldState.marks.js;
    }
    const npm = collect.collectNpm(root, state.bundle, manual, problems);

    let ios;
    if (fresh.includes('ios')) {
        const manifest = path.join(root, 'ios/Pods/Manifest.lock');
        if (
            !fs.existsSync(manifest) ||
            fs.readFileSync(manifest, 'utf8') !== fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8')
        ) {
            throw new Error(
                'ios/Pods is not there or is not the Pods of ios/Podfile.lock: run pod install (needs CocoaPods)',
            );
        }
        ios = collect.collectPods(root, manual, problems);
        state.marks.ios = marks.ios;
    } else {
        ios = fatten(root, oldState.records.ios, textByHash, problems, 'ios');
        state.marks.ios = oldState.marks.ios;
    }

    let android;
    let classpath = null;
    if (fresh.includes('android')) {
        classpath = androidClasspath(root, options);
        android = collect.collectAndroid(root, classpath, manual, problems);
        state.android = {
            files: classpath.files.map((file) => path.basename(file)).sort(),
            // modules that put no file in the app (a BOM, the metadata of a multi-platform library)
            noFile: collect.modulesWithoutFile(classpath, problems),
            direct: [...(classpath.direct || [])].sort(collect.compareText),
            edges: classpath.edges || {},
        };
        state.marks.android = marks.android;
    } else {
        android = fatten(root, oldState.records.android, textByHash, problems, 'android');
        state.marks.android = oldState.marks.android;
    }

    const hand = collect.collectManual(root, manual, problems);
    // the records of a source that was not made again stay as they are in the state file
    state.records = {
        ios: fresh.includes('ios') ? ios.map(slim) : oldState.records.ios,
        android: fresh.includes('android') ? android.map(slim) : oldState.records.android,
    };

    const records = [...npm, ...ios, ...android, ...hand];
    checkManual(root, manual, records, { files: state.android.files }, problems);

    // issue 678: the screen shows only what this app adds (scope.js, scope.json)
    const scoped = scopeRecords(root, records, state, manual, problems, oldState.noNotice);
    const { noticeNotNeeded } = readJson(root, FILES.scope);
    const toBuild = scoped.filter(
        (record) =>
            record.notListed ||
            (record.scope === 'direct' && !(record.texts || []).some((entry) => entry.text === null)),
    );
    const built = buildData(toBuild, {
        needsNotice: (licence, texts) => scopeOf.noticeNeededFor(licence, texts, noticeNotNeeded),
    });
    problems.push(...built.problems);
    // left out by the licence rule: what it left out now, and what it left out before and is not made again
    const entries = new Map();
    built.report.noNotice.forEach((entry) => {
        const record = toBuild.find((candidate) => candidate.id === entry.id);
        if (!entries.has(entry.id)) entries.set(entry.id, noNoticeEntry(record, entry.licence));
    });
    scoped
        .filter((record) => record.noNoticeBefore)
        .forEach((record) => {
            if (!entries.has(record.id)) entries.set(record.id, record.noNoticeBefore);
        });
    state.noNotice = [...entries.values()].sort((a, b) => collect.compareText(a.id, b.id));
    const byScope = {};
    scoped
        .filter((record) => !record.notListed)
        .forEach((record) => {
            byScope[record.scope] = (byScope[record.scope] || 0) + 1;
        });

    return {
        dataText: serialize(built.data),
        stateText: serializeState(state),
        state,
        data: built.data,
        report: {
            ...built.report,
            npm: npm.length,
            ios: ios.length,
            android: android.length,
            hand: hand.length,
            byScope,
            scoped,
        },
        problems,
        marks,
        committedMarks: oldState.marks,
    };
};

const printProblems = (problems) => {
    problems.forEach((problem) => process.stderr.write(`  - ${problem.message}\n`));
};

const generate = (options) => {
    const fresh = options.only || SOURCES;
    const made = make(options, fresh);
    if (made.problems.length > 0) {
        process.stderr.write(`oss-licenses: ${made.problems.length} problem(s), nothing was written:\n`);
        printProblems(made.problems);
        return 1;
    }
    fs.mkdirSync(path.dirname(path.join(options.root, FILES.data)), { recursive: true });
    fs.writeFileSync(path.join(options.root, FILES.data), made.dataText);
    fs.writeFileSync(path.join(options.root, FILES.state), made.stateText);
    process.stdout.write(
        `oss-licenses: ${made.data.components.length} components, ${Object.keys(made.data.texts).length} texts, ${Buffer.byteLength(made.dataText)} bytes -> ${FILES.data}\n`,
    );
    return 0;
};

const firstDifference = (a, b) => {
    const left = a.split('\n');
    const right = b.split('\n');
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (left[i] !== right[i]) {
            const cut = (line) => (line === undefined ? '(no line)' : line.slice(0, 160));
            return `line ${i + 1}:\n      committed: ${cut(left[i])}\n      generator: ${cut(right[i])}`;
        }
    }
    return 'no difference';
};

const check = (options) => {
    const { root } = options;
    const problems = [];
    [FILES.manual, FILES.state, FILES.data].forEach((file) => {
        if (!fs.existsSync(path.join(root, file))) {
            problems.push({ message: `${file} is not there: run node scripts/oss-licenses.js generate` });
        }
    });
    if (problems.length > 0) {
        process.stderr.write('oss-licenses: check failed:\n');
        printProblems(problems);
        return 1;
    }

    let made;
    try {
        made = make(options, options.strict ? SOURCES : []);
    } catch (error) {
        if (options.strict) throw error;
        // a committed file with content that the generator never writes
        process.stderr.write(
            `oss-licenses: check failed (2):\n  - the committed list is not what the generator gives (${String(error.message).slice(0, 120)})\n  - Run: node scripts/oss-licenses.js generate   (docs/open-source-licenses.md)\n`,
        );
        return 1;
    }
    problems.push(...made.problems);

    // the licence files come from node_modules: it must be the install of package-lock.json
    const lock = readJson(root, 'package-lock.json').packages;
    const notInstalled = Object.keys(made.state.bundle).filter((packagePath) => {
        const file = path.join(root, packagePath, 'package.json');
        const wanted = lock[packagePath] && lock[packagePath].version;
        return wanted && (!fs.existsSync(file) || JSON.parse(fs.readFileSync(file, 'utf8')).version !== wanted);
    });
    if (notInstalled.length > 0) {
        const names = notInstalled.slice(0, 5).join(', ');
        process.stderr.write(
            `oss-licenses: check failed: node_modules is not the install of package-lock.json (${notInstalled.length} packages: ${names}${notInstalled.length > 5 ? ', …' : ''}).\n  - Run: npm ci\n`,
        );
        return 1;
    }

    if (!options.strict) {
        // the inputs of the parts that were not made again must be the inputs of the committed files
        const committed = made.committedMarks;
        const stale = [];
        SOURCES.forEach((source) => {
            Object.keys(made.marks[source]).forEach((key) => {
                if ((committed[source] || {})[key] !== made.marks[source][key]) {
                    if (!stale.includes(source)) {
                        stale.push(source);
                    }
                    let detail = '';
                    if (source === 'js' && key === 'imports') {
                        const now = importedPackages(root);
                        const before = made.state.imports;
                        const added = now.filter((specifier) => !before.includes(specifier));
                        const gone = before.filter((specifier) => !now.includes(specifier));
                        detail = ` (${[added.length > 0 ? `new: ${added.join(', ')}` : '', gone.length > 0 ? `gone: ${gone.join(', ')}` : ''].filter(Boolean).join('; ')})`;
                    }
                    problems.push({
                        message: `${MARK_HINTS[`${source}.${key}`]}${detail}: the ${source} part of the licence list must be made again`,
                    });
                }
            });
        });
        if (stale.length > 0) {
            const only = stale.length === SOURCES.length ? '' : ` --only ${stale.join(',')}`;
            problems.push({
                message: `Run: node scripts/oss-licenses.js generate${only}   (docs/open-source-licenses.md)`,
            });
        }

        // every pod of the lock file has an entry (also when it is not shown: notListed)
        const podLock = collect.parsePodfileLock(fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8'));
        const pods = new Map(made.state.records.ios.map((record) => [record.name, record.version]));
        podLock.names.forEach((name) => {
            if (!pods.has(name)) {
                problems.push({ message: `the pod ${name} of ios/Podfile.lock has no entry in the licence list` });
            } else if (pods.get(name) !== (podLock.pods[name] || '')) {
                problems.push({
                    message: `the pod ${name} is ${podLock.pods[name]} in ios/Podfile.lock and ${pods.get(name)} in the licence list`,
                });
            }
        });
    }

    let differs = false;
    [
        [FILES.data, made.dataText],
        [FILES.state, made.stateText],
    ].forEach(([file, text]) => {
        const committedText = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
        if (committedText !== text) {
            differs = true;
            problems.push({
                message: `the committed list is not what the generator gives: ${file}, first at ${firstDifference(committedText, text)}`,
            });
        }
    });
    if (differs && !problems.some((problem) => problem.message.startsWith('Run: '))) {
        problems.push({ message: 'Run: node scripts/oss-licenses.js generate   (docs/open-source-licenses.md)' });
    }

    if (problems.length > 0) {
        process.stderr.write(`oss-licenses: check failed (${problems.length}):\n`);
        printProblems(problems);
        return 1;
    }
    if (options.strict) {
        process.stdout.write('oss-licenses: the committed list is what the generator gives (all sources made again)\n');
    }
    return 0;
};

const report = (options) => {
    const made = make(options, []);
    const lines = [];
    const { data } = made;
    lines.push(
        `components in the list: ${data.components.length} (texts: ${Object.keys(data.texts).length}, paragraphs: ${Object.keys(data.chunks).length})`,
    );
    lines.push(`data file: ${Buffer.byteLength(made.dataText)} bytes`);
    ['ios', 'android'].forEach((platform) => {
        lines.push(
            `shown on ${platform}: ${data.components.filter((component) => component.p === platform || component.p === 'both').length}`,
        );
    });
    lines.push('', 'every shipped component by scope (scope.json; only "direct" can be shown):');
    Object.keys(made.report.byScope)
        .sort()
        .forEach((key) => lines.push(`  ${key}: ${made.report.byScope[key]}`));
    const tie = scopeOf.baseThroughTheTieRule({
        graph: { direct: made.state.android.direct || [], edges: made.state.android.edges || {} },
        scope: readJson(options.root, FILES.scope),
    });
    lines.push('', `first-level Android modules of :app that are base through the tie rule (${tie.length}):`);
    tie.forEach((name) => lines.push(`  ${name}`));
    lines.push('', `direct, and the licence asks for no notice in a compiled app (${made.report.noNotice.length}):`);
    made.report.noNotice.forEach((entry) => lines.push(`  ${entry.name} ${entry.version}: ${entry.licence}`));
    lines.push('', 'by kind and platform:');
    Object.keys(made.report.counts)
        .sort()
        .forEach((key) => lines.push(`  ${key}: ${made.report.counts[key]}`));
    const licences = {};
    data.components.forEach((component) => {
        licences[component.l] = (licences[component.l] || 0) + 1;
    });
    lines.push('', 'by licence:');
    Object.keys(licences)
        .sort((a, b) => licences[b] - licences[a] || a.localeCompare(b))
        .forEach((key) => lines.push(`  ${licences[key]}  ${key}`));
    lines.push('', `text written or named by hand (${made.report.byHand.length}):`);
    made.report.byHand.forEach((entry) =>
        lines.push(`  ${entry.id} ${entry.version}: ${entry.why} [${entry.from.join(', ')}]`),
    );
    lines.push('', `declared licence is not the licence of the text (${made.report.mismatches.length}):`);
    made.report.mismatches.forEach((entry) =>
        lines.push(`  ${entry.id} ${entry.version}: declared ${entry.declared}, text and list: ${entry.shown}`),
    );
    lines.push('', `not listed (${made.report.notListed.length}):`);
    made.report.notListed.forEach((entry) => lines.push(`  ${entry.id} ${entry.version}`));
    if (made.problems.length > 0) {
        lines.push('', `problems (${made.problems.length}):`);
        made.problems.forEach((problem) => lines.push(`  ${problem.message}`));
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
};

const main = (argv) => {
    const options = parseArgs(argv);
    if (options.command === 'generate') return generate(options);
    if (options.command === 'check') return check(options);
    if (options.command === 'report') return report(options);
    process.stderr.write(
        'usage: node scripts/oss-licenses.js generate | check [--strict] | report   (see the head of the file)\n',
    );
    return 2;
};

if (require.main === module) {
    try {
        process.exit(main(process.argv.slice(2)));
    } catch (error) {
        process.stderr.write(`oss-licenses: ${error.message}\n`);
        process.exit(1);
    }
}

module.exports = { main, make, inputMarks, importedPackages, productionClosure, checkManual, FILES };
