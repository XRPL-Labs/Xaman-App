/**
 * A datastore file with a higher schema version than the code (issue 608): a newer version of the app wrote it
 * (an over-the-air update that went away, or a newer build before this one). The code must see it before it
 * opens the file, and must leave the file exactly as it is. The other paths stay as they were: first start,
 * same version, migration from an older version, a wrong storage key.
 *
 * Real Realm, real files.
 */
import Realm from 'realm';
import { flatMap, sortBy } from 'lodash';
import { NativeModules } from 'react-native';

import DataStorage, { DatastoreNewerThanCodeError, isDatastoreNewerThanCodeError } from '../../storage';

// the Jest setup mocks fs
const fs = jest.requireActual('fs');
const crypto = jest.requireActual('crypto');

const { VaultManagerModule } = NativeModules;

// the key the datastore is made with (the default of the native mock) and one that does not open it
const RIGHT_KEY =
    '1567F58A794600717029077C34A8FAAB9B16B9FFAB174248DD296DA82084EE79' +
    '21E51DC5757CA655271AF4928263FEC4A36D2139AD02F9CB1BC70F8FD7D38796';
const STALE_KEY = 'AB'.repeat(64);

const PATH = 'xumm.realm';
const KEY = Buffer.from(RIGHT_KEY, 'hex');

const sorted = sortBy(require('../../models/schemas').default, [(v) => v.schemaVersion]);

const latest = sorted.slice(-1)[0];
const previous = sorted.slice(-2)[0];
const CODE_VERSION: number = latest.schemaVersion;

const fileHash = () => crypto.createHash('sha256').update(fs.readFileSync(PATH)).digest('hex');
const fileState = () => ({ hash: fileHash(), size: fs.statSync(PATH).size });

/** a contact as a mark: user data that must still be there afterwards */
const addContact = (realm: Realm, id: string) => {
    realm.write(() => {
        realm.create('Contact', {
            id,
            address: 'rrrrrrrrrrrrrrrrrrrrrhoLvTp',
            name: `contact ${id}`,
            destinationTag: '',
            registerAt: new Date(0),
            updatedAt: new Date(0),
        });
    });
};

/** what a newer version of the app does: the same file, a higher schema version, a migration */
const moveToVersion = (version: number) => {
    const realm = new Realm({
        path: PATH,
        encryptionKey: KEY,
        schema: flatMap(latest.schemas, 'schema'),
        schemaVersion: version,
        onMigration: () => {},
    });
    realm.close();
};

/** a datastore of this code with one contact, then closed */
const makeDatastore = async () => {
    const storage = new DataStorage();
    await storage.initialize();
    addContact(storage.dataStore!, 'kept');
    storage.close();
};

const initializeError = async (storage: DataStorage): Promise<any> => {
    try {
        await storage.initialize();
    } catch (error) {
        return error;
    }
    return undefined;
};

