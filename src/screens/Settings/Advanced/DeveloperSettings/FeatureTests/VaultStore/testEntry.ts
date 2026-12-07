/**
 * Feature test: Vault store (issue 745). The only calls of the page into the vault store.
 *
 * Safety rule of the page: every call goes through the JS layer (`@common/libs/vaultStore`), and every call that
 * takes a name gets the fixed test name. No function here takes a name. The functions of the layer that work on
 * all items or on other data are not used: no list of the items, nothing of the hardware-bound keys, nothing of
 * the vaults of the accounts.
 *
 * Nothing runs at import: each function calls the layer when the page calls it.
 */
import VaultStore from '@common/libs/vaultStore';

import { READ_PROMPT, TEST_ENTRY_NAME, TEST_ENTRY_VALUE } from './constants';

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
