/**
 * The passcode hash scheme (issue 621), end to end in JS: the real datastore (Realm, real files, the real
 * migrations), the real repositories, the real AuthenticationService and the real passcode-change journal.
 * In place of native code: a vault store in memory and a deterministic stand-in for Argon2id (passcodeTestKit).
 *
 * The hard rule: a passcode of before this change (scheme 1) keeps working byte for byte, and no state of the
 * datastore makes a correct passcode count as a wrong one.
 */
import Realm from 'realm';
import { flatMap, sortBy } from 'lodash';
import { NativeModules, Platform } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import * as DeviceHelpers from '@common/helpers/device';
import Preferences from '@common/libs/preferences';
import Vault from '@common/libs/vault';
import {
    changePasscode as changePasscodeOfTheApp,
    createPasscodeChange,
    passcodeChangeDependencies,
    PASSCODE_CHANGE_JOURNAL,
} from '@common/libs/passcodeChange';
import {
    PASSCODE_ARGON2ID_COST,
    PasscodeScheme2,
    isPasscodeCheckBusyError,
    isPasscodeSchemeNotSupportedError,
    parsePasscodeScheme,
} from '@common/libs/passcodeScheme';
import {
    fakeArgon2idValue,
    installFakeArgon2id,
    installMemoryVault,
    removeFakeArgon2id,
} from '@common/libs/__tests__/passcodeTestKit';

import AuthenticationService, { PASSCODE_CHECK_LIMIT_MS } from '@services/AuthenticationService';
import LoggerService from '@services/LoggerService';
import Localize from '@locale';

import CoreRepository from '../../repositories/core';
import AccountRepository from '../../repositories/account';
import DataStorage, { isDatastoreNewerThanCodeError } from '../../storage';
import { AccessLevels, EncryptionLevels } from '../../types';

// the Jest setup mocks fs
const fs = jest.requireActual('fs');
const crypto = jest.requireActual('crypto');

const PATH = 'xumm.realm';
// the storage key of the native mock
const KEY = Buffer.from(
    '1567F58A794600717029077C34A8FAAB9B16B9FFAB174248DD296DA82084EE79' +
        '21E51DC5757CA655271AF4928263FEC4A36D2139AD02F9CB1BC70F8FD7D38796',
    'hex',
);

/**
 * Scheme 1 values, taken from the code of BEFORE this change (commit e50ee9f42, CoreRepository.hashPasscode with
 * the native mocks of the Jest set-up): [platform, device id, passcode, hash]. They must never change.
 */
const IOS_ID = 'D4F5B6A1-7C2E-4E9B-9A3D-0F1E2D3C4B5A';
const ANDROID_SHORT_ID = '9f3c2a1b7d6e5f4';
const ANDROID_ID = 'a1b2c3d4e5f60718';
const SCHEME_1_FIXTURES: [string, string, string, string][] = [
    ['ios', IOS_ID, '123456', '61ec1d9064da4df1a87287478ccc66975e523ea1593dbd67182a3d0f16043c52'],
    ['ios', IOS_ID, '000000', '6c253a82c3f334aa1bf80bf2cb60d7d72ad287405e4c8b90892414614adb0fdd'],
    ['ios', IOS_ID, '958347', '8f1845a671073f1bbb75dea0a3ade5062d620a4451943c08a005a98e26d65a41'],
    ['android', ANDROID_SHORT_ID, '123456', '1c07c16886b416ca0095bb782bd3395955763dc94d85276dfc4e56c72c59e416'],
    ['android', ANDROID_SHORT_ID, '000000', 'bea21d5b22c22e7d8d7a1f96510f5533afc4e754eb526d21a5bae641a539309d'],
    ['android', ANDROID_SHORT_ID, '958347', '7822f6f8af5953b541be36e5af280ecd90083b02f14392f77d01ebd79cb01536'],
    ['android', ANDROID_ID, '123456', '8d5868cfe46677e99eed7fc1404c68c253bb41082ac1f9df0646703c227ce38a'],
    ['android', ANDROID_ID, '000000', '6dfafad32f9cdff22f6ae29c08a116083e6e4671f8fb6a3a18574b24eb10e2b6'],
    ['android', ANDROID_ID, '958347', '01edd707707d11f08b0b3ccb58da13712bcca2a9cc6c26e3909818ca262a02ff'],
];
const OLD = '123456';
const OLD_SCHEME_1_HASH = SCHEME_1_FIXTURES[0][3];
const NEW = '958347';
const THIRD = '000000';

const ACCOUNTS = [
    { address: 'rrrrrrrrrrrrrrrrrrrrrhoLvTp', publicKey: 'PUBLIC-KEY-A', secret: 'secret of account A' },
    { address: 'rrrrrrrrrrrrrrrrrrrrBZbvji', publicKey: 'PUBLIC-KEY-B', secret: 'secret of account B' },
];

const sortedSchemas = () => sortBy(require('../../models/schemas').default, [(v) => v.schemaVersion]);

let storage: DataStorage | undefined;
let vault: ReturnType<typeof installMemoryVault>;
let argon: ReturnType<typeof installFakeArgon2id> | undefined;
let clock = 1000;
const originalOS = Platform.OS;
const originalDeviceId = NativeModules.UniqueIdProviderModule.getDeviceUniqueId;

const setDevice = (os: string, id: string) => {
    (Platform as any).OS = os;
    NativeModules.UniqueIdProviderModule.getDeviceUniqueId = jest.fn(() => id);
};

