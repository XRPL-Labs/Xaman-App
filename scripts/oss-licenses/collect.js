/**
 * The collectors of scripts/oss-licenses.js (issue 645): what ships in the app, with its licence texts.
 *
 *   npm packages  : the packages that Metro puts in the JS bundle (from the source maps) + package-lock.json
 *   iOS pods      : ios/Podfile.lock + the licence files in ios/Pods and in the packages of the local pods
 *   Android       : the release runtime classpath (classpath.init.gradle) + POM files + files inside jar / aar
 *   hand-kept     : scripts/oss-licenses/manual.json (vendored code, prebuilt binaries, fonts, data, icons)
 *
 * Each collector returns records { id, name, version, declared, texts: [{ from, text }], platform, kind } and
 * adds to `problems` when a component has no usable licence text. Nothing is guessed: a missing text is a problem
 * until manual.json names a text for it.
 */
const fs = require('node:fs');
const path = require('node:path');

const {
    normalizeText,
    isLicenceFileName,
    canonicalLicenceName,
    detectLicences,
    referencedLicences,
} = require('./text');
const { openZip } = require('./zip');

const readText = (file) => normalizeText(fs.readFileSync(file, 'utf8'));

/** The same order on every machine: by code unit, not by the language of the machine. */
const compareText = (a, b) => {
    if (a < b) return -1;
    return a > b ? 1 : 0;
};
/** Without regard to capitals first, then with: `boost`, `Closed`, `Firebase`. */
const compareNames = (a, b) => compareText(a.toLowerCase(), b.toLowerCase()) || compareText(a, b);

/** The names in a folder, sorted: the order that the system gives is not the same on every machine. */
const listNames = (dir) => fs.readdirSync(dir).sort(compareText);

/* hand-kept overrides ==================================================================== */

/** A pattern of manual.json: an exact id, or an id that ends with `*`. */
const matches = (pattern, id) => (pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id);

const findOverride = (table, id) => {
    if (!table) return null;
    if (table[id]) return { key: id, ...table[id] };
    const key = Object.keys(table)
        .filter((pattern) => matches(pattern, id))
        .sort((a, b) => b.length - a.length)[0];
    return key ? { key, ...table[key] } : null;
};

const notListed = (manual, id) => (manual.notListed || []).find((entry) => matches(entry.match, id)) || null;

/* npm ==================================================================== */

/** `node_modules/a/node_modules/@scope/b/lib/x.js` → `node_modules/a/node_modules/@scope/b` */
const packagePathOf = (file) => {
    const normal = file.replace(/\\/g, '/');
    // from the first node_modules: a source map can hold absolute paths
    const first = normal.indexOf('node_modules/');
    if (first < 0) return null;
    const last = normal.lastIndexOf('node_modules/');
    const rest = normal.slice(last + 'node_modules/'.length).split('/');
    const scoped = rest[0].startsWith('@');
    if (rest.length < (scoped ? 3 : 2)) return null;
    const name = scoped ? `${rest[0]}/${rest[1]}` : rest[0];
    return `${normal.slice(first, last)}node_modules/${name}`;
};

/** The packages in a Metro source map: { 'node_modules/x': true } */
const packagesOfSourceMap = (map) => {
    const found = new Set();
    const visit = (sources) => {
        (sources || []).forEach((source) => {
            const packagePath = packagePathOf(String(source));
            if (packagePath) found.add(packagePath);
        });
    };
    visit(map.sources);
    (map.sections || []).forEach((section) => visit(section.map && section.map.sources));
    return [...found].sort();
};

const declaredOfPackageJson = (pkg) => {
    const one = (value) => (value && typeof value === 'object' ? value.type || value.name : value);
    if (pkg.license) return one(pkg.license) || null;
    if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
        return pkg.licenses.map(one).filter(Boolean).join(' OR ');
    }
    return null;
};

const licenceFilesIn = (dir) =>
    listNames(dir)
        .filter((name) => isLicenceFileName(name) && fs.statSync(path.join(dir, name)).isFile())
        .sort(compareNames);

/**
 * Some packages have their licence text only in the README, under a "License" heading.
 * The part from that heading to the next heading is taken when it holds a known licence text.
 */
