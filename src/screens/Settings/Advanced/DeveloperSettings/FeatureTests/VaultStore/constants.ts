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

export type TestKeyPurpose = 'sign' | 'keyAgreement';

/** the fixed ids of the two test keys of the page (the store allows 1 to 64 characters of A-Z a-z 0-9 . _ -) */
export const TEST_KEY_IDS: Record<TestKeyPurpose, string> = {
    sign: 'feature-test.vault-store.sign-key',
    keyAgreement: 'feature-test.vault-store.agreement-key',
};

/** the text that the system shows when it asks for the authentication of a use of a test key */
export const KEY_PROMPT = 'Feature test: use the test key';

/** the text of the prompt of the biometric module (nothing is unlocked with it) */
export const BIOMETRIC_REASON = 'Feature test: biometric prompt (nothing is unlocked)';

/** the fixed message that the test key signs (ASCII); not a transaction */
export const SIGN_MESSAGE = 'Xaman feature test: a message for the test key (not a transaction)';

/**
 * The number of the other side of the key agreement: fixed and NOT a secret (the page shows the value that
 * comes from it). JavaScript makes its public key, the hardware does ECDH with it, and JavaScript checks the
 * value with the public key of the test key.
 */
export const AGREEMENT_PEER_NUMBER = '4c1f0d2d6b3a5e7f9a8b7c6d5e4f30211203f4e5d6c7b8a99a8b7c6d5e4f3021';

/** "One after the other": the second call starts this long after the first, so that its prompt is up */
export const SECOND_CALL_AFTER_MS = 1500;

/** the number of reads of "Read 3 times at once" */
export const READS_AT_ONCE = 3;

/**
 * "How to check": one line per open row of issue 615 (real Android phone). Row → button → pass → what to copy.
 */
export const HOW_TO_CHECK = [
    'Before each prompt row: wait 15 s after the last unlock or prompt (Android opens the entry for 10 s ' +
        'after an authentication). Turn "Authentication for each read" on, tap "Create test entry".',
    '615 "first read of a protected item" → "Read test entry" → one prompt, fingerprint or PIN → pass: ' +
        '"Value that was read" = matches → copy the getItem box and its status line (ms).',
    '615 "read inside the 10 s" → "Read test entry" again at once → pass: no prompt, matches → copy the status line.',
    '615 "three calls at the same time" → wait 15 s → "Read 3 times at once" → pass: ONE prompt, all 3 calls ' +
        'give the value → copy the "Read 3 times at once" boxes.',
    '615 "two cancels" → wait 15 s → "Read 3 times at once" → Cancel on each prompt → pass: each call gives ' +
        'AUTH_CANCELLED, a new prompt comes after each cancel, no call stays "Running" → copy the boxes.',
    '615 "store prompt, then biometric prompt" (a fingerprint must be set up on the phone) → wait 15 s → ' +
        '"Store read, then biometric prompt" → enter the ' +
        'device PIN in the prompt → pass: biometric = NOT_AVAILABLE in less than 500 ms, store read = the value, ' +
        '"first answered before the second started" = false → copy the boxes.',
    '615 "biometric prompt, then store read" → "Biometric prompt, then store read" → finger on the sensor → ' +
        'pass: store read = AUTH_FAILED with "another authentication prompt is showing", biometric = Biometrics → ' +
        'copy the boxes. Then lock the app and unlock it with the fingerprint: it must work.',
    '615 "hardware value of a hardware-bound key" → "Create test key (sign)" → "Key info (sign)" → pass: ' +
        'hardware = trustedEnvironment (strongBox on a phone with StrongBox, secureHardware on Android 8 to 11) ' +
        '→ copy the key info box.',
    '615 "a signature with a protected key verifies" → "Authentication for each key use" on, create the sign ' +
        'key → "Sign + check in JavaScript" → prompt → pass: "Signature check" = valid → copy the box.',
    '615 "key agreement" → "Create test key (key agreement)" → "Key agreement + check in JavaScript" → pass: ' +
        'Android 12 or later: "Key agreement check" = same value; Android 8 to 11: NOT_SUPPORTED → copy the box.',
    'At the end → "Remove test data" → pass: no error in its box, "On this phone" = No → copy the box.',
];

export const TEXTS = {
    note:
        'This page works on one test entry and two test keys of the vault store, with fixed names. The value of ' +
        'the entry is not a secret. It does not read or change an account, a key of an account or any other ' +
        'entry. Tap "Remove test data" before you leave this page.',

    howToTitle: 'How to check (issue 615)',

    keysTitle: 'Test hardware keys',
    keysFooter:
        'Two keys with fixed test ids: one signs, one does key agreement (a key has one purpose). On: the ' +
        'system asks for biometrics or the device passcode for each use of the key.',
    keySignId: 'Id of the sign key',
    keyAgreementId: 'Id of the key agreement key',
    keyRequireAuthentication: 'Authentication for each key use',
    keyHardwareSign: 'hardware (sign key)',
    keyHardwareAgreement: 'hardware (key agreement key)',
    keySignCreate: 'Create test key (sign)',
    keySignInfo: 'Key info (sign)',
    keySignUse: 'Sign + check in JavaScript',
    keyAgreementCreate: 'Create test key (key agreement)',
    keyAgreementInfo: 'Key info (key agreement)',
    keyAgreementUse: 'Key agreement + check in JavaScript',
    keysDelete: 'Delete the test keys',
    keySignCreateBox: 'create (sign key)',
    keySignInfoBox: 'getInfo (sign key)',
    keySignUseBox: 'sign + JavaScript check',
    keyAgreementCreateBox: 'create (key agreement key)',
    keyAgreementInfoBox: 'getInfo (key agreement key)',
    keyAgreementUseBox: 'keyAgreement + JavaScript check',
    keysDeleteBox: 'delete (both test keys)',
    signVerdict: 'Signature check',
    agreementVerdict: 'Key agreement check',
    valid: 'valid',
    notValid: 'NOT valid',
    sameValue: 'same value',
    otherValue: 'NOT the same value',
    noKey: 'no test key (create it first)',

    promptTitle: 'Authentication prompts',
    promptFooter:
        'Create the test entry with "Authentication for each read" on first. "One after the other": the second ' +
        `call starts ${SECOND_CALL_AFTER_MS} ms after the first, while the first prompt is up. The biometric ` +
        'prompt only answers: it unlocks nothing and changes no setting.',
    readAtOnce: 'Read 3 times at once',
    storeThenBiometric: 'Store read, then biometric prompt',
    biometricThenStore: 'Biometric prompt, then store read',
    readAtOnceBox: 'read',
    storeRead: 'store read (getItem)',
    biometricPrompt: 'biometric prompt (authenticate)',
    groupSummary: 'Order of the answers and times',
    groupDone: 'All calls answered',
    notStarted: '(not started: the page closed first)',
    groupCallTitle: (label: string, answer?: number, ms?: number) =>
        [label, answer !== undefined ? `answer ${answer}` : '', ms !== undefined ? `${ms} ms` : '']
            .filter((part) => part !== '')
            .join(' · '),

    cleanup: 'Remove test data',
    cleanupBox: 'remove (test entry and both test keys)',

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
    entryPresent: 'Yes: remove it before you leave',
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
