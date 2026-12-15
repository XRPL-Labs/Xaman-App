/**
 * Preferences
 *
 * Save/Get user not important data in the shared preferences
 *
 */
import { NativeModules } from 'react-native';

/* Const ==================================================================== */
const { SharedPreferencesModule } = NativeModules;

enum Keys {
    DEVICE_ATTESTATION = 'DEVICE_ATTESTATION',
    DISPLAYED_MEMO_ALERT = 'DISPLAYED_MEMO_ALERT',
    LATEST_VERSION_CODE = 'LATEST_VERSION_CODE',
    UPDATE_IGNORE_VERSION_CODE = 'UPDATE_IGNORE_VERSION_CODE',
    XAPP_STORE_IGNORE_MESSAGE_ID = 'XAPP_STORE_IGNORE_MESSAGE_ID',
    EXPERIMENTAL_SIMPLICITY_UI = 'EXPERIMENTAL_SIMPLICITY_UI',
    // vault entries holding degen-mode secret numbers, so startup can always clean them up
    DEGEN_VAULTS = 'DEGEN_VAULTS',
    // the update that the update-needed screen restarted the app for (UpdateService.fetchRequiredUpdate)
    OTA_REQUIRED_RESTART_ID = 'OTA_REQUIRED_RESTART_ID',
    // what goes with the stored time of the last unlock, so that it can be compared later
    // (AuthenticationService: the run of the device and the wall clock of that unlock)
    LAST_UNLOCK_WITNESS = 'LAST_UNLOCK_WITNESS',
}

/* Lib ==================================================================== */
const Preferences = {
    keys: Keys,

    /**
     * Get shared preferences by key
     */
    get: async (key: Keys): Promise<string | null> => {
        return SharedPreferencesModule.get(key);
    },

    /**
     *  Store shared preferences
     */
    set: async (key: string, value: string): Promise<any> => {
        return SharedPreferencesModule.set(key, value);
    },

    /**
     *  Delete shared preferences
     */
    del: async (key: Keys): Promise<boolean> => {
        return SharedPreferencesModule.del(key);
    },
};

export default Preferences;