const licenceSectionOfReadme = (dir) => {
    const file = listNames(dir).find((name) => /^readme(?:\.md|\.markdown|\.txt)?$/i.test(name));
    if (!file) return null;
    const lines = readText(path.join(dir, file)).split('\n');
    const isHeading = (index) =>
        /^#{1,6}\s*\S/.test(lines[index]) ||
        (/^\S/.test(lines[index]) && /^(?:-{3,}|={3,})\s*$/.test(lines[index + 1] || ''));
    let start = -1;
    lines.forEach((line, index) => {
        if (isHeading(index) && /^#{0,6}\s*(?:the\s+)?licen[cs]e\b/i.test(line)) start = index;
    });
    if (start < 0) return null;
    let end = lines.length;
    for (let index = start + 2; index < lines.length; index++) {
        if (isHeading(index)) {
            end = index;
            break;
        }
    }
    const text = normalizeText(lines.slice(start, end).join('\n'));
    return detectLicences(text).length > 0 ? { file, text } : null;
};

/** Licences with one fixed text for every user: the name is enough to take the text from texts/. */
const FIXED_TEXT = ['Apache-2.0', 'CC0-1.0', 'EPL-1.0', 'MPL-2.0', 'BSL-1.0', 'Unlicense'];

const fixedTextOf = (root, declared) => {
    const id = canonicalLicenceName(declared);
    if (!id || !FIXED_TEXT.includes(id)) return null;
    const file = `scripts/oss-licenses/texts/${id}.txt`;
    return fs.existsSync(path.join(root, file)) ? { from: file, text: readText(path.join(root, file)) } : null;
};

/**
 * A notice is not a licence text. When the files of a component do not hold the text of its declared licence and
 * that licence has one fixed text, the fixed text goes first. The same rule for npm packages, pods and Android
 * libraries.
 */
const addFixedText = (root, declaredNames, texts) => {
    const held = texts.flatMap((entry) => detectLicences(entry.text));
    declaredNames.forEach((name) => {
        const fixed = fixedTextOf(root, name);
        if (fixed && !held.includes(canonicalLicenceName(name)) && !texts.some((entry) => entry.text === fixed.text)) {
            texts.unshift(fixed);
        }
    });
    return texts;
};

/** The texts that a hand-kept override gives: files of this repository, or the licence files of an npm package. */
const textsOfOverride = (root, override, problems, id) => {
    const texts = [];
    (override.texts || []).forEach((file) => {
        const full = path.join(root, file);
        if (!fs.existsSync(full)) {
            problems.push({ id, message: `manual.json names the text file ${file}, and it is not there` });
            return;
        }
        texts.push({ from: file, text: readText(full) });
    });
    if (override.textFrom) {
        const [kind, name] = override.textFrom.split(/:(.*)/);
        if (kind !== 'npm') {
            problems.push({
                id,
                message: `manual.json: textFrom ${override.textFrom} is not known (use npm:<package>)`,
            });
        } else {
            const dir = path.join(root, 'node_modules', name);
            if (!fs.existsSync(dir)) {
                problems.push({
                    id,
                    message: `manual.json takes the text from ${name}, and that package is not installed`,
                });
            } else {
                licenceFilesIn(dir).forEach((file) => {
                    texts.push({ from: `node_modules/${name}/${file}`, text: readText(path.join(dir, file)) });
                });
            }
        }
    }
    return texts;
};

/** One installed npm package as a record. `packagePath` is relative to the repository root. */
const describeNpmPackage = (root, packagePath, manual, problems) => {
    const dir = path.join(root, packagePath);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const id = `npm:${pkg.name}`;
    const override = findOverride(manual.npm, pkg.name);

    const declared = (override && override.licence) || declaredOfPackageJson(pkg);
    let texts = licenceFilesIn(dir).map((file) => ({
        from: `${packagePath}/${file}`,
        text: readText(path.join(dir, file)),
    }));
    let byHand = null;
    if (texts.length === 0) {
        const section = licenceSectionOfReadme(dir);
        if (section) texts = [{ from: `${packagePath}/${section.file} (licence part)`, text: section.text }];
    }
    if (texts.length === 0 && override && (override.texts || override.textFrom)) {
        texts = textsOfOverride(root, override, problems, id);
        byHand = override.reason || 'no reason given';
    }
    const before = texts.length;
    texts = addFixedText(root, declared ? [declared] : [], texts);
    if (before === 0 && texts.length > 0 && override && override.licence) {
        byHand = override.reason || 'no reason given';
    }

    if (texts.length === 0) {
        problems.push({
            id,
            message: `${pkg.name}@${pkg.version} (${packagePath}) has no licence file. Name a text for it in scripts/oss-licenses/manual.json ("npm")`,
        });
    }
    return { id, name: pkg.name, version: pkg.version, declared, texts, kind: 'npm', byHand, path: packagePath };
};

/**
 * The npm packages of the JS bundles.
 * `bundled` is { 'node_modules/x': 'ios' | 'android' | 'both' }.
 */
const collectNpm = (root, bundled, manual, problems) =>
    Object.keys(bundled)
        .sort()
        .map((packagePath) => {
            if (!fs.existsSync(path.join(root, packagePath, 'package.json'))) {
                problems.push({
                    id: `npm:${packagePath}`,
                    message: `${packagePath} is in the bundle list and is not installed (run npm ci)`,
                });
                return null;
            }
            return { ...describeNpmPackage(root, packagePath, manual, problems), platform: bundled[packagePath] };
        })
        .filter(Boolean);

/** The npm package that holds `dir` (a pod or a Gradle project inside node_modules), relative to root. */
const npmPackageOfDir = (root, dir) => {
    let current = path.resolve(root, dir);
    const top = path.resolve(root);
    while (current.startsWith(top) && current !== top) {
        const relative = path.relative(top, current).replace(/\\/g, '/');
        if (fs.existsSync(path.join(current, 'package.json')) && packagePathOf(`${relative}/x`) === relative) {
            return relative;
        }
        current = path.dirname(current);
    }
    return null;
};

/* iOS ==================================================================== */

const parsePodfileLock = (content) => {
    const pods = {};
    const external = {};
    const checksums = [];
    let section = null;
    let currentExternal = null;
    content.split('\n').forEach((line) => {
        const head = line.match(/^([A-Z][A-Z ]+):\s*$/);
        if (head) {
            [, section] = head;
            return;
        }
        if (section === 'PODS') {
            const pod = line.match(/^ {2}- "?([^\s"(]+) \(([^)]+)\)"?:?$/);
            if (pod) {
                const name = pod[1].split('/')[0];
                if (!pods[name]) [, , pods[name]] = pod;
            }
        } else if (section === 'EXTERNAL SOURCES') {
            const name = line.match(/^ {2}"?([^\s":]+)"?:$/);
            if (name) {
                [, currentExternal] = name;
                external[currentExternal] = {};
                return;
            }
            const value = line.match(/^ {4}:(\w+): "?([^"]+)"?$/);
            if (value && currentExternal) {
                const [, key, text] = value;
                external[currentExternal][key] = text;
            }
        } else if (section === 'SPEC CHECKSUMS') {
            const name = line.match(/^ {2}"?([^\s":]+)"?: /);
            if (name) checksums.push(name[1]);
        }
    });
    return {
        pods,
        external,
        names: checksums.sort(compareNames),
    };
};

