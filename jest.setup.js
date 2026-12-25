import Locale from '@locale';
import moment from 'moment-timezone';

const logs = process.env?.LOGS ?? false;

/* Hide console in jest tests */
if (logs) {
    jest.spyOn(global.console, 'log').mockImplementation(() => jest.fn());
    jest.spyOn(global.console, 'error').mockImplementation(() => jest.fn());
    jest.spyOn(global.console, 'debug').mockImplementation(() => jest.fn());
    jest.spyOn(global.console, 'warn').mockImplementation(() => jest.fn());
}

/* Mock RNN event listeners */
jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter.js');
jest.mock('react-native/Libraries/Animated/NativeAnimatedHelper');

/* Official WebView talks to a native TurboModule; keep unit tests in JS. */
jest.mock('react-native-webview');

/* Realm */
process.env.REALM_DISABLE_ANALYTICS = true;

// Localization
Locale.setLocale('EN');
moment.tz.setDefault('Europe/Amsterdam');

/*
 * The gate for work that waits for the user in the unlocked app (lockGate) is closed until the lock
 * service opens it. The tests of other code run with the gate open; a test of the gate itself, or of
 * the lock service, sets the gate as it needs.
 */
jest.mock('./src/common/helpers/lockGate', () => {
    const actual = jest.requireActual('./src/common/helpers/lockGate');
    actual.setUserInApp(true);
    return actual;
});
