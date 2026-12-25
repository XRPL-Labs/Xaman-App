/**
 * Which shipped components the Open Source Licenses screen shows (issue 678).
 *
 * Every record of the collectors (collect.js) gets one scope:
 *   direct      something this app adds for its own functions: what we declare ourselves, or code in this
 *               repository. The screen shows these.
 *   base        the React Native platform base that every React Native app has (scope.json "base"). Not shown.
 *   transitive  what a dependency brings with it (a dependency of a dependency, a notice inside a library), also
 *               when we declare it too (scope.json "android.usedByOthers"). Not shown.
 *
 * "We declare it ourselves" is read from the files where we declare it:
 *   npm      package.json "dependencies", and the packages that the app code imports (an import is explicit use, also
 *            of a package that package.json does not name: the polyfills of node-libs-browser, xrpl-client). Only
 *            the copy at the top of node_modules: another copy deeper in the tree is there for a dependency.
 *   pods     the DEPENDENCIES of ios/Podfile.lock (the Podfile and the autolinked native modules), not the lines of
 *            scope.json "declaredForBuildSettings" (an exact line: `Firebase/Auth` is not the line `Firebase`). A pod
 *            inside an npm package has the scope of that package.
 *   Android  the first-level dependencies of :app on the release runtime classpath (android/app/build.gradle), and
 *            the Maven modules whose POM is in this repository (vendor/). Not: the lines of "android.usedByOthers"
 *            (another module of the classpath declares them too). A Gradle project has the scope of its npm package.
 *   manual   a component of manual.json is direct, unless it says "scope" (code inside a binary of another party).
 *
 * The tie rule: what the base brings is base, also when we declare it too: it ships without our line. On the npm
 * side such a package.json dependency must be named in scope.json "base.npm.declaredToo" with its reason, so that a
 * person sees it (the check fails otherwise).
 *
 * Then the licence (noticeNeededByFindings): a direct component is not shown when its licence expression asks for no
 * notice in a compiled app (scope.json "noticeNotNeeded") AND every licence text of it is recognised (it holds known
 * licences and not much more: textFindings) and holds only those licences or a licence that the expression names as
 * a choice. A text that is not recognised keeps the component (fail safe).
 */
const fs = require('node:fs');
const path = require('node:path');

const { detectLicences, LICENCE_TEXT_LENGTH } = require('./text');

const SCOPES = ['direct', 'base', 'transitive'];

const compareText = (a, b) => {
    if (a < b) return -1;
    return a > b ? 1 : 0;
};

