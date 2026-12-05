/**
 * Update Service
 * Over-the-air JS updates (expo-updates, self hosted). The update server, the signing and the
 * rules for what may ship over the air are described in the backend repo (docs/ota-updates.md).
 *
 * - After launch (independent of unlocking) it looks for a GA update and downloads it; the update
 *   runs from the next cold start.
 * - It only accepts what the signed manifest says it is: automatic checks take GA updates or a
 *   rollback to the store version. Anything else that gets downloaded is wiped before it can run.
 * - Developer-mode installs and leaving developer mode use the same serialized queue, so their
 *   request parameters never overwrite each other.
 * - A launch counts as healthy once the first screen has been up for a while (native watchdog:
 *   an update that never gets there is reverted to the store version).
 * - Everything it decides goes to the session log (Settings > Advanced > Session log), prefixed
 *   "OTA updates:". Install tokens never do.
 * - Going back to the store version never leaves it "newer" than the updates (see exitDeveloperChannel),
 *   so a developer can install the same update again.
 * - When the datastore is of a newer version of the app than the bundle that runs (an update with a schema
 *   change went away), the app shows the update-needed screen in place of its first screen. That screen is a
 *   healthy launch too, and it asks for the newest GA update at once (see onUpdateRequired).
 */

import { NativeModules } from 'react-native';
import * as Updates from 'expo-updates';

import { IsDebugBuild, GetAppReadableVersion } from '@common/helpers/app';
import Preferences from '@common/libs/preferences';
import { fullAppVersion } from '@common/helpers/readableAppVersion';

import CoreRepository from '@store/repositories/core';

import LoggerService, { LoggerInstance } from '@services/LoggerService';

/* Constants  ==================================================================== */
const { OtaRecoveryModule } = NativeModules;

// a launch is healthy when the first screen stayed up this long
const HEALTHY_AFTER_MS = 10 * 1000;
// look for an update this long after the first screen, never during startup
const AUTOMATIC_CHECK_DELAY_MS = 5 * 1000;

/* Types  ==================================================================== */
export enum UpdateChannel {
    Embedded = 'embedded',
    Developer = 'dev',
    General = 'ga',
    Exit = 'exit',
}

export interface RunningUpdate {
    updateId: string | null;
    otaId: number;
    channel: UpdateChannel;
    runtimeVersion: string | null;
    createdAt: Date | null;
    isEmergencyLaunch: boolean;
}

interface RecoveryState {
    blockedUpdateIds: string[];
    blockedOtaIds: number[];
    revertedUpdateId: string | null;
    revertPending: boolean;
    unhealthyLaunches: number;
    watchdogLimit: number;
    automatedTest: boolean;
}

/** What the update-needed screen gets back from a look for the update that opens the datastore again */
export enum RequiredUpdateResult {
    /** a new update is on the device: the app restarts into it */
    Restarting = 'restarting',
    /** the server has no newer update for this build (yet) */
    NotAvailable = 'notAvailable',
    /** the check or the download did not work (no network, server error, refused update) */
    Failed = 'failed',
    /** this build takes no over-the-air updates: only a newer build helps */
    Disabled = 'disabled',
    /** the update is on this device and no restart is made for it: it runs when the app is closed and opened again */
    OnDevice = 'onDevice',
}

/** What the update-needed screen knows: the schema version of the datastore file and the highest one of this code */
export interface RequiredUpdateContext {
    fileSchemaVersion?: number;
    codeSchemaVersion?: number;
    /**
     * false: download the update and make no restart; it runs when the app is closed and opened again.
     * For the plain alert that stands in for the update-needed screen: a restart does not take a system
     * alert off the screen on Android, so the alert would stay over the app that works again.
     */
    restart?: boolean;
}

/** What the automatic check downloaded ('rollback' = the signed directive to go back to the store version) */
type FetchedUpdate = { kind: 'none' | 'rollback' } | { kind: 'update'; updateId: string | undefined };

type Manifest = { id?: string; extra?: { xaman?: { otaId?: number; channel?: string } } } | undefined;

