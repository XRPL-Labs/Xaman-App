/**
 * Feature test, NFC transport (issue 745): the texts of the page. English only (see README.md of the Feature
 * tests folder): they are not in the locale files.
 */
export default {
    noModule: 'The NFC transport module is not in this build. Each call shows its error.',
    readOnly:
        'Read only. For a wallet card this page sends two commands: READ (00 F2) and OPEN_SESSION (00 FF). ' +
        'It sends no command that signs, changes or writes on a wallet card, and it has no field for an access code.',

    sectionStatus: 'Status',
    status: 'getStatus()',
    supported: 'isSupported() + isEnabled()',

    sectionSession: 'Session',
    ndefOption: 'NDEF in the session',
    ndefOff: 'NDEF off',
    ndefOn: 'NDEF on',
    ndefOptionNote:
        'NDEF on: the NDEF calls can be used. Android: the phone then sends its own NDEF read commands to each tag ' +
        'before the app gets it.',
    timeoutOption: 'Time limit of one exchange (Android)',
    timeoutNote:
        'The blocking call has its own limit: 3000 ms. iOS has its own limit for an exchange (about 5 seconds). ' +
        '60000 ms: on Android an exchange with a card that does not answer can hold the app that long.',
    sessionNote:
        'READ, the loop and the NDEF calls use the open session. Without a session each of them runs a session of ' +
        'its own: start, wait for a tag (30 seconds at most), the action, end. iOS: the system sheet is over the ' +
        'page while a session is open, so use those actions without startSession() there. The buttons below are ' +
        'for the checks of the session itself (the end by the user, the time limits of the system, the events). ' +
        '"After 5 seconds" (Android only): the time to send the app to the background, for a start while the app ' +
        'is not in front. The phone refuses that start (NO_ACTIVITY).',
    start: 'startSession()',
    startLater: 'startSession() after 5 seconds (Android)',
    wait: 'waitForTag()',
    restart: 'restartPolling()',
    end: 'endSession()',
    sheetText: 'Hold a test card or a test tag near the phone',
    tag: 'Tag in the field',
    events: 'Events and answers (newest first)',
    eventsClear: 'Clear the list',
    eventsNote:
        'atMs: the time since the page opened. A line with "answer" is the answer of a call of this page: the order ' +
        'shows if an event came before the answer.',

    sectionRead: 'Tangem card: READ',
    encryptionOption: 'Encryption of the READ',
    encryptionNone: 'Plain',
    encryptionFast: 'Fast',
    encryptionStrong: 'Strong',
    read: 'READ (transceive)',
    readSync: 'READ (blocking call, transceiveSync)',
    readLong: 'READ of the wallet list (long answer)',
    loop: 'READ loop',
    loopStart: 'READ loop, 20 seconds',
    loopStop: 'Stop the loop',
    readNote:
        'ms: the time of each exchange. jsThreadLongestGapMs: the longest time between two steps of a 100 ms timer ' +
        'during the call; a value near 100 says that the JavaScript thread did not wait. Use Plain for that check: ' +
        'with Fast or Strong the key calculation runs in JavaScript and is in the value. For an exchange without ' +
        'answer: take the card away during the loop, or hold it at the edge of the field, and read the error of ' +
        'that exchange; after a failed exchange the loop waits for the tag again (waitForTag(), 5 seconds at most). ' +
        'getStatus(), restartPolling() and endSession() can be used during the loop: each shows its time. The 20 ' +
        'seconds start when the tag is there. The loop stops after 5 failures in a row, and at the first status ' +
        'word 6A86 or 6AF1 (a card with an access code of its own): the page sends such a card no second READ.',

    sectionNdef: 'NDEF',
    ndefRead: 'ndefRead()',
    ndefWrite: 'ndefWrite(): test record to a tag without a record',
    ndefNote:
        'The write goes only to an NDEF tag of the type MIFARE Ultralight / NTAG (a memory tag) on which the phone ' +
        'reads no record, after a question. The page refuses a wallet card, each card that answers ISO 7816 ' +
        'commands, a tag with a record, a tag that is not NDEF-formatted (a write would format it) and a tag ' +
        'that can not be written.',
    writeTitle: 'Write to this tag?',
    writeQuestion:
        'The phone reads no NDEF record on this tag. Data in another form on the tag can be lost. ' +
        'The page writes one text record ("Xaman NFC transport test"). Do this only with a test tag.',
    writeCancel: 'Cancel',
    writeConfirm: 'Write',

    loopFailures: '5 failures in a row (exchanges, or waits for the tag)',
    loopAccessCode: 'a card with an access code of its own? The loop stops: no second READ with the default code',
    accessCodeCard:
        'NO READ: this card gave the status word 6A86 or 6AF1 to a command of this page (a card with an access ' +
        'code of its own). The page sends it no second READ while the page is open.',
    busy: 'Another exchange of this page is going. Wait for its result, or stop the loop.',
    resolved: 'resolved (no value)',
    running: 'running',
};
