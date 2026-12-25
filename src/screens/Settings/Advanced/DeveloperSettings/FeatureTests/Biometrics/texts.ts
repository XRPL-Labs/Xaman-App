/**
 * Feature test: Biometrics (issue #727). The texts and the fixed values of the page.
 *
 * English only, as all texts of the test pages: they are not in the locale files.
 */

/** the reason that the page gives to the prompt of the system (Android: the title of the prompt) */
export const PROMPT_REASON = 'Feature test: authenticate (no change in the app)';
/** the text of a call that resolved without a value (the result box shows `undefined` as "no result") */
export const RESOLVED_WITHOUT_VALUE = 'resolved without a value (undefined)';
/** the code of the error when the build has no biometric module, or the module has no such function */
export const NOT_IN_BUILD = 'NOT_IN_BUILD';
/** the most lines of the list of tries */
export const MAX_TRIES = 50;

export const TEXTS = {
    howToTitle: 'How to check (issue #727)',
    howTo: [
        'Rows of the issue: "the fingerprint prompt refuses a finger that the phone accepts" (Huawei), and "the ' +
            'biometrics check on a second Android phone".',
        '1. Tap "Check sensor". A pass: the result is "Biometrics" (Android), "TouchID" or "FaceID" (iOS). An ' +
            'error shows its code, for example NOT_ENROLLED or NOT_MEET_SECURITY_REQUIREMENTS.',
        '2. Tap "Authenticate" and use a finger (or the face) that the phone accepts for its own unlock. A pass: ' +
            'the result is "Biometrics", "TouchID" or "FaceID". A refusal: the error box shows the raw error, and ' +
            '"What the app gets" shows the error that the code of the app gets.',
        '3. Also tap "Authenticate" and then "Cancel" in the prompt: USER_CANCEL is the right error.',
        'Each refused finger or face counts for the phone: after some refused tries in a row the phone blocks ' +
            'biometrics for a time, for all apps and its own lock screen. Stop after 2 or 3 refused tries, and ' +
            'unlock the phone with its code if biometrics are blocked.',
        '4. Copy into the issue: tap "Copy results" (device, system, each call with its time and its raw result ' +
            'or raw error, and the list of tries), and add what you did in each try.',
    ],
    note:
        'This page changes nothing in the app: no setting, no key, no lock state of the app. It does not switch ' +
        'biometrics on or off. Android: both calls only use the key of the biometric module. iOS: "Check sensor" ' +
        'makes the key of the biometric module when it is missing, as each start of the app does; no call deletes ' +
        'or replaces a key.\n\n' +
        'The phone itself counts each refused finger or face, also in this prompt. After some refused tries the ' +
        'phone blocks biometrics (the lock-out of the system), for all apps and for its own lock screen, until a ' +
        'time ends or the phone is unlocked with its code.',

    deviceTitle: 'This phone',
    system: 'System',
    device: 'Device',
    module: 'Biometric module',
    inThisBuild: 'In this build',
    notInThisBuild: 'Not in this build',
    unknownValue: '-',

    sensorTitle: 'Sensor',
    sensor: 'Check sensor',
    sensorBox: 'isSensorAvailable()',
    authenticateTitle: 'Authenticate',
    authenticate: 'Authenticate',
    authenticateBox: 'authenticate(reason)',
    appBox: 'What the app gets (src/common/libs/biometric.ts)',
    reason: 'Reason (prompt title)',

    triesTitle: 'Tries',
    triesEmpty: 'No try yet',
    copy: 'Copy results',
    copied: 'Copied: the results',
    copyFailed: 'The copy failed',

    callNone: 'Not called yet',
    callRunning: 'Running…',
    callResolved: 'Resolved',
    callRejected: 'Rejected',
    callNotInBuild: 'Not in this build',
};
