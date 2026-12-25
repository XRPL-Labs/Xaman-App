/**
 * From the records of the collectors to the data file of the app (issue 645).
 *
 * The data file (src/screens/Settings/OpenSourceLicenses/licenses.json):
 *   chunks      : { id: paragraph } paragraphs of licence texts, each one stored once
 *   texts       : { id: [chunk ids] } a licence text is its chunks put together, nothing is lost
 *   components  : { n: name, v: version, l: licence, c: [copyright lines], t: [text ids], p: ios | android | both,
 *                   k: kind, i: [libraries that hold it] }
 *
 * Many components have the same licence text, and many texts differ only in the copyright line: with chunks the
 * same paragraph is in the file once.
 *
 * An id is the start of the hash of the content, and `serialize` writes the chunks and the texts sorted by the
 * characters of the id. So a new component adds lines and changes no other line of this file.
 */
const crypto = require('node:crypto');

const { hashText, chooseLicence, extractCopyright } = require('./text');

const FORMAT = 2;
const SEE_TEXT = 'See the text';

const compare = (a, b) => {
    if (a < b) return -1;
    return a > b ? 1 : 0;
};

/** Pieces of a text that give the text again when put together: a paragraph with the empty lines after it. */
const chunksOf = (text) => text.match(/[^\n][\s\S]*?(?:\n{2,}|$)|\n+/g) || [];

const mergePlatform = (a, b) => (a === b ? a : 'both');

/**
 * Short ids for the chunks: the first characters of the hash, as many as are needed to keep them all different
 * (8, or more when two chunks start the same).
 */
const chunkIds = (chunks) => {
    const hashes = chunks.map((chunk) => crypto.createHash('sha256').update(chunk, 'utf8').digest('hex'));
    for (let length = 8; length < 64; length += 2) {
        const ids = hashes.map((hash) => hash.slice(0, length));
        if (new Set(ids).size === new Set(hashes).size) {
            return ids;
        }
    }
    return hashes;
};

/**
 * The notices inside libraries have a name and no version, and the same name comes with other texts from other
 * libraries ("Kotlin" four times). Rows that look the same and open other texts do not help: they become one
 * entry with all texts and all libraries that hold it.
 */
const joinBundled = (records) => {
    const joined = new Map();
    const out = [];
    records.forEach((record) => {
        if (record.kind !== 'bundled' || record.notListed) {
            out.push(record);
            return;
        }
        const existing = joined.get(record.name);
        if (!existing) {
            const first = { ...record, texts: [...record.texts], insideAll: [record.inside] };
            joined.set(record.name, first);
            out.push(first);
            return;
        }
        record.texts.forEach((entry) => {
            if (!existing.texts.some((other) => other.text === entry.text)) existing.texts.push(entry);
        });
        if (!existing.insideAll.includes(record.inside)) existing.insideAll.push(record.inside);
    });
    joined.forEach((record) => {
        // the same texts in the same order, whatever library came first
        record.texts.sort((a, b) => compare(hashText(a.text), hashText(b.text)));
    });
    return out;
};

/**
 * Records (see collect.js) → { data, report, problems }.
 * Records with `notListed` are not in the data: they are in the report.
 */
