/**
 * The input screens of "Send" and "Sell" for one NFT (issue 829): which screens an action has, what they
 * say per kind of network, and the transaction that goes to the review screen.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { Navigator } from '@common/helpers/navigator';
import { Toast } from '@common/helpers/interface';
import { Payload } from '@common/libs/payload';
import { NFTAction } from '@common/utils/nft';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';

import NFTActionView from '../NFTActionView';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: {
        create: (styles: any) => styles,
        getImage: (name: string) => `image:${name}`,
        isDarkMode: () => false,
        value: (name: string) => name,
        select: (spec: any) => spec.light,
    },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppColors: { grey: '#888' },
    AppSizes: { paddingSml: 20, screen: { width: 400, height: 800 } },
    AppFonts: new Proxy({}, { get: () => ({ size: 14, family: 'f', familyBold: 'fb', familyMono: 'fm' }) }),
}));
jest.mock('react-native-navigation', () => ({
    OptionsModalPresentationStyle: { fullScreen: 'fullScreen' },
}));
jest.mock('@common/constants', () => ({
    AppScreens: { Transaction: { NFTAction: 'NFTAction' }, Modal: { ReviewTransaction: 'ReviewTransaction' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { pop: jest.fn(), showModal: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('@common/libs/payload', () => ({ Payload: { build: jest.fn((json) => ({ payloadOf: json })) } }));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { getNativeAsset: jest.fn(), getNetworkReserve: jest.fn(), on: jest.fn(), off: jest.fn() },
}));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: { getAccountNFTSellOffers: jest.fn(() => Promise.resolve(undefined)) },
}));
jest.mock('@components/General', () => ({
    Avatar: 'Avatar',
    Header: 'Header',
    InfoMessage: 'InfoMessage',
    AmountInput: 'AmountInput',
    Button: 'Button',
    Footer: 'Footer',
    KeyboardAwareScrollView: 'KeyboardAwareScrollView',
    RadioButton: 'RadioButton',
}));
jest.mock('@components/General/AmountInput', () => ({ AmountValueType: { Native: 'Native', IOU: 'IOU' } }));
jest.mock('@components/Modules', () => ({ CurrencyPicker: 'CurrencyPicker', NetworkLabel: 'NetworkLabel' }));
jest.mock('@locale', () => ({
    __esModule: true,
    default: {
        t: (key: string, values?: any) => (values ? `${key} ${JSON.stringify(values)}` : key),
        formatNumber: (value: any) => String(value),
    },
}));
jest.mock('@screens/Send/Steps/Details/styles', () => ({ __esModule: true, default: {} }));
// the recipient step of Send, as a view that shows what it got: its props and the context of Send
jest.mock('@screens/Send/Steps/Recipient/RecipientStep', () => {
    const MockReact = jest.requireActual('react');
    const { StepsContext: MockContext } = jest.requireActual('@screens/Send/Context');
    return {
        __esModule: true,
        // as the step does: what it gets as `header` is on screen
        default: (props: any) =>
            MockReact.createElement(
                'RecipientStep',
                { nft: props.nft, context: MockReact.useContext(MockContext) },
                props.header,
            ),
    };
});

/* Helpers ==================================================================== */
const ACCOUNT = 'ra95XPFduGuMfru7YjcpnHLdtvrbqfLbTn';
const RECIPIENT = 'rNYwAV2gxJ8ReVqLaLPHDJRZzdwpbahLqM';
const ISSUER = 'rnacgScqhJ1khxyahT1KdDeAU7ZKVoD11G';
const TRANSFERABLE = '000800002CF05DFC6363FAF90911CA4452F11D48F33391CEC4FF466F000628D4';
const TRANSFERABLE_ONLY_XRP = '000A00002CF05DFC6363FAF90911CA4452F11D48F33391CEDBE51770000628D5';
const URITOKEN = '39C3338F44DC3540171C48ADC38348F2324D1523F33E8948D682F3ECD51A54DF';