/** `lodash/get` → `lodash`, `@scope/name/file` → `@scope/name` */
const packageNameOf = (specifier) => {
    const parts = specifier.split('/');
    return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

const closure = (edges, roots) => {
    const seen = new Set();
    const todo = [...roots];
    while (todo.length > 0) {
        const current = todo.pop();
        if (!seen.has(current)) {
            seen.add(current);
            (edges[current] || []).forEach((next) => {
                if (!seen.has(next)) todo.push(next);
            });
        }
    }
    return seen;
};

/* npm ==================================================================== */

/** Where Node finds package `name` from the package at `from` (both paths of package-lock.json). */
const resolveLockPackage = (lock, from, name) => {
    let base = from;
    for (;;) {
        const candidate = `${base ? `${base}/` : ''}node_modules/${name}`;
        if (lock[candidate]) return candidate;
        if (!base) return null;
        const cut = base.lastIndexOf('/node_modules/');
        base = cut < 0 ? '' : base.slice(0, cut);
    }
};

/**
 * The packages that `roots` (paths) need at run time, with themselves: "dependencies" and "optionalDependencies".
 * Not "peerDependencies": a peer is what the user of a package brings, not the package.
 */
const lockClosure = (lock, roots) => {
    const seen = new Set();
    const todo = roots.filter((root) => lock[root]);
    while (todo.length > 0) {
        const current = todo.pop();
        if (!seen.has(current)) {
            seen.add(current);
            const entry = lock[current];
            Object.keys({ ...(entry.dependencies || {}), ...(entry.optionalDependencies || {}) }).forEach((name) => {
                const found = resolveLockPackage(lock, current, name);
                if (found && !seen.has(found)) todo.push(found);
            });
        }
    }
    return seen;
};

/**
 * The npm side. `declared` is the list of package names that we name ourselves (package.json and imports);
 * `inPackageJson` the names of package.json "dependencies" (default: `declared`).
 * Returns { scopeOf: (packagePath) → scope, declaredInBase: [package.json names that the base brings] }.
 * An imported package that package.json does not name and that the base brings is base, with no entry needed.
 */
const npmScopes = ({ lock, scope, declared, inPackageJson = declared }) => {
    const base = lockClosure(
        lock,
        scope.base.npm.roots.map((name) => `node_modules/${name}`),
    );
    const ours = new Set(declared);
    const scopeOf = (packagePath) => {
        if (base.has(packagePath)) return 'base';
        const name = packagePath.slice('node_modules/'.length);
        if (packagePath.startsWith('node_modules/') && !name.includes('/node_modules/') && ours.has(name)) {
            return 'direct';
        }
        return 'transitive';
    };
    const declaredInBase = inPackageJson.filter(
        (name) => !scope.base.npm.roots.includes(name) && base.has(`node_modules/${name}`),
    );
    return { scopeOf, declaredInBase };
};

/** The names that we name ourselves on the npm side: package.json "dependencies" and what the app code imports. */
const declaredNpmNames = ({ packageJson, imports = [] }) =>
    [...new Set([...Object.keys(packageJson.dependencies || {}), ...imports.map(packageNameOf)])].sort(compareText);

/* pods ==================================================================== */

/**
 * ios/Podfile.lock: the edges between pods ({ pod: [pods] }, a subspec counts as its pod) and the lines of
 * DEPENDENCIES as they are written (`Firebase`, `Firebase/Auth`).
 */
const podGraph = (content) => {
    const edges = {};
    const declared = new Set();
    let section = null;
    let current = null;
    content.split('\n').forEach((line) => {
        const head = line.match(/^([A-Z][A-Z ]+):\s*$/);
        if (head) {
            [, section] = head;
            return;
        }
        if (section === 'PODS') {
            const pod = line.match(/^ {2}- "?([^\s"(]+)/);
            if (pod) {
                [current] = pod[1].split('/');
                edges[current] = edges[current] || [];
                return;
            }
            const needs = line.match(/^ {4}- "?([^\s"(]+)/);
            if (needs && current) {
                const [name] = needs[1].split('/');
                if (name !== current && !edges[current].includes(name)) edges[current].push(name);
            }
        } else if (section === 'DEPENDENCIES') {
            const pod = line.match(/^ {2}- "?([^\s"(]+)/);
            if (pod) declared.add(pod[1]);
        }
    });
    Object.keys(edges).forEach((name) => edges[name].sort(compareText));
    return { edges, declared: [...declared].sort(compareText) };
};

/**
 * The pod side. `packageOfPod` gives the npm package path of a local pod (or null), `npmScope` the scope of an npm
 * package path. Returns (podName) → scope.
 */
const podScopes = ({ graph, scope, packageOfPod, npmScope }) => {
    const basePackages = scope.base.pods.npmPackages.map((name) => `node_modules/${name}`);
    const roots = Object.keys(graph.edges).filter(
        (name) => scope.base.pods.names.includes(name) || basePackages.includes(packageOfPod(name)),
    );
    const base = closure(graph.edges, roots);
    const onlySettings = new Set(scope.declaredForBuildSettings.pods);
    // a pod is ours when one of its DEPENDENCIES lines is not a line for a build setting
    const declared = new Set(
        graph.declared.filter((line) => !onlySettings.has(line)).map((line) => line.split('/')[0]),
    );
    return (name) => {
        if (base.has(name)) return 'base';
        const packagePath = packageOfPod(name);
        if (packagePath) return npmScope(packagePath);
        return declared.has(name) ? 'direct' : 'transitive';
    };
};

