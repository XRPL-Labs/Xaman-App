/**
 * Over-the-air updates on the device: what may be downloaded (only what the signed manifest says it is),
 * what never comes back after a revert, request parameters that can't leak between requests, one request
 * at a time, and the version fields (the backend's appVersion never changes).
 */

import { NativeModules } from 'react-native';

import { GetAppVersionCode, GetAppReadableVersion } from '@common/helpers/app';

import SingletonUpdateService, { UpdateChannel } from '../UpdateService';

// expo-updates as a live object: each test sets what is running and what the server answers
jest.mock('expo-updates', () => ({ __esModule: true }));
const mockUpdates: any = jest.requireMock('expo-updates');

const mockDeveloperMode = { enabled: false };
jest.mock('@store/repositories/core', () => ({
    __esModule: true,
    default: { isDeveloperModeEnabled: () => mockDeveloperMode.enabled },
}));

jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    default: { createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

const manifest = (id: string, otaId: number, channel: string) => ({ id, extra: { xaman: { otaId, channel } } });

const STATE = {
    blockedUpdateIds: [] as string[],
    blockedOtaIds: [] as number[],
    revertedUpdateId: null,
    revertPending: false,
    unhealthyLaunches: 0,
    watchdogLimit: 3,
    automatedTest: false,
};

const { OtaRecoveryModule, AppUtilsModule, SharedPreferencesModule } = NativeModules;

/** a fresh UpdateService: the export is a singleton with a queue and start state */
const load = () => ({ service: new (SingletonUpdateService as any).constructor(), UpdateChannel });

const running = (m?: ReturnType<typeof manifest>) => {
    Object.assign(mockUpdates, {
        isEnabled: true,
        isEmbeddedLaunch: !m,
        isEmergencyLaunch: false,
        updateId: m?.id ?? null,
        runtimeVersion: '5.4.0.456',
        createdAt: m ? new Date('2026-11-05T10:00:00.000Z') : null,
        manifest: m ?? {},
    });
};

const flush = () =>
    new Promise((resolve) => {
        setImmediate(resolve);
    });

const paramsOf = (calls: any[][]) => Object.fromEntries(calls.map(([key, value]) => [key, value]));

beforeEach(() => {
    jest.clearAllMocks();
    mockDeveloperMode.enabled = false;
    Object.assign(mockUpdates, {
        isEnabled: false,
        isEmbeddedLaunch: true,
        isEmergencyLaunch: false,
        updateId: null,
        runtimeVersion: null,
        createdAt: null,
        manifest: {},
        checkForUpdateAsync: jest.fn(async () => ({ isAvailable: false, isRollBackToEmbedded: false })),
        fetchUpdateAsync: jest.fn(async () => ({ isNew: false, isRollBackToEmbedded: false })),
        setExtraParamAsync: jest.fn(async () => undefined),
        reloadAsync: jest.fn(async () => undefined),
    });
    OtaRecoveryModule.getState.mockImplementation(() => Promise.resolve({ ...STATE }));
    // the preferences of the device: nothing kept
    SharedPreferencesModule.get.mockImplementation(() => Promise.resolve(null));
    SharedPreferencesModule.set.mockImplementation(() => Promise.resolve(true));
    AppUtilsModule.appVersion = '5.4.0';
    AppUtilsModule.buildNumber = '456';
});

afterAll(() => {
    AppUtilsModule.appVersion = '0.0.1';
    AppUtilsModule.buildNumber = '1';
});

describe('version fields', () => {
    it('store version: update 0, and every version value as before', () => {
        const { service } = load();
        expect(service.getRunningUpdate()).toMatchObject({ otaId: 0, channel: UpdateChannel.Embedded, updateId: null });
        expect(service.getOtaUpdateId()).toBe(0);
        expect(service.getAppFullVersion()).toBe('5.4.0.456');
        expect(GetAppReadableVersion()).toBe('5.4.0.456');
        expect(GetAppVersionCode()).toBe('5.4.0');
    });

    it('update 12 runs: only the display version gets the 5th digit', () => {
        running(manifest('uuid-12', 12, 'ga'));
        const { service } = load();
        expect(service.getRunningUpdate()).toMatchObject({
            otaId: 12,
            channel: UpdateChannel.General,
            updateId: 'uuid-12',
        });
        expect(service.getAppFullVersion()).toBe('5.4.0.456.12');
        // what the backend, xApps and the store update check see
        expect(GetAppReadableVersion()).toBe('5.4.0.456');
        expect(GetAppVersionCode()).toBe('5.4.0');
    });

    it('a debug build is always the store version', () => {
        running(manifest('uuid-12', 12, 'ga'));
        AppUtilsModule.isDebug = true;
        try {
            const { service } = load();
            expect(service.isEnabled()).toBe(false);
            expect(service.getOtaUpdateId()).toBe(0);
        } finally {
            AppUtilsModule.isDebug = false;
        }
    });
});

describe('automatic check (GA only)', () => {
    beforeEach(() => running());

    it('a developer update offered to a regular check is never downloaded', async () => {
        const offered = manifest('dev-13', 13, 'dev');
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        const { service } = load();
        await expect(service.checkAutomatically()).resolves.toBe(false);
        expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
    });

    it('an update this device reverted never comes back, also under a new id', async () => {
        OtaRecoveryModule.getState.mockResolvedValue({ ...STATE, blockedUpdateIds: ['ga-12'], blockedOtaIds: [12] });
        const { service } = load();

        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: manifest('ga-12', 12, 'ga') });
        await expect(service.checkAutomatically()).resolves.toBe(false);
        const reissued = manifest('reissued-12', 12, 'ga');
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: reissued });
        await expect(service.checkAutomatically()).resolves.toBe(false);

        expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
        // the server learns which ids to skip
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)['ota-blocked']).toBe('ga-12');
    });

    it('anything else than what was checked is wiped before it can run', async () => {
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: manifest('ga-12', 12, 'ga') });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('dev-13', 13, 'dev') });
        const { service } = load();
        await expect(service.checkAutomatically()).rejects.toThrow('Refused a downloaded update');
        expect(OtaRecoveryModule.scheduleRevert).toHaveBeenCalledWith('dev-13', 13);
    });

    it('a GA update is downloaded; it runs from the next start', async () => {
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: manifest('ga-12', 12, 'ga') });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('ga-12', 12, 'ga') });
        const { service } = load();
        await expect(service.checkAutomatically()).resolves.toBe(true);
        expect(OtaRecoveryModule.scheduleRevert).not.toHaveBeenCalled();
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('a signed rollback directive is followed', async () => {
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: true });
        const { service } = load();
        await expect(service.checkAutomatically()).resolves.toBe(true);
        expect(mockUpdates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
    });

    it('every request sets every parameter, so nothing of an interrupted install leaks into it', async () => {
        const { service } = load();
        await service.checkAutomatically();
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)).toEqual({
            'ota-install': null,
            'ota-token': null,
            'ota-exit': null,
            'ota-blocked': null,
            'ota-reverted': null,
            'ota-healthy': null,
            // only set by the update-needed screen: cleared on every other request
            'ota-schema-file': null,
            'ota-schema-code': null,
        });
    });
});