const settings = () => CoreRepository.getSettings();
const storedMarker = () => settings().passcodeScheme;

// One app process has one passcode change (one change runs at a time, see passcodeChange.ts). A test that ends
// the "app" during a change and starts it again gets a new one, made of the same parts as the one of the app.
let processChange = createPasscodeChange(passcodeChangeDependencies);
const changePasscode = (passcode: string) => processChange.change(passcode);

const start = async () => {
    processChange = createPasscodeChange(passcodeChangeDependencies);
    storage = new DataStorage();
    await storage.initialize();
    return storage;
};

/** the app is ended and started again: calls that were stopped stay without an answer */
const restart = async () => {
    storage?.close();
    vault.restart();
    AuthenticationService.reinstate();
    return start();
};

const startError = async (): Promise<any> => {
    storage = new DataStorage();
    try {
        await storage.initialize();
    } catch (error) {
        return error;
    }
    return undefined;
};

/** a passcode of before this change: the scheme 1 hash in the settings, no marker (what the old code wrote) */
const seedScheme1 = async (passcode = OLD) => {
    const hash = await CoreRepository.hashPasscode(passcode);
    CoreRepository.realm.write(() => {
        settings().passcode = hash;
    });
    return hash;
};

const addAccounts = async (key: string) => {
    for (const account of ACCOUNTS) {
        await AccountRepository.add(
            {
                address: account.address,
                publicKey: account.publicKey,
                accessLevel: AccessLevels.Full,
                encryptionLevel: EncryptionLevels.Passcode,
            },
            account.secret,
            key,
        );
    }
};

const unlock = (passcode: string) => AuthenticationService.authenticatePasscode(passcode);

const unlockError = async (passcode: string): Promise<any> => {
    try {
        await unlock(passcode);
    } catch (error) {
        return error;
    }
    return undefined;
};

/** the passcode unlocks, its hash is the stored one, and it opens every passcode-level vault */
const expectEverythingOpens = async (passcode: string) => {
    clock += 1;
    const hash = await unlock(passcode);
    expect(hash).toBeTruthy();
    expect(hash).toBe(settings().passcode);
    expect(settings().passcodeFailedAttempts).toBe(0);
    for (const account of ACCOUNTS) {
        expect(await Vault.open(account.publicKey, hash)).toBe(account.secret);
    }
    return hash;
};

const expectEverythingOpensWithoutAccounts = async (passcode: string) => {
    clock += 1;
    const hash = await unlock(passcode);
    expect(hash).toBe(settings().passcode);
    return hash;
};

const expectNoLeftovers = () => {
    expect([...vault.blobs.keys()].sort()).toEqual(ACCOUNTS.map((account) => account.publicKey).sort());
};

const flush = async (times = 50) => {
    for (let i = 0; i < times; i++) {
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
    }
};

beforeEach(() => {
    clock = 1000;
    setDevice('ios', IOS_ID);
    vault = installMemoryVault();
    argon = installFakeArgon2id();
    AuthenticationService.reinstate();
    jest.spyOn(NativeModules.DeviceUtilsModule, 'getElapsedRealtime').mockImplementation(async () => String(clock));
    jest.spyOn(DeviceHelpers, 'GetBootId').mockResolvedValue('run-1');
    jest.spyOn(Preferences, 'set').mockResolvedValue(true);
    jest.spyOn(Navigator, 'showAlertModal').mockImplementation(jest.fn());
    jest.spyOn(AuthenticationService, 'runAfterSuccessAuth').mockImplementation(() => {});
    // never a real wipe: only whether the rule calls it
    jest.spyOn(AuthenticationService, 'resetApp').mockResolvedValue(undefined);
});

afterEach(() => {
    storage?.close();
    storage = undefined;
    AuthenticationService.reinstate();
    removeFakeArgon2id();
    argon = undefined;
    vault.remove();
    (Platform as any).OS = originalOS;
    NativeModules.UniqueIdProviderModule.getDeviceUniqueId = originalDeviceId;
    jest.restoreAllMocks();
    DataStorage.wipe();
});

describe('scheme 1: the passcodes of before this change', () => {
    it.each(SCHEME_1_FIXTURES)(
        '%s, device id %s, passcode %s: the same bytes as before',
        async (os, id, passcode, hash) => {
            setDevice(os, id);
            expect(await CoreRepository.hashPasscode(passcode)).toBe(hash);
            // no marker: the same function, the same bytes, and no Argon2id
            expect(await CoreRepository.hashPasscodeWithScheme(passcode, undefined)).toBe(hash);
            expect(await CoreRepository.hashPasscodeWithScheme(passcode, null)).toBe(hash);
            expect(await CoreRepository.hashPasscodeWithScheme(passcode, '')).toBe(hash);
            expect(argon!.argon2id).not.toHaveBeenCalled();
        },
    );

    it('a stored passcode without a marker is checked as scheme 1 and opens its vaults', async () => {
        await start();
        expect(await seedScheme1()).toBe(OLD_SCHEME_1_HASH);
        await addAccounts(OLD_SCHEME_1_HASH);
        expect(storedMarker()).toBeNull();

        await restart();
        expect(await expectEverythingOpens(OLD)).toBe(OLD_SCHEME_1_HASH);
        expect(argon!.argon2id).not.toHaveBeenCalled();
        // an unlock never moves an existing passcode to scheme 2
        expect(storedMarker()).toBeNull();
        expect(settings().passcode).toBe(OLD_SCHEME_1_HASH);
    });
});