const unescapeXml = (text) =>
    text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, String.fromCharCode(39))
        .replace(/&amp;/g, '&');

/** The acknowledgements file that CocoaPods makes: { PodName: { licence, text } }. */
const parseAcknowledgements = (xml) => {
    const out = {};
    xml.split('<dict>').forEach((block) => {
        const value = (key) => {
            const hit = block.match(new RegExp(`<key>${key}</key>\\s*<string>([\\s\\S]*?)</string>`));
            return hit ? unescapeXml(hit[1]) : null;
        };
        const title = value('Title');
        const text = value('FooterText');
        if (title && text && value('License')) out[title] = { licence: value('License'), text: normalizeText(text) };
    });
    return out;
};

const ACKNOWLEDGEMENTS = 'ios/Pods/Target Support Files/Pods-Xaman/Pods-Xaman-acknowledgements.plist';

/**
 * The licence texts of a pod, from the first place that has one:
 *   1. licence files in ios/Pods/<name> (pods from the CocoaPods repository),
 *   2. licence files in the folder of a local pod, else the texts of the npm package that holds it,
 *   3. the text that CocoaPods put in its acknowledgements file (a licence file at another place in the pod),
 *   4. a text that manual.json names, 5. the fixed text of the declared licence.
 */
const collectPods = (root, manual, problems) => {
    const iosDir = path.join(root, 'ios');
    const lock = parsePodfileLock(fs.readFileSync(path.join(iosDir, 'Podfile.lock'), 'utf8'));
    const podsDir = path.join(iosDir, 'Pods');
    const acknowledgements = fs.existsSync(path.join(root, ACKNOWLEDGEMENTS))
        ? parseAcknowledgements(fs.readFileSync(path.join(root, ACKNOWLEDGEMENTS), 'utf8'))
        : {};
    const records = [];

    lock.names.forEach((name) => {
        const id = `pod:${name}`;
        const version = lock.pods[name] || '';
        const kept = notListed(manual, id);
        if (kept) {
            records.push({ id, name, version, kind: 'pod', platform: 'ios', notListed: kept.reason });
            return;
        }
        const override = findOverride(manual.pods, name);

        let declared = null;
        const podspec = path.join(podsDir, 'Local Podspecs', `${name}.podspec.json`);
        if (fs.existsSync(podspec)) {
            const spec = JSON.parse(fs.readFileSync(podspec, 'utf8'));
            declared =
                spec.license && typeof spec.license === 'object' ? spec.license.type || null : spec.license || null;
        }
        if (!declared && acknowledgements[name]) declared = acknowledgements[name].licence;

        let texts = [];
        let byHand = null;
        const own = path.join(podsDir, name);
        if (fs.existsSync(own)) {
            texts = licenceFilesIn(own).map((file) => ({
                from: `ios/Pods/${name}/${file}`,
                text: readText(path.join(own, file)),
            }));
        }
        const source = lock.external[name];
        if (texts.length === 0 && source && source.path) {
            const local = path.join(iosDir, source.path);
            if (fs.existsSync(local) && fs.statSync(local).isDirectory()) {
                const relative = path.relative(root, local).replace(/\\/g, '/');
                texts = licenceFilesIn(local).map((file) => ({
                    from: `${relative}/${file}`,
                    text: readText(path.join(local, file)),
                }));
            }
            const packagePath = texts.length === 0 ? npmPackageOfDir(root, path.join('ios', source.path)) : null;
            if (packagePath) {
                const record = describeNpmPackage(root, packagePath, manual, []);
                texts = record.texts;
                declared = declared || record.declared;
                byHand = record.byHand;
            }
        }
        if (texts.length === 0 && acknowledgements[name]) {
            texts = [{ from: `${ACKNOWLEDGEMENTS} (${name})`, text: acknowledgements[name].text }];
        }
        if (texts.length === 0 && override && (override.texts || override.textFrom)) {
            texts = textsOfOverride(root, override, problems, id);
            byHand = override.reason || 'no reason given';
        }
        if (override && override.licence) declared = override.licence;
        texts = addFixedText(root, declared ? [declared] : [], texts);

        if (texts.length === 0) {
            problems.push({
                id,
                message: `pod ${name} ${version} (${declared || 'no licence named'}) has no licence text in ios/Pods/${name} or in its package. Name a text for it in scripts/oss-licenses/manual.json ("pods")`,
            });
        }
        records.push({ id, name, version, declared, texts, kind: 'pod', platform: 'ios', byHand });
    });
    return records;
};