describe('developer installs and leaving developer mode', () => {
    it('installs exactly the requested update, then clears its parameters', async () => {
        running(manifest('ga-12', 12, 'ga'));
        mockUpdates.fetchUpdateAsync.mockImplementation(async () => {
            const sent = paramsOf(mockUpdates.setExtraParamAsync.mock.calls);
            expect(sent['ota-install']).toBe('dev-13');
            expect(sent['ota-token']).toBe('token-13');
            return { isNew: true, manifest: manifest('dev-13', 13, 'dev') };
        });
        const { service } = load();
        await expect(service.installDeveloperUpdate('dev-13', 'token-13')).resolves.toBe(true);
        const after = paramsOf(mockUpdates.setExtraParamAsync.mock.calls);
        expect(after['ota-install']).toBeNull();
        expect(after['ota-token']).toBeNull();
    });

    it('refuses an install the server swapped for another update', async () => {
        running();
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('dev-14', 14, 'dev') });
        const { service } = load();
        await expect(service.installDeveloperUpdate('dev-13', 'token-13')).rejects.toThrow('not the requested update');
        expect(OtaRecoveryModule.scheduleRevert).toHaveBeenCalledWith('dev-14', 14);
    });

    it('leaving developer mode only changes something while a test update runs', async () => {
        running(manifest('ga-12', 12, 'ga'));
        const { service } = load();
        await expect(service.exitDeveloperChannel()).resolves.toBe(false);
        expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
    });

    it('leaving a test update accepts the public version (or a rollback), never another test update', async () => {
        running(manifest('dev-13', 13, 'dev'));
        mockUpdates.fetchUpdateAsync.mockImplementation(async () => {
            expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)['ota-exit']).toBe('1');
            return { isNew: true, manifest: manifest('exit-12', 12, 'exit') };
        });
        let { service } = load();
        await expect(service.exitDeveloperChannel()).resolves.toBe(true);
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)['ota-exit']).toBeNull();

        mockUpdates.fetchUpdateAsync.mockReset();
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: false, isRollBackToEmbedded: true });
        ({ service } = load());
        await expect(service.exitDeveloperChannel()).resolves.toBe(true);

        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('dev-14', 14, 'dev') });
        ({ service } = load());
        await expect(service.exitDeveloperChannel()).rejects.toThrow('Refused a downloaded update');
    });

    it('one request at a time: a check waits for a running install', async () => {
        running();
        let finishInstall: (value: any) => void = () => {};
        mockUpdates.fetchUpdateAsync.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finishInstall = resolve;
                }),
        );
        const { service } = load();
        const install = service.installDeveloperUpdate('dev-13', 'token-13');
        const check = service.checkAutomatically();

        await flush();
        expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();

        finishInstall({ isNew: false });
        await install;
        await check;
        expect(mockUpdates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    });
});