describe('the datastore schema', () => {
    const makeVersion23 = async () => {
        const v23 = sortedSchemas().find((entry) => entry.schemaVersion === 23);
        const realm = new Realm({
            path: PATH,
            encryptionKey: KEY,
            schema: flatMap(v23.schemas, 'schema'),
            schemaVersion: 23,
        });
        require('../../models/schemas/populate').populateDataStore(realm);
        realm.write(() => {
            const core = realm.objects<any>('Core')[0];
            core.passcode = OLD_SCHEME_1_HASH;
            core.initialized = true;
            core.passcodeFailedAttempts = 2;
            core.purgeOnBruteForce = true;
            for (const account of ACCOUNTS) {
                realm.create('Account', {
                    address: account.address,
                    publicKey: account.publicKey,
                    accessLevel: AccessLevels.Full,
                    encryptionLevel: EncryptionLevels.Passcode,
                });
                vault.blobs.set(account.publicKey, { data: account.secret, key: OLD_SCHEME_1_HASH });
            }
        });
        expect(realm.schemaVersion).toBe(23);
        expect(Object.keys(realm.objects<any>('Core')[0].toJSON())).not.toContain('passcodeScheme');
        realm.close();
    };

    it('version 24 adds the marker field and nothing else', () => {
        const [previous, latest] = sortedSchemas().slice(-2);
        expect(latest.schemaVersion).toBe(24);
        const before = previous.schemas.CoreSchema.schema.properties;
        const after = latest.schemas.CoreSchema.schema.properties;
        expect(Object.keys(after).filter((name) => !(name in before))).toEqual(['passcodeScheme']);
        expect(Object.keys(before).filter((name) => !(name in after))).toEqual([]);
        expect(after.passcodeScheme).toEqual({ type: 'string', optional: true });
        for (const name of Object.keys(before)) expect(after[name]).toEqual(before[name]);
        for (const name of Object.keys(previous.schemas)) {
            if (name !== 'CoreSchema') expect(latest.schemas[name]).toBe(previous.schemas[name]);
        }
    });

    it('migration from version 23, scheme 1 passcode and accounts: nothing changes, everything opens', async () => {
        await makeVersion23();

        await start();
        expect(storage!.dataStore!.schemaVersion).toBe(24);
        expect(settings().passcode).toBe(OLD_SCHEME_1_HASH);
        expect(storedMarker()).toBeNull();
        expect(settings().initialized).toBe(true);
        expect(settings().passcodeFailedAttempts).toBe(2);
        expect(settings().purgeOnBruteForce).toBe(true);
        expect(
            AccountRepository.findAll()
                .map((account: any) => account.publicKey)
                .sort(),
        ).toEqual(ACCOUNTS.map((account) => account.publicKey).sort());

        expect(await expectEverythingOpens(OLD)).toBe(OLD_SCHEME_1_HASH);
        expect(argon!.argon2id).not.toHaveBeenCalled();
        expect(storedMarker()).toBeNull();

        // then "Change passcode": scheme 2, through the journal
        await changePasscode(NEW);
        expect(parsePasscodeScheme(storedMarker()).scheme).toBe(2);
        await restart();
        await expectEverythingOpens(NEW);
        expectNoLeftovers();
    });

    it('code that knows up to version 23 stops on a version 24 datastore before any passcode check', async () => {
        await start();
        await CoreRepository.setPasscode(OLD);
        await flush(5);
        expect(parsePasscodeScheme(storedMarker()).scheme).toBe(2);
        storage!.close();
        const fileBefore = crypto.createHash('sha256').update(fs.readFileSync(PATH)).digest('hex');

        // the code of before this change: its newest schema is version 23
        const schemas = require('../../models/schemas').default;
        const removed = schemas.pop();
        expect(removed.schemaVersion).toBe(24);
        try {
            const older = new DataStorage();
            const open = jest.spyOn(older, 'open');
            const repositories = jest.spyOn(older, 'initRepositories');
            let error: any;
            try {
                await older.initialize();
            } catch (e) {
                error = e;
            }
            // "Update needed" (issue 608), not a lock screen: no passcode is compared, nothing is counted or wiped
            expect(isDatastoreNewerThanCodeError(error)).toBe(true);
            expect(error.fileSchemaVersion).toBe(24);
            expect(error.codeSchemaVersion).toBe(23);
            expect(open).not.toHaveBeenCalled();
            expect(repositories).not.toHaveBeenCalled();
        } finally {
            schemas.push(removed);
        }
        expect(crypto.createHash('sha256').update(fs.readFileSync(PATH)).digest('hex')).toBe(fileBefore);

        // the newer code opens it again with the passcode as it was
        await start();
        await expectEverythingOpensWithoutAccounts(OLD);
    });
});