/* Android ==================================================================== */

/** `group:name` of the Maven modules whose POM is in this repository (vendor/). */
const repositoryMavenModules = (root) => {
    const found = [];
    const visit = (dir) => {
        if (!fs.existsSync(dir)) return;
        fs.readdirSync(dir, { withFileTypes: true })
            .sort((a, b) => compareText(a.name, b.name))
            .forEach((entry) => {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    visit(full);
                } else if (entry.name.endsWith('.pom')) {
                    const xml = fs
                        .readFileSync(full, 'utf8')
                        .replace(/<!--[\s\S]*?-->/g, '')
                        .replace(/<dependencies>[\s\S]*?<\/dependencies>/g, '')
                        .replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, '');
                    const own = xml.replace(/<parent>[\s\S]*?<\/parent>/, '');
                    const tag = (text, name) => {
                        const hit = text.match(new RegExp(`<${name}>([^<]*)</${name}>`));
                        return hit ? hit[1].trim() : null;
                    };
                    const parent = (xml.match(/<parent>([\s\S]*?)<\/parent>/) || [])[1] || '';
                    const group = tag(own, 'groupId') || tag(parent, 'groupId');
                    const name = tag(own, 'artifactId');
                    if (group && name) found.push(`${group}:${name}`);
                }
            });
    };
    visit(path.join(root, 'vendor'));
    return [...new Set(found)].sort(compareText);
};

/**
 * The Android side. `graph` is { direct: [keys], edges: { key: [keys] } } of classpath.init.gradle, where a key is
 * `group:name` or `project:<path>`. Returns (group:name) → scope.
 */
const mavenScopes = ({ graph, scope, repositoryModules }) => {
    const base = closure(graph.edges, scope.base.maven.roots);
    const byOthers = new Set(Object.keys(scope.android.usedByOthers));
    const declared = new Set([...graph.direct, ...repositoryModules]);
    return (coordinate) => {
        if (base.has(coordinate)) return 'base';
        if (byOthers.has(coordinate)) return 'transitive';
        return declared.has(coordinate) ? 'direct' : 'transitive';
    };
};

/**
 * The first-level modules of :app that are base only because a React Native root brings them (the tie rule), not
 * because they are a root: `report` lists them, so that a person sees what the tie rule hides.
 */
const baseThroughTheTieRule = ({ graph, scope }) => {
    const base = closure(graph.edges, scope.base.maven.roots);
    return graph.direct
        .filter((coordinate) => base.has(coordinate) && !scope.base.maven.roots.includes(coordinate))
        .sort(compareText);
};

/* the scope file itself ==================================================================== */

/** The mark of the React Native files that "base.maven.roots" was read from. */
const upstreamMark = (root, files, sha) =>
    sha(
        files
            .map((file) =>
                fs.existsSync(path.join(root, file)) ? sha(fs.readFileSync(path.join(root, file))) : 'none',
            )
            .join(' '),
    );

/**
 * An entry of scope.json that names nothing that is there is a list that went stale: it fails the check. And
 * every Android line that the scope file takes out of "direct" says why.
 */
