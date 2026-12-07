/**
 * Feature test: Age range (issue 745). The texts and the fixed values of the page.
 *
 * The texts of a test page are English only: plain strings, not in the locale files.
 * Nothing here runs at import: only constants and functions without a side effect.
 */

/* Test ids ==================================================================== */
export const IDS = {
    note: 'age-range-note',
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
        'A request starts only when you tap a request row: one request for each tap. The system can then ' +
        'show its own sheet. What you choose in that sheet is kept by your store account, not by the app.',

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

    sectionAges: 'Ages in the request (iOS only)',
    agesFooter:
        'iOS makes its ranges from these ages. Android ignores them: its ranges are 0-12, 13-15, 16-17 and ' +
        '18+, or those set in the Play Console.',
    selected: 'Selected',

    sectionRequest: 'Request',
    requestLayer: 'Ask through the JS layer',
    requestNative: 'Ask the native module directly',
    requestFooter:
        'One tap = one request. The JS layer always answers with a result. The direct call shows what the ' +
        'native module itself gives: its raw result, or its raw error.',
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
