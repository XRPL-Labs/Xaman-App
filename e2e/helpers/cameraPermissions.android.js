const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { device } = require('detox');
const { takeNamedScreenshot } = require('./artifacts');
const { getCurrentTestPasscode } = require('./testCredentials');
const {
    androidHasTestId,
    androidDumpIncludes,
    androidDumpXml,
    androidReadTextByTestId,
    androidSwipeTestId,
    clickAndroidLabel,
    clickByTestId,
    enterAndroidPasscode,
    tapByTestIdIfPresent,
    waitUntilAndroidRnReady,
    waitUntilAndroidTestId,
} = require('./tapById');

const APP = 'com.xrpllabs.xumm';
const CAMERA = 'android.permission.CAMERA';
const CASES = [
    'first-use-grant',
    'first-use-deny',
    'blocked-settings-return',
    'granted-preview-and-close',
    'locked-camera-session',
];
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

const adb = (...args) => {
    const serial = process.env.ANDROID_SERIAL || device.id;
    // These tests reset runtime permissions. Never select a USB phone implicitly: only the phone
    // that the runner got by name (--usb) is accepted next to an emulator.
    assert(
        /^emulator-\d+$/.test(serial) || (!!process.env.E2E_USB_PHONE && serial === process.env.E2E_USB_PHONE),
        'Camera permission tests require an Android emulator, or the USB phone named with --usb',
    );
    assert.strictEqual(serial, device.id, 'Camera permission device must be the Detox device');
    return execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 15000 });
};

const waitUntil = async (condition, description, timeout = 15000) => {
    const end = Date.now() + timeout;
    do {
        if (await condition()) return;
        await sleep(300);
    } while (Date.now() < end);
    throw new Error(`Camera permission check timed out: ${description}`);
};

const cameraPermission = () => {
    const user = adb('shell', 'am', 'get-current-user').trim();
    const dump = adb('shell', 'dumpsys', 'package', APP);
    const blocks = dump.split(/\n\s*User /);
    const block = blocks.find(value => value.startsWith(`${user}:`) && value.includes('runtime permissions:'));
    assert(block, 'Current Android user permission state must exist');
    const row = block.match(/android\.permission\.CAMERA: granted=(true|false), flags=\[([^\]]*)\]/);
    assert(row, 'Android must report CAMERA permission and flags');
    return { granted: row[1] === 'true', flags: row[2].split('|').map(flag => flag.trim()).filter(Boolean) };
};

const nativeCameraState = () => {
    const cameraAppOps = adb('shell', 'appops', 'get', APP, 'CAMERA').trim();
    const media = adb('shell', 'dumpsys', 'media.camera');
    // Read only the current-client section: history contains earlier app sessions.
    const clients = media.match(/^Active Camera Clients:\s*\[([\s\S]*?)\]/m);
    assert(clients, 'Android camera service must report its current clients');
    return {
        cameraAppOps,
        running: cameraAppOps.includes('(running)'),
        activeCameraClient: clients[1].includes(APP),
        activeCameraClients: clients[1].trim(),
    };
};

const cameraSession = async running => {
    await waitUntil(() => {
        const state = nativeCameraState();
        return state.running === running && state.activeCameraClient === running;
    }, running ? 'native camera operation and active client' : 'native camera release', 15000);
};

const systemPrompt = async () => {
    const shown = (await androidDumpIncludes('permissioncontroller')) &&
        ((await androidHasTestId('permission_allow_foreground_only_button')) ||
            (await androidHasTestId('permission_allow_button')));
    return shown;
};

const dismissFailedSystemPrompt = () => {
    const activities = adb('shell', 'dumpsys', 'activity', 'activities');
    const permissionActivity =
        /(?:topResumedActivity|mResumedActivity)[^\n]*permissioncontroller[^\n]*GrantPermissionsActivity/;
    if (!permissionActivity.test(activities)) return false;
    // A failed input can leave the OS dialog above Launcher after the app stops.
    // Dismiss only that foreground dialog before ending this test's process.
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    return true;
};

const noSystemPrompt = async (duration = 1500) => {
    const end = Date.now() + duration;
    do {
        assert(!(await systemPrompt()), 'Camera permission must not open another system prompt automatically');
        await sleep(300);
    } while (Date.now() < end);
};

