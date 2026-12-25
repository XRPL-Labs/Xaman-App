/**
 * Feature test: Crypto primitives. The texts of the page (English only: the texts of the test pages are not in
 * the locale files) and the fixed test inputs of the timing runs.
 */

/**
 * The fixed inputs of the timing runs: test data, not a secret. The password is the hex of the text
 * "feature test password (test data)", the salt the hex of "feature-test-salt".
 */
export const TIMING_PASSWORD_TEXT = 'feature test password (test data)';
export const TIMING_SALT_TEXT = 'feature-test-salt';

const toHex = (text: string): string =>
    Array.from(text, (char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');

export const TIMING_PASSWORD = toHex(TIMING_PASSWORD_TEXT);
export const TIMING_SALT = toHex(TIMING_SALT_TEXT);
export const TIMING_LENGTH = 32;

export const TEXTS = {
    howToTitle: 'How to check',
    howTo: [
        'Issue #615, "crypto vectors on a vendor build": tap "Run vectors". A pass is "All passed" with no failed ' +
            'function. Into the issue: the phone model and the text of "Copy results".',
        'Issue #621, "Argon2id times": tap "Run timing". A pass is a time in ms on every row up to 46 MiB and no ' +
            'error. Into the issue: the text of "Copy results" (it has the phone, the OS and the time of each row). ' +
            'Then tap "Run the 64 MiB rows" and "Continue", and copy the results again. A 64 MiB row can fail on a ' +
            'phone with little memory for the app (OPERATION_FAILED), or the app can stop: write that into the issue.',
        'All inputs are public test vectors and a fixed test password. The page reads and changes no account, no ' +
            'key and no vault of the user.',
    ],

    moduleTitle: 'Crypto module',
    moduleState: 'Crypto module',
    system: 'System',
    reading: 'Reading…',
    inThisBuild: 'In this build',
    notInThisBuild: 'Not in this build',
    failed: 'Failed (see the raw error)',
    notRead: 'Not read yet',
    readCapabilities: 'Read capabilities again',
    capabilitiesBox: 'getCapabilities()',
    unknownValue: '-',

    vectorsTitle: 'Known answers',
    vectorsFooter:
        'A small copy of the known-answer cases of the repository (Wycheproof, RFC and NIST cases). Each case ' +
        'calls the function of the crypto module and compares the answer with the expected one.',
    runVectors: 'Run vectors',
    vectorsNone: 'Not run yet',
    vectorsRunning: (done: number, total: number) => `Running… ${done} of ${total}`,
    vectorsAllPassed: (total: number) => `All passed: ${total} of ${total}`,
    vectorsSomeFailed: (passed: number, total: number, failed: number) =>
        `${failed} failed: ${passed} of ${total} passed`,
    vectorsStopped: 'Stopped',
    perFunctionTitle: 'Per function',
    perFunction: (passed: number, total: number) => `${passed} of ${total}`,
    firstFailureBox: 'First failing case (raw)',
    noFailure: 'No failing case',

    timingTitle: 'Timing',
    timingFooter:
        'One run of each choice, one after the other, with a fixed test password and salt. The time is from the ' +
        'call to its answer, in milliseconds. "Run timing" runs the rows up to 46 MiB. The 64 MiB rows run only ' +
        'with their own button, after a question.',
    runTiming: 'Run timing',
    runLargeTiming: 'Run the 64 MiB rows',
    timingRowLarge: 'not run (64 MiB: own button)',
    largeQuestionTitle: 'Run the 64 MiB rows?',
    largeQuestion:
        'Each of these calls uses 64 MiB of memory at one time.\n\n' +
        'Android: the memory comes from the memory limit of the app. On a phone with a small limit, a call can ' +
        'fail (OPERATION_FAILED), and an app that is short of memory can stop. Then open the app again: nothing ' +
        'is lost.\n\n' +
        'The calls use a fixed test password only. They read and change no account, no key and no setting. Copy ' +
        'the results of "Run timing" first.',
    largeCancel: 'Cancel',
    largeContinue: 'Continue',
    timingNone: 'Not run yet',
    timingRunning: (done: number, total: number) => `Running… ${done} of ${total}`,
    timingDone: 'Done',
    timingRowNotRun: 'not run',
    timingRowRunning: 'running…',
    timingRowFailed: (code: string) => `failed: ${code}`,
    timingRowTime: (milliseconds: number) => `${milliseconds} ms`,
    timingBox: 'Timing runs (raw)',

    copyResults: 'Copy results',
    copied: 'Copied to the clipboard',
    notCopied: 'Nothing to copy yet',
    copyFailed: (error: string) => `The copy failed: ${error}`,
    busy: 'Another run is on its way',
};