describe('set-up: a new passcode', () => {
    it('gets scheme 2: a marker with a random salt and the cost of the constant, stored with the hash', async () => {
        await start();
        const hash = await CoreRepository.setPasscode(OLD);
        await flush(5);

        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(hash).not.toBe(OLD_SCHEME_1_HASH);
        expect(settings().passcode).toBe(hash);
        const marker = parsePasscodeScheme(storedMarker()) as PasscodeScheme2;
        expect(marker).toEqual({ scheme: 2, salt: expect.stringMatching(/^[0-9a-f]{32}$/), ...PASSCODE_ARGON2ID_COST });
        expect(hash).toBe(fakeArgon2idValue({ password: '313233343536', ...marker }));

        // accounts get the hash as their vault key, and after a new start everything opens
        await addAccounts(hash);
        await restart();
        expect(await expectEverythingOpens(OLD)).toBe(hash);
    });

    it.each([
        ['the native function is not there', 'no function', () => removeFakeArgon2id()],
        ['the native function fails', 'no hash', () => argon!.argon2id.mockRejectedValue(new Error('no memory'))],
        [
            'the native function gives two values',
            'no hash',
            () => argon!.argon2id.mockResolvedValueOnce('ab'.repeat(32)),
        ],
        ['there are no random bytes', 'no salt', () => argon!.randomBytes.mockRejectedValue(new Error('no generator'))],
    ])(
        '%s: the new passcode gets scheme 1, as before, and the log has the reason "%s"',
        async (_name, reason, arrange) => {
            await start();
            arrange();
            const warn = jest.fn();
            jest.spyOn(LoggerService, 'createLogger').mockReturnValue({ warn } as any);
            const hash = await CoreRepository.setPasscode(OLD);
            await flush(5);

            // one line with a fixed reason word, and nothing of the passcode or the hash
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(`New passcode: scheme 1, scheme 2 was not possible (${reason})`);
            (LoggerService.createLogger as jest.Mock).mockRestore();

            expect(hash).toBe(OLD_SCHEME_1_HASH);
            expect(settings().passcode).toBe(OLD_SCHEME_1_HASH);
            expect(storedMarker()).toBeNull();

            await addAccounts(hash);
            await restart();
            expect(await expectEverythingOpens(OLD)).toBe(OLD_SCHEME_1_HASH);
        },
    );
});

describe('unlock: the same rules for scheme 1 and scheme 2', () => {
    const prepare = async (scheme: string) => {
        await start();
        if (scheme === 'scheme 1') {
            await seedScheme1();
        } else {
            await CoreRepository.setPasscode(OLD);
            await flush(5);
        }
        expect(parsePasscodeScheme(storedMarker()).scheme).toBe(scheme === 'scheme 1' ? 1 : 2);
        await addAccounts(settings().passcode!);
        CoreRepository.saveSettings({ purgeOnBruteForce: true });
        await flush(5);
    };

    it.each(['scheme 1', 'scheme 2'])(
        '%s: the correct passcode unlocks, a wrong one is refused and counted',
        async (scheme) => {
            await prepare(scheme);

            clock = 2000;
            const wrong = await unlockError('654321');
            expect(wrong.message).toBe(Localize.t('global.invalidPasscode'));
            expect(settings().passcodeFailedAttempts).toBe(1);
            expect(settings().lastPasscodeFailedTimestamp).toBe(2000);

            clock = 2001;
            expect((await unlockError('111111')).message).toBe(Localize.t('global.invalidPasscode'));
            expect(settings().passcodeFailedAttempts).toBe(2);
            expect(settings().lastPasscodeFailedTimestamp).toBe(2001);

            // the correct passcode: the counter goes back to 0
            await expectEverythingOpens(OLD);
            expect(settings().lastPasscodeFailedTimestamp).toBe(0);
        },
    );

    it.each(['scheme 1', 'scheme 2'])(
        '%s: the time lock after wrong attempts, also for the correct passcode',
        async (scheme) => {
            await prepare(scheme);
            for (let attempt = 1; attempt <= 6; attempt++) {
                clock += 1;
                expect((await unlockError('654321')).message).toBe(Localize.t('global.invalidPasscode'));
                expect(settings().passcodeFailedAttempts).toBe(attempt);
            }

            // locked for a time: no hash is made, the counter does not move
            argon!.argon2id.mockClear();
            const hashSpy = jest.spyOn(CoreRepository, 'hashPasscode');
            clock += 1;
            const locked = await unlockError(OLD);
            expect(locked.message).toBe(Localize.t('global.tooManyAttempts', { after: 1 }));
            expect(settings().passcodeFailedAttempts).toBe(6);
            expect(argon!.argon2id).not.toHaveBeenCalled();
            expect(hashSpy).not.toHaveBeenCalled();

            // after the time lock the correct passcode unlocks
            clock += 3600;
            await expectEverythingOpens(OLD);
        },
    );

    it.each(['scheme 1', 'scheme 2'])('%s: the warning at 9 wrong attempts and the wipe at 10', async (scheme) => {
        await prepare(scheme);
        CoreRepository.saveAuthenticationSettings({ passcodeFailedAttempts: 8, lastPasscodeFailedTimestamp: 0 });

        clock = 100000;
        expect((await unlockError('654321')).message).toBe(Localize.t('global.invalidPasscode'));
        expect(settings().passcodeFailedAttempts).toBe(9);
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(AuthenticationService.resetApp).not.toHaveBeenCalled();

        clock = 200000;
        expect((await unlockError('654321')).message).toBe(Localize.t('global.invalidPasscode'));
        expect(settings().passcodeFailedAttempts).toBe(10);
        expect(AuthenticationService.resetApp).toHaveBeenCalledTimes(1);
    });

    it('scheme 2 uses the stored cost values and the stored salt, not those of the constant', async () => {
        await start();
        const marker: PasscodeScheme2 = {
            scheme: 2,
            salt: 'aabbccddeeff00112233445566778899aabb',
            memoryKiB: 47104,
            iterations: 1,
            parallelism: 4,
            length: 48,
        };
        expect(marker).not.toMatchObject(PASSCODE_ARGON2ID_COST);
        const hash = fakeArgon2idValue({ password: '313233343536', ...marker });
        CoreRepository.savePasscodeHash(hash, JSON.stringify(marker));
        await addAccounts(hash);

        await restart();
        argon!.argon2id.mockClear();
        expect(await expectEverythingOpens(OLD)).toBe(hash);
        expect(argon!.argon2id).toHaveBeenCalledTimes(1);
        expect(argon!.argon2id).toHaveBeenCalledWith({
            password: '313233343536',
            salt: marker.salt,
            memoryKiB: 47104,
            iterations: 1,
            parallelism: 4,
            length: 48,
        });
        // a wrong passcode is a wrong passcode with these values too
        expect((await unlockError('654321')).message).toBe(Localize.t('global.invalidPasscode'));
    });

    it('a second passcode while a check runs does not start a second run and is not counted', async () => {
        await start();
        await CoreRepository.setPasscode(OLD);
        await flush(5);

        let release: (value: string) => void = () => undefined;
        argon!.argon2id.mockClear();
        argon!.argon2id.mockImplementationOnce(
            (params) =>
                new Promise<string>((resolve) => {
                    release = () => resolve(fakeArgon2idValue(params));
                }),
        );

        const first = unlock(OLD);
        await flush(5);
        expect(argon!.argon2id).toHaveBeenCalledTimes(1);

        // the second entry (a wrong passcode) while the first check waits for the native answer
        const second = await unlockError('654321');
        expect(isPasscodeCheckBusyError(second)).toBe(true);
        expect(argon!.argon2id).toHaveBeenCalledTimes(1);
        expect(settings().passcodeFailedAttempts).toBe(0);

        release('');
        expect(await first).toBe(settings().passcode);
        expect(settings().passcodeFailedAttempts).toBe(0);

        // the next check runs as normal (also after a check that ended with an error)
        expect((await unlockError('654321')).message).toBe(Localize.t('global.invalidPasscode'));
        expect(settings().passcodeFailedAttempts).toBe(1);
        clock += 1;
        expect(await unlock(OLD)).toBe(settings().passcode);
    });

    it('a check that never gets an answer keeps the next one out for a limited time only', async () => {
        await start();
        await CoreRepository.setPasscode(OLD);
        await flush(5);

        // the native call of the first check never answers
        argon!.argon2id.mockClear();
        argon!.argon2id.mockImplementationOnce(() => new Promise<string>(() => {}));
        const startedAt = Date.now();
        const now = jest.spyOn(Date, 'now').mockReturnValue(startedAt);
        unlock(OLD).catch(() => undefined);
        await flush(5);
        expect(argon!.argon2id).toHaveBeenCalledTimes(1);

        // inside the limit: refused, no second run
        now.mockReturnValue(startedAt + PASSCODE_CHECK_LIMIT_MS - 1);
        expect(isPasscodeCheckBusyError(await unlockError(OLD))).toBe(true);
        expect(argon!.argon2id).toHaveBeenCalledTimes(1);

        // after the limit: a new check runs and unlocks
        now.mockReturnValue(startedAt + PASSCODE_CHECK_LIMIT_MS);
        expect(await unlock(OLD)).toBe(settings().passcode);
        expect(argon!.argon2id).toHaveBeenCalledTimes(2);
        expect(settings().passcodeFailedAttempts).toBe(0);
    });
});