// how the session log names each channel
const CHANNEL_LABEL: Record<UpdateChannel, string> = {
    [UpdateChannel.Embedded]: 'store version',
    [UpdateChannel.Developer]: 'test',
    [UpdateChannel.General]: 'GA',
    [UpdateChannel.Exit]: 'public',
};

// every parameter this service sends; all are set (or cleared) on each request
type ExtraParams = {
    'ota-install': string | null;
    'ota-token': string | null;
    'ota-exit': string | null;
    'ota-blocked': string | null;
    'ota-reverted': string | null;
    'ota-healthy': string | null;
    // only from the update-needed screen: the datastore on this device is of a newer version than the bundle
    'ota-schema-file': string | null;
    'ota-schema-code': string | null;
};

/* Service  ==================================================================== */
class UpdateService {
    private logger: LoggerInstance;
    private queue: Promise<unknown>;
    private started: boolean;
    private updateRequired: boolean;
    private healthyUpdateId: string | null;
    private revertedUpdateId: string | null;

    constructor() {
        this.logger = LoggerService.createLogger('Update');
        this.queue = Promise.resolve();
        this.started = false;
        this.updateRequired = false;
        this.healthyUpdateId = null;
        this.revertedUpdateId = null;
    }

    initialize = (): Promise<void> => {
        return Promise.resolve();
    };

    /**
     * expo-updates is active (release builds with updates enabled)
     */
    isEnabled = (): boolean => {
        return !IsDebugBuild() && Updates.isEnabled;
    };

    /**
     * The bundle that runs now: the store version (otaId 0) or a downloaded update
     */
    getRunningUpdate = (): RunningUpdate => {
        if (!this.isEnabled() || Updates.isEmbeddedLaunch) {
            return {
                updateId: null,
                otaId: 0,
                channel: UpdateChannel.Embedded,
                runtimeVersion: this.isEnabled() ? Updates.runtimeVersion : null,
                createdAt: null,
                isEmergencyLaunch: this.isEnabled() && Updates.isEmergencyLaunch,
            };
        }

        const xaman = (Updates.manifest as Manifest)?.extra?.xaman;
        return {
            updateId: Updates.updateId,
            otaId: Number(xaman?.otaId) || 0,
            channel: this.channelOf(Updates.manifest as Manifest),
            runtimeVersion: Updates.runtimeVersion,
            createdAt: Updates.createdAt,
            isEmergencyLaunch: Updates.isEmergencyLaunch,
        };
    };

    /**
     * The 5th version digit: 0 on the store version
     */
    getOtaUpdateId = (): number => {
        return this.getRunningUpdate().otaId;
    };

    /**
     * For display only: 5.4.0.456.12 while update 12 runs, 5.4.0.456 on the store version.
     * The version sent to the backend (GetAppReadableVersion) never includes the update.
     */
    getAppFullVersion = (): string => {
        return fullAppVersion(GetAppReadableVersion(), this.getOtaUpdateId());
    };

    /**
     * Call once the first screen is up. Never blocks the UI.
     */
    onAppStarted = async (): Promise<void> => {
        if (this.started) {
            return;
        }
        this.started = true;

        if (!this.isEnabled()) {
            this.logger.debug('OTA updates: off in this build');
            return;
        }

        // A normal start: whatever the update-needed screen restarted the app for at an earlier time is over
        // (see fetchRequiredUpdate). Without this, the same update could not restart the app a next time.
        this.forgetRequiredRestart();

        const running = this.getRunningUpdate();
        const state = await this.getRecoveryState();
        const emergency = running.isEmergencyLaunch ? ': EMERGENCY LAUNCH, the update failed to start' : '';
        this.logger.debug(
            `OTA updates: running ${this.describeRunning(running)}, store build ${running.runtimeVersion}${emergency}`,
        );
        if (state?.revertedUpdateId) {
            this.logger.warn(
                `OTA updates: update ${state.revertedUpdateId} was reverted to the store version before this ` +
                    'launch (by hand or by the launch watchdog); this device never installs it again',
            );
        }
        if (running.otaId > 0 && state && state.unhealthyLaunches > 1) {
            this.logger.warn(
                `OTA updates: ${state.unhealthyLaunches - 1} earlier launch(es) of this update did not reach a ` +
                    `healthy screen; it is reverted after ${state.watchdogLimit}`,
            );
        }
        if (state?.blockedOtaIds?.length || state?.blockedUpdateIds?.length) {
            this.logger.debug(
                `OTA updates: never installed again on this device: update(s) ${
                    state.blockedOtaIds?.join(', ') || '-'
                } (${state.blockedUpdateIds?.length ?? 0} id(s))`,
            );
        }
        if (state?.automatedTest) {
            // e2e runs must test the build itself, not whatever update is published
            this.logger.debug('OTA updates: automated test run, no checks');
            return;
        }

        setTimeout(this.markHealthy, HEALTHY_AFTER_MS);
        setTimeout(() => {
            this.checkAfterStart().catch((error) => {
                this.logger.warn('OTA updates: the check after start failed', error);
            });
        }, AUTOMATIC_CHECK_DELAY_MS);
    };