// While the app is locked, the lock screen is the only content for assistive technology and input: the
// screens under it are not in the UI dump. So no part of the scanner (no test ID "scan-…") may be there,
// for as long as the lock screen is up.
const noScannerUnderLock = async (duration = 3000) => {
    const end = Date.now() + duration;
    let looks = 0;
    do {
        const xml = await androidDumpXml();
        const locked = xml.includes('resource-id="lock-overlay"');
        assert(locked, 'The lock screen must stay up during the locked camera check');
        const parts = Array.from(new Set(xml.match(/resource-id="scan-[^"]*"/g) || []));
        assert.deepStrictEqual(parts, [], 'No part of the scanner may be in the UI dump while the lock screen is up');
        looks += 1;
        await sleep(300);
    } while (Date.now() < end);
    return looks;
};

const snapshot = (caseName, stage, events) => {
    const permission = cameraPermission();
    events.push({ stage, permission, ...nativeCameraState() });
    takeNamedScreenshot(`camera-${caseName}-${events.length}-${stage}`);
    return permission;
};

const restart = async passcode => {
    await device.launchApp({
        newInstance: true,
        // Camera is deliberately absent: each case tests a real OS decision.
        permissions: { notifications: 'YES' },
        // Exclude separate destructive native vault tests from this E2E launch.
        launchArgs: { detoxEnableSynchronization: 0, class: 'com.xrpllabs.xumm.DetoxTest' },
    });
    await device.disableSynchronization();
    await waitUntilAndroidRnReady();
    if (await androidHasTestId('lock-overlay')) {
        await enterAndroidPasscode(passcode);
        await waitUntil(async () => !(await androidHasTestId('lock-overlay')), 'app unlock');
    }
    await tapByTestIdIfPresent('close-change-log-button', 1000);
    await clickByTestId('tab-Home');
};

const decided = () => {
    const { flags } = cameraPermission();
    return flags.includes('USER_SET') || flags.includes('USER_FIXED');
};

// Android 12 and older have no `pm clear-permission-flags`. There the earlier decision is taken
// back the way a user does it: Settings > app > Permissions > Camera > "Ask every time". (`pm
// reset-permissions` is not an option: it resets every app on the device.)
const forgetDecisionInSettings = async () => {
    // a new task: an earlier visit can have left Settings on another page
    adb('shell', 'am', 'start', '--activity-clear-task', '-a', 'android.settings.APPLICATION_DETAILS_SETTINGS',
        '-d', `package:${APP}`);
    try {
        // whichever page is up, take the next step from it: app info > Permissions > Camera > choice
        await waitUntil(async () => {
            if (!decided()) return true;
            if (await clickAndroidLabel('Ask every time')) return !decided();
            if (!(await clickAndroidLabel('Camera'))) await clickAndroidLabel('Permissions');
            return false;
        }, 'earlier Camera decision removed through Settings ("Ask every time")', 30000);
    } finally {
        adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
        adb('shell', 'am', 'force-stop', 'com.android.settings');
    }
};

const forgetDecision = async passcode => {
    try {
        adb('shell', 'pm', 'clear-permission-flags', '--user', 'current', APP, CAMERA, 'user-set', 'user-fixed');
        return;
    } catch (error) {
        const said = `${error.stdout || ''}${error.stderr || ''}${error.message || ''}`;
        if (!/Unknown command/i.test(said)) throw error;
    }
    if (!decided()) return;
    // The screen is read through the Detox agent inside the app, so the app has to run (in the
    // background) while Settings is in front; a plain `uiautomator dump` would cut Detox off.
    await restart(passcode);
    await forgetDecisionInSettings();
    await device.terminateApp();
    // "Ask every time" leaves the permission revoked; make sure of it
    if (cameraPermission().granted) adb('shell', 'pm', 'revoke', '--user', 'current', APP, CAMERA);
};

const resetPermission = async (grant, passcode) => {
    await device.terminateApp();
    adb('shell', 'pm', 'revoke', '--user', 'current', APP, CAMERA);
    await forgetDecision(passcode);
    if (grant) adb('shell', 'pm', 'grant', '--user', 'current', APP, CAMERA);
    const permission = cameraPermission();
    assert.strictEqual(permission.granted, grant, 'Fixture must set the requested native Camera state');
    assert(!permission.flags.includes('USER_SET') && !permission.flags.includes('USER_FIXED'),
        'Fresh fixture must remove previous Camera decisions');
    await restart(passcode);
};

const openScanner = async () => {
    // The existing tab listener debounces all bottom-tab presses for 300ms.
    // Let the preceding Home selection settle before the real center press.
    await sleep(450);
    const selected = await androidDumpIncludes('content-desc="selected, Xaman, tab, 3 out of 5"');
    await clickByTestId(selected ? 'selected, Xaman, tab, 3 out of 5' : 'Xaman, tab, 3 out of 5');
    await waitUntilAndroidTestId('scan-qr-button', 10000);
    await clickByTestId('scan-qr-button');
    await waitUntil(async () => {
        const shown = (await systemPrompt()) || (await androidHasTestId('scan-modal'));
        return shown;
    }, 'scanner or its actual system permission prompt');
};

const settleSystemPermissionDialog = async () => {
    // The Android permission window can move after its accessibility nodes first
    // appear. Wait for that native window to settle before reading tap bounds.
    // The ordinary app driver keeps this timeout at zero for animated RN views.
    const manager = device.deviceDriver.invocationManager;
    const setIdleTimeout = value => manager.execute({
        target: {
            type: 'Invocation',
            value: {
                target: { type: 'Class', value: 'androidx.test.uiautomator.Configurator' },
                method: 'getInstance',
                args: [],
            },
        },
        method: 'setWaitForIdleTimeout',
        args: [{ type: 'Integer', value }],
    });
    const started = Date.now();
    await setIdleTimeout(1000);
    try {
        await device.getUiDevice().waitForIdle();
    } finally {
        await setIdleTimeout(0);
    }
    return Date.now() - started;
};

const chooseSystemPermission = async (allow, caseName, events) => {
    await waitUntil(systemPrompt, 'actual Android camera permission prompt');
    snapshot(caseName, allow ? 'system-grant-prompt' : 'system-deny-prompt', events);
    const message = await androidReadTextByTestId('permission_message');
    assert(/camera|pictures|photos|video/i.test(message || ''), 'System prompt must request Camera access');
    events[events.length - 1].systemPromptMessage = message;
    events[events.length - 1].nativeDialogIdleWaitMs = await settleSystemPermissionDialog();
    const ids = allow
        ? ['permission_allow_foreground_only_button', 'permission_allow_button']
        : ['permission_deny_button', 'permission_deny_and_dont_ask_again_button'];
    let selected;
    for (const id of ids) {
        if (await androidHasTestId(id)) { selected = id; break; }
    }
    assert(selected, 'Expected real Android permission decision button');
    await clickByTestId(selected);
    await waitUntil(async () => !(await systemPrompt()), 'OS permission dialog dismissal');
    await waitUntil(() => cameraPermission().granted === allow, 'native CAMERA grant result');
};

// The system permission dialog and Settings are other apps: Xaman is in the background while they
// are in front. Back in Xaman more than the auto-lock time after the last unlock, the app locks. A
// slow phone gets there (an emulator does not); the cases that are not about the lock unlock again.
let casePasscode = null;
const passLock = async () => {
    if (!casePasscode || !(await androidHasTestId('lock-overlay'))) return;
    await enterAndroidPasscode(casePasscode);
    await waitUntil(async () => !(await androidHasTestId('lock-overlay')), 'app unlock after the system dialog');
};

const permissionFallback = async () => {
    await passLock();
    await waitUntilAndroidTestId('scan-permission-approve-button', 15000);
    await waitUntilAndroidTestId('scan-permission-close-button', 15000);
    assert(!cameraPermission().granted, 'Permission fallback must correspond to a native denial');
    await noSystemPrompt();
};

const previewControls = async () => {
    await passLock();
    await waitUntilAndroidTestId('scan-camera-preview', 15000);
    await waitUntilAndroidTestId('scan-close-button', 15000);
    await waitUntilAndroidTestId('scan-clipboard-button', 15000);
    assert(cameraPermission().granted, 'Preview controls require native Camera access');
    assert(!(await androidHasTestId('scan-permission-approve-button')), 'Granted camera must leave permission UI');
    assert(!(await androidHasTestId('scan-camera-retry-button')), 'Working emulator camera must leave failure UI');
    await cameraSession(true);
    await noSystemPrompt();
};

const closeScanner = async permission => {
    await clickByTestId(permission ? 'scan-permission-close-button' : 'scan-close-button');
    await waitUntil(async () => !(await androidHasTestId('scan-modal')), 'native scanner dismissal');
    await cameraSession(false);
};

const autoLockMinutes = label => {
    const match = String(label).match(/(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?)\b/i);
    assert(match, 'Current auto-lock policy must be readable from its actual UI label');
    const factors = { second: 1 / 60, minute: 1, hour: 60, day: 1440, week: 10080 };
    const value = Number(match[1]) * factors[match[2].toLowerCase().replace(/s$/, '')];
    assert(Number.isInteger(value), 'Auto-lock policy must be an exact minute value');
    return value;
};

const setLockTimeout = async (minutes, beforeChange) => {
    await clickByTestId('tab-Settings');
    await waitUntilAndroidTestId('security-button', 10000);
    await clickByTestId('security-button');
    await waitUntilAndroidTestId('auto-lock-button', 10000);
    const previous = autoLockMinutes(await androidReadTextByTestId('auto-lock-button'));
    if (beforeChange) beforeChange(previous);
    await clickByTestId('auto-lock-button');
    await waitUntilAndroidTestId('picker-modal', 10000);
    const item = `${minutes}-item`;
    for (let attempt = 0; !(await androidHasTestId(item)); attempt += 1) {
        assert(attempt < 6, 'Lock timeout option must be reachable');
        await androidSwipeTestId('picker-item-list', minutes === 0 ? 'down' : 'up');
    }
    await clickByTestId(item);
    await waitUntilAndroidTestId('security-settings-screen', 10000);
    assert.strictEqual(autoLockMinutes(await androidReadTextByTestId('auto-lock-button')), minutes);
    await clickByTestId('back-button');
    await waitUntilAndroidTestId('settings-tab-screen', 10000);
    await clickByTestId('tab-Home');
    return previous;
};

const verifyLockedCamera = async (caseName, events, passcode) => {
    let previous;
    let failure;
    let unlockFailed = false;
    try {
        await setLockTimeout(0, value => { previous = value; });
        events.push({ stage: 'original-auto-lock-policy', minutes: previous });
        await openScanner();
        await previewControls();
        snapshot(caseName, 'unlocked-session-running', events);
        await device.sendToHome();
        // Traverse the actual Android background lifecycle before returning to lock. "0 seconds"
        // locks after more than 5 s away (issue 660).
        await sleep(8000);
        await device.launchApp({
            newInstance: false,
            launchArgs: { detoxEnableSynchronization: 0, class: 'com.xrpllabs.xumm.DetoxTest' },
        });
        await waitUntilAndroidTestId('lock-overlay', 15000);
        // The paused view of the scanner is under the lock screen and cannot be read from the UI dump
        // (see noScannerUnderLock). That the camera is off while locked is a native fact: no camera
        // operation of the app is running and the camera service has no client of the app.
        await cameraSession(false);
        assert(cameraPermission().granted, 'Lock must pause the camera without revoking native access');
        events.push({ stage: 'locked-ui-has-no-scanner', looks: await noScannerUnderLock() });
        // the camera stays off for as long as the app is locked
        await cameraSession(false);
        await noSystemPrompt();
        snapshot(caseName, 'locked-camera-session-off', events);
        unlockFailed = true;
        await enterAndroidPasscode(passcode);
        await waitUntil(async () => !(await androidHasTestId('lock-overlay')), 'camera lock dismissal');
        unlockFailed = false;
        await previewControls();
        snapshot(caseName, 'unlocked-session-resumed', events);
        await closeScanner(false);
    } catch (error) {
        failure = error;
    } finally {
        try {
            if (failure) {
                await device.terminateApp();
                await cameraSession(false);
                // Do not repeat a failed PIN attempt just to restore a test preference.
                assert(!unlockFailed, 'Auto-lock restore skipped after failed unlock; camera is stopped');
                await restart(passcode);
            }
            if (previous !== undefined) {
                await setLockTimeout(previous);
                snapshot(caseName, 'closed-and-original-lock-timeout-restored', events);
            }
        } catch (error) {
            events.push({ stage: 'lock-policy-cleanup-failed', error: String(error) });
            if (!failure) failure = error;
        }
    }
    if (failure) throw failure;
};

const grantInSettings = async () => {
    await clickByTestId('scan-permission-approve-button');
    await waitUntil(() => androidDumpIncludes('package="com.android.settings"'), 'actual Android app Settings');
    await waitUntil(() => clickAndroidLabel('Permissions'), 'Settings Permissions row');
    await waitUntil(() => clickAndroidLabel('Camera'), 'Settings Camera row');
    await waitUntil(() => clickAndroidLabel('Allow only while using the app'), 'Settings Camera grant choice');
    await waitUntil(() => cameraPermission().granted, 'Camera granted through Settings');
    // Camera settings → permission list → app info → the still-open scanner. Back until the scanner
    // is in front again: the number of pages differs per Android version and vendor.
    for (let i = 0; i < 6 && !(await androidHasTestId('scan-modal')); i += 1) {
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
        await sleep(600);
    }
    await previewControls();
};

const runCameraPermissionCase = async (caseName, options = {}) => {
    assert.strictEqual(device.getPlatform(), 'android');
    assert(CASES.includes(caseName), `Unknown camera permission case: ${caseName}`);
    const passcode = options.passcode || getCurrentTestPasscode();
    assert(/^\d{6}$/.test(passcode || ''), 'Current test passcode tracking must be initialized');
    const events = [];
    let passed = false;
    casePasscode = passcode;
    try {
        await resetPermission(caseName === 'locked-camera-session', passcode);
        snapshot(caseName, 'fresh-permission-flags', events);
        if (caseName === 'locked-camera-session') {
            await verifyLockedCamera(caseName, events, passcode);
        } else {
            await openScanner();
        }
        if (caseName === 'first-use-deny' || caseName === 'blocked-settings-return') {
            await chooseSystemPermission(false, caseName, events);
            await permissionFallback();
            snapshot(caseName, 'denied-without-prompt-loop', events);
            await closeScanner(true);
            if (caseName === 'blocked-settings-return') {
                await openScanner();
                await chooseSystemPermission(false, caseName, events);
                await permissionFallback();
                assert(cameraPermission().flags.includes('USER_FIXED'),
                    'Two real OS denials must make Camera blocked on this Android runtime');
                await closeScanner(true);
                await openScanner();
                await permissionFallback();
                snapshot(caseName, 'blocked-no-system-prompt', events);
                await grantInSettings();
                snapshot(caseName, 'settings-return-preview', events);
                await closeScanner(false);
            }
        } else if (caseName !== 'locked-camera-session') {
            await chooseSystemPermission(true, caseName, events);
            await previewControls();
            snapshot(caseName, 'granted-preview', events);
            await closeScanner(false);
            if (caseName === 'granted-preview-and-close') {
                await openScanner();
                await previewControls();
                snapshot(caseName, 'granted-reopen-without-prompt', events);
                await closeScanner(false);
            }
        }
        passed = true;
    } catch (error) {
        try {
            if (dismissFailedSystemPrompt()) {
                events.push({ stage: 'failed-case-system-permission-dialog-dismissed' });
            }
            await device.terminateApp();
            await cameraSession(false);
            events.push({ stage: 'failed-case-native-camera-released' });
        } catch (cleanupError) {
            events.push({ stage: 'camera-cleanup-failed', error: String(cleanupError) });
            // Preserve the original assertion even if the instrumentation transport failed.
            try {
                adb('shell', 'am', 'force-stop', '--user', 'current', APP);
                await cameraSession(false);
            } catch (forceStopError) {
                events.push({ stage: 'camera-force-stop-failed', error: String(forceStopError) });
            }
        }
        throw error;
    } finally {
        const output = path.resolve(process.env.E2E_ARTIFACTS_DIR || path.join(__dirname, '../artifacts'));
        fs.mkdirSync(output, { recursive: true });
        fs.writeFileSync(path.join(output, `camera-${caseName}.json`), JSON.stringify({
            caseName,
            passed,
            events,
            device: /^emulator-\d+$/.test(device.id) ? 'emulator' : 'USB phone',
            scope: 'Actual OS permission/UI of this device; no SDK mocks and no optical QR decode claim',
        }, null, 2));
    }
};

module.exports = { runCameraPermissionCase };
