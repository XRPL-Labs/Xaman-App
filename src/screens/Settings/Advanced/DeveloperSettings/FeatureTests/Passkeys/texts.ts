/**
 * Feature test: Passkeys (issue 745). The texts of the page.
 *
 * English only, plain strings: the texts of a test page are not in the locale files (see README.md of the
 * Feature tests folder).
 */
import { CANCEL_DELAY_MS, TEST_USER_NAME, TIME_LIMIT_MS } from './requests';

const seconds = (ms: number) => `${ms / 1000} s`;

export const TEXTS = {
    intro:
        `This page makes a test passkey for xaman.app with the user name "${TEST_USER_NAME}". It is not an ` +
        'account and it gives access to nothing. The page sends nothing to a server and keeps nothing: it forgets ' +
        'the id of the test passkey when you leave the page.',
    remove:
        'The test passkey stays in the password manager of the phone. The passkey and its blob sync with your ' +
        'passkey provider (iCloud Keychain, your Google account) to the other devices of that account. Remove ' +
        'the test passkey when the test is done. iOS 18 and later: the Passwords app, search for xaman.app, ' +
        'delete the entry with the test user name. iOS 16 and 17: Settings, Passwords. Android: Settings, ' +
        '"Passwords, passkeys and accounts" (Google Password Manager), xaman.app, delete the passkey with the ' +
        'test user name. A security key keeps the test passkey in one of its slots: remove it with the ' +
        'management tool of the key.',
    otherPasskeys:
        '"Sign in" without an id of the test passkey on this page lets the system offer every passkey of ' +
        'xaman.app on the phone. Use the one with the test user name. When another passkey answers, the page ' +
        'drops that result: it is not shown and its id is not kept. The page writes and reads a blob only with ' +
        'the id of the test passkey.',

    sectionStatus: 'Status',
    readStatus: 'Read the status again',
    statusBox: 'Status',
    statusNoModule: 'The passkey module is not in this build. Each call below gives NOT_SUPPORTED.',
    statusNotSupported:
        'Passkeys are not supported on this OS version or on this device (iOS below 16, Android below 9, or no ' +
        'passkey provider).',
    statusSupported: 'Passkeys can be used on this phone.',

    sectionSettings: 'Settings of the next request',
    settingsFooter:
        'A tap changes the value. "Time limit, forced end" is for Android 9 to 13: the request ends after the ' +
        'time limit and the system sheet stays on the screen. Finish that sheet after the end: no result may ' +
        'show here for the ended request, and the next request must give its own result. The PRF setting asks ' +
        'only whether the new passkey can do PRF: this page never asks a PRF output.',
    authenticators: 'Authenticator',
    timeLimit: 'Time limit',
    timeLimitValues: {
        none: 'none',
        limit: seconds(TIME_LIMIT_MS),
        forced: `${seconds(TIME_LIMIT_MS)}, forced end`,
    },
    largeBlob: 'Create: largeBlob support',
    prf: 'Create: ask if PRF is possible',
    prfValues: { off: 'no', on: 'yes' },
    unsupportedExtensions: 'Extension that is not possible (iOS)',

    sectionPasskey: 'Test passkey',
    passkeyFooter:
        'Without an id on this page, "Sign in" shows every passkey of xaman.app on the phone: use the one with ' +
        'the test user name. To see CANCELLED, close the system sheet.',
    create: 'Create the test passkey',
    signIn: 'Sign in with the test passkey',
    credentialId: 'Id of the test passkey',
    noCredentialId: 'none',
    forget: 'Forget the id (the passkey stays)',
    createBox: 'Passkey.create',
    signInBox: 'Passkey.get',

    sectionLargeBlob: 'Large blob',
    largeBlobFooter:
        'Write and read are for the test passkey only, so they need its id: create the test passkey or sign in ' +
        'with it first.',
    blobWrite: 'Write the test text',
    blobRead: 'Read the blob',
    blobWriteBox: 'Passkey.get, largeBlob write',
    blobReadBox: 'Passkey.get, largeBlob read',

    sectionCancel: 'End a request',
    cancelFooter:
        'iOS: use the first row, the page calls cancel() while the sheet is open. Android stops the timers of ' +
        'the app while the sheet is open: use a time limit above, or tap a cancel row when the app is in front ' +
        'again and the request is still open.',
    signInThenCancel: `Sign in, then cancel() after ${seconds(CANCEL_DELAY_MS)}`,
    cancel: 'cancel()',
    cancelForce: 'cancel({ force: true })',
    cancelBox: 'Passkey.cancel',

    sectionErrors: 'Error values',
    unknownCredential: 'Sign in with an unknown passkey id',
    excluded: 'Create again, test passkey excluded',
    secondRequest: 'Two requests at the same time',
    unknownCredentialBox: 'Passkey.get, unknown id (expected: NO_CREDENTIAL)',
    excludedBox: 'Passkey.create, excludeCredentials (expected: CREDENTIAL_EXCLUDED, see the note above)',
    errorsFooter:
        'The first two rows always ask the passkey provider of the phone (authenticator "platform"), not the ' +
        'authenticator of the settings. "Create again": the value CREDENTIAL_EXCLUDED comes on iOS 18 and later ' +
        'and on Android. iOS before 17.4 does not use the exclude list, and a test passkey that is on a ' +
        'security key is not known to the phone: then the test passkey is made again. iOS 17.4 to 17 can give ' +
        'another error value.',
    secondRequestBox: 'Passkey.get, the second request (expected: IN_PROGRESS)',

    logBox: 'Calls of this page, in order',

    open: 'The call is open.',
    needsCredentialId:
        'No call was made: this page has no id of the test passkey. Create the test passkey, or sign in with it.',
    notTheTestPasskey:
        'The result is not shown: the passkey that answered is not the test passkey of this page. Use the passkey ' +
        'with the test user name.',
    challengeSame: 'Challenge check: the result has the challenge of this request',
    challengeOther: 'Challenge check: FAULT. The result has another challenge than this request.',
    challengeNotRead: 'Challenge check: not possible, the clientDataJSON of the result can not be read.',
    userHandleTest: 'User handle: the test user.',
    userHandleNone: 'User handle: not in the result.',
    blobEqual: 'the same as the test text',
    blobOther: 'NOT the test text',
    blobAsText: 'Blob as text',
    blobNotText: 'The blob is not text.',
    blobNone:
        'No largeBlob.blob in the result: the passkey has no blob, or the authenticator did not do the extension.',
    blobWritten: 'largeBlob.written',
    notInResult: 'not in the result',
};