const line = (code: string, change: any = {}) => ({
    currency: { currencyCode: code, issuer: ISSUER },
    balance: '0',
    obligation: false,
    isMPToken: () => false,
    isExternalAsset: () => false,
    isIssuerSide: () => false,
    ...change,
});
const USD = line('USD');
const LINES = [
    USD,
    line('MPT', { isMPToken: () => true }),
    line('OWN', { obligation: true }),
    line('ISS', { isIssuerSide: () => true }),
    line('EXT', { isExternalAsset: () => true }),
];

describe('the NFT action screen', () => {
    let tree: ReactTestRenderer | undefined;

    const mount = (props: { action: NFTAction; kind: 'NFToken' | 'URIToken'; id?: string; offers?: any[] }) => {
        const xahau = props.kind === 'URIToken';
        (NetworkService.getNativeAsset as jest.Mock).mockReturnValue(xahau ? 'XAH' : 'XRP');
        (NetworkService.getNetworkReserve as jest.Mock).mockReturnValue({ BaseReserve: 1, OwnerReserve: 0.2 });
        const account = { address: ACCOUNT, lines: { sorted: () => LINES } };
        const nft = { token: props.id ?? (xahau ? URITOKEN : TRANSFERABLE), name: 'Proof NFT', image: '' };
        act(() => {
            tree = renderer.create(
                <NFTActionView
                    account={account as any}
                    nft={nft}
                    action={props.action}
                    kind={props.kind}
                    offers={props.offers}
                />,
            );
        });
        return { account, nft };
    };
    const find = (testID: string) =>
        tree!.root.findAll((node) => node.props.testID === testID && typeof node.type === 'string')[0];
    const has = (testID: string) => !!find(testID);
    const recipientStep = () => tree!.root.findAll((node) => (node.type as any) === 'RecipientStep')[0];
    const header = () => tree!.root.findAll((node) => (node.type as any) === 'Header')[0];
    const press = (testID: string, ...args: any[]) => act(() => find(testID).props.onPress(...args));
    const builtTransaction = () => (Payload.build as jest.Mock).mock.calls[0][0];
    const chooseRecipient = (destination: any) => {
        act(() => recipientStep().props.context.setDestination(destination));
        act(() => recipientStep().props.context.goNext());
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
        jest.useRealTimers();
    });

    describe('Send', () => {
        it('asks for the recipient at once, with the recipient step of Send and the rules of an NFT', () => {
            const { account } = mount({ action: NFTAction.Send, kind: 'NFToken' });

            expect(has('nft-price-view')).toBe(false);
            expect(header().props.centerComponent.text).toBe('nft.sendFree');
            expect(recipientStep().props.nft).toEqual({ kind: 'NFToken', action: 'Send' });
            const { context } = recipientStep().props;
            expect(context.source).toBe(account);
            // no amount moves with the NFT: the step gets the native asset and no amount
            expect(context.token).toBe('XRP');
            expect(context.amount).toBe('');
        });

        it('NFToken network: says that the recipient must accept and that the NFT stays until then', () => {
            mount({ action: NFTAction.Send, kind: 'NFToken' });

            expect(find('nft-recipient-notice').props.label).toBe('nft.sendExplainOffer');
            expect(has('nft-recipient-open-offer')).toBe(false);
        });

        it('NFToken network: an open offer stays next to the new one, and the screen says so', () => {
            mount({ action: NFTAction.Send, kind: 'NFToken', offers: [{ amount: '1000000', index: 'A' }] });

            expect(find('nft-recipient-open-offer').props.label).toBe('nft.sellKeepsOffers');
            expect(find('nft-recipient-open-offer').props.type).toBe('warning');
        });

        it('URIToken network: warns that the NFT moves at once and what the sender pays', () => {
            mount({ action: NFTAction.Send, kind: 'URIToken' });

            const notice = find('nft-recipient-notice');
            expect(notice.props.type).toBe('warning');
            expect(notice.props.label).toBe('nft.sendExplainDirect {"amount":"0.2","nativeAsset":"XAH"}');
            expect(header().props.centerComponent.text).toBe('nft.sendFree');
        });

        it('NFToken network: the review gets a sell offer for 0 to the recipient', () => {
            mount({ action: NFTAction.Send, kind: 'NFToken' });

            chooseRecipient({ address: RECIPIENT, tag: 77 });

            expect(builtTransaction()).toEqual({
                TransactionType: 'NFTokenCreateOffer',
                Account: ACCOUNT,
                NFTokenID: TRANSFERABLE,
                Amount: '0',
                Destination: RECIPIENT,
                Flags: 1,
            });
            expect(Navigator.showModal).toHaveBeenCalledWith(
                'ReviewTransaction',
                { payload: { payloadOf: builtTransaction() }, onResolve: expect.any(Function) },
                { modalPresentationStyle: 'fullScreen' },
            );
        });

        it('URIToken network: the review gets a Remit of the URIToken', () => {
            mount({ action: NFTAction.Send, kind: 'URIToken' });

            chooseRecipient({ address: RECIPIENT });

            expect(builtTransaction()).toEqual({
                TransactionType: 'Remit',
                Account: ACCOUNT,
                Destination: RECIPIENT,
                URITokenIDs: [URITOKEN],
            });
        });

        it('URIToken network: the destination tag from the tag dialog goes into the Remit', () => {
            mount({ action: NFTAction.Send, kind: 'URIToken' });

            // the tag dialog gives the tag as a text
            chooseRecipient({ address: RECIPIENT, tag: '4711' });

            expect(builtTransaction()).toMatchObject({ TransactionType: 'Remit', DestinationTag: 4711 });
        });

        it('signs nothing itself: the screen stays until the review is done, then it closes', () => {
            mount({ action: NFTAction.Send, kind: 'URIToken' });
            chooseRecipient({ address: RECIPIENT });

            expect(Navigator.pop).not.toHaveBeenCalled();
            (Navigator.showModal as jest.Mock).mock.calls[0][1].onResolve();
            expect(Navigator.pop).toHaveBeenCalledTimes(1);
        });

        it('Back on the first screen leaves the action', () => {
            mount({ action: NFTAction.Send, kind: 'NFToken' });

            act(() => recipientStep().props.context.goBack());
            act(() => {
                jest.runAllTimers();
            });

            expect(Navigator.pop).toHaveBeenCalledTimes(1);
            expect(Payload.build).not.toHaveBeenCalled();
        });
    });

    describe('Sell', () => {
        it('asks for the price first; "to anyone" is chosen', () => {
            mount({ action: NFTAction.Sell, kind: 'URIToken' });

            expect(has('nft-price-view')).toBe(true);
            expect(recipientStep()).toBeUndefined();
            expect(header().props.centerComponent.text).toBe('nft.sellOffer');
            expect(find('nft-sell-explain').props.label).toBe('nft.sellExplain');
            expect(find('nft-sell-to-anyone').props.checked).toBe(true);
            expect(find('nft-sell-to-recipient').props.checked).toBe(false);
            // the two labels say it all: no line of text under the options (it moved the screen)
            expect(find('nft-sell-to-anyone').props.label).toBe('nft.toAnyone');
            expect(find('nft-sell-to-recipient').props.label).toBe('nft.toRecipient');
            expect(find('nft-sell-to-anyone').props.labelOneLine).toBe(true);
            expect(find('nft-sell-to-recipient').props.labelOneLine).toBe(true);
            expect(has('nft-sell-who-hint')).toBe(false);
        });

        it('needs a price above 0 and says so', () => {
            mount({ action: NFTAction.Sell, kind: 'URIToken' });

            expect(find('next-button').props.isDisabled).toBe(true);
            expect(has('nft-price-above-zero')).toBe(true);

            act(() => find('nft-price-input').props.onChange('0'));
            expect(find('next-button').props.isDisabled).toBe(true);
            // a press that comes through does nothing
            press('next-button');
            expect(Payload.build).not.toHaveBeenCalled();

            act(() => find('nft-price-input').props.onChange('5'));
            expect(find('next-button').props.isDisabled).toBe(false);
            expect(has('nft-price-above-zero')).toBe(false);
        });

        it('to anyone: no recipient screen, the review gets the offer without a destination', () => {
            mount({ action: NFTAction.Sell, kind: 'URIToken' });

            act(() => find('nft-price-input').props.onChange('5'));
            press('next-button');

            expect(recipientStep()).toBeUndefined();
            expect(builtTransaction()).toEqual({
                TransactionType: 'URITokenCreateSellOffer',
                Account: ACCOUNT,
                URITokenID: URITOKEN,
                Amount: '5000000',
            });
        });

        it('to a specific recipient: the recipient screen comes after the price', () => {
            mount({ action: NFTAction.Sell, kind: 'URIToken' });

            act(() => find('nft-price-input').props.onChange('7'));
            press('nft-sell-to-recipient', false);
            expect(find('nft-sell-to-recipient').props.checked).toBe(true);
            expect(has('nft-sell-who-hint')).toBe(false);
            press('next-button');

            expect(Payload.build).not.toHaveBeenCalled();
            expect(recipientStep().props.nft).toEqual({ kind: 'URIToken', action: 'Sell' });
            expect(find('nft-recipient-notice').props.label).toBe('nft.toRecipientDesc');

            chooseRecipient({ address: RECIPIENT, tag: 12 });

            // an offer has no destination tag
            expect(builtTransaction()).toEqual({
                TransactionType: 'URITokenCreateSellOffer',
                Account: ACCOUNT,
                URITokenID: URITOKEN,
                Amount: '7000000',
                Destination: RECIPIENT,
            });
        });

        it('NFToken network: the offer has the sell flag', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken' });

            act(() => find('nft-price-input').props.onChange('2.5'));
            press('next-button');

            expect(builtTransaction()).toEqual({
                TransactionType: 'NFTokenCreateOffer',
                Account: ACCOUNT,
                NFTokenID: TRANSFERABLE,
                Amount: '2500000',
                Flags: 1,
            });
        });

        it('Back on the recipient screen goes to the price; the recipient is not kept', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken' });
            act(() => find('nft-price-input').props.onChange('1'));
            press('nft-sell-to-recipient', false);
            press('next-button');
            act(() => recipientStep().props.context.setDestination({ address: RECIPIENT }));

            act(() => recipientStep().props.context.goBack());

            expect(has('nft-price-view')).toBe(true);
            expect(find('nft-price-input').props.value).toBe('1');
            expect(Navigator.pop).not.toHaveBeenCalled();

            // back to "to anyone": the recipient of before is not in the offer
            press('nft-sell-to-anyone', true);
            press('next-button');
            expect(builtTransaction()).not.toHaveProperty('Destination');
        });

        it('offers the native asset and the tokens that the account holds on a trust line', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken' });

            const picker = tree!.root.findAll((node) => (node.type as any) === 'CurrencyPicker')[0];
            expect(picker.props.currencies).toEqual(['XRP', USD]);
            expect(picker.props.selectedItem).toBe('XRP');
            expect(find('nft-price-input').props.valueType).toBe('Native');
            expect(has('nft-price-native-only')).toBe(false);
        });

        it('a token as the price: an issued amount, and the value starts empty', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken' });
            act(() => find('nft-price-input').props.onChange('3'));

            const picker = () => tree!.root.findAll((node) => (node.type as any) === 'CurrencyPicker')[0];
            act(() => picker().props.onSelect(USD));

            expect(find('nft-price-input').props.valueType).toBe('IOU');
            expect(find('nft-price-input').props.value).toBe('');

            act(() => find('nft-price-input').props.onChange('12.5'));
            press('next-button');
            expect(builtTransaction().Amount).toEqual({ currency: 'USD', issuer: ISSUER, value: '12.5' });
        });

        it('an NFToken that its issuer limits to the native asset offers only that, with the reason', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken', id: TRANSFERABLE_ONLY_XRP });

            const picker = tree!.root.findAll((node) => (node.type as any) === 'CurrencyPicker')[0];
            expect(picker.props.currencies).toEqual(['XRP']);
            const hint = find('nft-price-native-only');
            expect(hint.props.children).toBe('nft.onlyNativePrice {"nativeAsset":"XRP"}');
        });

        it('URIToken network with an open offer: says that the new offer replaces it', () => {
            mount({ action: NFTAction.Sell, kind: 'URIToken', offers: [{ amount: '5000000' }] });

            expect(find('nft-sell-open-offer').props.label).toBe('nft.sellReplacesOffer');
        });

        it('NFToken network with an open offer: says that it stays valid', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken', offers: [{ amount: '0', index: 'A' }] });

            expect(find('nft-sell-open-offer').props.label).toBe('nft.sellKeepsOffers');
        });

        it('no text about an open offer without one', () => {
            mount({ action: NFTAction.Sell, kind: 'URIToken', offers: [] });
            expect(has('nft-sell-open-offer')).toBe(false);
        });
    });

    describe('open offers that the dialog did not know', () => {
        const answer = (offers: any) =>
            (LedgerService.getAccountNFTSellOffers as jest.Mock).mockReturnValueOnce(Promise.resolve(offers));
        const settle = async () => {
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
        };

        it('Sell on an NFToken network asks the ledger and then says that the older offer stays valid', async () => {
            answer([{ amount: '5000000', index: 'A' }]);
            const { account, nft } = mount({ action: NFTAction.Sell, kind: 'NFToken' });

            expect(LedgerService.getAccountNFTSellOffers).toHaveBeenCalledWith(account.address, nft.token);
            expect(has('nft-sell-open-offer')).toBe(false);
            await settle();

            expect(find('nft-sell-open-offer').props.label).toBe('nft.sellKeepsOffers');
        });

        it('Send on an NFToken network: the same text above the recipient', async () => {
            answer([{ amount: '5000000', index: 'A' }]);
            mount({ action: NFTAction.Send, kind: 'NFToken' });
            await settle();

            expect(find('nft-recipient-open-offer').props.label).toBe('nft.sellKeepsOffers');
        });

        it('Sell on a URIToken network: says that the new offer replaces the open one', async () => {
            answer([{ amount: '5000000' }]);
            mount({ action: NFTAction.Sell, kind: 'URIToken' });
            await settle();

            expect(find('nft-sell-open-offer').props.label).toBe('nft.sellReplacesOffer');
        });

        it('no text when the ledger has no offer, or gives no answer', async () => {
            answer([]);
            mount({ action: NFTAction.Sell, kind: 'NFToken' });
            await settle();
            expect(has('nft-sell-open-offer')).toBe(false);
            act(() => tree!.unmount());

            (LedgerService.getAccountNFTSellOffers as jest.Mock).mockReturnValueOnce(Promise.reject(new Error('no')));
            mount({ action: NFTAction.Sell, kind: 'NFToken' });
            await settle();
            expect(has('nft-sell-open-offer')).toBe(false);
        });

        it('does not ask again for offers that the dialog gave, also an empty list', () => {
            mount({ action: NFTAction.Sell, kind: 'NFToken', offers: [] });

            expect(LedgerService.getAccountNFTSellOffers).not.toHaveBeenCalled();
        });

        it('an answer after the screen closed changes nothing', async () => {
            answer([{ amount: '5000000', index: 'A' }]);
            mount({ action: NFTAction.Sell, kind: 'NFToken' });
            act(() => tree!.unmount());
            tree = undefined;

            await expect(settle()).resolves.toBeUndefined();
        });
    });

    it('shows which NFT the action is for', () => {
        mount({ action: NFTAction.Send, kind: 'NFToken' });

        const summary = find('nft-action-summary');
        const texts = summary.findAll((node) => (node.type as any) === 'Text').map((node) => node.props.children);
        expect(texts).toEqual(['Proof NFT', '00080000…000628D4']);
    });

    it('closes when the network changes: the NFT is of the other network', () => {
        mount({ action: NFTAction.Sell, kind: 'URIToken' });

        const [event, listener] = (NetworkService.on as jest.Mock).mock.calls[0];
        expect(event).toBe('networkChange');
        listener();
        expect(Navigator.pop).toHaveBeenCalledTimes(1);

        act(() => tree!.unmount());
        tree = undefined;
        expect(NetworkService.off).toHaveBeenCalledWith('networkChange', listener);
    });

    it('opens no review for a transaction that can not be made', () => {
        (Payload.build as jest.Mock).mockImplementationOnce(() => {
            throw new Error('no');
        });
        mount({ action: NFTAction.Send, kind: 'NFToken' });

        chooseRecipient({ address: RECIPIENT });

        expect(Toast).toHaveBeenCalledWith('global.unexpectedErrorOccurred');
        expect(Navigator.showModal).not.toHaveBeenCalled();
    });
});
