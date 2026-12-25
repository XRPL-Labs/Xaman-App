/**
 * Application class
 */

import moment from 'moment-timezone';

import { UIManager, I18nManager, Platform, Text, TextInput, Appearance } from 'react-native';

import messaging from '@react-native-firebase/messaging';
import { Navigation } from 'react-native-navigation';

// constants
import { AppScreens, ErrorMessages } from '@common/constants';

// helpers
import { PromptNow } from '@common/helpers/interface';
import { Navigator } from '@common/helpers/navigator';
import { alertNow, alertUntilAnswered, installAlertGate } from '@common/helpers/alertGate';
import { withSideSafeArea } from '@common/helpers/sideSafeArea';
import {
    GetDeviceTimeZone,
    GetDeviceLocaleSettings,
    GetDeviceBrand,
    GetDeviceOSVersion,
    IsDeviceJailBroken,
    IsDeviceRooted,
    HideLaunchSplash,
} from '@common/helpers/device';

import { SetFlagSecure, ExitApp, GetAppVersionCode, GetAppBuildNumber, IsDebugBuild } from '@common/helpers/app';
import { applyScreenshotCoverText } from '@common/helpers/screenshotCover';

import Vault from '@common/libs/vault';
import { getKeychainGroupInfo } from '@common/libs/vaultInfo';
import CrashReporter from '@common/libs/crash';
import { PasscodeSchemeNotSupportedError, isPasscodeSchemeNotSupportedError } from '@common/libs/passcodeScheme';

// Storage
import { CoreRepository } from '@store/repositories';
import DataStorage, { DatastoreNewerThanCodeError, isDatastoreNewerThanCodeError } from '@store/storage';

// services
import * as services from '@services';

// Textencoder/decoder polyfill TextEncoder TextDecoder
// Needed for ripple-binary-codec/... isomorphic
import '@common/helpers/textencoder';

messaging().setBackgroundMessageHandler(async () => {
    // FIXME: temporary fix for error
    // Invariant Violation: Module AppRegistry is not a registered callable module (calling startHeadlessTask)
});

/* Application  ==================================================================== */
class Application {
    private storage: DataStorage;
    private initialized: boolean;
    private settingsReported: boolean;
    private isModifiedDevice: boolean;
    private logger: any;

    constructor() {
        // alerts of the system wait while the app is locked or away
        installAlertGate();

        this.storage = new DataStorage();
        this.logger = services.LoggerService.createLogger('App');
        this.initialized = false;
        this.settingsReported = false;
        this.isModifiedDevice = false;
    }

    run() {
        // The name of the update-needed screen is known from the first moment of every start, with nothing to
        // show. After the app restarts itself into a new update from that screen (Updates.reloadAsync), Android
        // starts the root screen that was up once more in the new JS context, before the app has registered a
        // screen: a name that is not known there stops the app. The screen itself is registered when it is
        // needed (showUpdateRequired).
        Navigation.registerComponent(AppScreens.Global.UpdateRequired, () => () => null);

        // Listen for app launched event
        Navigation.events().registerAppLaunchedListener(() => {
            // start the app
            this.logger.debug(
                `Xaman version ${GetAppVersionCode()}_${GetAppBuildNumber()}_${IsDebugBuild() ? 'D' : 'R'}` +
                    ` (over-the-air update ${services.UpdateService.getOtaUpdateId()})`,
            );
            this.logger.debug(`Device ${GetDeviceBrand()} - OS Version ${GetDeviceOSVersion()}`);

            // tasks need to run before booting the app
            let tasks: Array<[string, () => Promise<any>]> = [];

            // if already initialized then soft boot
            // NOTE: this can happen if Activity is destroyed and re-initiated
            if (this.initialized) {
                tasks = [
                    ['configure', this.configure],
                    ['reinstateServices', this.reinstateServices],
                ];
            } else {
                tasks = [
                    ['checkup', this.checkup],
                    ['initializeStorage', this.initializeStorage],
                    ['configure', this.configure],
                    ['initializeServices', this.initializeServices],
                    ['registerScreens', this.registerScreens],
                ];
            }

            // run them in waterfall
            tasks
                .reduce((accumulator: Promise<any>, [name, callback]) => {
                    return accumulator.then(() => {
                        // a startup crash report shows the step it died in
                        CrashReporter.breadcrumb(`boot ${name}`);
                        return callback();
                    });
                }, Promise.resolve())
                .then(() => {
                    // if everything went well boot the app
                    this.initialized = true;
                    this.reportSettings();
                    this.boot();
                    this.warnOnModifiedDevice();
                })
                .catch(this.handleError);
        });
    }

