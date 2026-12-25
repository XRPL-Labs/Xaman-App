import Vault from '@common/libs/vault';
import CoreRepository from '@store/repositories/core';
import AccountRepository from '@store/repositories/account';
import { EncryptionLevels } from '@store/types';

export const PASSCODE_CHANGE_JOURNAL = 'xaman-passcode-change-v1';
const backupName = (name: string) => `${name}_PASSCODE_RECOVER`;

type Journal = { version: 1; oldKey: string; newKey: string; names: string[] };
type Dependencies = {
    vault: Pick<typeof Vault, 'exist' | 'open' | 'create' | 'purge' | 'reKeyBatch' | 'getStorageEncryptionKey'>;
    readHash: () => string;
    // the hash and the marker of its scheme (no marker: scheme 1) are committed in one write
    writeHash: (hash: string, scheme?: string) => void;
    // the hash of the NEW passcode: a text (a hash without a marker), or the hash with the marker of its scheme
    hash: (passcode: string) => Promise<string | { hash: string; scheme?: string }>;
    names: () => string[];
};

/** Settings are the commit record. Before commit, recovery restores the old key.
 * The journal is encrypted with the existing device-protected Realm key.
 * It must survive until all vaults agree with the committed settings hash. */
export const createPasscodeChange = ({ vault, readHash, writeHash, hash, names }: Dependencies) => {
    const cleanup = async (journal: Journal) => {
        for (const name of journal.names) {
            // Every primary is verified with the committed key before cleanup.
            // Remove both the JS recovery copy and any native batch leftovers.
            for (const recovery of [backupName(name), `${name}_RECOVER`]) {
                if (await vault.exist(recovery)) await vault.purge(recovery);
            }
        }
        await vault.purge(PASSCODE_CHANGE_JOURNAL);
    };

    const restore = async (journal: Journal) => {
        const target = readHash();
        if (target !== journal.oldKey && target !== journal.newKey) {
            // The committed hash is not one of the two keys of this journal: the journal is not of the change
            // that made the committed hash. It is safe to drop only with a complete proof that nothing of it is
            // half done: every vault that it names opens with the committed hash. Without that proof: stop.
            if (!target) throw new Error('Passcode recovery hash mismatch');
            for (const name of journal.names) {
                if (!(await vault.open(name, target))) throw new Error('Passcode recovery hash mismatch');
            }
            await cleanup(journal);
            return;
        }
        for (const name of journal.names) {
            if (await vault.open(name, target)) continue;
            let clear: string | undefined;
            for (const candidate of [name, `${name}_RECOVER`, backupName(name)]) {
                if (!(await vault.exist(candidate))) continue;
                for (const key of [target, journal.oldKey, journal.newKey]) {
                    clear = await vault.open(candidate, key);
                    if (clear) break;
                }
                if (clear) break;
            }
            if (!clear) throw new Error('Unable to recover a passcode vault');
            // Keep an independently verified copy through purge/create failures.
            const backup = backupName(name);
            if (!(await vault.exist(backup))) await vault.create(backup, clear, target);
            if ((await vault.open(backup, target)) !== clear) {
                throw new Error('Unable to verify passcode recovery copy');
            }
            if (await vault.exist(name)) await vault.purge(name);
            await vault.create(name, clear, target);
            if ((await vault.open(name, target)) !== clear) throw new Error('Unable to verify restored passcode vault');
        }
        await cleanup(journal);
    };

    const recover = async () => {
        if (!(await vault.exist(PASSCODE_CHANGE_JOURNAL))) return;
        const storageKey = (await vault.getStorageEncryptionKey()).toString('hex');
        const data = await vault.open(PASSCODE_CHANGE_JOURNAL, storageKey);
        if (!data) throw new Error('Unable to read passcode recovery journal');
        const journal: Journal = JSON.parse(data);
        if (
            journal.version !== 1 ||
            !journal.oldKey ||
            !journal.newKey ||
            !Array.isArray(journal.names) ||
            journal.names.some((name) => typeof name !== 'string' || !name)
        ) {
            throw new Error('Invalid passcode recovery journal');
        }
        await restore(journal);
    };

    // The change that runs. One at a time: two changes that run together would each start from the same committed
    // hash and make their own new hash (a random salt each), and the second journal would not fit the commit of
    // the first one.
    let running: { passcode: string; done: Promise<void> } | undefined;

    const runChange = async (passcode: string) => {
        await recover();
        const made = await hash(passcode);
        // Read the committed hash after the last wait before the journal is made up: the journal always starts
        // from the hash that is committed now.
        const oldKey = readHash();
        // The journal holds the two vault keys only. The marker of the new hash is not in it: recovery never makes
        // a hash, it reads the committed one from the settings, where the hash and its marker change together.
        const { hash: newKey, scheme } = typeof made === 'string' ? { hash: made, scheme: undefined } : made;
        if (!oldKey || !newKey) throw new Error('Unable to store the passcode');
        if (oldKey === newKey) return;
        const journal: Journal = { version: 1, oldKey, newKey, names: [...new Set(names())] };
        const storageKey = (await vault.getStorageEncryptionKey()).toString('hex');
        await vault.create(PASSCODE_CHANGE_JOURNAL, JSON.stringify(journal), storageKey);
        // Native create verifies its write. No account/settings mutation precedes it.
        try {
            await vault.reKeyBatch(journal.names, oldKey, newKey);
            writeHash(newKey, scheme);
            if (readHash() !== newKey) throw new Error('Passcode commit did not persist');
        } catch (error) {
            // Failure to restore leaves the durable journal for the next launch/retry.
            const committed = readHash() === newKey;
            await restore(journal);
            if (!committed) throw error;
            return;
        }
        // A cleanup failure after commit is recoverable and must not report the new passcode as rejected.
        await cleanup(journal).catch(() => undefined);
    };

    const change = (passcode: string): Promise<void> => {
        if (running) {
            // the same request again (a second "finish" of the same entry): the answer of the change that runs
            if (running.passcode === passcode) return running.done;
            // another passcode: refused before any vault call
            return Promise.reject(new Error('A passcode change runs already'));
        }
        const current = {
            passcode,
            done: runChange(passcode).finally(() => {
                if (running === current) running = undefined;
            }),
        };
        running = current;
        return current.done;
    };

    return { change, recover };
};

// The parts of the app that the passcode change works with. (Exported for the tests: one app process has one
// passcode change, a test that ends and starts the "app" makes a new one with these same parts.)
export const passcodeChangeDependencies: Dependencies = {
    vault: Vault,
    readHash: () => CoreRepository.getSettings().passcode || '',
    writeHash: (hash, scheme) => CoreRepository.savePasscodeHash(hash, scheme),
    // a changed passcode is a new passcode: scheme 2 with a new salt (scheme 1 when the device can not do scheme 2)
    hash: (passcode) => CoreRepository.createPasscodeHash(passcode),
    names: () =>
        AccountRepository.findBy('encryptionLevel', EncryptionLevels.Passcode).map((account) => account.publicKey),
};
const passcodeChange = createPasscodeChange(passcodeChangeDependencies);
export const changePasscode = passcodeChange.change;
export const recoverPasscodeChange = passcodeChange.recover;