describe('Storage', () => {
    describe('Datastore with a newer schema version than the code', () => {
        afterEach(() => {
            VaultManagerModule.getStorageEncryptionKey.mockImplementation(() => Promise.resolve(RIGHT_KEY));
            delete VaultManagerModule.getStorageEncryptionKeyCandidates;
            delete VaultManagerModule.setAsideStaleSharedItems;
            jest.restoreAllMocks();
            DataStorage.wipe();
        });

        it('reports it before the file is opened, and leaves the file as it is', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            expect(Realm.schemaVersion(PATH, KEY)).toBe(CODE_VERSION + 1);

            const before = fileState();

            const storage = new DataStorage();
            const openSpy = jest.spyOn(storage, 'open');
            const repositoriesSpy = jest.spyOn(storage, 'initRepositories');
            const wipeSpy = jest.spyOn(DataStorage, 'wipe');
            const deleteSpy = jest.spyOn(Realm, 'deleteFile');

            const error = await initializeError(storage);

            expect(error).toBeInstanceOf(Error);
            expect(isDatastoreNewerThanCodeError(error)).toBe(true);
            expect(error.name).toBe('DatastoreNewerThanCodeError');
            expect(error.fileSchemaVersion).toBe(CODE_VERSION + 1);
            expect(error.codeSchemaVersion).toBe(CODE_VERSION);
            // not the text of a decryption failure: the start-up flow offers "Wipe Xaman" for those
            expect(String(error.message)).not.toMatch(/decrypt/i);

            // nothing opened, nothing deleted
            expect(storage.dataStore).toBeUndefined();
            expect(openSpy).not.toHaveBeenCalled();
            expect(repositoriesSpy).not.toHaveBeenCalled();
            expect(wipeSpy).not.toHaveBeenCalled();
            expect(deleteSpy).not.toHaveBeenCalled();

            // the file: the same bytes
            expect(fileState()).toEqual(before);
        });

        it('leaves the file as it is over many starts', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            const before = fileState();

            for (let start = 0; start < 5; start++) {
                const error = await initializeError(new DataStorage());
                expect(isDatastoreNewerThanCodeError(error)).toBe(true);
            }

            expect(fileState()).toEqual(before);
            expect(Realm.schemaVersion(PATH, KEY)).toBe(CODE_VERSION + 1);
        });

        it('the newer version of the app opens the file again, with its data', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            expect(isDatastoreNewerThanCodeError(await initializeError(new DataStorage()))).toBe(true);

            const realm = new Realm({
                path: PATH,
                encryptionKey: KEY,
                schema: flatMap(latest.schemas, 'schema'),
                schemaVersion: CODE_VERSION + 1,
            });
            expect(realm.schemaVersion).toBe(CODE_VERSION + 1);
            expect(realm.objects('Contact').filtered('id == "kept"')).toHaveLength(1);
            expect(realm.objects('Core')).toHaveLength(1);
            expect(realm.objects('Network').length).toBeGreaterThan(0);
            realm.close();
        });

        it('reports it for a file that is many versions newer', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 40);

            const error = await initializeError(new DataStorage());
            expect(isDatastoreNewerThanCodeError(error)).toBe(true);
            expect(error.fileSchemaVersion).toBe(CODE_VERSION + 40);
        });

        it('runMigrations refuses it, and makes no Realm for it', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            const before = fileState();

            const storage = new DataStorage();
            await expect(storage.runMigrations({ path: PATH, encryptionKey: KEY })).rejects.toBeInstanceOf(
                DatastoreNewerThanCodeError,
            );
            expect(fileState()).toEqual(before);
        });

        it('why the check is before the open: the open that Realm refuses still writes to the file', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            const before = fileState();

            // reading the schema version, which is all that the code does now: no byte changes
            expect(Realm.schemaVersion(PATH, KEY)).toBe(CODE_VERSION + 1);
            expect(fileState()).toEqual(before);

            // what the code did before: open the file with its own, lower version (the configuration of the app)
            const storage = new DataStorage();
            const config = await storage.getConfig();
            await expect(storage.open(config, CODE_VERSION)).rejects.toThrow(
                `Provided schema version ${CODE_VERSION} is less than last set version ${CODE_VERSION + 1}.`,
            );

            // the data is not lost (the test above), but the file is not the same any more
            expect(fileState().size).toBe(before.size);
            expect(fileState().hash).not.toBe(before.hash);
        });

        it('second storage key: the key that opens the file is found, and the state is still reported', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            const before = fileState();

            // the keychain returns a stale key until its leftovers are set aside (storageKeyFallback.test.ts)
            let settled = false;
            VaultManagerModule.getStorageEncryptionKey.mockImplementation(() =>
                Promise.resolve(settled ? RIGHT_KEY : STALE_KEY),
            );
            VaultManagerModule.getStorageEncryptionKeyCandidates = jest.fn(() =>
                Promise.resolve([STALE_KEY, RIGHT_KEY]),
            );
            VaultManagerModule.setAsideStaleSharedItems = jest.fn(() => {
                settled = true;
                return Promise.resolve(true);
            });

            const storage = new DataStorage();
            const error = await initializeError(storage);

            // not hidden behind the decryption failure of the first key
            expect(isDatastoreNewerThanCodeError(error)).toBe(true);
            expect(error.fileSchemaVersion).toBe(CODE_VERSION + 1);
            expect(VaultManagerModule.getStorageEncryptionKeyCandidates).toHaveBeenCalledTimes(1);
            expect(storage.dataStore).toBeUndefined();
            expect(fileState()).toEqual(before);

            // the next start has the right key at once and reports the same
            VaultManagerModule.getStorageEncryptionKeyCandidates.mockClear();
            expect(isDatastoreNewerThanCodeError(await initializeError(new DataStorage()))).toBe(true);
            expect(VaultManagerModule.getStorageEncryptionKeyCandidates).not.toHaveBeenCalled();
            expect(fileState()).toEqual(before);
        });

        it('does not look for another key when the first key opens the newer file', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);

            VaultManagerModule.getStorageEncryptionKeyCandidates = jest.fn(() => Promise.resolve([RIGHT_KEY]));
            VaultManagerModule.setAsideStaleSharedItems = jest.fn(() => Promise.resolve(true));

            const storage = new DataStorage();
            const findSpy = jest.spyOn(storage, 'findOtherEncryptionKey');
            expect(isDatastoreNewerThanCodeError(await initializeError(storage))).toBe(true);

            expect(findSpy).not.toHaveBeenCalled();
            expect(VaultManagerModule.getStorageEncryptionKeyCandidates).not.toHaveBeenCalled();
            expect(VaultManagerModule.setAsideStaleSharedItems).not.toHaveBeenCalled();
        });

        it('a wrong key for the newer file fails as a wrong key does (no key opens it)', async () => {
            await makeDatastore();
            moveToVersion(CODE_VERSION + 1);
            const before = fileState();

            VaultManagerModule.getStorageEncryptionKey.mockImplementation(() => Promise.resolve(STALE_KEY));

            const error = await initializeError(new DataStorage());
            expect(isDatastoreNewerThanCodeError(error)).toBe(false);
            expect(String(error.message)).toMatch('Realm file decryption failed');
            expect(fileState()).toEqual(before);
        });
    });

    describe('The other paths, as before', () => {
        afterEach(() => {
            VaultManagerModule.getStorageEncryptionKey.mockImplementation(() => Promise.resolve(RIGHT_KEY));
            jest.restoreAllMocks();
            DataStorage.wipe();
        });

        it('first start: no file, a new datastore of the latest version, populated', async () => {
            expect(DataStorage.isDataStoreFileExist()).toBe(false);
            expect(Realm.schemaVersion(PATH, KEY)).toBe(-1);

            const storage = new DataStorage();
            await storage.initialize();

            expect(storage.dataStore?.schemaVersion).toBe(CODE_VERSION);
            expect(storage.dataStore?.objects('Network').length).toBeGreaterThan(0);
            storage.close();
        });

        it('same version: opens, the data is there, no migration runs', async () => {
            await makeDatastore();

            const storage = new DataStorage();
            const migrations = sorted.map((entry) => jest.spyOn(entry, 'migration'));
            await storage.initialize();

            expect(storage.dataStore?.schemaVersion).toBe(CODE_VERSION);
            expect(storage.dataStore?.objects('Contact').filtered('id == "kept"')).toHaveLength(1);
            migrations.forEach((migration) => expect(migration).not.toHaveBeenCalled());
            storage.close();
        });

        it('older version: migrates to the latest version, the data is there', async () => {
            // a datastore of the version before this one, made the way the code of that version made it
            let realm: Realm | undefined;
            for (const entry of sorted) {
                if (entry.schemaVersion > previous.schemaVersion) {
                    break;
                }
                realm?.close();
                realm = new Realm({
                    path: PATH,
                    encryptionKey: KEY,
                    schema: flatMap(entry.schemas, 'schema'),
                    schemaVersion: entry.schemaVersion,
                    onMigration: entry.migration,
                });
            }
            addContact(realm!, 'older');
            realm!.close();
            expect(Realm.schemaVersion(PATH, KEY)).toBe(previous.schemaVersion);

            const storage = new DataStorage();
            const migration = jest.spyOn(latest, 'migration');
            await storage.initialize();

            expect(migration).toHaveBeenCalledTimes(1);
            expect(storage.dataStore?.schemaVersion).toBe(CODE_VERSION);
            expect(storage.dataStore?.objects('Contact').filtered('id == "older"')).toHaveLength(1);
            storage.close();
        });

        it('wrong key, same version: the decryption failure as before', async () => {
            await makeDatastore();
            VaultManagerModule.getStorageEncryptionKey.mockImplementation(() => Promise.resolve(STALE_KEY));

            const error = await initializeError(new DataStorage());
            expect(isDatastoreNewerThanCodeError(error)).toBe(false);
            expect(String(error.message)).toMatch('Realm file decryption failed');
        });
    });

    describe('isDatastoreNewerThanCodeError', () => {
        it('knows the error by its code, also when it is not an instance of the class', () => {
            expect(isDatastoreNewerThanCodeError(new DatastoreNewerThanCodeError(24, 23))).toBe(true);
            expect(isDatastoreNewerThanCodeError({ code: 'DATASTORE_NEWER_THAN_CODE' })).toBe(true);
        });

        it('says no to every other value', () => {
            expect(isDatastoreNewerThanCodeError(new Error('Realm file decryption failed'))).toBe(false);
            const realmError = new Error('Provided schema version 23 is less than last set version 24.');
            expect(isDatastoreNewerThanCodeError(realmError)).toBe(false);
            expect(isDatastoreNewerThanCodeError({ code: 'OTHER' })).toBe(false);
            expect(isDatastoreNewerThanCodeError('DATASTORE_NEWER_THAN_CODE')).toBe(false);
            expect(isDatastoreNewerThanCodeError(undefined)).toBe(false);
            expect(isDatastoreNewerThanCodeError(null)).toBe(false);
        });
    });
});