describe('after start', () => {
    it('a test update with developer mode off: leaves it instead of the GA check', async () => {
        running(manifest('dev-13', 13, 'dev'));
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('exit-12', 12, 'exit') });
        const { service } = load();
        await expect(service.checkAfterStart()).resolves.toBe(true);
        expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();
    });

    it('developer mode on: the regular check', async () => {
        running(manifest('dev-13', 13, 'dev'));
        mockDeveloperMode.enabled = true;
        const { service } = load();
        await service.checkAfterStart();
        expect(mockUpdates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    });

    it('automated test runs (Detox) never check and never count as healthy', async () => {
        running();
        OtaRecoveryModule.getState.mockResolvedValue({ ...STATE, automatedTest: true });
        jest.useFakeTimers();
        try {
            const { service } = load();
            await service.onAppStarted();
            jest.runAllTimers();
            expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();
            expect(OtaRecoveryModule.markHealthy).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it('a regular start: healthy after 10 s, the check after 5 s, once', async () => {
        running(manifest('ga-12', 12, 'ga'));
        jest.useFakeTimers();
        try {
            const { service } = load();
            await service.onAppStarted();
            await service.onAppStarted();
            jest.advanceTimersByTime(5000);
            await Promise.resolve();
            expect(OtaRecoveryModule.markHealthy).not.toHaveBeenCalled();
            jest.advanceTimersByTime(5000);
            expect(OtaRecoveryModule.markHealthy).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
        await flush();
        expect(mockUpdates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    });
});

describe('session log', () => {
    /** everything one service instance logged, messages and data, as text */
    const logged = (service: any): string =>
        ['debug', 'warn', 'error']
            .flatMap((level) => service.logger[level].mock.calls)
            .map((call: any[]) => call.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '))
            .join('\n');

    it('at start: what runs, a revert before this launch, launches that never got healthy', async () => {
        running(manifest('uuid-12', 12, 'ga'));
        OtaRecoveryModule.getState.mockResolvedValue({
            ...STATE,
            revertedUpdateId: 'uuid-11',
            unhealthyLaunches: 3,
            blockedOtaIds: [11],
            blockedUpdateIds: ['uuid-11'],
        });
        jest.useFakeTimers();
        try {
            const { service } = load();
            await service.onAppStarted();
            const log = logged(service);
            expect(log).toMatch('OTA updates: running update 12 (GA, uuid-12), store build 5.4.0.456');
            expect(log).toMatch('OTA updates: update uuid-11 was reverted to the store version before this launch');
            expect(log).toMatch('OTA updates: 2 earlier launch(es) of this update did not reach a healthy screen');
            expect(log).toMatch('OTA updates: never installed again on this device: update(s) 11');
        } finally {
            jest.clearAllTimers();
            jest.useRealTimers();
        }
    });

    it('at start: a build without updates says so once', async () => {
        const { service } = load();
        await service.onAppStarted();
        await service.onAppStarted();
        expect(logged(service)).toBe('OTA updates: off in this build');
    });

    it('automatic check: nothing new, a GA download, a rollback, a refusal', async () => {
        running();
        let { service } = load();
        await service.checkAutomatically();
        expect(logged(service)).toMatch('OTA updates: no new GA update');

        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: manifest('ga-12', 12, 'ga') });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('ga-12', 12, 'ga') });
        ({ service } = load());
        await service.checkAutomatically();
        expect(logged(service)).toMatch('OTA updates: update 12 (GA, ga-12) downloaded; it runs from the next start');

        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: true });
        ({ service } = load());
        await service.checkAutomatically();
        expect(logged(service)).toMatch('OTA updates: rollback to the store version received');

        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: manifest('ga-12', 12, 'ga') });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('dev-13', 13, 'dev') });
        ({ service } = load());
        await expect(service.checkAutomatically()).rejects.toThrow();
        expect(logged(service)).toMatch(
            'OTA updates: refused update 13 (test, dev-13): channel dev; wiped before the next start',
        );
    });

    it('a manual install: requested and downloaded, and the install token never in the log', async () => {
        running();
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('dev-13', 13, 'dev') });
        const { service } = load();
        await service.installDeveloperUpdate('dev-13', 'install-token-must-not-be-logged');
        const log = logged(service);
        expect(log).toMatch('OTA updates: installing dev-13 by hand (developer mode)');
        expect(log).toMatch('OTA updates: update 13 (test, dev-13) downloaded; it runs from the next start');
        expect(log).not.toMatch('install-token-must-not-be-logged');
    });

    it('leaving a test update, reverting to the store version, restarting', async () => {
        running(manifest('dev-13', 13, 'dev'));
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: false, isRollBackToEmbedded: true });
        const { service } = load();
        await service.exitDeveloperChannel();
        await service.revertToStoreVersion();
        await service.reloadNow();
        const log = logged(service);
        expect(log).toMatch('OTA updates: leaving update 13 (test, dev-13) for the public version');
        expect(log).toMatch('OTA updates: back to the store version from the next start');
        expect(log).toMatch('OTA updates: revert to the store version scheduled for update 13 (test, dev-13)');
        expect(log).toMatch('OTA updates: restarting to run the downloaded update');
    });
});

