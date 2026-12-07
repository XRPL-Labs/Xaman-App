/**
 * Feature test: Vault store (issue 745). The one call of the page into the biometric module of the app.
 *
 * `Biometric.authenticate` only shows the prompt of the biometric module and gives its answer. The native code
 * (BiometricModule on iOS and Android) makes, deletes and changes no key, and changes no setting: iOS signs
 * random bytes with the key that is there, Android shows a prompt without a key. The page does not use the
 * authentication service of the app (no unlock, no change of the lock state or of the biometric setting),
 * and never calls `refreshAuthenticationKey` (that call deletes and makes a key).
 *
 * Nothing runs at import.
 */
import { Biometric } from '@common/libs/biometric';

import { BIOMETRIC_REASON } from './constants';

export const BiometricPrompt = {
    /** the prompt of the biometric module of the app; resolves with the biometry type */
    authenticate: () => Biometric.authenticate(BIOMETRIC_REASON),
};
