import { NativeModules, Platform } from 'react-native';

import { readableAppVersion } from './readableAppVersion';

const { AppUtilsModule } = NativeModules;

/**
 * Get current app version
 */
const GetAppVersionCode = (): string => {
    return AppUtilsModule.appVersion;
};

/**
 * Get current app build number
 */
const GetAppBuildNumber = (): string => {
    return AppUtilsModule.buildNumber;
};

/**
 * Get a readable app version, combination of app version code and build number
 */
const GetAppReadableVersion = (): string => {
    return readableAppVersion(
        GetAppVersionCode(),
        GetAppBuildNumber(),
        Platform.OS === 'android' ? 'android' : 'ios',
    );
};

/**
 * Check if app is running in debug or release build
 */
const IsDebugBuild = (): boolean => {
    return AppUtilsModule.isDebug;
};

/**
 * iOS TestFlight builds ship a sandbox App Store receipt. Android is never TestFlight.
 */
const IsTestFlightBuild = (): boolean => {
    return AppUtilsModule?.isTestFlight === true;
};

/**
 * Android: Check if flagSecure is set on current activity
 * @returns Promise<boolean>
 */
const IsFlagSecure = (): Promise<boolean> => {
    if (Platform.OS !== 'android' || IsDebugBuild()) {
        return Promise.resolve(false);
    }
    return AppUtilsModule.isFlagSecure();
};

/**
 * Android: turn on/off flagSecure flag on current activity
 */
const SetFlagSecure = (enable: boolean): void => {
    if (Platform.OS !== 'android') {
        return;
    }
    // Debug APK never blocks screenshots. Release still uses FLAG_SECURE.
    AppUtilsModule.setFlagSecure(IsDebugBuild() ? false : enable);
};

/**
 * Restart react native bundle
 */
const RestartBundle = (): void => {
    AppUtilsModule.restartBundle();
};

/**
 * hard close the app process
 */
const ExitApp = (): void => {
    AppUtilsModule.exitApp();
};

/**
 * Close the dialogs of the system that are on the screen (alerts, the prompt, the action sheet): they
 * are a window of their own, over every screen of the app. The app calls this when it locks. No button
 * answer goes to the code that asked for the dialog.
 * @returns the number of dialogs that were closed
 */
const CloseOpenDialogs = async (): Promise<number> => {
    try {
        return (await NativeModules.AppUtilsModule?.closeOpenDialogs?.()) ?? 0;
    } catch {
        return 0;
    }
};

/**
 * Tell the web views if their pages can show a dialog (`alert()`, `confirm()`, the camera question).
 * While the app is locked they can not: such a dialog is a window over the lock screen. A page that
 * asks in that time gets the answer "no" at once.
 */
const RefuseWebDialogs = (refuse: boolean): void => {
    try {
        NativeModules.AppUtilsModule?.refuseWebDialogs?.(refuse);
    } catch {
        // a build with no such method: nothing to tell
    }
};

/* Export ==================================================================== */
export {
    CloseOpenDialogs,
    RefuseWebDialogs,
    GetAppVersionCode,
    GetAppBuildNumber,
    GetAppReadableVersion,
    IsDebugBuild,
    IsTestFlightBuild,
    IsFlagSecure,
    SetFlagSecure,
    RestartBundle,
    ExitApp,
};
