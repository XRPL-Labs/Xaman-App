/**
 * Feature test: Front record (issue #721). The texts and the limits of the page.
 *
 * English only, as all texts of the test pages: they are not in the locale files.
 */

/** the most lines of the log; the oldest lines go first */
export const MAX_LOG_LINES = 300;
/** the text of a call that resolved without a value (the result box shows `undefined` as "no result") */
export const RESOLVED_WITHOUT_VALUE = 'resolved without a value (undefined)';

export const TEXTS = {
    howToTitle: 'How to check (issue #721)',
    howTo: [
        'Rows of the issue: "proof on a device of which system events move the counter (control centre, a call, ' +
            'the app switcher, split view)" and "the sleep case, once on a real phone".',
        '1. Keep this page open. It reads the record at once; "Read now" reads it again and adds a line.',
        '2. Do one system event, then come back to this page: control centre (iOS) or the notification shade ' +
            '(Android); a phone call; the app switcher; split view; the side button (screen off), then unlock.',
        '3. Each event of the app state gives one line: the time, the event, and the record before → after. ' +
            '"leaves +1": the native counter moved for this event; "leaves +0": it did not.',
        '4. The sleep case: with this page open, lock the screen for at least 2 minutes (not on a charger), then ' +
            'unlock. A pass: on the line of the return, "now" went up by about the time away, and "asleep" went up ' +
            'by the time that the phone slept.',
        '5. The app can ask for the passcode when you come back: that is its lock rule, and normal. This page ' +
            'only reads.',
        '6. Copy into the issue: tap "Copy log", and write next to each line the system event that you did.',
    ],
    note:
        'This page only reads: the record of the native side, the identity of this run of the device and the ' +
        'elapsed real time. It does not change the lock rule, its state or a setting. The native record counts ' +
        'for the whole app, also while this page is closed.',

    recordTitle: 'Record now',
    hasRecord: 'Native record in this build',
    leaves: 'Leaves of the front',
    lastLeaveAt: 'Last leave at (s)',
    now: 'Now (s)',
    asleep: 'Asleep (ms)',
    lastLeaveAsleep: 'Asleep at the last leave (ms)',
    bootId: 'Boot identity',
    realTime: 'Elapsed real time (s)',
    appState: 'App state now',
    yes: 'Yes',
    no: 'No',
    unknownValue: '-',
    noLeave: 'no leave yet (-1)',

    read: 'Read now',
    recordBox: 'GetFrontRecord()',
    bootBox: 'GetBootId()',
    realTimeBox: 'GetElapsedRealtime()',
    noRecord: 'undefined: this build has no native record, or its answer was not usable',
    noBoot: 'undefined: this build has no such call',

    logTitle: 'Log of the app state events',
    logLines: 'Lines',
    logEmpty: 'No line yet',
    copyLog: 'Copy log',
    clearLog: 'Clear log',
    copied: 'Copied: the log',
    copyFailed: 'The copy failed',

    callNone: 'Not called yet',
    callRunning: 'Running…',
    callResolved: 'Resolved',
    callRejected: 'Rejected',
};
