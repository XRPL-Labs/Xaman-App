/**
 * Storage
 *
 * Secure encrypted datastore for storing non-critical data
 *
 */

import Realm from 'realm';
import { sortBy, values, flatMap } from 'lodash';

import LoggerService, { LoggerInstance } from '@services/LoggerService';

import Vault from '@common/libs/vault';
import { recoverPasscodeChange } from '@common/libs/passcodeChange';
import { migrateDegenSecrets } from '@common/libs/degenSecrets';
import { PasscodeSchemeNotSupportedError, passcodeSchemeProblem } from '@common/libs/passcodeScheme';

import { AppConfig } from '@common/constants';

import { DatastoreNewerThanCodeError, isDatastoreNewerThanCodeError } from './errors';

export { DatastoreNewerThanCodeError, isDatastoreNewerThanCodeError };

/* Module ==================================================================== */
export default class Storage {
    private readonly compactionThreshold: number;
    private logger: LoggerInstance;

    public dataStore?: Realm;

    constructor() {
        this.compactionThreshold = 30;
        this.dataStore = undefined;
        this.logger = LoggerService.createLogger('Storage');
    }

    /**
     * Initialize the storage
     */
    initialize = () => {
        // eslint-disable-next-line no-async-promise-executor
        return new Promise<void>(async (resolve, reject) => {
            try {
                // fetch the configuration
                let config = await this.getConfig();

                // run check up, this will trigger migrations if necessary
                let latestSchemaVersion: number;
                try {
                    latestSchemaVersion = await this.runMigrations(config);
                } catch (error) {
                    // a datastore of a newer version of the app: the key is right, there is nothing to look for
                    if (isDatastoreNewerThanCodeError(error)) {
                        throw error;
                    }
                    // the keychain may hold a second storage key: the one this datastore was made with
                    const otherKey = await this.findOtherEncryptionKey(config, error);
                    if (!otherKey) {
                        throw error;
                    }
                    config = { ...config, encryptionKey: otherKey };
                    latestSchemaVersion = await this.runMigrations(config);
                }

                // open the datastore and get instance
                this.dataStore = await this.open(config, latestSchemaVersion);

                // initiate the repository
                await this.initRepositories(this.dataStore);

                // populate the data store if needed
                // NOTE: this method should be represented in onFirstOpen but as this method is causing in the current
                // version of realm we do it manually
                await this.populateDataStoreIfNeeded();

                // Finish/roll back a rekey before authentication or signing can start.
                await recoverPasscodeChange();

                // The stored passcode must be of a scheme that this code can use, before a lock screen can ask
                // for it (throws PasscodeSchemeNotSupportedError: the update-needed screen).
                this.checkPasscodeScheme();

                // Move degen secret numbers kept in plaintext by older versions into the vault (never throws).
                await migrateDegenSecrets();

                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    /**
     * The scheme of the stored passcode hash (see @common/libs/passcodeScheme). No marker is scheme 1, the
     * passcodes of before scheme 2: nothing to check. A marker that this code does not know, or scheme 2 on a
     * native build without its function, must never reach a lock screen: a correct passcode would be refused as a
     * wrong one, counted, and after too many attempts the app could wipe itself. The app stops here, as for a
     * datastore of a newer version: the datastore is closed again and nothing in it is changed.
     */
    checkPasscodeScheme = (): void => {
        let marker: unknown;
        try {
            marker = (this.dataStore?.objects('Core') as any)?.[0]?.passcodeScheme;
        } catch {
            // no settings to read: the check at the passcode entry (AuthenticationService) is the second guard
            return;
        }

        const problem = passcodeSchemeProblem(marker);
        if (problem) {
            this.logger.error(`The stored passcode can not be used by this code: ${problem}`);
            this.close();
            throw new PasscodeSchemeNotSupportedError(problem);
        }
    };

    /**
     * The datastore could not be decrypted with the storage key from the keychain: look for another
     * stored key that opens it (see Vault.getStorageEncryptionKeyCandidates).
     *
     * Only acts on a decryption failure and tries each other key by reading the schema version.
     * A key that opens the datastore proves which set of keychain items is in use, so the leftovers
     * of the other set (storage key and device id, which is part of the passcode hash and of the vault
     * key) are set aside, and the keychain must then return that key by itself.
     * Returns nothing when no key opens the file or the keychain could not be put right: the original
     * error is then reported as before.
     */
    findOtherEncryptionKey = async (config: Realm.Configuration, error: any): Promise<Buffer | undefined> => {
        const message = String(error?.message ?? error ?? '');
        if (message.indexOf('Realm file decryption failed') === -1) {
            return undefined;
        }

        const current = Buffer.from(config.encryptionKey as Uint8Array);
        const candidates = await Vault.getStorageEncryptionKeyCandidates();

        for (const candidate of candidates) {
            if (Buffer.compare(candidate, current) === 0) {
                continue;
            }

            try {
                Realm.schemaVersion(config.path!, candidate);
            } catch {
                continue;
            }

            this.logger.warn('The datastore opens with a second storage key in the keychain, not with the first one.');

            const settled = await Vault.setAsideStaleKeychainItems();
            const key = settled ? await Vault.getStorageEncryptionKey().catch(() => undefined) : undefined;

            if (!key || Buffer.compare(key, candidate) !== 0) {
                this.logger.error('The keychain still does not return the storage key that opens the datastore.');
                return undefined;
            }

            this.logger.warn('Keychain items of an earlier install were set aside; the ones in use are left.');
            return key;
        }

        return undefined;
    };

    /**
     * Run migrations
     */
    runMigrations = async (config: Realm.Configuration): Promise<number> => {
        return new Promise((resolve, reject) => {
            try {
                // get current version
                const currentVersion = Realm.schemaVersion(config.path!, config.encryptionKey);

                this.logger.debug(`Current schema version: v${currentVersion}`);

                // sort schemas and get latest schema version
                const sorted = sortBy(require('./models/schemas').default, [(v) => v.schemaVersion]);
                const latest = sorted.slice(-1)[0];

                // The file is of a newer version of the app (see DatastoreNewerThanCodeError). Stop before
                // anything opens it: Realm refuses a schema version lower than the one in the file, and an
                // attempt to open it still writes to the file.
                if (currentVersion > latest.schemaVersion) {
                    this.logger.error(
                        `The datastore has schema version v${currentVersion}, this code knows v${latest.schemaVersion}`,
                    );
                    reject(new DatastoreNewerThanCodeError(currentVersion, latest.schemaVersion));
                    return;
                }

                // no need to migrate anything just return
                if (currentVersion === -1 || currentVersion >= latest.schemaVersion) {
                    this.logger.debug('Schema version is latest, No migration needed.');
                    resolve(latest.schemaVersion);
                    return;
                }

                this.logger.warn(`Needs migration (latest v${latest.schemaVersion}), preforming migrations ... `);

                for (const current of sorted) {
                    // if schema is lower than our current schema ignore & continue
                    if (current.schemaVersion <= currentVersion) {
                        continue;
                    }

                    // migrate and create database instance
                    const migrationRealm = new Realm({
                        ...config,
                        schema: flatMap(current.schemas, 'schema'),
                        schemaVersion: current.schemaVersion,
                        onMigration: current.migration,
                    });

                    this.logger.warn(`Successfully migrate to v${current.schemaVersion}`);

                    // close the database
                    migrationRealm.close();
                }

                resolve(latest.schemaVersion);
            } catch (error) {
                reject(error);
            }
        });
    };

    /**
     * Open the Database
     */
    open = async (config: Realm.Configuration, latestSchemaVersion: number): Promise<Realm> => {
        return new Realm({
            ...config,
            schema: values(require('./models')),
            schemaVersion: latestSchemaVersion,
        });
    };

    /**
     * Close db instance
     */
    close = (): void => {
        this.dataStore?.close();
    };

    /**
     * WIPE everything
     * WARNING: This will delete all objects in the Realm!
     */
    static wipe = (): void => {
        Realm.deleteFile({ path: AppConfig.storage.path });
    };

    /**
     * check if data store file exist
     */
    static isDataStoreFileExist = () => {
        return Realm.exists({ path: AppConfig.storage.path });
    };

    /**
     * Initialize repositories
     */
    initRepositories = async (db: Realm): Promise<void> => {
        return new Promise<void>((resolve, reject) => {
            try {
                const repositories = require('./repositories');
                Object.keys(repositories).forEach((key) => {
                    const repository = repositories[key];
                    if (typeof repository.initialize === 'function') {
                        repository.initialize(db);
                    }
                });
                resolve();
            } catch (error) {
                this.logger.error('initRepositories', error);
                reject(error);
            }
        });
    };

    /**
     * Populate the dataStore if needed
     */
    populateDataStoreIfNeeded = () => {
        return new Promise<void>((resolve, reject) => {
            try {
                // data store is not empty
                if (!this.dataStore?.isEmpty) {
                    resolve();
                    return;
                }

                const { populateDataStore } = require('./models/schemas/populate');

                // populate data store
                populateDataStore(this.dataStore);

                resolve();
            } catch (error) {
                this.logger.error('populateDataStoreIfNeeded', error);
                reject(error);
            }
        });
    };

    /**
     * Check if we need to clean up the data store
     */
    shouldCompactOnLaunch = (totalSize: number, usedSize: number) => {
        const usedSizeMB = usedSize / 1024 ** 2;
        const totalSizeMB = totalSize / 1024 ** 2;

        const shouldCompact = totalSizeMB - usedSizeMB > this.compactionThreshold;

        this.logger.debug(
            `Storage compact: ${totalSizeMB.toFixed(2)} MB / ${usedSizeMB.toFixed(
                2,
            )} MB - Should compact ${shouldCompact}`,
        );

        return shouldCompact;
    };

    /**
     * Get Default Database config
     */
    getConfig = async (): Promise<Realm.Configuration> => {
        // check if we need to start a clean realm
        const encryptionKeyExist = await Vault.isStorageEncryptionKeyExist();
        const dbFileExist = Storage.isDataStoreFileExist();

        // if the database file exist but we cannot get the encryption key then throw an error
        if (!encryptionKeyExist && dbFileExist) {
            throw new Error('Realm file decryption failed');
        }

        // set encryption key
        return Vault.getStorageEncryptionKey().then((key: Buffer) => {
            return {
                encryptionKey: key,
                path: AppConfig.storage.path,
                shouldCompact: this.shouldCompactOnLaunch,
            };
        });
    };
}
