// The node details fixture of feature 31 (issue 719): test-only definitions metadata that marks InvoiceID as
// changed, so that the review shows the node details warning. scripts/e2e/run-throwaway.sh copies it over
// src/common/libs/ledger/utils/nodeDefinitionChanges.ts of the throwaway clone when E2E_NODE_DETAILS_FIXTURE
// is "yes"; it is never in the source checkout.
//
// Two rules are here, for the runner script and for the steps:
// - "is the fixture in this build?" is read from the files of the checkout that the build was made from, not
//   from the environment value: a clone that was made without the fixture and run with the value has no
//   warning to show;
// - with the fixture, each request that has an InvoiceID gets the warning (also a request with a service
//   fee): a run with the fixture can have the features 01, 02 and 31 only.
const fs = require('fs');
const path = require('path');

const { featureNumber, selectedFeatures } = require('./featureOrder');

const FIXTURE = 'e2e/fixtures/nodeDetails/nodeDefinitionChanges.ts';
const INSTALLED_AS = 'src/common/libs/ledger/utils/nodeDefinitionChanges.ts';
// the features of a run with the fixture: the wallet (01), the account and the test network (02), the scenario (31)
const FIXTURE_FEATURES = ['01', '02', '31'];

/**
 * The checkout at `root` has the fixture in the place of the app's own file (the build of that checkout has
 * it too: the runner copies the fixture before it builds).
 */
const fixtureInstalled = (root) => {
    try {
        const fixture = fs.readFileSync(path.join(root, FIXTURE), 'utf8');
        const installed = fs.readFileSync(path.join(root, INSTALLED_AS), 'utf8');
        return fixture.length > 0 && fixture === installed;
    } catch (error) {
        return false;
    }
};

/**
 * @param argv the cucumber paths of the run
 * @param fixture the run has the fixture: the value asks for it, or the clone has it
 * @returns undefined, or why this selection of features can not run with the fixture
 */
const nodeDetailsFixtureError = (argv, fixture) => {
    if (!fixture) return undefined;
    const files = selectedFeatures(argv);
    const other = files ? files.filter((file) => !FIXTURE_FEATURES.includes(featureNumber(file))) : undefined;
    if (files && !other.length) return undefined;
    return [
        'e2e: the node details fixture (E2E_NODE_DETAILS_FIXTURE=yes) is only for a run of the features 01, 02 and 31,',
        'so nothing was run. With the fixture each request that has an InvoiceID gets the node details warning',
        '(also a request with a service fee), so each other feature can fail with no fault of the app.',
        files
            ? `Not for this run: ${other.map((file) => String(file).replace(/^.*\//, '')).join(', ')}.`
            : 'This run has no plain list of feature files (a folder, or nothing: the whole suite).',
        'Run 01 + 02 + 31 alone, in a clone of their own, or leave the value out.',
    ].join('\n');
};

module.exports = { FIXTURE, INSTALLED_AS, FIXTURE_FEATURES, fixtureInstalled, nodeDetailsFixtureError };
