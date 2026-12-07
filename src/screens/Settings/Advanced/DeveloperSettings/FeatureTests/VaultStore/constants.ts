/**
 * Feature test: Vault store (issue 745). The fixed test data and the texts of the page.
 *
 * The page works on ONE item of the store, with the fixed name below. No name comes from user input, and no
 * other item is read, listed, changed or deleted. The value is not a secret: the page shows it.
 *
 * The texts of a test page are English only (README.md of the Feature tests folder).
 */

/** the name of the one test item (the store allows 1 to 128 characters of A-Z a-z 0-9 . _ -) */
export const TEST_ENTRY_NAME = 'feature-test.vault-store.test-entry';

/** the value of the test item: fixed, and not a secret */
export const TEST_ENTRY_VALUE = 'feature test value (not a secret)';

/** the text that the system shows when it asks for the authentication of a read */
export const READ_PROMPT = 'Feature test: read the test entry';

/** the result box of a call that resolves without a value (`setItem`) */
export const RESOLVED_WITHOUT_VALUE = '(the call resolved; it gives no value)';

export const TEXTS = {
    note:
        'This page works on one test entry of the vault store, with a fixed name and a fixed value that is not a ' +
        'secret. It does not read or change an account, a key or any other entry. ' +
        'Delete the test entry before you leave this page.',

    supportTitle: 'Store on this phone',
    supportRead: 'Read support values',
    storeFunctions: 'Store functions',
    inThisBuild: 'In this build',
    notInThisBuild: 'Module not in this build (not supported)',
    notRead: 'Not read',
    reading: 'Reading…',
    failed: 'Failed (see the error)',
    system: 'System',
    screenLock: 'Screen lock / passcode',
    readWithoutPrompt: 'Read with no new prompt after an authentication',
    limits: 'Limits (name / value)',
    hardwareKeys: 'Hardware-bound keys',
    wipePending: 'Wipe pending',
    yes: 'Yes',
    no: 'No',
    unknownValue: '—',
    noScreenLock:
        'This phone has no screen lock: "Create test entry" with authentication gives AUTH_NOT_AVAILABLE. Set a ' +
        'screen lock, or turn "Authentication for each read" off.',

    entryTitle: 'Test entry',
    entryName: 'Name',
    entryValue: 'Value',
    entryState: 'On this phone',
    entryUnknown: 'Not known (use "Check")',
    entryPresent: 'Yes: delete it before you leave',
    entryAbsent: 'No',
    requireAuthentication: 'Authentication for each read',
    requireAuthenticationFooter:
        'On: the system asks for biometrics or the device passcode when the entry is read. Android does not ask ' +
        'again in the first seconds after an authentication or an unlock of the phone.',

    create: 'Create test entry',
    exists: 'Check that the test entry exists',
    read: 'Read test entry',
    remove: 'Delete test entry',

    createBox: 'setItem (create)',
    existsBox: 'hasItem (check)',
    readBox: 'getItem (read)',
    removeBox: 'removeItem (delete)',
    infoBox: 'getInfo (support values)',

    readVerdict: 'Value that was read',
    matches: 'matches',
    doesNotMatch: 'does not match',
    noEntry: 'no entry (null)',

    callNone: 'Not called yet',
    callRunning: 'Running…',
    callResolved: 'Resolved',
    callRejected: 'Rejected',
    callNotSupported: 'Not supported in this build',
};