    // handle errors in app startup (the alerts show at once: the lock state is not known here, or the
    // app is locked with no lock screen)
    handleError = (exception: Error) => {
        // The datastore is of a newer version of the app: its own screen, with no way to wipe or reset.
        if (isDatastoreNewerThanCodeError(exception)) {
            this.showUpdateRequired(exception);
            return;
        }

        // The stored passcode is of a scheme that this code can not use (a newer version of the app made it): the
        // same screen. No lock screen comes, so no attempt is counted and nothing can be wiped.
        if (isPasscodeSchemeNotSupportedError(exception)) {
            this.showUpdateRequired(exception);
            return;
        }

        // normalize error message
        const message = services.LoggerService.normalizeError(exception);

        if (message) {
            if (
                message.indexOf('Realm file decryption failed') > -1 ||
                message.indexOf('Could not decrypt data') > -1 ||
                message.indexOf('Could not decrypt bytes') > -1 ||
                message.indexOf('KEYSTORE_UNRECOVERABLE') > -1 ||
                message.indexOf('Keystore alias missing') > -1
            ) {
                alertNow('Error', ErrorMessages.storageDecryptionFailed, [
                    {
                        text: 'Try again later',
                        onPress: ExitApp,
                    },
                    { text: 'Wipe Xaman', style: 'destructive', onPress: this.wipeStorage },
                ]);
            } else if (message.indexOf('Encrypted interprocess sharing is currently unsupported') > -1) {
                alertNow('Error', ErrorMessages.appAlreadyRunningInDifferentProcess, [
                    {
                        text: 'Quit',
                        onPress: ExitApp,
                    },
                ]);
            } else {
                alertNow('Error', message);
            }
        } else {
            alertNow('Error', 'Unexpected error happened');
        }

        services.LoggerService.logError('APP_STARTUP_ERROR', exception);
    };

    /**
     * The datastore on this device is of a newer version of the app than this code (an over-the-air update
     * with a newer datastore is gone, or an older build came over it). Nothing was opened and nothing is
     * changed. Show the update-needed screen: it asks for the newest update and restarts into it.
     *
     * The datastore is closed here: only the device locale and the theme of the system are used, and the
     * one screen is registered by itself (the other screens and the services need the datastore).
     */
    showUpdateRequired = (exception: DatastoreNewerThanCodeError | PasscodeSchemeNotSupportedError) => {
        CrashReporter.breadcrumb('boot update required');
        // a passcode scheme that this code does not know has no schema versions to show or to send
        const versions = isDatastoreNewerThanCodeError(exception)
            ? { fileSchemaVersion: exception.fileSchemaVersion, codeSchemaVersion: exception.codeSchemaVersion }
            : {};
        services.LoggerService.logError(
            isDatastoreNewerThanCodeError(exception) ? 'DATASTORE_NEWER_THAN_CODE' : 'PASSCODE_SCHEME_NOT_SUPPORTED',
            exception,
        );

        const show = async () => {
            // the language and number format of the device (the saved choice is in the datastore)
            const Localize = require('@locale').default;
            await GetDeviceLocaleSettings()
                .then((localeSettings: any) => Localize.setLocale(localeSettings.languageCode, localeSettings))
                .catch(() => Localize.setLocale('en'));

            // the colours of the system
            services.StyleService.setTheme(Appearance.getColorScheme() === 'dark' ? 'dark' : 'light');

            const UpdateRequired = require('@screens/Global/UpdateRequired').default;
            Navigation.registerComponent(UpdateRequired.screenName, () => withSideSafeArea(UpdateRequired));

            // The screen marks the launch as healthy for the over-the-air watchdog when it is drawn, and it
            // asks for the update. Rejects when the screen can not be made the root.
            await Navigator.startUpdateRequired(versions);
        };

        show().catch((error) => {
            // The screen could not be shown: say it in plain text, still with no way to wipe. The alert does
            // what the screen does for itself: it takes the launch image of Android away (the alert would
            // stay over it, and the image alone after it) and marks the launch as healthy. Its one button
            // ends the app: the next start tries again.
            this.logger.error('showUpdateRequired', error);
            HideLaunchSplash();
            services.UpdateService.onUpdateRequired();
            // The screen asks for the update, with the state for the server. A bundle whose screen fails at
            // every start would never get the update that repairs it: ask from here too. Nothing of the
            // answer may reach the alert. A new update is downloaded and runs from the next start, which the
            // button of the alert gives. No restart from here: on Android a restart leaves this alert on the
            // screen, over the app that works again, with a button that does nothing any more.
            try {
                services.UpdateService.fetchRequiredUpdate({ ...versions, restart: false }).catch(() => undefined);
            } catch {
                // the alert comes in any case
            }
            alertNow('Update needed', ErrorMessages.storageNewerThanApp, [{ text: 'Quit', onPress: ExitApp }], {
                cancelable: false,
            });
        });
    };