    /**
     * The update-needed screen is up in place of the first screen: the datastore is of a newer version of the
     * app than this bundle (Storage: DatastoreNewerThanCodeError), so nothing else of the app can start.
     * The screen calls this when it is drawn (and so does the plain alert that stands in for it when the
     * screen can not be shown).
     *
     * The bundle itself works (it started, saw the state and drew the screen), so this launch is healthy for
     * the native watchdog, and at once: this is a screen that a user closes within seconds. Without it, a
     * downloaded update that shows this screen would be reverted after a few launches and refused for good on
     * this device, while the store version behind it can not open the datastore either.
     * The server learns of the state from the checks of the screen (fetchRequiredUpdate), not from this.
     * Nothing here needs the datastore.
     */
    onUpdateRequired = (): void => {
        if (this.updateRequired) {
            return;
        }
        this.updateRequired = true;

        if (!this.isEnabled()) {
            this.logger.debug('OTA updates: off in this build');
            return;
        }

        const running = this.getRunningUpdate();
        this.logger.warn(
            `OTA updates: running ${this.describeRunning(running)}, store build ${running.runtimeVersion}: ` +
                'the datastore is of a newer version of the app, an update is needed',
        );

        this.markHealthy();
    };

    /**
     * For the update-needed screen: look for the newest GA update, download it, and restart into it.
     *
     * - The request tells the server the two schema versions, so that it can see devices in this state (the
     *   healthy mark alone would hide them).
     * - The app restarts once per update, and the device remembers which update that was (preferences: the
     *   note has to survive the restart). expo-updates reports an update as new each time a fetch ends with
     *   one that is newer than the bundle that runs, also when it is on the device already. So when the
     *   restart does not start that update (its launch failed before, a damaged file), the same bundle would
     *   look, "find" it and restart again, without end. The second time the answer is OnDevice: the update
     *   runs when the user closes the app and opens it again, and the screen says so.
     *   The note goes away when the restart call itself fails (no restart happened: the next look may try
     *   again) and at every normal start of the app (onAppStarted).
     * - A rollback directive is taken as always (it applies on the next start), but the store version is
     *   never a reason to restart.
     * - With restart: false the update is downloaded and nothing more: no restart and no note of one (the
     *   answer is OnDevice). The update runs from the next start.
     * - An automated test run never downloads a published update (as in onAppStarted).
     * Never throws.
     */
    fetchRequiredUpdate = async (context: RequiredUpdateContext = {}): Promise<RequiredUpdateResult> => {
        if (!this.isEnabled()) {
            return RequiredUpdateResult.Disabled;
        }

        const state = await this.getRecoveryState();
        if (state?.automatedTest) {
            this.logger.debug('OTA updates: automated test run, no look for the needed update');
            return RequiredUpdateResult.NotAvailable;
        }

        const version = (value?: number) => (Number.isInteger(value) ? String(value) : null);

        let fetched: FetchedUpdate;
        try {
            fetched = await this.fetchGeneralUpdate({
                'ota-schema-file': version(context.fileSchemaVersion),
                'ota-schema-code': version(context.codeSchemaVersion),
            });
        } catch (error) {
            this.logger.warn('OTA updates: the look for the needed update failed', error);
            return RequiredUpdateResult.Failed;
        }

        if (fetched.kind !== 'update') {
            return RequiredUpdateResult.NotAvailable;
        }

        if (context.restart === false) {
            this.logger.debug('OTA updates: the needed update is on the device; it runs from the next start');
            return RequiredUpdateResult.OnDevice;
        }

        // one restart per update
        const { updateId } = fetched;
        if (!updateId) {
            // nothing to remember it by, so no restart: it runs when the app is closed and opened again
            this.logger.warn('OTA updates: no restart for an update without an id; it runs from the next start');
            return RequiredUpdateResult.OnDevice;
        }
        try {
            if ((await Preferences.get(Preferences.keys.OTA_REQUIRED_RESTART_ID)) === updateId) {
                this.logger.warn(
                    `OTA updates: no second restart for update ${updateId}: the app restarted for it before ` +
                        'and it did not start; it runs when the app is closed and opened again',
                );
                return RequiredUpdateResult.OnDevice;
            }
            await Preferences.set(Preferences.keys.OTA_REQUIRED_RESTART_ID, updateId);
        } catch (error) {
            // without the note of this restart a second one could follow: the update runs from the next start
            this.logger.warn('OTA updates: no restart, the note of it could not be kept', error);
            return RequiredUpdateResult.OnDevice;
        }

        try {
            await this.reloadNow();
            return RequiredUpdateResult.Restarting;
        } catch (error) {
            // No restart happened, so the note of it is not true: without it the next look may try again.
            // The update is on the device and runs from the next start in any case.
            this.logger.warn('OTA updates: the restart into the needed update failed', error);
            await this.forgetRequiredRestart();
            return RequiredUpdateResult.OnDevice;
        }
    };

