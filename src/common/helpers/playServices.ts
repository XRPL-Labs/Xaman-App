/**
 * Google Play services on this device (Android). Some parts of the app need them: push notifications
 * and in-app purchases. A phone that has no Google Play services at all can still use the wallet.
 */
import { Platform } from 'react-native';
import { utils as firebaseUtils } from '@react-native-firebase/app';

/**
 * The phone has no Google Play services at all. Only the state "missing" (status 1) counts: an old
 * or a disabled version can be put right by the user, and the library that needs it says so. iOS,
 * and a state that can not be read: false.
 */
const GooglePlayServicesMissing = (): boolean => {
    if (Platform.OS !== 'android') return false;
    try {
        const state = firebaseUtils().playServicesAvailability;
        return state?.isAvailable === false && state.status === 1;
    } catch {
        return false;
    }
};

/* Export ==================================================================== */
export { GooglePlayServicesMissing };
