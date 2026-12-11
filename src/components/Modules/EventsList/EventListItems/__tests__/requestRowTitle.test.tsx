import React from 'react';
import renderer, { act } from 'react-test-renderer';

import Localize from '@locale';

import RequestItem from '../Request';

jest.mock('@common/libs/payload', () => ({ PayloadOrigin: { EVENT_LIST: 'EVENT_LIST' }, XAppOrigin: {} }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
jest.mock('@common/utils/date', () => ({ FormatTime: () => '12:00' }));
jest.mock('@common/constants', () => ({ AppScreens: { Modal: {} } }));
jest.mock('@components/General', () => ({ TouchableDebounce: 'TouchableDebounce', Avatar: 'Avatar' }));
jest.mock('../styles', () => ({}));
jest.mock('@theme', () => ({ AppStyles: {}, AppSizes: { heightPercentageToDP: (x: number) => x } }));

const request = (type: string, payload: object = {}): any => ({
    payload: { tx_type: type, ...payload },
    getPayloadUUID: () => `uuid-${type}`,
    getApplicationName: () => 'An application with a long name that does not fit on one line',
    getApplicationIcon: () => 'https://example.com/icon.png',
    getTransactionType: () => type,
    getRequestTime: () => new Date(0),
    getOrigin: () => 'EVENT_LIST',
});

const rowOf = (item: any) => {
    const tree = renderer.create(<RequestItem account={{ address: 'rAccount' } as any} item={item} />);
    act(() => {
        (tree.root.instance as any).setDetails();
    });
    const texts = tree.root.findAll((node) => (node.type as any) === 'Text');
    const strings = texts.map((node) => node.props.children).filter((children) => typeof children === 'string');

    return { tree, texts, strings };
};

describe('the row of a sign request', () => {
    it('shows the type in words, not the raw type name', () => {
        const row = rowOf(request('URITokenCreateSellOffer'));

        expect(row.strings).toContain('URI Token Create Sell Offer');
        expect(row.strings).not.toContain('URITokenCreateSellOffer');
        // a title that does not depend on who looks at it: not a label such as "offered to you"
        expect(row.strings).not.toContain(Localize.t('events.uriTokenOfferedToYou'));

        row.tree.unmount();
    });

    it.each([
        ['Payment', 'Payment'],
        ['TrustSet', 'Trust Set'],
        ['NFTokenCreateOffer', 'NFToken Create Offer'],
        ['MPTokenAuthorize', 'MPToken Authorize'],
        ['SignIn', 'Sign In'],
        ['PaymentChannelAuthorize', 'Payment Channel Authorize'],
    ])('%s → %s', (type, title) => {
        const row = rowOf(request(type));

        expect(row.strings).toContain(title);

        row.tree.unmount();
    });

    it('shows the text of the locale files for a type that the app has no class for', () => {
        const row = rowOf(request('XChainCreateBridge'));

        expect(row.strings).toContain(Localize.t('events.txTypeTitles.XChainCreateBridge'));

        row.tree.unmount();
    });

    it('a request that opens an xApp keeps its own label', () => {
        const row = rowOf(request('SignIn', { request_json: { xappIdentifier: 'some.xapp' } }));

        expect(row.strings).toContain(Localize.t('global.xapp'));
        expect(row.strings).not.toContain('Sign In');

        row.tree.unmount();
    });

    it('has both lines on one line with an ellipsis', () => {
        const row = rowOf(request('Payment'));
        // the two lines of the row are the Text nodes that are not inside another Text
        const lines = row.texts.filter((node) => node.props.numberOfLines !== undefined);

        expect(lines).toHaveLength(2);
        lines.forEach((line) => {
            expect(line.props.numberOfLines).toBe(1);
            expect(line.props.ellipsizeMode).toBe('tail');
        });

        row.tree.unmount();
    });
});
