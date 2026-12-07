/**
 * Feature test: the NfcTransport page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';

import { FEATURE_TEST_PAGES } from '../../pages';
import NfcTransportTestView from '..';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header' }));

const PAGE = FEATURE_TEST_PAGES.NfcTransport;

describe('the NfcTransport test page', () => {
    let tree: ReactTestRenderer;

    beforeEach(() => {
        act(() => {
            tree = renderer.create(<NfcTransportTestView />);
        });
    });
    afterEach(() => {
        act(() => tree.unmount());
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(NfcTransportTestView.screenName).toBe(AppScreens.Settings.FeatureTests.NfcTransport);
        expect(NfcTransportTestView.screenName).toBe(PAGE.screen);
        expect(NfcTransportTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id and the name of the module in the header', () => {
        expect(tree.root.findAll((node) => node.props.testID === PAGE.viewTestID).length).toBeGreaterThan(0);
        const header = tree.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
    });

    it('says that it is not built yet', () => {
        const note = tree.root.findAll((node) => node.props.testID === `${PAGE.viewTestID}-not-built`)[0];
        expect(note.props.children).toBe('Not built yet');
    });
});
