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

    sectionThreads: 'Other native calls during an exchange (issue 630)',
    otherModule: 'Time a call of another native module',
    otherModuleBox: 'another native module (DeviceUtilsModule.getElapsedRealtime)',
    otherModuleMissing: 'DeviceUtilsModule.getElapsedRealtime is not in this build',
    probeOption: 'Timed calls 1 s into each exchange that is still going',
    probeOff: 'Timed calls off',
    probeOn: 'Timed calls on',
    probeBox: 'timed calls during exchanges (newest first)',
    threadsNote:
        'A cheap call of another native module, with its time in ms. On Android all native modules share one ' +
        'thread: when this call waits for an exchange with a card that does not answer, the whole app waits. ' +
        'exchangeRunningAtCall / exchangeRunningForMsAtCall: an exchange of this page was going when the call ' +
        'started, and for how long. "Timed calls on": 1 second after the start of each exchange (READ, loop) ' +
        'that is still going, the page times this call and getStatus() by itself, and adds a line to the box. ' +
        'The blocking READ holds the JavaScript thread: no call of this page can run during it.',

    howToTitle: 'How to check (issues 616, 630, 605)',
    howTo: [
        'Rules: wallet card = READ only (the page sends no other command). Write only to an empty NDEF test tag. ' +
            'After each row: copy the named boxes into the issue, with the phone model and its Android or iOS version.',
        '616 "a response longer than 256 bytes" (a card with a long answer: older firmware or more wallets) → ' +
            'Plain → "READ of the wallet list (long answer)" → pass: status word 9000 and answerBytes above 256 ' +
            '→ copy the "READ of the wallet list (long answer)" box.',
        '616 "Android 13 or later: card taken away during an exchange" → 10000 ms → "startSession()" → ' +
            '"READ loop, 20 seconds" → ' +
            'take the card away → pass: the failure is TAG_LOST or TIMEOUT, the app does not end; then ' +
            '"getStatus()" (tagConnected: false), "isSupported() + isEnabled()", "ndefRead()", "waitForTag()" and ' +
            'hold the card again: tag found, "READ (transceive)" = 9000 → copy the loop, status, wait and READ boxes.',
        '616 "NDEF: read an NDEF tag" → NDEF on → "startSession()" → hold an NDEF tag → "ndefRead()" → ' +
            '"getStatus()" → pass: records shown, tagAvailable: true; then hold a Tangem card → "READ ' +
            '(transceive)" = 9000 → copy the ndefRead, status and READ boxes.',
        '616 / 605 "write only to an empty test tag" → hold an EMPTY test tag → "ndefWrite(): test record to a ' +
            'tag without a record" → Write → pass: readBack has the test record → copy the ndefWrite box.',
        '630 rows 1 to 4 (Android 13 or later, first with 10000 ms, then with 60000 ms) → "Timed calls on" → ' +
            '"startSession()" → "READ loop, 20 seconds" with the card at the edge of the field (or a card that does ' +
            'not answer) → during an exchange that waits: "getStatus()", "Time a call of another native module", ' +
            'then "endSession()" (new session + loop) and "restartPolling()" → pass: getStatus and the other module ' +
            'below 250 ms, endSession and restartPolling below 1000 ms → copy the timed calls, status, end, ' +
            'restart and loop boxes.',
        '630 row 5 "Home" → session + loop as above → press Home during an exchange that waits → pass: the ' +
            'launcher shows at once, no "not responding"; back in the app: sessionEnded with reason background in ' +
            'the events → copy the events box.',
        '630 row 6 "app switcher" → the same with the app switcher, and back → pass and copy: as row 5.',
        '630 row 7 "transceiveSync without answer" → "READ (blocking call, transceiveSync)" with a card that does ' +
            'not answer → pass: the answer comes after 3500 ms at most, the error is TIMEOUT → copy the blocking ' +
            'READ box.',
        '630 row 8 → after each of rows 5 to 7: "startSession()" + "READ (transceive)" → pass: 9000 → copy the ' +
            'READ box.',
        '605 (iOS) "a card of the new identifiers" (FIDO key, PIV, OpenPGP, Keycard, Satochip, TAPSIGNER) → ' +
            '"READ (transceive)" → pass: the tag box has selectedAid = the identifier of that card, and the READ ' +
            'box says that no command was sent (not a Tangem card) → copy the tag and READ boxes.',
        '605 (iOS) "a Type A card without a listed application" → "READ (transceive)" → pass: tag type mifare, ' +
            'and the READ box has an answer with a status word (no transport error) → copy the tag and READ boxes.',
        '605 (iOS) "end event, then the answer of endSession" → "READ (transceive)" with a Tangem card → pass: ' +
            'in the events (newest first) the line "endSession (for this action)" is ABOVE the sessionEnded event ' +
            '→ copy the events box.',
        'Not on this page: 605 "the same card during a Tangem scan" (use the card scan of the app).',
    ],
};