    /** Takes away the note of the update that the update-needed screen restarted the app for. Never throws. */
    private forgetRequiredRestart = async (): Promise<void> => {
        try {
            await Preferences.del(Preferences.keys.OTA_REQUIRED_RESTART_ID);
        } catch (error) {
            this.logger.warn('OTA updates: the note of the restart could not be taken away', error);
        }
    };

    /**
     * A test update still runs while developer mode is off (it was turned off offline, or the
     * app was killed meanwhile): leave it first. Otherwise the regular GA check.
     */
    checkAfterStart = async (): Promise<boolean> => {
        if (
            this.getRunningUpdate().channel === UpdateChannel.Developer &&
            !CoreRepository.isDeveloperModeEnabled()
        ) {
            this.logger.debug('OTA updates: developer mode is off but a test update runs: leaving it');
            return this.exitDeveloperChannel();
        }
        return this.checkAutomatically();
    };

    /**
     * Look for a GA update (or a rollback to the store version) and download it.
     * It runs from the next cold start.
     */
    checkAutomatically = async (): Promise<boolean> => {
        return (await this.fetchGeneralUpdate()).kind !== 'none';
    };

    /**
     * The automatic check: what was downloaded, if anything. `request` adds parameters to this one request.
     */
    private fetchGeneralUpdate = (request: Partial<ExtraParams> = {}): Promise<FetchedUpdate> => {
        return this.enqueue(async () => {
            await this.setRequestParams(request);
            const result = await Updates.checkForUpdateAsync();

            if (result.isRollBackToEmbedded) {
                // a signed directive: back to the store version on the next cold start
                this.logger.warn('OTA updates: rollback to the store version received; it applies on the next start');
                await Updates.fetchUpdateAsync();
                return { kind: 'rollback' };
            }

            if (!result.isAvailable) {
                this.logger.debug('OTA updates: no new GA update');
                return { kind: 'none' };
            }

            const offered = result.manifest as Manifest;
            if (this.channelOf(offered) !== UpdateChannel.General) {
                this.logger.warn(`OTA updates: ignoring ${this.describeManifest(offered)}: not a GA update`);
                return { kind: 'none' };
            }

            // reverted on this device before (also when re-issued under a new id): never again,
            // whatever the server says
            if (await this.isBlocked(offered)) {
                this.logger.warn(`OTA updates: ignoring ${this.describeManifest(offered)}: reverted on this device before`);
                return { kind: 'none' };
            }

            this.logger.debug(`OTA updates: downloading ${this.describeManifest(offered)}`);
            const fetched = await Updates.fetchUpdateAsync();
            await this.guard(fetched, [UpdateChannel.General]);
            this.logFetched(fetched);
            if (!fetched.isNew) {
                return { kind: 'none' };
            }
            return { kind: 'update', updateId: (fetched.manifest as Manifest)?.id };
        });
    };