describe('going back to the store version, and installing the same update again', () => {
    it('leaving a test update for the store version clears the update storage, no stamp', async () => {
        running(manifest('dev-13', 13, 'dev'));
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: false, isRollBackToEmbedded: true });
        const { service } = load();
        await expect(service.exitDeveloperChannel()).resolves.toBe(true);
        // nothing blocked: (null, 0) only wipes at the next start
        expect(OtaRecoveryModule.scheduleRevert).toHaveBeenCalledWith(null, 0);
    });

    it('leaving a test update for a GA update keeps it (no clearing)', async () => {
        running(manifest('dev-13', 13, 'dev'));
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('exit-12', 12, 'exit') });
        const { service } = load();
        await expect(service.exitDeveloperChannel()).resolves.toBe(true);
        expect(OtaRecoveryModule.scheduleRevert).not.toHaveBeenCalled();
    });

    it('resetUpdateStorage clears at the next start and blocks nothing', async () => {
        running(manifest('ga-12', 12, 'ga'));
        const { service } = load();
        await service.resetUpdateStorage();
        expect(OtaRecoveryModule.scheduleRevert).toHaveBeenCalledWith(null, 0);
        const warned = service.logger.warn.mock.calls.map((c: any[]) => c[0]).join('\n');
        expect(warned).toMatch('OTA updates: downloaded updates are cleared at the next start (nothing blocked)');
    });
});