describe('a scheme that this code can not use: "Update needed", never "wrong passcode"', () => {
    const unknownMarkers: [string, string][] = [
        [
            'a later scheme number',
            JSON.stringify({
                scheme: 3,
                salt: '00'.repeat(16),
                memoryKiB: 19456,
                iterations: 2,
                parallelism: 1,
                length: 32,
            }),
        ],
        [
            'a scheme 2 marker with a field of a later version',
            JSON.stringify({
                scheme: 2,
                salt: '00'.repeat(16),
                memoryKiB: 19456,
                iterations: 2,
                parallelism: 1,
                length: 32,
                hardwareKey: 1,
            }),
        ],
        ['a marker that is not JSON', 'argon2id$v=19'],
    ];

    /** scheme 1 passcode with accounts, 9 failed attempts and the wipe rule on: one more wrong one would wipe */
    const atTheEdge = async (marker: string | undefined, hash?: string) => {
        await start();
        const stored = hash ?? (await seedScheme1());
        await addAccounts(stored);
        CoreRepository.realm.write(() => {
            const core = settings();
            core.passcode = stored;
            core.passcodeScheme = marker;
            core.purgeOnBruteForce = true;
            core.passcodeFailedAttempts = 9;
            core.lastPasscodeFailedTimestamp = 0;
        });
    };

    const expectNothingCounted = () => {
        expect(settings().passcodeFailedAttempts).toBe(9);
        expect(settings().lastPasscodeFailedTimestamp).toBe(0);
        expect(AuthenticationService.resetApp).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expectNoLeftovers();
    };

    it.each(unknownMarkers)('%s at the passcode entry: no attempt counted, no wipe', async (_name, marker) => {
        await atTheEdge(marker);
        const hashSpy = jest.spyOn(CoreRepository, 'hashPasscode');
        clock = 500000;

        for (const passcode of [OLD, '654321']) {
            const error = await unlockError(passcode);
            expect(error.message).toContain(Localize.t('global.updateNeededExplain'));
            expect(error.message).not.toBe(Localize.t('global.invalidPasscode'));
            expectNothingCounted();
        }
        // the typed passcode was never compared with a scheme 1 hash
        expect(hashSpy).not.toHaveBeenCalled();
        expect(argon!.argon2id).not.toHaveBeenCalled();
    });

    it.each(unknownMarkers)(
        '%s at the start of the app: the start stops before a lock screen',
        async (_name, marker) => {
            await atTheEdge(marker);
            const stored = settings().passcode;
            storage!.close();
            const wipe = jest.spyOn(DataStorage, 'wipe');

            const error = await startError();
            expect(isPasscodeSchemeNotSupportedError(error)).toBe(true);
            expect(isDatastoreNewerThanCodeError(error)).toBe(false);
            expect(storage!.dataStore!.isClosed).toBe(true);
            expect(wipe).not.toHaveBeenCalled();
            expect(AuthenticationService.resetApp).not.toHaveBeenCalled();
            expectNoLeftovers();
            wipe.mockRestore();

            // the data is as it was: the passcode, its marker, the counter and the accounts
            const latest = sortedSchemas().slice(-1)[0];
            const realm = new Realm({
                path: PATH,
                encryptionKey: KEY,
                schema: flatMap(latest.schemas, 'schema'),
                schemaVersion: latest.schemaVersion,
            });
            const core = realm.objects<any>('Core')[0];
            expect(core.passcode).toBe(stored);
            expect(core.passcodeScheme).toBe(marker);
            expect(core.passcodeFailedAttempts).toBe(9);
            expect(realm.objects('Account')).toHaveLength(ACCOUNTS.length);
            realm.close();
        },
    );

    it('a scheme 2 passcode on a native build without Argon2id: the same, at the start and at the entry', async () => {
        await start();
        await CoreRepository.setPasscode(OLD);
        await flush(5);
        const hash = settings().passcode!;
        const marker = storedMarker()!;
        storage!.close();
        DataStorage.wipe();
        await atTheEdge(marker, hash);

        // the native function is gone (an older native build under this JS)
        removeFakeArgon2id();
        const hashSpy = jest.spyOn(CoreRepository, 'hashPasscode');
        clock = 500000;
        for (const passcode of [OLD, '654321']) {
            const error = await unlockError(passcode);
            expect(error.message).toContain(Localize.t('global.updateNeededExplain'));
            expectNothingCounted();
        }
        expect(hashSpy).not.toHaveBeenCalled();

        storage!.close();
        expect(isPasscodeSchemeNotSupportedError(await startError())).toBe(true);
        expect(AuthenticationService.resetApp).not.toHaveBeenCalled();

        // the native function is there again: the passcode works as before
        argon = installFakeArgon2id();
        AuthenticationService.reinstate();
        await start();
        clock = 900000;
        expect(await expectEverythingOpens(OLD)).toBe(hash);
    });

    it('the native function fails during a check: a message to try again, no attempt counted, no wipe', async () => {
        await start();
        await CoreRepository.setPasscode(OLD);
        await flush(5);
        const hash = settings().passcode!;
        const marker = storedMarker()!;
        storage!.close();
        DataStorage.wipe();
        await atTheEdge(marker, hash);
        clock = 500000;

        argon!.argon2id.mockRejectedValueOnce(Object.assign(new Error('no memory'), { code: 'OPERATION_FAILED' }));
        const error = await unlockError(OLD);
        expect(error.message).toBe(Localize.t('global.passcodeCheckFailed'));
        expect(error.message).toMatch(/not counted as a wrong attempt/);
        expectNothingCounted();

        // the next check works
        expect(await expectEverythingOpens(OLD)).toBe(hash);
    });

    it('a start with a scheme 1 or a scheme 2 passcode is not stopped', async () => {
        await start();
        await seedScheme1();
        await restart();
        await CoreRepository.setPasscode(NEW);
        await flush(5);
        await restart();
        expect(parsePasscodeScheme(storedMarker()).scheme).toBe(2);
    });
});