    /**
     * Rooted (Android) or jailbroken (iOS) device: tell the user once per app start, then carry on.
     */
    warnOnModifiedDevice = () => {
        if (!this.isModifiedDevice) {
            return;
        }
        // once per process: a soft boot (activity re-created) doesn't repeat it
        this.isModifiedDevice = false;

        const Localize = require('@locale').default;

        // The user must see this warning: when it goes with no answer (the app locked, another alert
        // in its place), it comes again when the user is in the app again.
        alertUntilAnswered(
            Localize.t('global.warning'),
            Localize.t(Platform.OS === 'android' ? 'global.deviceIsRootedWarning' : 'global.deviceIsJailBrokenWarning'),
            Localize.t('global.IUnderstand'),
        );
    };

    /**
     * Crash report keys from settings (no user data), kept up to date on change
     */
    reportSettings = () => {
        // re-wrap if anything installed a global error handler on top of the crash reporter
        CrashReporter.install();

        const report = () => {
            const core = CoreRepository.getSettings();
            CrashReporter.setKeys({
                developer_mode: !!core?.developerMode,
                locale: core?.language ?? '',
                theme: core?.theme ?? '',
            });
        };
        report();

        if (!this.settingsReported) {
            this.settingsReported = true;
            // NOTE: the second argument holds the changed fields, which can include the passcode hash:
            // only ever look at the field names
            CoreRepository.on('updateSettings', (_settings: any, changes: any) => {
                if (changes && ['developerMode', 'language', 'theme'].some((key) => key in changes)) {
                    report();
                }
            });
        }
    };

