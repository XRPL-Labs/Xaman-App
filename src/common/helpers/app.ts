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
 * Whether the app can keep its content out of a screenshot, a screen recording and a mirrored screen.
 * Android: always, the system does it (FLAG_SECURE: the capture is black).
 * iOS: the capture shows the launch picture with a text. Not on an iOS that has nothing to do it with.
 */
const CanBlockScreenshots = (): boolean => {
    if (Platform.OS === 'android') {
        return true;
    }
    return AppUtilsModule?.screenshotCover === true;
};

/**
 * Check if the content is kept out of a capture now (Android: flagSecure on the current activity)
 * @returns Promise<boolean>
 */
const IsFlagSecure = (): Promise<boolean> => {
    if (!CanBlockScreenshots() || IsDebugBuild()) {
        return Promise.resolve(false);
    }
    return AppUtilsModule.isFlagSecure();
};

/**
 * Keep the content out of a capture, or not (Android: flagSecure on the current activity)
 */
const SetFlagSecure = (enable: boolean): void => {
    if (!CanBlockScreenshots()) {
        return;
    }
    // A debug build never blocks screenshots. A release build does.
    AppUtilsModule.setFlagSecure(IsDebugBuild() ? false : enable);
};

/**
 * iOS: the text on the picture that a capture shows in place of the app
 */
const SetScreenshotCoverText = (title: string, hint: string): void => {
    if (Platform.OS !== 'ios' || !CanBlockScreenshots()) {
        return;
    }
    AppUtilsModule.setScreenshotCoverText?.(title, hint);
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
    CanBlockScreenshots,
    IsFlagSecure,
    SetFlagSecure,
    SetScreenshotCoverText,
    RestartBundle,
    ExitApp,
};