    /**
     * Developer mode: install one specific update (token from the backend developer list).
     * Returns true when it is ready; call reloadNow() to run it.
     */
    installDeveloperUpdate = (manifestId: string, installToken: string): Promise<boolean> => {
        return this.enqueue(async () => {
            this.logger.debug(`OTA updates: installing ${manifestId} by hand (developer mode)`);
            await this.setRequestParams({ 'ota-install': manifestId, 'ota-token': installToken });
            try {
                const fetched = await Updates.fetchUpdateAsync();
                if (fetched.isNew && (fetched.manifest as Manifest)?.id !== manifestId) {
                    await this.refuse(fetched.manifest as Manifest, 'not the requested update');
                }
                await this.guard(fetched, [UpdateChannel.Developer, UpdateChannel.General]);
                if (!fetched.isNew) {
                    this.logger.debug('OTA updates: not installed: this device already has that update or a newer one');
                }
                this.logFetched(fetched);
                return fetched.isNew;
            } finally {
                await this.setRequestParams({});
            }
        });
    };

    /**
     * Developer mode turned off: back to the GA update (or the store version).
     * Returns true when something changed; call reloadNow() to run it.
     */
    exitDeveloperChannel = (): Promise<boolean> => {
        return this.enqueue(async () => {
            const running = this.getRunningUpdate();
            if (!this.isEnabled() || running.channel !== UpdateChannel.Developer) {
                return false;
            }

            this.logger.debug(`OTA updates: leaving ${this.describeRunning(running)} for the public version`);
            await this.setRequestParams({ 'ota-exit': '1' });
            try {
                const fetched = await Updates.fetchUpdateAsync();
                if (fetched.isRollBackToEmbedded) {
                    // expo-updates stamps the store version with the directive's time, which would make
                    // every earlier update "older" on this phone. Clearing the downloaded updates at the
                    // next start gives the same store version without the stamp.
                    await OtaRecoveryModule.scheduleRevert(null, 0);
                    this.logger.debug('OTA updates: back to the store version from the next start');
                    return true;
                }
                await this.guard(fetched, [UpdateChannel.Exit, UpdateChannel.General]);
                if (!fetched.isNew) {
                    this.logger.warn('OTA updates: no public version received: the test update stays for now');
                }
                this.logFetched(fetched);
                return fetched.isNew;
            } finally {
                await this.setRequestParams({});
            }
        });
    };

    /**
     * Back to the store version on the next launch, also offline. The running update is never
     * accepted again on this device.
     */
    revertToStoreVersion = async (): Promise<void> => {
        const running = this.getRunningUpdate();
        await OtaRecoveryModule.scheduleRevert(running.updateId, running.otaId);
        this.logger.warn(
            `OTA updates: revert to the store version scheduled for ${this.describeRunning(running)}; ` +
                'it applies when the app opens again, and this device never installs that update again',
        );
    };

    /**
     * Clears every downloaded update at the next start without blocking any: the store version runs, and
     * any published update can be installed again (expo-updates only installs updates newer than what it
     * last applied). The caller asks the user to close and reopen the app.
     */
    resetUpdateStorage = async (): Promise<void> => {
        await OtaRecoveryModule.scheduleRevert(null, 0);
        this.logger.warn('OTA updates: downloaded updates are cleared at the next start (nothing blocked)');
    };

    /**
     * Run the downloaded update (or the store version after a rollback) now
     */
    reloadNow = (): Promise<void> => {
        this.logger.debug('OTA updates: restarting to run the downloaded update');
        return Updates.reloadAsync();
    };

    getRecoveryState = async (): Promise<RecoveryState | undefined> => {
        try {
            const state: RecoveryState = await OtaRecoveryModule.getState();
            // the native side hands out a revert only once: keep it until it is reported
            if (state?.revertedUpdateId) {
                this.revertedUpdateId = state.revertedUpdateId;
            }
            return state;
        } catch (error) {
            this.logger.warn('OTA updates: unable to read the recovery state', error);
            return undefined;
        }
    };

