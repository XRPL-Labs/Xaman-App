/**
 * Developer settings > Feature tests: the list of the test pages (issue 745).
 *
 * This file is shared: the row on the panel, the title in the header and the test ids of a page come
 * from here. A page does not edit this file (see README.md in this folder).
 *
 * The titles are English only, as all texts of the test pages: they are not in the locale files.
 */
import { AppScreens } from '@common/constants';

type FeatureTestScreenName = (typeof AppScreens.Settings.FeatureTests)[keyof typeof AppScreens.Settings.FeatureTests];

export interface FeatureTestPage {
    /** the name of the page in its test ids */
    id: string;
    /** the name of the module: the row on the panel and the header of the page */
    title: string;
    screen: FeatureTestScreenName;
    /** test id of the row on the panel */
    rowTestID: string;
    /** test id of the root view of the page */
    viewTestID: string;
}

const page = (id: string, title: string, screen: FeatureTestScreenName): FeatureTestPage => ({
    id,
    title,
    screen,
    rowTestID: `feature-test-${id}-button`,
    viewTestID: `feature-test-${id}-view`,
});

export const FEATURE_TEST_PAGES = {
    Bluetooth: page('bluetooth', 'Bluetooth LE', AppScreens.Settings.FeatureTests.Bluetooth),
    NfcTransport: page('nfc-transport', 'NFC transport', AppScreens.Settings.FeatureTests.NfcTransport),
    AgeRange: page('age-range', 'Age range', AppScreens.Settings.FeatureTests.AgeRange),
    Passkeys: page('passkeys', 'Passkeys', AppScreens.Settings.FeatureTests.Passkeys),
    VaultStore: page('vault-store', 'Vault store', AppScreens.Settings.FeatureTests.VaultStore),
    PostQuantum: page('post-quantum', 'Post-quantum engine', AppScreens.Settings.FeatureTests.PostQuantum),
    // pages for the open real-phone checks of the issue list: no new native module, a module that the app
    // uses already, read only
    Biometrics: page('biometrics', 'Biometrics', AppScreens.Settings.FeatureTests.Biometrics),
    FrontRecord: page('front-record', 'Front record', AppScreens.Settings.FeatureTests.FrontRecord),
    CryptoPrimitives: page('crypto-primitives', 'Crypto primitives', AppScreens.Settings.FeatureTests.CryptoPrimitives),
    ScreenFacts: page('screen-facts', 'Screen facts', AppScreens.Settings.FeatureTests.ScreenFacts),
};

/** the pages in the order of the rows on the panel */
export const FEATURE_TEST_PAGE_LIST: FeatureTestPage[] = Object.values(FEATURE_TEST_PAGES);