/* Android ==================================================================== */

const xmlTag = (xml, tag) => {
    const hit = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
    return hit ? hit[1].trim() : null;
};

/** The <licenses> of a POM: [{ name, url }]. `null` when the POM has none of its own. */
const licencesOfPom = (xml) => {
    const own = xml
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<parent>[\s\S]*?<\/parent>/, '')
        .replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, '')
        .replace(/<dependencies>[\s\S]*?<\/dependencies>/g, '')
        .replace(/<build>[\s\S]*?<\/build>/g, '')
        .replace(/<profiles>[\s\S]*?<\/profiles>/g, '');
    const block = xmlTag(own, 'licenses');
    if (block === null) return null;
    return [...block.matchAll(/<license>([\s\S]*?)<\/license>/g)].map((hit) => ({
        name: (xmlTag(hit[1], 'name') || '').replace(/\s+/g, ' '),
        url: xmlTag(hit[1], 'url') || '',
    }));
};

const parentOfPom = (xml) => {
    const parent = xmlTag(xml.replace(/<!--[\s\S]*?-->/g, ''), 'parent');
    if (!parent) return null;
    return { group: xmlTag(parent, 'groupId'), name: xmlTag(parent, 'artifactId'), version: xmlTag(parent, 'version') };
};

/** `<cache>/group/name/version/<hash>/file.pom` in a Gradle module cache. */
const findCachedPom = (cacheRoot, { group, name, version }) => {
    const dir = path.join(cacheRoot, group, name, version);
    if (!fs.existsSync(dir)) return null;
    let found = null;
    listNames(dir).forEach((hash) => {
        const inner = path.join(dir, hash);
        if (!fs.statSync(inner).isDirectory()) return;
        listNames(inner).forEach((file) => {
            if (file.endsWith('.pom')) found = path.join(inner, file);
        });
    });
    return found;
};

