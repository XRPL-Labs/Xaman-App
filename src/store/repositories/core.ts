import { assign } from 'lodash';
import Realm from 'realm';

import { Platform } from 'react-native';

import LoggerService from '@services/LoggerService';

import { AppConfig } from '@common/constants';
import { GetDeviceUniqueId } from '@common/helpers/device';
import { SHA512, HMAC256 } from '@common/libs/crypto';
import {
    PasscodeHash,
    PasscodeSchemeNotSupportedError,
    createPasscodeScheme2,
    passcodeScheme2Reason,
    hashPasscodeScheme2,
    parsePasscodeScheme,
} from '@common/libs/passcodeScheme';
import { UUIDEncoding } from '@common/utils/string';

import CoreModel from '@store/models/objects/core';
import NetworkModel from '@store/models/objects/network';

import BaseRepository from './base';

type AuthenticationSettings = Pick<
    CoreModel,
    'passcodeFailedAttempts' | 'lastPasscodeFailedTimestamp' | 'lastUnlockedTimestamp'
>;

/* Events  ==================================================================== */
export type CoreRepositoryEvent = {
    updateSettings: (settings: CoreModel, changes: Partial<CoreModel>) => void;
    switchAccount: (switchedToAccountAddress: string) => void;
};

declare interface CoreRepository {
    on<U extends keyof CoreRepositoryEvent>(event: U, listener: CoreRepositoryEvent[U]): this;
    off<U extends keyof CoreRepositoryEvent>(event: U, listener: CoreRepositoryEvent[U]): this;
    emit<U extends keyof CoreRepositoryEvent>(event: U, ...args: Parameters<CoreRepositoryEvent[U]>): boolean;
}
/* Repository  ==================================================================== */
class CoreRepository extends BaseRepository<CoreModel> {
    /**
     * Initialize the CoreRepository with the Realm instance.
     * @param realm - The Realm database instance.
     */
    initialize(realm: Realm) {
        this.realm = realm;
        this.model = CoreModel;
    }

    /**
     * Save the application settings.
     * @param settings - The settings changes to be saved.
     */
    saveSettings = (settings: Partial<CoreModel>) => {
        const current = this.getSettings();

        if (current) {
            this.safeWrite(() => {
                assign(current, settings);
            });
            this.emit('updateSettings', current, settings);
        } else {
            this.create(settings);
        }
    };

    /** Commit authentication state synchronously; callers must observe storage failures before unlocking. */
    saveAuthenticationSettings = (changes: Partial<AuthenticationSettings>): void => {
        const settings = this.getSettings();
        if (!settings) throw new Error('Authentication settings are unavailable');
        // Unlike safeWrite, do not defer a nested transaction and acknowledge an uncommitted change.
        this.realm.write(() => {
            assign(settings, changes);
        });
        this.emit('updateSettings', settings, changes);
    };

    /**
     * Get the app currency from settings.
     * @returns {string} - The app currency.
     */
    getAppCurrency = (): string => {
        const settings = this.getSettings();

        if (settings && settings.currency) {
            return settings.currency;
        }

        return AppConfig.defaultCurrency;
    };

    /**
     * Get the selected network from settings.
     * @returns {NetworkModel | undefined} - The selected network.
     */
    getSelectedNetwork = (): NetworkModel => {
        const settings = this.getSettings();

        return settings.network;
    };

    /**
     * Get the default account from settings.
     * @returns {any | undefined} - The default account.
     */
    getDefaultAccount = (): any => {
        const settings = this.getSettings();

        if (settings && settings.account) {
            return settings.account;
        }

        return undefined;
    };

    /**
     * Set the default account in settings.
     * @param account - The default account to set.
     */
    setDefaultAccount = (account: any) => {
        this.saveSettings({ account });

        // Allow for updating the account details, TrustLines,
        // etc. for the account changed to (used in AccountService)
        this.emit('switchAccount', account.address);
    };

    /**
     * Set the default network in settings.
     * @param network - The default network to set.
     */
    setDefaultNetwork = (network: NetworkModel) => {
        this.saveSettings({
            network,
        });
    };

    /**
     * Get the app settings.
     * @returns {CoreModel | undefined} - The application settings.
     */
    getSettings = (): CoreModel => {
        const result = this.findAll();

        // settings exist
        if (!result.isEmpty()) {
            return result[0];
        }

        throw new Error('Core settings object not found!');
    };

    /**
     * Get true if developer mode is active in the app
     * @returns {boolean} - The value of developer mode flag
     */
    isDeveloperModeEnabled = (): boolean => {
        const settings = this.getSettings();

        return !!settings.developerMode;
    };