const buildData = (allRecords, options = {}) => {
    const problems = [];
    const merged = new Map();
    const report = { mismatches: [], byHand: [], notListed: [], noNotice: [], counts: {} };
    // issue 678: a licence that asks for no notice in a compiled app (scope.js)
    const needsNotice = options.needsNotice || (() => true);

    joinBundled(allRecords).forEach((record) => {
        if (record.notListed) {
            report.notListed.push({
                id: record.id,
                name: record.name,
                version: record.version,
                reason: record.notListed,
            });
            return;
        }
        const texts = (record.texts || []).map((entry) => entry.text);
        if (texts.length === 0) {
            // the collector gave the problem already
            return;
        }
        const chosen = chooseLicence(record.declared, texts);
        const { mismatch } = chosen;
        // a notice inside a library has a name and a text, and no licence name. When its text is not one plain
        // licence text, no id is right for it: the text says it
        const licence = chosen.licence || (record.kind === 'bundled' ? SEE_TEXT : null);
        if (!licence) {
            problems.push({
                id: record.id,
                message: `${record.name} ${record.version}: the licence has no name (no declared licence, and the text is not one known licence)`,
            });
            return;
        }
        if (!needsNotice(licence, texts)) {
            report.noNotice.push({ id: record.id, name: record.name, version: record.version, licence });
            return;
        }
        if (mismatch) {
            report.mismatches.push({
                id: record.id,
                name: record.name,
                version: record.version,
                declared: mismatch,
                shown: licence,
            });
        }
        // one line for a component, also when it ships on two platforms or as a package and its native part
        const listedByHand = report.byHand.some((entry) => entry.id === record.id && entry.version === record.version);
        if (record.byHand && !listedByHand) {
            report.byHand.push({
                id: record.id,
                name: record.name,
                version: record.version,
                why: record.byHand,
                from: record.texts.map((entry) => entry.from),
            });
        }

        const copyright = [];
        (record.copyright || texts.flatMap((text) => extractCopyright(text))).forEach((line) => {
            if (!copyright.includes(line)) copyright.push(line);
        });

        const hashes = texts.map(hashText);
        const key = [record.name, record.version, licence, hashes.join('+')].join('\u0000');
        const inside = record.insideAll || (record.inside ? [record.inside] : []);
        const existing = merged.get(key);
        if (existing) {
            existing.platform = mergePlatform(existing.platform, record.platform);
            inside.forEach((library) => {
                if (!existing.inside.includes(library)) existing.inside.push(library);
            });
            // a package of the JS bundle that is also a native module stays an npm package
            if (existing.kind !== 'npm' && record.kind === 'npm') existing.kind = 'npm';
            return;
        }
        merged.set(key, {
            name: record.name,
            version: record.version,
            licence,
            copyright,
            texts,
            platform: record.platform,
            kind: record.kind,
            inside: [...inside],
        });
    });

    const components = [...merged.values()].sort(
        (a, b) =>
            compare(a.name.toLowerCase(), b.name.toLowerCase()) ||
            compare(a.name, b.name) ||
            compare(a.version, b.version) ||
            compare(a.licence, b.licence) ||
            compare(a.texts.map(hashText).join('+'), b.texts.map(hashText).join('+')),
    );

    // every chunk of every text, then ids for them
    const allChunks = [];
    const seen = new Set();
    const textParts = new Map();
    components.forEach((component) => {
        component.texts.forEach((text) => {
            if (textParts.has(text)) return;
            const parts = chunksOf(text);
            if (parts.join('') !== text) {
                throw new Error('a licence text does not come back from its chunks');
            }
            textParts.set(text, parts);
            parts.forEach((part) => {
                if (!seen.has(part)) {
                    seen.add(part);
                    allChunks.push(part);
                }
            });
        });
    });
    const ids = chunkIds(allChunks);
    const idOfChunk = new Map(allChunks.map((chunk, index) => [chunk, ids[index]]));

    const chunks = {};
    [...idOfChunk.entries()]
        .sort((a, b) => compare(a[1], b[1]))
        .forEach(([chunk, id]) => {
            chunks[id] = chunk;
        });
    const texts = {};
    [...textParts.entries()]
        .map(([text, parts]) => [hashText(text), parts.map((part) => idOfChunk.get(part))])
        .sort((a, b) => compare(a[0], b[0]))
        .forEach(([id, parts]) => {
            texts[id] = parts;
        });

    const data = {
        format: FORMAT,
        chunks,
        texts,
        components: components.map((component) => {
            const out = {
                n: component.name,
                v: component.version,
                l: component.licence,
                c: component.copyright,
                t: component.texts.map(hashText),
                p: component.platform,
                k: component.kind,
            };
            if (component.inside.length > 0) out.i = component.inside.sort();
            return out;
        }),
    };

    components.forEach((component) => {
        ['ios', 'android'].forEach((platform) => {
            if (component.platform !== platform && component.platform !== 'both') return;
            const key = `${component.kind} ${platform}`;
            report.counts[key] = (report.counts[key] || 0) + 1;
        });
    });

    return { data, report, problems };
};

/** One chunk, one text and one component on a line; the chunks and the texts sorted by id. */
const serialize = (data) => {
    // sorted here, by the characters of the id: an object gives its keys that are whole numbers first, in number
    // order, and an id of only digits is such a key
    const entries = (object) =>
        Object.keys(object)
            .sort(compare)
            .map((key) => `${JSON.stringify(key)}: ${JSON.stringify(object[key])}`)
            .join(',\n');
    return [
        '{',
        `"format": ${JSON.stringify(data.format)},`,
        '"chunks": {',
        entries(data.chunks),
        '},',
        '"texts": {',
        entries(data.texts),
        '},',
        '"components": [',
        data.components.map((item) => JSON.stringify(item)).join(',\n'),
        ']',
        '}',
        '',
    ].join('\n');
};

/** The whole text with id `id` of a data file. */
const textOf = (data, id) => data.texts[id].map((chunk) => data.chunks[chunk]).join('');

module.exports = { FORMAT, SEE_TEXT, chunksOf, chunkIds, joinBundled, buildData, serialize, textOf };