/** In the Gradle cache the POM of a module is in a folder next to the folder of its jar / aar. */
const pomNextTo = (artifactFile) => {
    if (!artifactFile) return null;
    const versionDir = path.dirname(path.dirname(artifactFile));
    if (!fs.existsSync(versionDir)) return null;
    let found = null;
    listNames(versionDir).forEach((hash) => {
        const inner = path.join(versionDir, hash);
        if (!fs.statSync(inner).isDirectory()) return;
        listNames(inner).forEach((file) => {
            if (file.endsWith('.pom')) found = path.join(inner, file);
        });
    });
    return found;
};

/** The licences of a module: its own POM, else the POM of the nearest parent that names licences. */
const resolvePomLicences = (pomFile, readPom = (file) => fs.readFileSync(file, 'utf8'), findPom = findCachedPom) => {
    let file = pomFile;
    for (let depth = 0; file && depth < 8; depth++) {
        const xml = readPom(file);
        const own = licencesOfPom(xml);
        if (own && own.length > 0) return own;
        const parent = parentOfPom(xml);
        if (!parent) return [];
        // the cache root is five folders up from a POM file
        const cacheRoot = path.resolve(path.dirname(file), '..', '..', '..', '..');
        file = findPom(cacheRoot, parent);
    }
    return [];
};

/** Licence and notice files inside a jar or an aar (and inside the classes.jar of an aar). */
const licenceFilesOfArchive = (file, label) => {
    const out = [];
    const visit = (zip, prefix) => {
        zip.names
            // at any place in the archive: a library can carry the notice of a part next to that part
            .filter((name) => !name.endsWith('/') && isLicenceFileName(path.posix.basename(name)))
            .filter((name) => !/^third_party_licenses\./.test(path.posix.basename(name)))
            .sort()
            .forEach((name) => {
                const text = normalizeText(zip.read(name).toString('utf8'));
                if (text.length > 0) out.push({ from: `${label}!${prefix}${name}`, text });
            });
    };
    const zip = openZip(file);
    visit(zip, '');
    if (zip.names.includes('classes.jar')) {
        try {
            visit(openZip(zip.read('classes.jar')), 'classes.jar!');
        } catch (error) {
            // an empty classes.jar is not a zip that can be read: it has no files
        }
    }
    // the same text at two places in one archive is one text
    return out.filter((entry, index) => out.findIndex((other) => other.text === entry.text) === index);
};

/**
 * The notices that Google puts inside its own libraries: third_party_licenses.json gives, for each library name,
 * the place of its text in third_party_licenses.txt.
 */
const thirdPartyNoticesOfArchive = (file) => {
    const zip = openZip(file);
    if (!zip.names.includes('third_party_licenses.json') || !zip.names.includes('third_party_licenses.txt')) return [];
    const index = JSON.parse(zip.read('third_party_licenses.json').toString('utf8'));
    const all = zip.read('third_party_licenses.txt');
    return Object.keys(index)
        .sort()
        .map((name) => {
            const { start, length } = index[name];
            return { name, text: normalizeText(all.subarray(start, start + length).toString('utf8')) };
        })
        .filter((entry) => entry.text.length > 0);
};

/** A text of the licence itself is needed when the files of the archive hold only a notice. */
const hasLicenceText = (texts) => texts.some((entry) => detectLicences(entry.text).length > 0);

/**
 * A module of the classpath that has no jar / aar. That is right for a BOM (a POM with packaging "pom") and for
 * the root of a multi-platform library, whose Gradle metadata sends every platform variant to another module
 * ("available-at": `okio` → `okio-jvm`). For every other module it means that the file is not in the Gradle
 * cache: the library would leave the list with no word, so it is a problem.
 * Returns the `group:name:version` of the modules that are right to have no file.
 */
