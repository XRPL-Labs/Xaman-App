const { readFileSync } = jest.requireActual('fs');
const { join } = jest.requireActual('path');

// Issue 591: the permissions that left the app. A permission that comes back fails this test.
// The merged manifest of a built APK has its own check: scripts/check-apk-permissions.sh.

const ROOT = join(__dirname, '../../../..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

// Removed from the app manifest. No library adds them.
const ANDROID_REMOVED = [
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.FOREGROUND_SERVICE',
    'com.majeur.launcher.permission.UPDATE_BADGE',
    'me.everything.badger.permission.BADGE_COUNT_READ',
    'me.everything.badger.permission.BADGE_COUNT_WRITE',
];

// Removed with tools:node="remove": a library adds them (or can add them), the merged manifest must not have them.
const ANDROID_BLOCKED = [
    'android.permission.RECORD_AUDIO',
    'com.google.android.gms.permission.AD_ID',
    'android.permission.ACCESS_ADSERVICES_AD_ID',
    'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
    'android.permission.ACCESS_ADSERVICES_ATTRIBUTION',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
];

// Issue 587: the Bluetooth LE module must work without these. A scan on Android 11 and lower needs a location
// permission, so the module is "not supported" there and the old Bluetooth permissions are not needed either.
const ANDROID_NEVER_FOR_BLUETOOTH = [
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.ACCESS_BACKGROUND_LOCATION',
    'android.permission.BLUETOOTH',
    'android.permission.BLUETOOTH_ADMIN',
];

// Every permission the app manifest asks for. A new one must be added here on purpose.
const ANDROID_DECLARED = [
    'android.permission.INTERNET',
    'android.permission.CAMERA',
    'android.permission.VIBRATE',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.WAKE_LOCK',
    'android.permission.USE_FINGERPRINT',
    'android.permission.USE_BIOMETRIC',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.NFC',
    // Issue 587, the Bluetooth LE module (Android 12 and later). The reason: the exchange of information, such as
    // a wallet (contact) address, with a device near the user, and only when the user starts it. One question of
    // the OS ("Nearby devices"), and only when a feature calls requestPermission(). No location: see the Bluetooth
    // tests below. The same reason is the answer for the store forms (docs/bluetooth-le.md).
    'android.permission.BLUETOOTH_SCAN',
    'android.permission.BLUETOOTH_CONNECT',
    'android.permission.BLUETOOTH_ADVERTISE',
    'com.android.vending.BILLING',
    'com.sec.android.provider.badge.permission.READ',
    'com.sec.android.provider.badge.permission.WRITE',
    'com.htc.launcher.permission.READ_SETTINGS',
    'com.htc.launcher.permission.UPDATE_SHORTCUT',
    'com.sonyericsson.home.permission.BROADCAST_BADGE',
    'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
    'com.anddoes.launcher.permission.UPDATE_COUNT',
    'com.huawei.android.launcher.permission.CHANGE_BADGE',
    'com.huawei.android.launcher.permission.READ_SETTINGS',
    'com.huawei.android.launcher.permission.WRITE_SETTINGS',
    'android.permission.READ_APP_BADGE',
    'com.oppo.launcher.permission.READ_SETTINGS',
    'com.oppo.launcher.permission.WRITE_SETTINGS',
];

// The purpose strings of the iOS app. A new one must be added here on purpose.
// NSMicrophoneUsageDescription stays for one case only: the video recorder of iOS, which the user starts from a
// file upload field of a page ("Take Photo or Video"). iOS ends the app when that recorder runs without the string.
// A page itself cannot get the microphone: see the WebView tests below.
const IOS_PURPOSE_STRINGS = [
    'NFCReaderUsageDescription',
    // Issue 587, the Bluetooth LE module: iOS ends the app when a Core Bluetooth manager is made without this text
    'NSBluetoothAlwaysUsageDescription',
    'NSCameraUsageDescription',
    'NSFaceIDUsageDescription',
    'NSMicrophoneUsageDescription',
    'NSPhotoLibraryAddUsageDescription',
    'NSPhotoLibraryUsageDescription',
];

const usesPermissions = (manifest) => {
    const asked = [];
    const blocked = [];
    const withoutComments = manifest.replace(/<!--[\s\S]*?-->/g, '');
    (withoutComments.match(/<uses-permission\b[^>]*>/g) || []).forEach((tag) => {
        const name = /android:name="([^"]+)"/.exec(tag)[1];
        if (/tools:node="remove"/.test(tag)) {
            blocked.push(name);
        } else {
            asked.push(name);
        }
    });
    return { asked, blocked };
};

