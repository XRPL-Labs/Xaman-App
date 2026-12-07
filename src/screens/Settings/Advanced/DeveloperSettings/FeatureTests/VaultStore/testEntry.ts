/**
 * Feature test: Vault store (issue 745). The only calls of the page into the vault store.
 *
 * Safety rule of the page: every call goes through the JS layer (`@common/libs/vaultStore`), and every call that
 * takes a name gets a fixed test name: the test entry, or one of the two test keys. No function here takes a
 * name. The functions of the layer that work on all items or on other data are not used: no list of the items,
 * no list of the keys, nothing of the vaults of the accounts.
 *
 * Nothing runs at import: each function calls the layer when the page calls it.
 */
import VaultStore, { HardwareKeys } from '@common/libs/vaultStore';

import { KEY_PROMPT, READ_PROMPT, TEST_ENTRY_NAME, TEST_ENTRY_VALUE, TEST_KEY_IDS, TestKeyPurpose } from './constants';

export const TestEntry = {
    /** the limits of the store and what this phone can do; reads no item */
    info: () => VaultStore.getInfo(),

    /** stores the test value under the test name (replaces the test entry when there is one) */
    create: (requireAuthentication: boolean) =>
        VaultStore.setItem(TEST_ENTRY_NAME, TEST_ENTRY_VALUE, { requireAuthentication }),

    /** true when the test entry is there; never asks for authentication */
    exists: () => VaultStore.hasItem(TEST_ENTRY_NAME),

    /** the value of the test entry, or null; the system asks for authentication when the entry needs it */
    read: () => VaultStore.getItem(TEST_ENTRY_NAME, { prompt: READ_PROMPT }),

    /** deletes the test entry; true when there was one */
    remove: () => VaultStore.removeItem(TEST_ENTRY_NAME),
};

/**
 * The two test keys of the page: one for signatures, one for key agreement (a key has one purpose). The id of a
 * key is the fixed test id of its purpose.
 */
export const TestKeys = {
    /** makes the test key of this purpose; ALREADY_EXISTS when it is there */
    create: (purpose: TestKeyPurpose, requireAuthentication: boolean) =>
        HardwareKeys.create(TEST_KEY_IDS[purpose], { purpose, requireAuthentication }),

    /** the facts of the test key (public key, `hardware`), or null; never asks for authentication */
    info: (purpose: TestKeyPurpose) => HardwareKeys.getInfo(TEST_KEY_IDS[purpose]),

    /** a signature (raw r | s, hex) of SHA-256 of the bytes, with the test key for signatures */
    sign: (messageHex: string) =>
        HardwareKeys.sign(TEST_KEY_IDS.sign, messageHex, {
            encoding: 'hex',
            hash: 'sha256',
            format: 'raw',
            prompt: KEY_PROMPT,
        }),

    /** ECDH of the test key for key agreement with a public key (65 bytes, hex): the x coordinate, hex */
    agree: (publicKeyHex: string) =>
        HardwareKeys.keyAgreement(TEST_KEY_IDS.keyAgreement, publicKeyHex, { encoding: 'hex', prompt: KEY_PROMPT }),

    /** deletes the test key of this purpose; true when there was one */
    remove: (purpose: TestKeyPurpose) => HardwareKeys.delete(TEST_KEY_IDS[purpose]),
};