    /**
     * Hash the passcode with scheme 1 (see @common/libs/passcodeScheme). The value of every passcode of before
     * scheme 2: this function must keep giving the same bytes.
     * @param passcode - The passcode to hash.
     * @returns {Promise<string>} - A promise that resolves to the hashed passcode.
     */
    hashPasscode = async (passcode: string): Promise<string> => {
        try {
            // for better security we mix passcode with device unique id
            let deviceUniqueId = GetDeviceUniqueId();

            if (!deviceUniqueId) {
                return '';
            }

            // as device unique id will pass to the HMAC256 method as hex we need to normalize its value
            if (Platform.OS === 'android') {
                if (deviceUniqueId.length < 16) {
                    // in android, it's 64-bit hex, in some devices it can be 15 length
                    deviceUniqueId = '0'.repeat(16 - deviceUniqueId.length) + deviceUniqueId;
                }
            }

            // we need to normalize the UUID value to hex before passing to HMAC256 function
            if (Platform.OS === 'ios') {
                deviceUniqueId = UUIDEncoding.toHex(deviceUniqueId);
            }

            // hash the passcode
            const sha512Passcode = await SHA512(passcode);
            return await HMAC256(sha512Passcode, deviceUniqueId);
        } catch (e) {
            return '';
        }
    };

    /**
     * The hash of a typed passcode, made with the scheme of the STORED passcode (its marker): the value to compare
     * with the stored hash, and the key of the passcode-level vaults.
     *
     * No marker: scheme 1 (hashPasscode, which gives an empty text when it fails). Scheme 2: the stored salt and the
     * stored cost values, never those of the code; it throws PasscodeCheckFailedError when the hash can not be made.
     * A marker that this code does not know throws PasscodeSchemeNotSupportedError: the caller must not treat that
     * as a wrong passcode.
     * @param passcode - The typed passcode.
     * @param marker - The stored marker (settings field passcodeScheme).
     */
    hashPasscodeWithScheme = async (passcode: string, marker: unknown): Promise<string> => {
        const stored = parsePasscodeScheme(marker);

        if (stored.scheme === 1) {
            return this.hashPasscode(passcode);
        }
        if (stored.scheme !== 2) {
            throw new PasscodeSchemeNotSupportedError('unknown scheme');
        }
        return hashPasscodeScheme2(passcode, stored);
    };

    /**
     * The hash of a NEW passcode (first set-up, passcode change), with the marker of its scheme.
     *
     * Scheme 2 (Argon2id with a new random salt). When that is not possible on this device (the native function is
     * not there, or it fails), the passcode gets scheme 1, as before: the stored value must be one that this device
     * makes again at the next unlock.
     * @param passcode - The new passcode.
     * @returns the hash and its marker; an empty hash when no hash could be made.
     */
    createPasscodeHash = async (passcode: string): Promise<PasscodeHash> => {
        try {
            return await createPasscodeScheme2(passcode);
        } catch (error) {
            // Scheme 1 below. The reason is a fixed word (no value of the passcode, the salt or the hash).
            LoggerService.createLogger('CoreRepository').warn(
                `New passcode: scheme 1, scheme 2 was not possible (${passcodeScheme2Reason(error)})`,
            );
        }
        return { hash: await this.hashPasscode(passcode), scheme: undefined };
    };

    /**
     * Persist an already hashed passcode as the rekey transaction's commit record.
     * The hash and the marker of its scheme go in one write: a stored hash never has the marker of another hash.
     * No marker: a scheme 1 hash, the field is made empty.
     */
    savePasscodeHash = (passcode: string, scheme?: string): void => {
        if (!passcode) throw new Error('Empty passcode hash');
        const settings = this.getSettings();
        const passcodeScheme = scheme || null;
        // Do not defer this commit: recovery uses the persisted hash to choose its target.
        this.realm.write(() => {
            settings.passcode = passcode;
            settings.passcodeScheme = passcodeScheme;
        });
        this.emit('updateSettings', settings, { passcode, passcodeScheme });
    };

    /**
     * Set the passcode for the app.
     * @param passcode - The passcode to set.
     * @returns {Promise<string>} - A promise that resolves to the hashed passcode.
     */
    setPasscode = async (passcode: string): Promise<string> => {
        try {
            // a new passcode: scheme 2, or scheme 1 when this device can not do scheme 2
            const { hash: hashedPasscode, scheme } = await this.createPasscodeHash(passcode);

            // unable to hash the passcode
            if (!hashedPasscode) {
                return '';
            }

            // save in the store: the hash and the marker of its scheme in one write
            this.saveSettings({ passcode: hashedPasscode, passcodeScheme: scheme || null });

            return hashedPasscode;
        } catch (e) {
            return '';
        }
    };

    /**
     * Purge all data from the Realm database.
     * WARNING: This will delete all objects in the Realm!
     */
    purge = (): void => {
        this.realm.write(() => {
            this.realm.deleteAll();
        });
    };
}

export default new CoreRepository();