const staleEntries = ({ scope, lock, packageJson, podLock, androidGraph }) => {
    const problems = [];
    const say = (message) => problems.push({ id: 'scope.json', message: `scope.json: ${message}` });
    const graph = podGraph(podLock);
    const onClasspath = new Set([
        ...androidGraph.direct,
        ...Object.keys(androidGraph.edges),
        ...Object.values(androidGraph.edges).flat(),
    ]);
    const declaredNpm = Object.keys(packageJson.dependencies || {});
    scope.base.npm.roots.forEach((name) => {
        if (!lock[`node_modules/${name}`]) {
            say(`base.npm.roots names ${name}, and package-lock.json has no such package`);
        }
    });
    Object.keys(scope.base.npm.declaredToo || {}).forEach((name) => {
        if (!declaredNpm.includes(name)) say(`base.npm.declaredToo names ${name}, and package.json does not`);
    });
    scope.base.pods.names.forEach((name) => {
        if (!graph.edges[name]) say(`base.pods.names names ${name}, and ios/Podfile.lock has no such pod`);
    });
    scope.declaredForBuildSettings.pods.forEach((line) => {
        if (!graph.declared.includes(line)) {
            say(
                `declaredForBuildSettings.pods names ${line}, and no such line is in the DEPENDENCIES of ios/Podfile.lock`,
            );
        }
    });
    // the Android lists, only when there is a classpath to compare with (a project without Android has none)
    if (onClasspath.size > 0) {
        scope.base.maven.roots.forEach((name) => {
            if (!onClasspath.has(name)) {
                say(`base.maven.roots names ${name}, and it is not on the release runtime classpath`);
            }
        });
        Object.keys(scope.android.usedByOthers).forEach((name) => {
            if (!androidGraph.direct.includes(name)) {
                say(`android.usedByOthers names ${name}, and android/app/build.gradle does not declare it`);
            } else if (!Object.entries(androidGraph.edges).some(([from, to]) => from !== name && to.includes(name))) {
                say(`android.usedByOthers names ${name}, and no other module or project of the classpath declares it`);
            }
        });
    }
    Object.entries(scope.android.usedByOthers).forEach(([name, reason]) => {
        if (typeof reason !== 'string' || reason.trim().length < 10) {
            say(`android.usedByOthers.${name} needs its reason (what declares it)`);
        }
    });
    return problems;
};

/* the notice duty ==================================================================== */

/**
 * A licence expression as a tree: { id } | { op: 'AND' | 'OR', parts: [...] }. `X WITH Y` is one id. Returns null
 * for an expression that can not be read (unbalanced parentheses, an operator without a part).
 */
const parseExpression = (licence) => {
    // words and parentheses; the words between two operators are one id ("BSD License", "X WITH Y")
    const OPERATORS = ['AND', 'OR', '(', ')'];
    const tokens = [];
    String(licence || '')
        .split(/(\(|\))|\s+/)
        .filter(Boolean)
        .forEach((word) => {
            const last = tokens[tokens.length - 1];
            if (OPERATORS.includes(word) || last === undefined || OPERATORS.includes(last)) {
                tokens.push(word);
            } else {
                tokens[tokens.length - 1] = `${last} ${word}`;
            }
        });
    let at = 0;
    const parse = (op, next) => () => {
        const parts = [next()];
        while (tokens[at] === op) {
            at += 1;
            parts.push(next());
        }
        if (parts.some((part) => part === null)) return null;
        return parts.length === 1 ? parts[0] : { op, parts };
    };
    let parseOr;
    const atom = () => {
        const token = tokens[at];
        if (token === undefined || token === ')' || token === 'AND' || token === 'OR') return null;
        at += 1;
        if (token !== '(') return { id: token };
        const inner = parseOr();
        if (tokens[at] !== ')') return null;
        at += 1;
        return inner;
    };
    const parseAnd = parse('AND', atom);
    parseOr = parse('OR', parseAnd);
    const tree = parseOr();
    return tree && at === tokens.length ? tree : null;
};

const idsOf = (tree) => (tree.id ? [tree.id] : tree.parts.flatMap(idsOf));

const freeOf = (tree, free) => {
    if (tree.id) return free.has(tree.id);
    return tree.op === 'AND'
        ? tree.parts.every((part) => freeOf(part, free))
        : tree.parts.some((part) => freeOf(part, free));
};

/**
 * Does a licence expression ask for a notice in a compiled app? `table` is scope.json "noticeNotNeeded".
 * 'A OR B': no notice when one choice needs none. 'A AND B': no notice only when no part needs one. Parentheses
 * nest. A name that is not a licence id ("See the text") or an expression that can not be read needs one.
 */
const noticeNeeded = (licence, table) => {
    const tree = parseExpression(licence);
    return !tree || !freeOf(tree, new Set(Object.keys((table && table.licences) || {})));
};

