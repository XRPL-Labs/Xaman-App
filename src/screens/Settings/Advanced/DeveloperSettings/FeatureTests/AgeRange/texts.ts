/**
 * Feature test: Age range (issue 745). The texts and the fixed values of the page.
 *
 * The texts of a test page are English only: plain strings, not in the locale files.
 * Nothing here runs at import: only constants and functions without a side effect.
 */

/* Test ids ==================================================================== */
export const IDS = {
    note: 'age-range-note',
    effects: 'age-range-effects',
    platform: 'age-range-platform',
    verdict: 'age-range-availability-verdict',
    moduleBox: 'age-range-module',
    nativeAvailableBox: 'age-range-native-available',
    layerAvailableBox: 'age-range-layer-available',
    availabilityButton: 'age-range-availability-button',
    agesRow: (presetId: string) => `age-range-ages-${presetId}`,
    requestLayerButton: 'age-range-request-layer-button',
    requestNativeButton: 'age-range-request-native-button',
    openCount: 'age-range-open-count',
    clearButton: 'age-range-clear-button',
    noRequestYet: 'age-range-no-request-yet',
    // the result box of request n (n = 1 for the first tap after the page opens)
    requestBox: (id: number) => `age-range-request-${id}`,
    requestFacts: (id: number) => `age-range-request-${id}-facts`,
};

/* Ages of a request ==================================================================== */
export interface AgePreset {
    id: string;
    label: string;
    /** undefined: the request has no options, so the JS layer uses its default (18) */
    ageGates?: readonly number[];
}

// iOS takes the ages from the request. Android does not: its ranges come from Google Play.
// The last entry is not valid on purpose (not "lowest first"): it shows the INVALID_OPTIONS answer.
export const AGE_PRESETS: readonly AgePreset[] = [
    { id: 'default', label: 'Default (18)' },
    { id: '13-16-18', label: '13, 16, 18', ageGates: [13, 16, 18] },
    { id: 'not-valid', label: 'Not valid: 18, 17', ageGates: [18, 17] },
];

/** the most answers that stay on the page; a request without an answer always stays */
export const MAX_ANSWERS = 20;

/** the age of the "18 or older" line under an answer of the JS layer */
export const ADULT_AGE = 18;

/* Texts ==================================================================== */
export const TEXTS = {
    note:
        'This page only shows the answer of the system age range service (iOS: Declared Age Range, ' +
        'Android: Google Play Age Signals). It stores nothing, sends nothing to a server, and changes no ' +
        'setting and no behaviour of the app. The answer is an age range, never a date of birth, and it ' +
        'goes away when you leave this page.\n\n' +
        'A request starts only after you tap a request row and then "Continue" in the question of the app: ' +
        'one request for each tap. A request can have effects outside the app. Read them here before you ask:',

    sectionPhone: 'This phone',
    platform: 'Platform and OS version',

    sectionAvailability: 'Availability',
    availabilityFooter: 'The availability check shows no sheet, asks nothing and uses no network.',
    moduleBox: 'NativeModules.AgeRangeModule',
    nativeAvailableBox: 'AgeRangeModule.isAvailable() (native module, raw)',
    layerAvailableBox: 'AgeRange.isAvailable() (JS layer)',
    checkAgain: 'Check again',

    verdictChecking: 'Checking…',
    verdictNoModule:
        'Module not in this build: this app binary has no AgeRangeModule. A request through the JS layer ' +
        'gives notAvailable / NOT_SUPPORTED.',
    verdictFailed: 'The availability call failed: see the raw error.',
    verdictAvailable: 'Available: this phone can be asked. This does not say that a request will give a range.',
    verdictOldIos: 'Not available on this OS version: the age range service needs iOS 26.0 or later.',
    verdictAndroid:
        'Not available on this phone: Google Play services is missing, disabled or needs an update. ' +
        'A request can give a more exact reason.',
    verdictNotAvailable: 'Not available: the module answered false.',
    verdictNotBoolean: 'The module gave a value that is not true or false: see the raw value.',

    sectionAges: 'Ages in the request',
    agesFooter:
        'iOS makes its ranges from these ages. Android checks the ages but does not send them to Google ' +
        'Play: its ranges are 0-12, 13-15, 16-17 and 18+, or those set in the Play Console. Ages that are ' +
        'not valid give INVALID_OPTIONS and no request, on iOS and on Android.',
    selected: 'Selected',

    sectionRequest: 'Request',
    requestLayer: 'Ask through the JS layer',
    requestNative: 'Ask the native module directly',
    requestFooter:
        'Each row asks first (Cancel / Continue). One tap = one request. The JS layer always answers with ' +
        'a result. The direct call shows what the native module itself gives: its raw result, or its raw error.',
    openCount: (count: number) => `Requests without an answer yet: ${count}`,
    clear: 'Clear the answers',

    sectionAnswers: 'Answers (newest first)',
    noRequestYet: 'No request yet. Tap a request row.',
    routeLayer: 'JS layer',
    routeNative: 'native module',
    requestTitle: (id: number, route: string, call: string) => `Request ${id} (${route}): ${call}`,
    waiting: 'no answer yet (the sheet of the system can be open)',
    answerAfter: (ms: number) => `answer after ${ms} ms`,
    adult: (value: boolean | undefined) => `isAtLeast(result, ${ADULT_AGE}): ${String(value)}`,

    // shown in a result box in place of a call that the page did not make
    notCalled: 'Not called: this build has no AgeRangeModule with this method.',
    // a call that gave the value undefined: the box shows this in place of "No result yet"
    noValue: 'undefined (the call gave no value)',
};

