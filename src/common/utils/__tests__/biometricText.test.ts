/**
 * Issue 727: after a failed fingerprint prompt an Android phone showed "Invalid authentication for TouchID/FaceID",
 * and nothing about the lock of the sensor after too many tries.
 */
import { Alert, Platform } from 'react-native';

import { Biometric } from '@common/libs/biometric';
import Localize from '@locale';

import { biometricFailedText } from '../biometricText';
import BiometrySetupView from '@screens/Setup/Biometry/BiometryView';

const IOS_TEXT = 'Invalid authentication for TouchID/FaceID';

afterEach(() => jest.restoreAllMocks());

describe('biometricFailedText', () => {
    it('iOS keeps the text from before', () => {
        expect(biometricFailedText('ios')).toBe(IOS_TEXT);
        expect(Localize.t('global.invalidBiometryAuth')).toBe(IOS_TEXT);
    });

    it('Android has its own text: no TouchID / FaceID, the kinds of biometrics of a phone', () => {
        const text = biometricFailedText('android');
        expect(text).toBe(Localize.t('global.invalidBiometryAuthAndroid'));
        expect(text).not.toMatch(/touch ?id|face ?id/i);
        expect(text).toMatch(/fingerprint/);
        expect(text).toMatch(/face/);
    });

    it('Android explains the lock-out: too many tries, wait, or use the passcode', () => {
        const text = biometricFailedText('android');
        expect(text).toMatch(/too many/);
        expect(text).toMatch(/[Ww]ait/);
        expect(text).toMatch(/passcode/);
        expect(text.split('\n\n')).toHaveLength(2);
    });

    it('takes the platform of the phone when none is given', () => {
        jest.replaceProperty(Platform, 'OS', 'android');
        expect(biometricFailedText()).toBe(Localize.t('global.invalidBiometryAuthAndroid'));
        jest.replaceProperty(Platform, 'OS', 'ios');
        expect(biometricFailedText()).toBe(IOS_TEXT);
    });
});

describe('the alert of a screen (set-up: "Use FaceID or Fingerprint?")', () => {
    const failOnce = async (os: 'ios' | 'android') => {
        jest.replaceProperty(Platform, 'OS', os);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        jest.spyOn(Biometric, 'isSensorAvailable').mockResolvedValue('Fingerprint' as any);
        jest.spyOn(Biometric, 'authenticate').mockRejectedValue(new Error('BIOMETRIC_ERROR'));
        await new BiometrySetupView({}).onYesPress();
        return alert.mock.calls[0];
    };

    it('Android: the Android text', async () => {
        const [title, text] = await failOnce('android');
        expect(title).toBe(Localize.t('global.invalidAuth'));
        expect(text).toBe(Localize.t('global.invalidBiometryAuthAndroid'));
    });

    it('iOS: the text from before', async () => {
        const [, text] = await failOnce('ios');
        expect(text).toBe(IOS_TEXT);
    });
});