// room for the copyright lines and a short heading next to the licence texts in one file
const TEXT_SLACK = 800;

/**
 * What a text holds: { found: [licence ids], recognised }. Recognised = it holds known licences and not much more:
 * its length is at most the length of those licence texts and the slack. A file with a known licence and a text that
 * the generator does not know (an LGPL or OFL text next to a CC0 one) is longer: not recognised.
 */
const textFindings = (text) => {
    const found = detectLicences(text);
    const room = found.reduce((sum, id) => sum + (LICENCE_TEXT_LENGTH[id] || 0), TEXT_SLACK);
    return {
        found,
        recognised: found.length > 0 && found.every((id) => LICENCE_TEXT_LENGTH[id]) && String(text).length <= room,
    };
};

/**
 * The rule for a component (fail safe): no notice only when its licence expression asks for none, and every text of
 * it is recognised and holds only licences that ask for none or that the expression names (the text of the other
 * choice of an OR). `findings` are the textFindings of its texts.
 */
const noticeNeededByFindings = (licence, findings, table) => {
    if (noticeNeeded(licence, table)) return true;
    const named = new Set(idsOf(parseExpression(licence)));
    const free = new Set(Object.keys(table.licences));
    return (
        findings.length === 0 ||
        findings.some((entry) => !entry.recognised || entry.found.some((id) => !free.has(id) && !named.has(id)))
    );
};

const noticeNeededFor = (licence, texts, table) => noticeNeededByFindings(licence, texts.map(textFindings), table);

/* all records ==================================================================== */

/**
 * Gives every record its scope. `inputs`: { root, scope, lock (packages of package-lock.json), packageJson,
 * podLock (text of ios/Podfile.lock), podPackages ({ pod: npm package path }), androidGraph }.
 * Returns the records with `scope`, and the problems of the scope file.
 */
const classify = (records, inputs) => {
    const { scope } = inputs;
    const problems = staleEntries(inputs);
    const npm = npmScopes({
        lock: inputs.lock,
        scope,
        declared: declaredNpmNames(inputs),
        inPackageJson: declaredNpmNames({ packageJson: inputs.packageJson }),
    });
    npm.declaredInBase
        .filter((name) => !(scope.base.npm.declaredToo || {})[name])
        .forEach((name) => {
            problems.push({
                id: `npm:${name}`,
                message: `package.json names ${name}, and React Native brings it too, so it is not shown: say why in scope.json "base.npm.declaredToo", or take it out of package.json`,
            });
        });
    const podScope = podScopes({
        graph: podGraph(inputs.podLock),
        scope,
        packageOfPod: (name) => (inputs.podPackages || {})[name] || null,
        npmScope: npm.scopeOf,
    });
    const mavenScope = mavenScopes({
        graph: inputs.androidGraph,
        scope,
        repositoryModules: repositoryMavenModules(inputs.root),
    });

    const out = records.map((record) => {
        let value;
        if (record.kind === 'npm') {
            value = npm.scopeOf(record.path);
        } else if (record.kind === 'pod') {
            value = podScope(record.name);
        } else if (record.kind === 'maven') {
            value = mavenScope(record.name);
        } else if (record.kind === 'bundled') {
            // a notice of other software inside a library
            value = 'transitive';
        } else {
            value = record.scope || 'direct';
            if (!SCOPES.includes(value)) {
                problems.push({
                    id: record.id,
                    message: `${record.name}: "scope" in manual.json must be ${SCOPES.join(', ')}`,
                });
            }
        }
        return { ...record, scope: value };
    });
    return { records: out, problems };
};

module.exports = {
    SCOPES,
    packageNameOf,
    resolveLockPackage,
    lockClosure,
    npmScopes,
    declaredNpmNames,
    podGraph,
    podScopes,
    repositoryMavenModules,
    mavenScopes,
    baseThroughTheTieRule,
    upstreamMark,
    staleEntries,
    parseExpression,
    noticeNeeded,
    textFindings,
    noticeNeededByFindings,
    noticeNeededFor,
    classify,
};