describe('the datastore is of a newer version of the app: the update-needed screen', () => {
    const offered = manifest('ga-14', 14, 'ga');

    const logged = (service: any): string =>
        ['debug', 'warn', 'error']
            .flatMap((level) => service.logger[level].mock.calls)
            .map((call: any[]) => call.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '))
            .join('\n');

    it('the screen is a healthy launch at once, for the store version and for an update', async () => {
        running();
        load().service.onUpdateRequired();
        expect(OtaRecoveryModule.markHealthy).toHaveBeenCalledTimes(1);

        jest.clearAllMocks();
        running(manifest('ga-12', 12, 'ga'));
        const { service } = load();
        service.onUpdateRequired();
        // a second call (the start-up runs again) changes nothing
        service.onUpdateRequired();
        expect(OtaRecoveryModule.markHealthy).toHaveBeenCalledTimes(1);
        // nothing is reverted, blocked or asked from the server by this
        expect(OtaRecoveryModule.scheduleRevert).not.toHaveBeenCalled();
        expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();
        expect(logged(service)).toMatch(
            'OTA updates: running update 12 (GA, ga-12), store build 5.4.0.456: ' +
                'the datastore is of a newer version of the app, an update is needed',
        );
    });

    it('the next request tells the server that the running update is healthy', async () => {
        running(manifest('ga-12', 12, 'ga'));
        const { service } = load();
        service.onUpdateRequired();
        await service.fetchRequiredUpdate();
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)['ota-healthy']).toBe('ga-12');
    });

    it('a build without over-the-air updates asks nothing', async () => {
        const { service } = load();
        service.onUpdateRequired();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('disabled');
        expect(OtaRecoveryModule.markHealthy).not.toHaveBeenCalled();
        expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('a new GA update is downloaded and the app restarts into it', async () => {
        running();
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: offered });
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('restarting');
        expect(mockUpdates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
        expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(1);
        expect(OtaRecoveryModule.scheduleRevert).not.toHaveBeenCalled();
    });

    it('no update on the server: no restart, and the next look asks the server again', async () => {
        running();
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('notAvailable');
        await expect(service.fetchRequiredUpdate()).resolves.toBe('notAvailable');
        expect(mockUpdates.checkForUpdateAsync).toHaveBeenCalledTimes(2);
        expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('no network: no restart, nothing thrown, and a later look works', async () => {
        running();
        mockUpdates.checkForUpdateAsync.mockRejectedValueOnce(new Error('The request timed out.'));
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('failed');
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();

        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: offered });
        await expect(service.fetchRequiredUpdate()).resolves.toBe('restarting');
        expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(1);
    });

    it('a download that fails: no restart, nothing thrown', async () => {
        running();
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        mockUpdates.fetchUpdateAsync.mockRejectedValue(new Error('Failed to download new update'));
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('failed');
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('the same rules as the automatic check: no test update, nothing that was reverted on this device', async () => {
        running();
        const { service } = load();

        const test = manifest('dev-13', 13, 'dev');
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: test });
        await expect(service.fetchRequiredUpdate()).resolves.toBe('notAvailable');

        OtaRecoveryModule.getState.mockResolvedValue({ ...STATE, blockedUpdateIds: ['ga-14'], blockedOtaIds: [14] });
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        await expect(service.fetchRequiredUpdate()).resolves.toBe('notAvailable');

        expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('something else than what was checked is wiped, and the app does not restart', async () => {
        running();
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: manifest('dev-13', 13, 'dev') });
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('failed');
        expect(OtaRecoveryModule.scheduleRevert).toHaveBeenCalledWith('dev-13', 13);
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('a rollback directive is taken as always, but is no reason to restart', async () => {
        running(manifest('ga-12', 12, 'ga'));
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: true });
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('notAvailable');
        expect(mockUpdates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    describe('one restart per update', () => {
        // the preferences of the device, as they survive a restart
        let kept: Record<string, string>;

        beforeEach(() => {
            kept = {};
            SharedPreferencesModule.get.mockImplementation((key: string) => Promise.resolve(kept[key] ?? null));
            SharedPreferencesModule.set.mockImplementation((key: string, value: string) => {
                kept[key] = value;
                return Promise.resolve(true);
            });
            SharedPreferencesModule.del.mockImplementation((key: string) => {
                delete kept[key];
                return Promise.resolve(true);
            });
            // expo-updates says "new" each time a fetch ends with an update that is newer than the bundle that
            // runs, also when that update is on the device already
            mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
            mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: offered });
        });

        it('keeps the id of the update before it restarts', async () => {
            running();
            mockUpdates.reloadAsync.mockImplementation(async () => {
                // the note is on the device before the restart starts
                expect(kept).toEqual({ OTA_REQUIRED_RESTART_ID: 'ga-14' });
            });
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('restarting');
            expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(1);
        });

        it('the restart did not start the update: the same bundle looks again and does not restart again', async () => {
            running();
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('restarting');

            // after the restart: a new JS context, the same bundle runs, the update is still offered and "new"
            for (let start = 0; start < 5; start++) {
                const { service } = load();
                // the answer says where the update is: the screen tells the user to close and open the app
                await expect(service.fetchRequiredUpdate()).resolves.toBe('onDevice');
                // and "Try again" in that start
                await expect(service.fetchRequiredUpdate()).resolves.toBe('onDevice');
                expect(logged(service)).toMatch('OTA updates: no second restart for update ga-14');
            }

            expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(1);
            // each look still asks the server; the loader finds the update in its own database
            expect(mockUpdates.checkForUpdateAsync).toHaveBeenCalledTimes(11);
        });

        it('another update after that restarts the app again, once', async () => {
            running();
            await load().service.fetchRequiredUpdate();

            const next = manifest('ga-15', 15, 'ga');
            mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: next });
            mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: next });
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('restarting');
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('onDevice');

            expect(kept).toEqual({ OTA_REQUIRED_RESTART_ID: 'ga-15' });
            expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(2);
        });

        it('no restart when the note can not be kept or read: the update runs from the next start', async () => {
            running();
            SharedPreferencesModule.set.mockImplementation(() => Promise.reject(new Error('no storage')));
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('onDevice');

            SharedPreferencesModule.get.mockImplementation(() => Promise.reject(new Error('no storage')));
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('onDevice');

            expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
        });

        it('restart: false (the stand-in alert): the update is downloaded, no restart, no note', async () => {
            running();
            const { service } = load();
            await expect(
                service.fetchRequiredUpdate({ fileSchemaVersion: 24, codeSchemaVersion: 23, restart: false }),
            ).resolves.toBe('onDevice');
            expect(mockUpdates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
            expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
            expect(kept).toEqual({});
            // the server still learns of the state
            const params = paramsOf(mockUpdates.setExtraParamAsync.mock.calls);
            expect(params['ota-schema-file']).toBe('24');
            expect(params['ota-schema-code']).toBe('23');
            expect(logged(service)).toMatch('it runs from the next start');
        });

        it('restart: false leaves no note behind: a later look of the screen restarts the app, once', async () => {
            running();
            await expect(load().service.fetchRequiredUpdate({ restart: false })).resolves.toBe('onDevice');
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('restarting');
            expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(1);
            expect(kept).toEqual({ OTA_REQUIRED_RESTART_ID: 'ga-14' });
        });

        it('no restart for an update without an id', async () => {
            running();
            mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: { extra: offered.extra } });
            const { service } = load();
            await expect(service.fetchRequiredUpdate()).resolves.toBe('onDevice');
            expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
            // the log does not say that the app restarted for it before
            expect(logged(service)).toMatch('OTA updates: no restart for an update without an id');
            expect(logged(service)).not.toMatch('restarted for it before');
            expect(kept).toEqual({});
        });

        it('the restart call fails: the note goes away, and the next look restarts once more', async () => {
            running();
            mockUpdates.reloadAsync.mockRejectedValueOnce(new Error('the launcher could not get a file'));
            const { service } = load();

            // no restart happened: the update is on the device, the note of a restart is not kept
            await expect(service.fetchRequiredUpdate()).resolves.toBe('onDevice');
            expect(kept).toEqual({});

            // "Try again" in the same start is not blocked
            await expect(service.fetchRequiredUpdate()).resolves.toBe('restarting');
            expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(2);
            expect(kept).toEqual({ OTA_REQUIRED_RESTART_ID: 'ga-14' });
        });

        it('a normal start takes the note away: the same update can restart the app at a later time', async () => {
            // an earlier time: the screen restarted the app into update 14, and it ran well
            running();
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('restarting');
            expect(kept).toEqual({ OTA_REQUIRED_RESTART_ID: 'ga-14' });

            running(offered);
            await load().service.onAppStarted();
            await flush();
            expect(kept).toEqual({});

            // later: the downloaded updates are gone (not blocked), the store bundle shows the screen and gets
            // update 14 again: it restarts
            running();
            await expect(load().service.fetchRequiredUpdate()).resolves.toBe('restarting');
            expect(mockUpdates.reloadAsync).toHaveBeenCalledTimes(2);
        });

        it('the note stays over starts that show the screen (they are not normal starts)', async () => {
            running();
            await load().service.fetchRequiredUpdate();
            const { service } = load();
            service.onUpdateRequired();
            await flush();
            expect(kept).toEqual({ OTA_REQUIRED_RESTART_ID: 'ga-14' });
        });

        it('the automatic check of a normal start is not changed by the note', async () => {
            running();
            kept.OTA_REQUIRED_RESTART_ID = 'ga-14';
            await expect(load().service.checkAutomatically()).resolves.toBe(true);
            expect(SharedPreferencesModule.get).not.toHaveBeenCalled();
            expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
        });
    });

    it('tells the server the schema versions of the file and of the code, on these requests only', async () => {
        running(manifest('ga-12', 12, 'ga'));
        const { service } = load();

        await service.fetchRequiredUpdate({ fileSchemaVersion: 24, codeSchemaVersion: 23 });
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)).toMatchObject({
            'ota-schema-file': '24',
            'ota-schema-code': '23',
            'ota-install': null,
            'ota-token': null,
            'ota-exit': null,
        });

        // a normal check after it clears them
        mockUpdates.setExtraParamAsync.mockClear();
        await service.checkAutomatically();
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)).toMatchObject({
            'ota-schema-file': null,
            'ota-schema-code': null,
        });

        // versions that are not known are not sent
        mockUpdates.setExtraParamAsync.mockClear();
        await service.fetchRequiredUpdate();
        expect(paramsOf(mockUpdates.setExtraParamAsync.mock.calls)).toMatchObject({
            'ota-schema-file': null,
            'ota-schema-code': null,
        });
    });

    it('an automated test run never looks for or downloads an update from this screen', async () => {
        running();
        OtaRecoveryModule.getState.mockResolvedValue({ ...STATE, automatedTest: true });
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: offered });
        const { service } = load();
        await expect(service.fetchRequiredUpdate()).resolves.toBe('notAvailable');
        expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();
        expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
        expect(mockUpdates.reloadAsync).not.toHaveBeenCalled();
    });

    it('a restart that fails is reported, not thrown', async () => {
        running();
        mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: offered });
        mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: offered });
        mockUpdates.reloadAsync.mockRejectedValue(new Error('reload failed'));
        const { service } = load();
        // the update is on the device: the screen tells the user to close and open the app
        await expect(service.fetchRequiredUpdate()).resolves.toBe('onDevice');
    });

    it('never reads the datastore', async () => {
        // the repository mock of this file has isDeveloperModeEnabled only: any other read would throw
        running(manifest('dev-13', 13, 'dev'));
        const spy = jest.spyOn(jest.requireMock('@store/repositories/core').default, 'isDeveloperModeEnabled');
        const { service } = load();
        service.onUpdateRequired();
        await service.fetchRequiredUpdate();
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });
});