describe('"Change passcode" through the journal', () => {
    const prepare = async (from: string) => {
        await start();
        if (from === 'scheme 1') {
            await seedScheme1();
        } else {
            await CoreRepository.setPasscode(OLD);
            await flush(5);
        }
        await addAccounts(settings().passcode!);
        return { hash: settings().passcode!, marker: storedMarker() };
    };

    it.each(['scheme 1', 'scheme 2'])(
        '%s to scheme 2: a new salt, the vaults get the new key, the old passcode is gone',
        async (from) => {
            const before = await prepare(from);
            await expectEverythingOpens(OLD);

            await changePasscode(NEW);

            const marker = parsePasscodeScheme(storedMarker()) as PasscodeScheme2;
            expect(marker.scheme).toBe(2);
            expect(marker).toMatchObject(PASSCODE_ARGON2ID_COST);
            expect(storedMarker()).not.toBe(before.marker);
            expect(settings().passcode).not.toBe(before.hash);
            expect(settings().passcode).toBe(
                fakeArgon2idValue({ password: Buffer.from(NEW).toString('hex'), ...marker }),
            );
            expectNoLeftovers();

            await restart();
            await expectEverythingOpens(NEW);
            expect((await unlockError(OLD)).message).toBe(Localize.t('global.invalidPasscode'));
            for (const account of ACCOUNTS) expect(await Vault.open(account.publicKey, before.hash)).toBeUndefined();
        },
    );

    it('scheme 2 to scheme 2 with the same digits: a new salt and a new vault key', async () => {
        const before = await prepare('scheme 2');
        await changePasscode(OLD);
        expect(storedMarker()).not.toBe(before.marker);
        expect(settings().passcode).not.toBe(before.hash);
        await restart();
        await expectEverythingOpens(OLD);
        expectNoLeftovers();
    });

    it('the biometric path keeps working after a change: the stored hash opens the vaults', async () => {
        await prepare('scheme 1');
        await changePasscode(NEW);
        await restart();
        // biometrics give no passcode: the vault overlay signs with the stored hash (PasscodeMethod)
        for (const account of ACCOUNTS) {
            expect(await Vault.open(account.publicKey, settings().passcode!)).toBe(account.secret);
        }
    });

    it('scheme 1 to scheme 1 when the native function is not there: as before this change', async () => {
        await prepare('scheme 1');
        removeFakeArgon2id();
        await changePasscode(NEW);
        expect(storedMarker()).toBeNull();
        expect(settings().passcode).toBe(SCHEME_1_FIXTURES[2][3]);
        await restart();
        expect(await expectEverythingOpens(NEW)).toBe(SCHEME_1_FIXTURES[2][3]);
    });

    it('a commit of a scheme 1 hash makes the marker of a scheme 2 hash empty, in the same write', async () => {
        await prepare('scheme 2');
        expect(storedMarker()).toBeTruthy();
        const events: any[] = [];
        const listener = (_settings: any, changes: any) => events.push(changes);
        CoreRepository.on('updateSettings', listener);
        CoreRepository.savePasscodeHash(OLD_SCHEME_1_HASH);
        CoreRepository.off('updateSettings', listener);
        expect(settings().passcode).toBe(OLD_SCHEME_1_HASH);
        expect(storedMarker()).toBeNull();
        expect(events).toEqual([{ passcode: OLD_SCHEME_1_HASH, passcodeScheme: null }]);
        expect(() => CoreRepository.savePasscodeHash('')).toThrow('Empty passcode hash');
    });

    it('a failed vault re-key leaves the old passcode, its marker and the vaults as they were', async () => {
        for (const from of ['scheme 1', 'scheme 2']) {
            const before = await prepare(from);
            (NativeModules.VaultManagerModule.reKeyBatchVaults as jest.Mock).mockRejectedValueOnce(
                new Error('injected native write failure'),
            );
            await expect(changePasscode(NEW)).rejects.toThrow('injected native write failure');
            expect(settings().passcode).toBe(before.hash);
            expect(storedMarker()).toBe(before.marker);
            await restart();
            expect(await expectEverythingOpens(OLD)).toBe(before.hash);
            expectNoLeftovers();

            storage!.close();
            DataStorage.wipe();
            vault.blobs.clear();
        }
    });

    describe.each(['scheme 1', 'scheme 2'])(
        'from %s, the app is ended at each step of the journal and started again',
        (from) => {
            // the vault calls of one complete change, in order: every one is a place where the app can end
            const STEPS = ['exist', 'create', 'reKeyBatch', 'exist', 'exist', 'exist', 'exist', 'purge'];
            const COMMIT_AFTER = STEPS.indexOf('reKeyBatch');

            it('a complete change makes exactly these vault calls', async () => {
                await prepare(from);
                vault.calls.length = 0;
                await changePasscode(NEW);
                expect(vault.calls.map((call) => call.operation)).toEqual(STEPS);
                expect(vault.calls[1].args[0]).toBe(PASSCODE_CHANGE_JOURNAL);
                expect(vault.calls[7].args[0]).toBe(PASSCODE_CHANGE_JOURNAL);
            });

            const stops: [number, string, 'before' | 'after' | 'partial'][] = [];
            STEPS.forEach((operation, index) => {
                stops.push([index, operation, 'before']);
                stops.push([index, operation, 'after']);
                if (operation === 'reKeyBatch') stops.push([index, operation, 'partial']);
            });

            it.each(stops)(
                'ended at call %i (%s), %s its effect: after the start everything opens',
                async (index, operation, mode) => {
                    const before = await prepare(from);
                    vault.calls.length = 0;
                    vault.state.stop = (call) => (call.index === index ? mode : undefined);

                    // the change never ends: the app is gone at this call
                    let settled = false;
                    changePasscode(NEW).then(
                        () => {
                            settled = true;
                        },
                        () => {
                            settled = true;
                        },
                    );
                    await flush();
                    expect(vault.state.stopped).toBe(true);
                    expect(settled).toBe(false);
                    expect(vault.calls[index].operation).toBe(operation);

                    await restart();

                    // The settings are the commit record: before the commit the old passcode, after it the new one.
                    // The commit comes after the complete re-key and before the first call of the clean-up.
                    const committed = index > COMMIT_AFTER;
                    expect(settings().passcode !== before.hash).toBe(committed);
                    expect(storedMarker() !== before.marker).toBe(committed);
                    expect(parsePasscodeScheme(storedMarker()).scheme).toBe(committed || from === 'scheme 2' ? 2 : 1);

                    const valid = committed ? NEW : OLD;
                    const other = committed ? OLD : NEW;
                    await expectEverythingOpens(valid);
                    expect((await unlockError(other)).message).toBe(Localize.t('global.invalidPasscode'));
                    expect(vault.blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
                    expectNoLeftovers();

                    // and the next change works
                    clock += 10;
                    await unlock(valid);
                    await changePasscode(THIRD);
                    await restart();
                    await expectEverythingOpens(THIRD);
                    expectNoLeftovers();
                },
            );
        },
    );
});

describe('two passcode changes at the same time (one app process)', () => {
    const prepare = async (from: string) => {
        await start();
        if (from === 'scheme 1') {
            await seedScheme1();
        } else {
            await CoreRepository.setPasscode(OLD);
            await flush(5);
        }
        await addAccounts(settings().passcode!);
    };

    const journalWrites = () =>
        vault.calls.filter((call) => call.operation === 'create' && call.args[0] === PASSCODE_CHANGE_JOURNAL);

    it.each(['scheme 1', 'scheme 2'])(
        'from %s, the same new passcode two times: one change, both get its answer',
        async (from) => {
            await prepare(from);
            vault.calls.length = 0;
            argon!.randomBytes.mockClear();

            // the change of the app itself (the one that the screen calls)
            const first = changePasscodeOfTheApp(NEW);
            const second = changePasscodeOfTheApp(NEW);
            await Promise.all([first, second]);

            // one salt, one journal, one re-key
            expect(argon!.randomBytes).toHaveBeenCalledTimes(1);
            expect(journalWrites()).toHaveLength(1);
            expect(vault.calls.filter((call) => call.operation === 'reKeyBatch')).toHaveLength(1);

            // vaults, settings and marker agree, and no journal stays
            expect(parsePasscodeScheme(storedMarker()).scheme).toBe(2);
            expect(vault.blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
            expectNoLeftovers();

            // the next start passes, and everything opens with the new passcode
            await restart();
            await expectEverythingOpens(NEW);
            expect((await unlockError(OLD)).message).toBe(Localize.t('global.invalidPasscode'));

            // and the next change of the app works (the first one is not "running" any more)
            await changePasscodeOfTheApp(THIRD);
            await restart();
            await expectEverythingOpens(THIRD);
        },
    );

    it('another new passcode while a change runs is refused before any vault call; the first change wins', async () => {
        await prepare('scheme 1');
        vault.calls.length = 0;

        const first = changePasscodeOfTheApp(NEW);
        await expect(changePasscodeOfTheApp(THIRD)).rejects.toThrow('A passcode change runs already');
        await first;

        expect(journalWrites()).toHaveLength(1);
        expect(vault.blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
        await restart();
        await expectEverythingOpens(NEW);
        expectNoLeftovers();
    });

    it('a change that failed does not keep the next one out', async () => {
        await prepare('scheme 2');
        (NativeModules.VaultManagerModule.reKeyBatchVaults as jest.Mock).mockRejectedValueOnce(new Error('injected'));
        await expect(changePasscodeOfTheApp(NEW)).rejects.toThrow('injected');
        await changePasscodeOfTheApp(NEW);
        await restart();
        await expectEverythingOpens(NEW);
        expectNoLeftovers();
    });
});

describe('a journal that is not of the committed passcode (the state that two changes at once could leave)', () => {
    /** vaults and settings on the committed passcode NEW; a journal of another change (old hash → a third hash) */
    const leaveStaleJournal = async () => {
        await start();
        const old = await seedScheme1();
        await addAccounts(old);
        await changePasscode(NEW);
        const committed = settings().passcode!;
        const other = fakeArgon2idValue({
            password: Buffer.from(NEW).toString('hex'),
            salt: 'ee'.repeat(16),
            ...PASSCODE_ARGON2ID_COST,
        });
        expect(other).not.toBe(committed);
        const storageKey = (await Vault.getStorageEncryptionKey()).toString('hex');
        vault.blobs.set(PASSCODE_CHANGE_JOURNAL, {
            data: JSON.stringify({
                version: 1,
                oldKey: old,
                newKey: other,
                names: ACCOUNTS.map((account) => account.publicKey),
            }),
            key: storageKey,
        });
        return { old, committed, other };
    };

    it('every vault opens with the committed hash: the start passes and the journal is removed', async () => {
        const { committed } = await leaveStaleJournal();
        // leftovers of the other change go with it
        vault.blobs.set(`${ACCOUNTS[0].publicKey}_RECOVER`, { data: ACCOUNTS[0].secret, key: committed });

        await restart();

        expect(vault.blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
        expect(settings().passcode).toBe(committed);
        expect(await expectEverythingOpens(NEW)).toBe(committed);
        expectNoLeftovers();

        // and a change works again
        await changePasscode(THIRD);
        await restart();
        await expectEverythingOpens(THIRD);
    });

    it.each([
        ['is on the old key of the journal', (state: any) => state.old],
        ['is on the new key of the journal', (state: any) => state.other],
        ['is gone', () => undefined],
    ])('one vault %s: the start still stops, and nothing is changed', async (_name, keyOf) => {
        const state = await leaveStaleJournal();
        const name = ACCOUNTS[1].publicKey;
        const key = keyOf(state);
        if (key) {
            vault.blobs.set(name, { data: ACCOUNTS[1].secret, key });
        } else {
            vault.blobs.delete(name);
        }
        const before = JSON.stringify([...vault.blobs.entries()]);
        storage!.close();
        vault.restart();

        const error = await startError();
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('Passcode recovery hash mismatch');
        expect(JSON.stringify([...vault.blobs.entries()])).toBe(before);
        expect(vault.blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(true);
    });
});