const modulesWithoutFile = (classpath, problems) => {
    const withFile = classpath.modules.find((module) => module.files.length > 0);
    // <cache>/group/name/version/<hash>/file
    const cacheRoot = withFile ? path.resolve(path.dirname(withFile.files[0]), '..', '..', '..', '..') : null;
    const fine = [];
    classpath.modules
        .filter((module) => module.files.length === 0)
        .forEach((module) => {
            const label = `${module.group}:${module.name}:${module.version}`;
            const pom = module.pom || (cacheRoot && findCachedPom(cacheRoot, module));
            let reason = null;
            if (pom && fs.existsSync(pom)) {
                const xml = fs.readFileSync(pom, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
                if (xmlTag(xml.replace(/<parent>[\s\S]*?<\/parent>/, ''), 'packaging') === 'pom') reason = 'bom';
                const versionDir = path.dirname(path.dirname(pom));
                listNames(versionDir).forEach((hash) => {
                    const inner = path.join(versionDir, hash);
                    if (reason || !fs.statSync(inner).isDirectory()) return;
                    listNames(inner)
                        .filter((file) => file.endsWith('.module'))
                        .forEach((file) => {
                            const variants = JSON.parse(fs.readFileSync(path.join(inner, file), 'utf8')).variants || [];
                            const elsewhere = variants.filter((variant) => variant['available-at']);
                            // its own files are only sources, documents and the "common" Kotlin metadata
                            const here = variants.filter((variant) => {
                                const attributes = variant.attributes || {};
                                return (
                                    !variant['available-at'] &&
                                    (variant.files || []).length > 0 &&
                                    attributes['org.gradle.category'] === 'library' &&
                                    attributes['org.jetbrains.kotlin.platform.type'] !== 'common'
                                );
                            });
                            if (elsewhere.length > 0 && here.length === 0) reason = 'metadata';
                        });
                });
            }
            if (reason) {
                fine.push(label);
            } else {
                problems.push({
                    id: `maven:${module.group}:${module.name}`,
                    message: `${label} is on the release classpath and has no jar / aar in the Gradle cache (it is not a BOM). Build the app once (or run with --online), then run the generator again`,
                });
            }
        });
    (classpath.unresolved || []).forEach((name) => {
        problems.push({ id: `maven:${name}`, message: `Gradle did not resolve ${name} on the release classpath` });
    });
    return fine.sort();
};

/**
 * `classpath` is the JSON of classpath.init.gradle:
 * { modules: [{ group, name, version, files, pom }], projects, files }.
 */
const collectAndroid = (root, classpath, manual, problems) => {
    const records = [];

    classpath.modules.forEach((module) => {
        // a module without a file (a BOM, the metadata of a multi-platform library) puts nothing in the app
        if (module.files.length === 0) return;
        const coordinate = `${module.group}:${module.name}`;
        const id = `maven:${coordinate}`;
        const label = `${coordinate}:${module.version}`;

        // the notices of other software inside this library (Google libraries)
        module.files.forEach((file) => {
            thirdPartyNoticesOfArchive(file).forEach((notice) => {
                const texts = [{ from: `${label}!third_party_licenses.txt`, text: notice.text }];
                if (detectLicences(notice.text).length === 0) {
                    // the notice names a licence and does not hold its text: the fixed text goes with it
                    referencedLicences(notice.text).forEach((licenceId) => {
                        const fixed = fixedTextOf(root, licenceId);
                        if (fixed) texts.push(fixed);
                    });
                }
                records.push({
                    id: `${id}#${notice.name}`,
                    name: notice.name,
                    version: '',
                    declared: null,
                    texts,
                    kind: 'bundled',
                    platform: 'android',
                    inside: coordinate,
                });
            });
        });

        const kept = notListed(manual, id);
        if (kept) {
            records.push({
                id,
                name: coordinate,
                version: module.version,
                kind: 'maven',
                platform: 'android',
                notListed: kept.reason,
            });
            return;
        }

        const override = findOverride(manual.maven, coordinate);
        const pom = module.pom || pomNextTo(module.files[0]);
        const pomLicences = pom ? resolvePomLicences(pom) : [];
        let declared =
            pomLicences.map((licence) => canonicalLicenceName(licence.name) || licence.name).join(' AND ') || null;
        if (override && override.licence) declared = override.licence;

        const texts = [];
        module.files.forEach((file) => {
            licenceFilesOfArchive(file, label).forEach((entry) => {
                if (!texts.some((other) => other.text === entry.text)) texts.push(entry);
            });
        });

        let byHand = null;
        if (override && (override.texts || override.textFrom)) {
            const extra = textsOfOverride(root, override, problems, id);
            extra.forEach((entry) => {
                if (!texts.some((other) => other.text === entry.text)) texts.push(entry);
            });
            byHand = override.reason || 'no reason given';
        }

        // the POM (or manual.json) names a licence that has one fixed text: take that text when the files of the
        // archive do not hold it (a notice of a part under another licence is not the licence text)
        addFixedText(
            root,
            override && override.licence ? [override.licence] : pomLicences.map((licence) => licence.name),
            texts,
        );
        if (override && override.licence && !byHand) byHand = override.reason || 'no reason given';

        if (!hasLicenceText(texts)) {
            const named =
                pomLicences.map((licence) => `${licence.name} <${licence.url}>`).join(', ') || 'no licence in the POM';
            problems.push({
                id,
                message: `${label} (${named}) has no licence text in its files. Name a text for it in scripts/oss-licenses/manual.json ("maven"), or list it under "notListed"`,
            });
        }
        records.push({
            id,
            name: coordinate,
            version: module.version,
            declared,
            texts,
            kind: 'maven',
            platform: 'android',
            byHand,
        });
    });

    // the Gradle projects are the Android side of npm packages
    (classpath.projects || []).forEach((project) => {
        const packagePath = npmPackageOfDir(root, project.dir);
        if (!packagePath) {
            problems.push({
                id: `project:${project.path}`,
                message: `the Gradle project ${project.path} is not inside an npm package`,
            });
            return;
        }
        records.push({
            ...describeNpmPackage(root, packagePath, manual, problems),
            platform: 'android',
            gradleProject: project.path,
        });
    });

    return records;
};

/* hand-kept components ==================================================================== */

const collectManual = (root, manual, problems) =>
    (manual.components || []).map((entry) => {
        const id = `manual:${entry.name}`;
        const texts = [];
        (entry.texts || []).forEach((file) => {
            if (file.startsWith('npm:')) {
                // the licence files of an installed npm package
                texts.push(...textsOfOverride(root, { textFrom: file }, problems, id));
                return;
            }
            const full = path.join(root, file);
            if (!fs.existsSync(full)) {
                problems.push({ id, message: `${entry.name}: the text file ${file} is not there` });
                return;
            }
            texts.push({ from: file, text: readText(full) });
        });
        if (texts.length === 0) {
            problems.push({ id, message: `${entry.name}: manual.json names no licence text` });
        }
        if (!['ios', 'android', 'both'].includes(entry.platform)) {
            problems.push({ id, message: `${entry.name}: platform must be ios, android or both` });
        }
        return {
            id,
            name: entry.name,
            version: entry.version || '',
            declared: entry.licence || null,
            copyright: entry.copyright || null,
            texts,
            kind: entry.kind || 'vendored',
            platform: entry.platform,
            // code inside a binary of another party: not a component of this app (scope.js, issue 678)
            scope: entry.scope || null,
            // a text file of scripts/oss-licenses/texts was put there by hand; a file of the repository was not
            byHand: (entry.texts || []).some((file) => file.startsWith('scripts/oss-licenses/texts/upstream/'))
                ? entry.origin || 'hand-kept'
                : null,
        };
    });

module.exports = {
    matches,
    findOverride,
    notListed,
    packagePathOf,
    packagesOfSourceMap,
    declaredOfPackageJson,
    describeNpmPackage,
    collectNpm,
    npmPackageOfDir,
    parsePodfileLock,
    parseAcknowledgements,
    licenceSectionOfReadme,
    modulesWithoutFile,
    compareText,
    compareNames,
    collectPods,
    licencesOfPom,
    parentOfPom,
    resolvePomLicences,
    licenceFilesOfArchive,
    thirdPartyNoticesOfArchive,
    collectAndroid,
    collectManual,
    FIXED_TEXT,
};
