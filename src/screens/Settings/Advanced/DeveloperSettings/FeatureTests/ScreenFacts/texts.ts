/**
 * Feature test: Screen facts (issue 716). The texts and the limits of the page.
 *
 * English only, as all texts of the test pages: they are not in the locale files.
 */

/** the most lines of the change log; the oldest lines go first */
export const MAX_LOG_LINES = 300;
/** the most paths of the diff that one line of the log shows */
export const MAX_PATHS_PER_LINE = 12;
/** the text of a call that resolved without a value (the result box shows `undefined` as "no result") */
export const RESOLVED_WITHOUT_VALUE = 'resolved without a value (undefined)';

export const TEXTS = {
    howToTitle: 'How to check (issue #716)',
    howTo: [
        'Rows of the issue: "a real iPad", "Split View with another app", "an external display", and the iPad ' +
            'layout points that need a device (Full Screen Apps, a start in landscape). Android: split screen and ' +
            'fold / unfold.',
        '1. Keep this page open. The log gets its first line at once (all groups).',
        '2. Change the window, one thing at a time: turn the device; open Split View or Slide Over with another ' +
            'app; with Stage Manager, drag the edge of the window; move the window to an external display and back.',
        '3. A pass: each change gives one or more log lines with "window" in "changed"; the window size in the ' +
            'rows below is the size of the window that you see; after the change, the other screens of the app ' +
            '(go back to Home) still have a correct layout.',
        '4. A start in landscape: close the app, turn the iPad, start the app, open this page and copy the snapshot.',
        '5. Copy into the issue: tap "Copy log" and "Copy latest snapshot", and add the device, the OS version and ' +
            'the case (for example "Split View, one third").',
    ],
    note:
        'While this page is open it listens to the screen facts module (iOS: a hidden view in the window and the ' +
        'orientation notifications of the device). It stops when you leave the page. It only reads: it never ' +
        'changes a layout rule of the app.',

    factsTitle: 'Screen facts now',
    factsFooter: 'From the newest snapshot: a change event or a tap on "Read snapshot".',
    module: 'Screen facts module',
    inThisBuild: 'In this build',
    notInThisBuild: 'Not in this build',
    listening: 'Listening to changes',
    from: 'From',
    fromCall: 'getSnapshot()',
    fromEvent: 'change event',
    noSnapshot: 'No snapshot yet',
    yes: 'Yes',
    no: 'No',

    factPlatform: 'Platform (unit)',
    factDevice: 'Device',
    factWindow: 'Window size',
    factWindowOnScreen: 'Window on the screen',
    factSafeArea: 'Safe area (top, left, bottom, right)',
    factScreen: 'Screen size, scale',
    factMainScreen: 'Main screen of the device',
    factIdiom: 'Interface idiom',
    factSizeClasses: 'Size classes (horizontal, vertical)',
    factScene: 'Scene state, orientation',
    factScenes: 'Scenes of the app, windows of the scene',
    factResizing: 'Window resize by the user now',
    factMultiWindow: 'Multi-window mode',
    factDisplays: 'Displays, display of the app',
    factOrientation: 'Orientation (configuration)',
    factHinge: 'Hinge angle',

    snapshotRead: 'Read snapshot',
    snapshotBox: 'getSnapshot()',
    copySnapshot: 'Copy latest snapshot',
    statsRead: 'Read stats',
    statsBox: 'getStats()',
    rulesRead: 'Read layout rules (read only)',
    rulesBox: 'getLayoutRules()',

    logTitle: 'Change log',
    logLines: 'Lines',
    logEmpty: 'No change event yet',
    logNoModule: 'No listener: the screen facts module is not in this build.',
    copyLog: 'Copy log',
    clearLog: 'Clear log',
    copiedLog: 'Copied: the log',
    copiedSnapshot: 'Copied: the latest snapshot',
    nothingToCopy: 'Nothing to copy yet',
    firstEvent: 'first event of the listener',
    diffNone: 'diff: none',

    callNone: 'Not called yet',
    callRunning: 'Running…',
    callResolved: 'Resolved',
    callRejected: 'Rejected',
};
