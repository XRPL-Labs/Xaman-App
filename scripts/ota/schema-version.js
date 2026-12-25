/* eslint-disable no-console */

/*
   Over-the-air updates: the datastore schema version of a bundle.

   The datastore schema and its migrations are JS (src/store/models/schemas). A bundle opens a datastore of its
   own schema version or an older one (it migrates that). It can NOT open a datastore of a higher version: the app
   then shows the "Update needed" screen and waits for a version that can (src/store/storage.ts,
   DatastoreNewerThanCodeError). So before devices go back to another bundle (an update is revoked or rolled back,
   an update or a store build replaces a newer one), compare the two:

     node scripts/ota/schema-version.js                              the highest schema version of this checkout
     node scripts/ota/schema-version.js --commit <rev>               the same for a commit
     node scripts/ota/schema-version.js --check-rollback --from <rev> --to <rev>
                                                                     --from  what devices run now (the update to revoke)
                                                                     --to    what they go back to (the store build
                                                                             commit, or the update before it)
                                                                     exit 0: safe, exit 1: do not do it, exit 2: error

   --json prints the result as JSON. --root <checkout> reads another checkout.
   scripts/ota/build-record.js writes the version of a store build into its build record (datastoreSchemaVersion).
*/

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCHEMAS = 'src/store/models/schemas';

/**
 * The highest schema version among the schema folders that the index registers.
 * @param {(relativePath: string) => string} read reads a file of the checkout or the commit
 */
const highestFrom = (read) => {
    const index = read(`${SCHEMAS}/index.ts`);

    const imported = [...index.matchAll(/^import \* as (\w+) from '\.\/(\w+)';$/gm)].map((match) => ({
        name: match[1],
        folder: match[2],
    }));
    const list = index.match(/const schemas = \[([\s\S]*?)\];/);
    if (!imported.length || !list) {
        throw new Error(`${SCHEMAS}/index.ts: the list of schema versions was not found`);
    }
    const registered = list[1]
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);

    const versions = registered.map((name) => {
        const entry = imported.find((candidate) => candidate.name === name);
        if (!entry) {
            throw new Error(`${SCHEMAS}/index.ts: ${name} is in the list but is not imported`);
        }
        const source = read(`${SCHEMAS}/${entry.folder}/index.ts`);
        const version = source.match(/^export const schemaVersion = (\d+);$/m);
        if (!version) {
            throw new Error(`${SCHEMAS}/${entry.folder}/index.ts: no schemaVersion found`);
        }
        return Number(version[1]);
    });

    // a schema folder that the list does not have never runs: tell, it is an unfinished change
    const unlisted = imported.filter((entry) => !registered.includes(entry.name)).map((entry) => entry.name);
    if (unlisted.length) {
        throw new Error(`${SCHEMAS}/index.ts: imported but not in the list: ${unlisted.join(', ')}`);
    }
    if (new Set(versions).size !== versions.length) {
        throw new Error(`${SCHEMAS}: two schema folders have the same schemaVersion`);
    }

    return Math.max(...versions);
};

/** The highest datastore schema version of a checkout (its working tree) */
const highestSchemaVersion = (root = ROOT) => {
    return highestFrom((relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8'));
};

/** The highest datastore schema version of a commit */
const highestSchemaVersionAt = (commit, root = ROOT) => {
    if (typeof commit !== 'string' || !/^[\w./~^-]+$/.test(commit) || commit.startsWith('-')) {
        throw new Error(`not a commit: ${commit}`);
    }
    let sha;
    try {
        sha = execFileSync('git', ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], {
            cwd: root,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    } catch {
        throw new Error(`not a commit of this repository: ${commit}`);
    }
    return highestFrom((relativePath) =>
        execFileSync('git', ['show', `${sha}:${relativePath}`], {
            cwd: root,
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
        }),
    );
};

/**
 * Devices that run `from` go back to `to`: can `to` open their datastore?
 * @returns {{from: number, to: number, safe: boolean, message: string}}
 */
const checkRollback = (fromCommit, toCommit, root = ROOT) => {
    const from = highestSchemaVersionAt(fromCommit, root);
    const to = highestSchemaVersionAt(toCommit, root);
    const safe = to >= from;
    const message = safe
        ? `OK: the datastore schema version does not go down (${fromCommit}: v${from}, ${toCommit}: v${to})`
        : `DO NOT GO BACK: ${fromCommit} has datastore schema version v${from}, ${toCommit} has v${to}. ` +
          `A device that ran ${fromCommit} has a v${from} datastore, and the bundle of ${toCommit} can not open it: ` +
          'the app shows "Update needed" and nothing else until it gets a bundle with schema version ' +
          `v${from} or higher. Replace the update by a newer update that keeps v${from} (fix forward).`;
    return { from, to, safe, message };
};

module.exports = { highestSchemaVersion, highestSchemaVersionAt, checkRollback };

/* Command line ==================================================================== */
if (require.main === module) {
    const args = process.argv.slice(2);
    const option = (name) => {
        const index = args.indexOf(`--${name}`);
        return index === -1 ? undefined : args[index + 1];
    };
    const json = args.includes('--json');
    const root = option('root') ? path.resolve(option('root')) : ROOT;

    try {
        if (args.includes('--check-rollback')) {
            const from = option('from');
            const to = option('to');
            if (!from || !to) {
                console.error('usage: node scripts/ota/schema-version.js --check-rollback --from <rev> --to <rev>');
                process.exit(2);
            }
            const result = checkRollback(from, to, root);
            if (json) {
                console.log(JSON.stringify(result));
            } else if (result.safe) {
                console.log(`[✓] ${result.message}`);
            } else {
                console.error(`[✗] ${result.message}`);
            }
            process.exit(result.safe ? 0 : 1);
        }

        const commit = option('commit');
        const version = commit ? highestSchemaVersionAt(commit, root) : highestSchemaVersion(root);
        const result = { commit: commit ?? null, datastoreSchemaVersion: version };
        console.log(json ? JSON.stringify(result) : String(version));
    } catch (error) {
        console.error(`ERROR: ${error.message}`);
        process.exit(2);
    }
}
