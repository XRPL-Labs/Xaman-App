/**
 * The text of the alert after a failed biometric prompt (issue 727).
 *
 * iOS: the text from before ("TouchID/FaceID").
 * Android: the phone can use a fingerprint, a face or other biometrics, never TouchID or FaceID. The Android
 * prompt also gives one error for "no match" and for "locked after too many tries" (the native module maps both
 * to BIOMETRIC_ERROR), so the text says what a lock-out is and what the user can do: wait, or use the passcode.
 */

import { Platform } from 'react-native';

import Localize from '@locale';

const biometricFailedText = (os: string = Platform.OS): string => {
    return os === 'android'
        ? Localize.t('global.invalidBiometryAuthAndroid')
        : Localize.t('global.invalidBiometryAuth');
};

export { biometricFailedText };
