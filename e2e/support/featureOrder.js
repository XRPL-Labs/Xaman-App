// Which features a feature needs BEFORE it in the same run. The suite is one story: a feature starts in the
// state that earlier features left behind. A run with a selection of features (cucumber paths after "--")
// that leaves one out fails later in a way that looks like an app fault. Example: features 02 and 03 add a
// token to their account, feature 04 removes it again, feature 05 adds it again. Without 04 the app
// rightly says "This token already exists" and feature 05 waits for a review that never comes.
//
// This is the one place for these rules. Only what is known for sure is here:
// - 01 makes the wallet (passcode, set-up): every feature needs it;
// - 02 makes the first account, puts the app on Xahau Testnet and leaves a Home screen with an account:
//   features 03 to 19 and 21 to 23 start from there;
// - 01 also turns developer mode on: feature 24 (the developer panel) opens only with it. Feature 24 turns
//   developer mode off and on again: with the app on a test network, the app is on the main network of that
//   ledger after it. So 24 comes after the features that need the network of 02, and a feature after 24 that
//   needs a test network selects it again;
// - 25 to 30 and 32 to 35 are the numbers of the test pages of the developer panel (TEST_PAGE_FEATURES below;
//   31 was taken already when the pages 32 to 35 came). A page that gets an end-to-end feature uses its number
//   and its file name: the rule is here already, so that the pull request of a page does not change this file.
//   Each starts on Home with developer mode on (01) and ends on Home;
// - 31 (a field with changed node details) signs nothing and starts from the account and the test network
//   of 02. Its scenario runs only in a build that was made with E2E_NODE_DETAILS_FIXTURE=yes (a run of 01 + 02 +
//   31 alone: that fixture changes the review of each request with an InvoiceID); in each other run it is skipped;
// - 04 ends with an account that has no token: feature 05 adds one.
// - 07 signs its template with the passcode: after 01 and 02 alone the account of the app has a password,
//   the vault shows "Enter password" and the step "I type my passcode" waits for keys that do not come.
//   After 03, 04, 05 and 06 in their order it passes (Android and iOS). A smaller set is not proven.
// A new feature that builds on another one gets its line here.
const NEEDS = {
    '02': ['01'],
    '03': ['01', '02'],
    '04': ['01', '02'],
    '05': ['01', '02', '04'],
    '06': ['01', '02'],
    '07': ['01', '02', '03', '04', '05', '06'],
    '08': ['01', '02'],
    '09': ['01', '02'],
    '10': ['01', '02'],
    '11': ['01', '02'],
    '12': ['01', '02'],
    '13': ['01', '02'],
    '14': ['01', '02'],
    '15': ['01', '02'],
    '16': ['01', '02'],
    '17': ['01', '02'],
    '18': ['01', '02'],
    '19': ['01', '02'],
    '20': ['01'],
    '21': ['01', '02'],
    '22': ['01', '02'],
    '23': ['01', '02'],
    '24': ['01'],
    '25': ['01'],
    '26': ['01'],
    '27': ['01'],
    '28': ['01'],
    '29': ['01'],
    '30': ['01'],
    '31': ['01', '02'],
    '32': ['01'],
    '33': ['01'],
    '34': ['01'],
    '35': ['01'],
};

// The feature file of each test page of the developer panel (issue 745). A file is there only when the page
// has an end-to-end feature.
const TEST_PAGE_FEATURES = {
    '25': '25_feature_test_bluetooth.feature',
    '26': '26_feature_test_nfc_transport.feature',
    '27': '27_feature_test_age_range.feature',
    '28': '28_feature_test_passkeys.feature',
    '29': '29_feature_test_vault_store.feature',
    '30': '30_feature_test_post_quantum.feature',
    '32': '32_feature_test_biometrics.feature',
    '33': '33_feature_test_front_record.feature',
    '34': '34_feature_test_crypto_primitives.feature',
    '35': '35_feature_test_screen_facts.feature',
};

const featureNumber = (file) => {
    const match = /(?:^|\/)(\d{2})_[^/]*\.feature(?::\d+)*$/.exec(String(file));
    return match ? match[1] : undefined;
};

/**
 * The feature files that the command line selects, in their order. `undefined` when the selection is not a
 * plain list of feature files (a folder, or nothing: the whole suite in its own order).
 * @param argv the arguments of cucumber-js
 */
const selectedFeatures = (argv) => {
    const files = [];
    let folder = false;
    (argv || []).forEach((arg) => {
        const value = String(arg);
        if (featureNumber(value)) files.push(value);
        else if (/(^|\/)e2e\/?$/.test(value)) folder = true;
    });
    return folder || !files.length ? undefined : files;
};

/**
 * @returns the problems of this selection, one text for each feature that misses a feature before it
 */
const featureOrderProblems = (argv, env = process.env) => {
    // a run on the app as an earlier run left it: the features before are in that earlier run
    if (String(env.DETOX_REUSE || '').toLowerCase() === 'yes') return [];
    if (String(env.E2E_FEATURE_ORDER_CHECK || '').toLowerCase() === 'no') return [];
    const files = selectedFeatures(argv);
    if (!files) return [];
    const before = new Set();
    const problems = [];
    files.forEach((file) => {
        const number = featureNumber(file);
        const missing = (NEEDS[number] || []).filter((needed) => !before.has(needed));
        if (missing.length) {
            problems.push(
                `${file.replace(/^.*\//, '')} needs feature ${missing.join(' and ')} before it in the same run`,
            );
        }
        before.add(number);
    });
    return problems;
};

const featureOrderError = (argv, env = process.env) => {
    const problems = featureOrderProblems(argv, env);
    if (!problems.length) return undefined;
    return [
        'e2e: this selection of features cannot pass, so nothing was run:',
        ...problems.map((problem) => `  - ${problem}`),
        'The suite is one story (e2e/support/featureOrder.js has the rules). Add the missing features, in',
        'their order, or set E2E_FEATURE_ORDER_CHECK=no when the app is already in the state they leave.',
    ].join('\n');
};

module.exports = {
    NEEDS,
    TEST_PAGE_FEATURES,
    featureNumber,
    selectedFeatures,
    featureOrderProblems,
    featureOrderError,
};