    wipeStorage = () => {
        PromptNow(
            'WARNING',
            'You are wiping Xaman, This action cannot be undone. Are you sure?',
            [
                {
                    text: 'No',
                },
                {
                    text: 'Yes',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            await Vault.wipeLocalDatastore();
                        } catch (error) {
                            this.logger.error('wipeStorage', error);
                            try {
                                await Vault.clearStorage();
                            } catch (clearError) {
                                this.logger.error('wipeStorage clearStorage', clearError);
                            }
                        }
                        try {
                            DataStorage.wipe();
                        } catch (error) {
                            this.logger.error('wipeStorage realm', error);
                        }
                        ExitApp();
                    },
                },
            ],
            { type: 'default' },
        );
    };

    // boot the app
    boot = () => {
        const { AuthenticationService } = services;

        const core = CoreRepository.getSettings();

        // if app initialized go to main screen
        if (core && core.initialized) {
            // check if the app should be locked
            // lock the app and the start the app
            AuthenticationService.checkLockScreen().then(() => {
                Navigator.startDefault();
                // over-the-air updates: health + update check, independent of unlocking
                services.UpdateService.onAppStarted();

                // Switch theme if back from background and changed
                services.AppService.on('appStateChange', newState => {
                    if (newState === 'Active') {
                        const coreSettings = CoreRepository.getSettings();
                        if (coreSettings.themeAutoSwitch) {
                            if (
                                (
                                    Appearance.getColorScheme() === 'light' &&
                                    services.StyleService.getCurrentTheme() !== 'light'
                                ) || (
                                    Appearance.getColorScheme() === 'dark' &&
                                    services.StyleService.getCurrentTheme() === 'light'
                                )
                            ) {
                                // Switch to light/dark
                                // console.log('Foreground appstatechange theme switch')
                                Navigator.awaitSafeThemeSwitch().then(() => {
                                    services.StyleService.initialize(coreSettings)
                                    .then(() => {
                                        requestAnimationFrame(() => {
                                            Navigator.switchTheme();
                                        });
                                    });
                                });
                            }
                        }
                    }
                });

                // Auto switch theme based on OS notification
                Appearance.addChangeListener(() => { // { colorScheme }
                    // console.log('Theme changed to:', colorScheme);
                    const coreSettings = CoreRepository.getSettings();
                    if (coreSettings.themeAutoSwitch) {
                        Navigator.awaitSafeThemeSwitch().then(() => {
                            services.StyleService.initialize(coreSettings)
                            .then(() => {
                                requestAnimationFrame(() => {
                                    Navigator.switchTheme();
                                });
                            });
                        });
                    }
                });
            }).catch(this.handleError);
        } else {
            Navigator.startOnboarding();
            services.UpdateService.onAppStarted();
        }
    };

    // initialize the storage
    initializeStorage = () => {
        return this.storage.initialize().then(() => {
            return Vault.inspectHealth()
                .then(() => getKeychainGroupInfo())
                .then(() => undefined);
        });
    };

    // initialize all the services
    initializeServices = (onlyService?: string) => {
        return new Promise<void>((resolve, reject) => {
            try {
                const coreSettings = CoreRepository.getSettings();
                const servicesPromise = [] as Array<Promise<any>>;
                Object.keys(services).filter(key => {
                    return !onlyService || onlyService === key;
                }).map((key) => {
                    // @ts-ignore
                    const service = services[key];
                    if (typeof service.initialize === 'function') {
                        servicesPromise.push(service.initialize(coreSettings));
                    }
                    return servicesPromise;
                });

                Promise.all(servicesPromise)
                    .then(() => {
                        resolve();
                    })
                    .catch((error) => {
                        this.logger.error('initializeServices', error);
                        reject(error);
                    });
            } catch (error) {
                reject(error);
                this.logger.error('initializeServices', error);
            }
        });
    };

    // reinstate services
    reinstateServices = () => {
        return new Promise<void>((resolve, reject) => {
            try {
                Object.keys(services).forEach((key) => {
                    // @ts-ignore
                    const service = services[key];
                    if (typeof service.reinstate === 'function') {
                        service.reinstate();
                    }
                });
                resolve();
            } catch (error) {
                this.logger.error('reinstateServices', error);
                reject(error);
            }
        });
    };

    // register all screens
    registerScreens = () => {
        return new Promise<void>((resolve, reject) => {
            try {
                // load the screens
                const screens = require('./screens');

                // register
                Object.keys(screens).map((key) => {
                    // @ts-ignore
                    const Screen = screens[key];
                    // Screen.load defers require() until RNN first shows the screen
                    // (used by Scan so vision-camera is not evaluated at startup).
                    // Every screen stays out of a safe area on a side of the screen (iPhone Duo). On a phone
                    // without one, withSideSafeArea gives the screen itself.
                    const provider =
                        typeof Screen.load === 'function'
                            ? () => withSideSafeArea(Screen.load())
                            : () => withSideSafeArea(Screen);
                    Navigation.registerComponent(Screen.screenName, provider);
                    return true;
                });
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    // pre run code that needs to be run before app initialization
    checkup = () => {
        // eslint-disable-next-line no-async-promise-executor
        return new Promise<void>(async (resolve, reject) => {
            try {
                //  ====== check for device root or jailBroken ======
                // Warn only, never block: the warning shows once the app is up (warnOnModifiedDevice).
                // Not on debug builds. Simulators and emulators report false natively, so e2e and CI
                // runs never see it.
                if (!IsDebugBuild()) {
                    const check = Platform.OS === 'android' ? IsDeviceRooted : IsDeviceJailBroken;
                    this.isModifiedDevice = (await check().catch(() => false)) === true;
                }

                //  ====== check if we need to clean up the vault ======
                // NOTE: this is needed in case of app reinstall for iOS
                if (Platform.OS === 'ios' && !DataStorage.isDataStoreFileExist()) {
                    const storageEncryptionKeyExist = await Vault.isStorageEncryptionKeyExist();
                    // if data storage file doesn't exist, and we could find the storage encryption key in the vault
                    // we need to clear the vault
                    if (storageEncryptionKeyExist) {
                        await Vault.clearStorage();
                    }
                }

                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };

    // configure app settings
    configure = () => {
        // eslint-disable-next-line no-async-promise-executor
        return new Promise<void>(async (resolve, reject) => {
            try {
                // get core settings
                const coreSettings = CoreRepository.getSettings();

                /* ======================== TIMEZONE ==================================== */
                await GetDeviceTimeZone()
                    .then((tz: string) => {
                        this.logger.debug(`Timezone set to ${tz}`);
                        moment.tz.setDefault(tz);
                    })
                    .catch(() => {
                        this.logger.warn('Unable to get device timezone, fallback to default timezone');
                        // ignore in case of error
                    });

                /* ======================== LOCALE ==================================== */
                const Localize = require('@locale').default;

                // get device local settings
                const localeSettings = await GetDeviceLocaleSettings();

                // if there is a language set in the settings load the setting base on the settings
                if (coreSettings?.language) {
                    this.logger.debug(
                        `Settings [Locale]/[Currency]: ${coreSettings.language.toUpperCase()}/${coreSettings.currency}`,
                    );
                    Localize.setLocale(
                        coreSettings.language,
                        coreSettings.useSystemSeparators ? localeSettings : undefined,
                    );
                } else {
                    // app is not initialized yet, set to default device locale
                    this.logger.debug('Locale is not initialized, setting base on device settings');
                    const locale = Localize.setLocale(localeSettings.languageCode, localeSettings);
                    CoreRepository.saveSettings({ language: locale });
                }

                /* ======================== FlagSecure & LayoutAnimationExperimental =============================== */
                // Release: no screenshots of the app unless developer mode. A debug build never blocks screenshots.
                // Android: FLAG_SECURE. iOS: a capture shows the launch picture with a text (the locale is set above).
                applyScreenshotCoverText();
                if (!IsDebugBuild() && !coreSettings?.developerMode) {
                    SetFlagSecure(true);
                } else {
                    SetFlagSecure(false);
                }

                if (Platform.OS === 'android') {
                    // enable layout animation
                    if (UIManager.setLayoutAnimationEnabledExperimental) {
                        UIManager.setLayoutAnimationEnabledExperimental(true);
                    }
                }

                /* ======================== RTL & FONTS ==================================== */
                // disable RTL as we don't support it right now
                I18nManager.allowRTL(false);
                // Disable accessibility fonts
                // @ts-ignore
                Text.defaultProps = {};
                // @ts-ignore
                Text.defaultProps.allowFontScaling = false;
                // @ts-ignore
                TextInput.defaultProps = {};
                // @ts-ignore
                TextInput.defaultProps.allowFontScaling = false;

                resolve();
            } catch (e) {
                reject(e);
            }
        });
    };
}

export default new Application();