describe('native permissions (issue 591)', () => {
    describe('Android app manifest', () => {
        const { asked, blocked } = usesPermissions(read('android/app/src/main/AndroidManifest.xml'));

        it('asks for the known permissions only', () => {
            expect([...asked].sort()).toEqual([...ANDROID_DECLARED].sort());
        });

        it.each([...ANDROID_REMOVED, ...ANDROID_BLOCKED])('does not ask for %s', (name) => {
            expect(asked).not.toContain(name);
        });

        it.each(ANDROID_BLOCKED)('takes %s out of the merged manifest', (name) => {
            expect(blocked).toContain(name);
        });

        it.each(['debug', 'e2eRelease'])('the %s manifest does not bring a removed permission back', (variant) => {
            const variantManifest = usesPermissions(read(`android/app/src/${variant}/AndroidManifest.xml`));
            [...ANDROID_REMOVED, ...ANDROID_BLOCKED].forEach((name) => {
                expect(variantManifest.asked).not.toContain(name);
            });
        });

        it('the list for a built APK has none of the removed permissions', () => {
            const expected = read('android/expected-release-permissions.txt')
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line && !line.startsWith('#'));
            [...ANDROID_REMOVED, ...ANDROID_BLOCKED].forEach((name) => {
                expect(expected).not.toContain(name);
            });
            // what the app manifest asks for is in a built APK
            ANDROID_DECLARED.forEach((name) => {
                expect(expected).toContain(name);
            });
        });

        describe('Bluetooth LE (issue 587)', () => {
            const manifest = read('android/app/src/main/AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');

            it.each(ANDROID_NEVER_FOR_BLUETOOTH)('does not ask for %s', (name) => {
                expect(asked).not.toContain(name);
                const expected = read('android/expected-release-permissions.txt');
                expect(expected).not.toContain(`${name}\n`);
            });

            it('says that the scan is never used to learn the place of the phone', () => {
                const tag = /<uses-permission\b[^>]*android\.permission\.BLUETOOTH_SCAN[^>]*>/.exec(manifest);
                expect(tag).not.toBeNull();
                expect(tag[0]).toMatch(/android:usesPermissionFlags="neverForLocation"/);
            });

            it.each(['android.hardware.bluetooth', 'android.hardware.bluetooth_le'])(
                'does not make %s a requirement of the app',
                (feature) => {
                    const tag = new RegExp(`<uses-feature\\b[^>]*android:name="${feature}"[^>]*>`).exec(manifest);
                    expect(tag).not.toBeNull();
                    expect(tag[0]).toMatch(/android:required="false"/);
                },
            );
        });

        it('Google Analytics does not collect the advertising ID', () => {
            const firebase = JSON.parse(read('firebase.json'));
            expect(firebase['react-native'].google_analytics_adid_collection_enabled).toBe(false);
        });
    });

    describe('iOS Info.plist', () => {
        const plist = read('ios/Xaman/Info.plist');

        it('has a microphone purpose string for a video upload only', () => {
            const text = /<key>NSMicrophoneUsageDescription<\/key>\s*<string>([^<]*)<\/string>/.exec(plist);
            expect(text).not.toBeNull();
            expect(text[1]).toMatch(/record a video/);
            expect(text[1]).toMatch(/upload/);
            expect(text[1]).not.toMatch(/identification/i);
        });

        it('has a Bluetooth purpose string and no Bluetooth background mode (issue 587)', () => {
            const text = /<key>NSBluetoothAlwaysUsageDescription<\/key>\s*<string>([^<]*)<\/string>/.exec(plist);
            expect(text).not.toBeNull();
            // The text the owner approved (2026-12-04), word for word: the user reads it in the question of iOS and
            // App Review reads it. It says one purpose and no more. Do not change it without his word.
            expect(text[1]).toBe(
                'Xaman uses Bluetooth to exchange information, such as a wallet address, with a device near you. ' +
                    'Only when you start this.',
            );
            // foreground only
            expect(plist).not.toMatch(/bluetooth-central|bluetooth-peripheral/);
        });

        it('has the known purpose strings only', () => {
            const keys = (plist.match(/<key>[A-Za-z]+UsageDescription<\/key>/g) || []).map((key) =>
                key.replace(/<\/?key>/g, ''),
            );
            expect(keys.sort()).toEqual([...IOS_PURPOSE_STRINGS].sort());
        });
    });

    describe('WebView (patches/react-native-webview)', () => {
        const patch = read('patches/react-native-webview+13.17.0.patch');

        const hunkOf = (file) => {
            const start = patch.indexOf(`diff --git a/node_modules/react-native-webview/${file} `);
            expect(start).toBeGreaterThan(-1);
            const end = patch.indexOf('\ndiff --git ', start + 1);
            return patch.slice(start, end === -1 ? undefined : end);
        };

        it('Android refuses a page request that includes the microphone', () => {
            const hunk = hunkOf('android/src/main/java/com/reactnativecommunity/webview/RNCWebChromeClient.java');
            const refusal = new RegExp(
                [
                    'if \\(requestedResource\\.equals\\(PermissionRequest\\.RESOURCE_AUDIO_CAPTURE\\)\\) \\{\\n',
                    '([-+][^\\n]*\\n)*?',
                    '\\+\\s+request\\.deny\\(\\);\\n',
                    '\\+\\s+grantedPermissions = null;\\n',
                    '\\+\\s+return;',
                ].join(''),
            );
            expect(hunk).toMatch(refusal);
            // the library's line that asks the system for the microphone is taken out
            expect(hunk).toMatch(/^-\s+androidPermission = Manifest\.permission\.RECORD_AUDIO;$/m);
        });

        it('iOS refuses a page request that includes the microphone', () => {
            const hunk = hunkOf('apple/RNCWebViewImpl.m');
            const refusal = new RegExp(
                [
                    '\\+\\s+if \\(type != WKMediaCaptureTypeCamera\\) \\{\\n',
                    '\\+\\s+decisionHandler\\(WKPermissionDecisionDeny\\);\\n',
                    '\\+\\s+return;\\n',
                    '\\+\\s+\\}',
                ].join(''),
            );
            expect(hunk).toMatch(refusal);
        });
    });

    describe('QR scanner', () => {
        it('opens the camera without audio', () => {
            const scanner = read('src/screens/Modal/Scan/CameraScanner.tsx');
            expect(scanner).toMatch(/\baudio=\{false\}/);
        });
    });
});