    /* Internals  ==================================================================== */

    private markHealthy = () => {
        OtaRecoveryModule.markHealthy();
        const running = this.getRunningUpdate();
        this.healthyUpdateId = running.updateId;
        if (running.otaId > 0) {
            this.logger.debug(`OTA updates: ${this.describeRunning(running)} reached a healthy screen`);
        }
    };

    /** "update 12 (GA, <id>)" for a manifest, for the session log */
    private describeManifest = (manifest: Manifest): string => {
        const otaId = Number(manifest?.extra?.xaman?.otaId) || 0;
        return `update ${otaId} (${CHANNEL_LABEL[this.channelOf(manifest)]}, ${manifest?.id ?? 'no id'})`;
    };

    /** "the store version" or "update 12 (test, <id>)" for what runs, for the session log */
    private describeRunning = (running: RunningUpdate): string => {
        return running.otaId === 0
            ? 'the store version'
            : `update ${running.otaId} (${CHANNEL_LABEL[running.channel]}, ${running.updateId})`;
    };

    private logFetched = (fetched: Updates.UpdateFetchResult) => {
        if (fetched.isNew) {
            this.logger.debug(
                `OTA updates: ${this.describeManifest(fetched.manifest as Manifest)} downloaded; it runs from the next start`,
            );
        }
    };

    private channelOf = (manifest: Manifest): UpdateChannel => {
        const channel = manifest?.extra?.xaman?.channel;
        return Object.values(UpdateChannel).includes(channel as UpdateChannel)
            ? (channel as UpdateChannel)
            : UpdateChannel.Embedded;
    };

    /**
     * The server sent something else than what this request accepts: never let it run
     */
    private guard = async (fetched: Updates.UpdateFetchResult, accepted: UpdateChannel[]) => {
        if (!fetched.isNew || fetched.isRollBackToEmbedded) {
            return;
        }
        const manifest = fetched.manifest as Manifest;
        if (!accepted.includes(this.channelOf(manifest))) {
            await this.refuse(manifest, `channel ${this.channelOf(manifest)}`);
        }
    };

    private refuse = async (manifest: Manifest, reason: string) => {
        // wipes every downloaded update before the next launch; the GA update comes back later
        await OtaRecoveryModule.scheduleRevert(manifest?.id ?? null, Number(manifest?.extra?.xaman?.otaId) || 0);
        this.logger.warn(`OTA updates: refused ${this.describeManifest(manifest)}: ${reason}; wiped before the next start`);
        throw new Error(`Refused a downloaded update: ${reason}`);
    };

    private isBlocked = async (manifest: Manifest): Promise<boolean> => {
        const state = await this.getRecoveryState();
        const otaId = Number(manifest?.extra?.xaman?.otaId) || 0;
        return (
            (!!manifest?.id && !!state?.blockedUpdateIds?.includes(manifest.id)) ||
            (otaId > 0 && !!state?.blockedOtaIds?.includes(otaId))
        );
    };

    /**
     * Sets every parameter on each request: values left behind by an install or exit that was
     * interrupted (app killed) never reach a later request.
     */
    private setRequestParams = async (request: Partial<ExtraParams>) => {
        const state = await this.getRecoveryState();

        const params: ExtraParams = {
            'ota-install': null,
            'ota-token': null,
            'ota-exit': null,
            'ota-blocked': state?.blockedUpdateIds?.length ? state.blockedUpdateIds.join(',') : null,
            'ota-reverted': this.revertedUpdateId,
            'ota-healthy': this.healthyUpdateId,
            'ota-schema-file': null,
            'ota-schema-code': null,
            ...request,
        };

        for (const [key, value] of Object.entries(params)) {
            await Updates.setExtraParamAsync(key, value);
        }
    };

    private enqueue = <T>(task: () => Promise<T>): Promise<T> => {
        const run = this.queue.then(task, task);
        this.queue = run.catch(() => undefined);
        return run;
    };
}

export default new UpdateService();