/* The question before a request ==================================================================== */
// What a request can show and what stays after it, for the platform in use (docs/age-range.md, "What the
// stores give" and "What the user sees"). The same text is in the question of each request row and in the
// note of the page.
export const QUESTION = {
    cancel: 'Cancel',
    continue: 'Continue',

    titleIos: 'Ask iOS for the age range?',
    titleAndroid: 'Ask Google Play for the age range?',

    ios:
        'WHAT iOS CAN SHOW\n' +
        '• The first time for this Apple Account: an explanation of iOS. "Continue" in that explanation ' +
        'turns "Age Range for Apps" on for the Apple Account, on all its devices.\n' +
        '• A question to share the age range with this app. For a child, the parent or guardian decides.\n' +
        '• Nothing, when the account has "always share" or "never share", or when the law of the region ' +
        'sets the answer.\n\n' +
        'WHAT STAYS\n' +
        'The Apple Account keeps the choice and gives it to this app again without a new question. You ' +
        'change it in the settings of the Apple Account, not in this app.\n\n' +
        'WHO KEEPS THE ANSWER\n' +
        'Apple. This app only shows the answer on this page and does not keep it.',

    iosOld:
        'WHAT iOS CAN SHOW\n' +
        'Nothing. This iOS version has no age range service (it needs iOS 26.0 or later).\n\n' +
        'WHAT STAYS\n' +
        'Nothing. The request only gives the answer "not available".\n\n' +
        'WHO KEEPS THE ANSWER\n' +
        'Nobody. This app only shows the answer on this page and does not keep it.',

    android:
        'WHAT GOOGLE PLAY CAN SHOW\n' +
        '• A question to share the age range with this app, only for an account without supervision and ' +
        'with the setting "ask". For a supervised account the parent decides in Family Link.\n' +
        '• Nothing in all other cases, also when the law of the region sets the answer.\n\n' +
        'WHAT STAYS\n' +
        'The Google account keeps the choice and Google Play gives it again without a new question. ' +
        'After some refusals Google Play stops the question and answers "not shared". You change it in ' +
        'the settings of the Google account, not in this app.\n\n' +
        'WHO KEEPS THE ANSWER\n' +
        'Google. This app only shows the answer on this page and does not keep it.',
};

/** The title and the text of the question, for the platform in use. */
export const requestQuestion = (os: string, osMajor: number): { title: string; message: string } => {
    if (os === 'android') return { title: QUESTION.titleAndroid, message: QUESTION.android };
    return { title: QUESTION.titleIos, message: osMajor < 26 ? QUESTION.iosOld : QUESTION.ios };
};

/* Helpers ==================================================================== */
export interface AvailabilityFacts {
    /** the native module is in this app binary */
    moduleInBuild: boolean;
    /** the raw value of the native isAvailable(); not set when the call failed or was not made */
    nativeValue?: unknown;
    /** the native isAvailable() failed */
    nativeFailed: boolean;
    os: string;
    /** the first number of the OS version (iOS), or the API level (Android) */
    osMajor: number;
}

/** One line in plain English for what the availability check found. */
export const availabilityVerdict = (facts: AvailabilityFacts): string => {
    if (!facts.moduleInBuild) return TEXTS.verdictNoModule;
    if (facts.nativeFailed) return TEXTS.verdictFailed;
    if (facts.nativeValue === true) return TEXTS.verdictAvailable;
    if (facts.nativeValue !== false) return TEXTS.verdictNotBoolean;
    if (facts.os === 'ios' && facts.osMajor < 26) return TEXTS.verdictOldIos;
    if (facts.os === 'android') return TEXTS.verdictAndroid;
    return TEXTS.verdictNotAvailable;
};
