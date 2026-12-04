/**
 * The review shows the issuer of each issued amount, for the transaction types after Payment and OfferCreate
 * (issue 638, the follow-up of issue 613).
 *
 * Each template is rendered as the review does it; the test reads which amount rows have an issuer block and
 * which amounts the same-code warning gets. Nothing here changes what is signed: each case checks that.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer from 'react-test-renderer';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';
import {
    AMMBid,
    AMMClawback,
    AMMCreate,
    AMMDelete,
    AMMDeposit,
    AMMVote,
    AMMWithdraw,
    CheckCash,
    CheckCreate,
    Clawback,
    EscrowCreate,
    NFTokenAcceptOffer,
    NFTokenCreateOffer,
    NFTokenMint,
    PaymentChannelClaim,
    PaymentChannelCreate,
    PaymentChannelFund,
    Remit,
    URITokenBuy,
    URITokenCreateSellOffer,
    URITokenMint,
} from '@common/libs/ledger/transactions';
import Localize from '@locale';

import AMMBidTemplate from '../AMMBid';
import AMMClawbackTemplate from '../AMMClawback';
import AMMCreateTemplate from '../AMMCreate';
import AMMDeleteTemplate from '../AMMDelete';
import AMMDepositTemplate from '../AMMDeposit';
import AMMVoteTemplate from '../AMMVote';
import AMMWithdrawTemplate from '../AMMWithdraw';
import CheckCashTemplate from '../CheckCash';
import CheckCreateTemplate from '../CheckCreate';
import ClawbackTemplate from '../Clawback';
import EscrowCreateTemplate from '../EscrowCreate';
import NFTokenAcceptOfferTemplate from '../NFTokenAcceptOffer';
import NFTokenCreateOfferTemplate from '../NFTokenCreateOffer';
import NFTokenMintTemplate from '../NFTokenMint';
import PaymentChannelClaimTemplate from '../PaymentChannelClaim';
import PaymentChannelCreateTemplate from '../PaymentChannelCreate';
import PaymentChannelFundTemplate from '../PaymentChannelFund';
import RemitTemplate from '../Remit';
import URITokenBuyTemplate from '../URITokenBuy';
import URITokenCreateSellOfferTemplate from '../URITokenCreateSellOffer';
import URITokenMintTemplate from '../URITokenMint';
import NFTokenOfferTemplate from '../../objects/NFTokenOffer';
import URITokenOfferTemplate from '../../objects/URITokenOffer';
import ExtraFields from '../../../ExtraFields';
import AmountIssuer, { currencyCodesWithMoreIssuers, SameCodeWarning } from '../AmountIssuer';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    LedgerService: {},
    BackendService: {},
    StyleService: { value: () => '#000' },
}));
jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService', () => ({}));
jest.mock('@services/BackendService', () => ({}));
jest.mock('@services/StyleService', () => ({ value: () => '#000' }));
jest.mock('@services/NavigationService', () => ({ ComponentTypes: {} }));
jest.mock('@components/General', () => ({
    AmountText: () => null,
    AmountInput: () => null,
    Button: () => null,
    ExpandableView: () => null,
    Icon: () => null,
    InfoMessage: () => null,
    LoadingIndicator: () => null,
    ReadMore: () => null,
    TouchableDebounce: () => null,
}));
jest.mock('@components/General/AmountInput', () => ({ AmountValueType: { Native: 'Native', IOU: 'IOU' } }));
jest.mock('@components/General/InfoMessage', () => ({ InfoMessage: () => null }));
jest.mock('@components/Modules', () => ({
    AccountElement: () => null,
    CurrencyElement: () => null,
    MPTWidget: () => null,
    NFTokenElement: () => null,
    URITokenElement: () => null,
}));
jest.mock('@store/repositories', () => ({}));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: {} }));
jest.mock('@common/helpers/interface', () => ({ Toast: () => undefined }));
jest.mock('@screens/Modal/ReviewTransaction/settleLedgerFetches', () => ({ settleLedgerFetches: jest.fn() }));
jest.mock('../../styles', () => ({}));
jest.mock('../../objects/styles', () => ({}));
jest.mock('@theme', () => ({ AppStyles: {} }));
jest.mock('@theme/index', () => ({ AppStyles: {} }));

const OWNER = 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY';
const DESTINATION = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const ISSUER_A = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';
const ISSUER_B = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const POOL = 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb';
const HASH = 'A'.repeat(64);
const HASH_2 = 'B'.repeat(64);
const MPT_ID = '00000001'.padEnd(48, 'A');
// the code of the token of a pool (an LP token)
const LP_CODE = '03930D02208264E2E40EC1B0C09E4DB96EE197B1';

const usd = (issuer: string, value = '10') => ({ currency: 'USD', issuer, value });
const lp = (value = '5') => ({ currency: LP_CODE, issuer: POOL, value });

const common = { Account: OWNER, Fee: '12', Sequence: 7 };

const elements = (node: any): any[] =>
    React.Children.toArray(node).flatMap((child: any) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );

/** What one template shows for one transaction: the issuer of each amount row, the account blocks, the warning. */
const reviewOf = (
    Template: any,
    transaction: any,
    state: Record<string, unknown> = {},
    props: Record<string, unknown> = {},
) => {
    const signed = JSON.stringify(transaction.JsonForSigning);
    const view = new Template({
        source: { address: OWNER, balance: 100, lines: [] },
        transaction,
        payload: { isPathFinding: () => false },
        ...props,
    });
    Object.assign(view.state ?? {}, state);
    const tree = elements(view.render());
    // the review is display only: what is signed does not change
    expect(JSON.stringify(transaction.JsonForSigning)).toBe(signed);
    return {
        signed,
        // row -> issuer; a row without an issuer (a native amount, an MPT amount) is left out
        issuers: Object.fromEntries(
            tree
                .filter((el) => el.type === AmountIssuer && el.props.issuer)
                .map((el) => [el.props.row, el.props.issuer]),
        ) as Record<string, string>,
        // the "any issuer" text is for a Payment only: no other type has such a value
        anyIssuer: tree.filter((el) => el.type === AmountIssuer && el.props.anyIssuerOf).length,
        accounts: tree.filter((el) => el.type === AccountElement).map((el) => el.props.address),
        // the currency codes that the warning names
        warned: tree
            .filter((el) => el.type === SameCodeWarning)
            .flatMap((el) => currencyCodesWithMoreIssuers(el.props.amounts)),
        warnings: tree.filter((el) => el.type === SameCodeWarning).length,
    };
};

describe('SameCodeWarning', () => {
    it('shows nothing when each currency code has one issuer', () => {
        expect(renderer.create(<SameCodeWarning amounts={[usd(ISSUER_A), usd(ISSUER_A)]} />).toJSON()).toBeNull();
        expect(renderer.create(<SameCodeWarning amounts={[]} />).toJSON()).toBeNull();
        expect(renderer.create(<SameCodeWarning amounts={[undefined, { currency: 'XRP' }]} />).toJSON()).toBeNull();
    });

    it('warns with the code when two issuers have it', () => {
        const view = renderer.create(<SameCodeWarning amounts={[usd(ISSUER_A), usd(ISSUER_B)]} />);
        const warning = view.root.findByType(InfoMessage);
        expect(warning.props.type).toBe('warning');
        expect(warning.props.label).toBe(Localize.t('payload.sameCurrencyCodeDifferentIssuers', { currency: 'USD' }));
        expect(view.root.findAllByProps({ testID: 'amount-same-code-warning' }).length).toBeGreaterThan(0);
    });

    it('takes the asset of a pool (a code and an issuer, no value) as a token', () => {
        const view = renderer.create(
            <SameCodeWarning
                amounts={[
                    { currency: 'USD', issuer: ISSUER_A },
                    { currency: 'USD', issuer: ISSUER_B },
                ]}
            />,
        );
        expect(view.root.findAllByType(InfoMessage)).toHaveLength(1);
    });
});

describe('CheckCreate review', () => {
    const check = (changes: Record<string, unknown> = {}) =>
        new CheckCreate({
            TransactionType: 'CheckCreate',
            ...common,
            Destination: DESTINATION,
            SendMax: usd(ISSUER_A, '110'),
            ...changes,
        } as any);

    it('shows the issuer of the amount that the Check can take', () => {
        const { issuers, anyIssuer } = reviewOf(CheckCreateTemplate, check());
        expect(issuers).toEqual({ sendmax: ISSUER_A });
        expect(anyIssuer).toBe(0);
    });

    it('gives another review when only the issuer differs', () => {
        const first = reviewOf(CheckCreateTemplate, check());
        const second = reviewOf(CheckCreateTemplate, check({ SendMax: usd(ISSUER_B, '110') }));
        expect(first.signed).not.toBe(second.signed);
        expect(first.issuers.sendmax).toBe(ISSUER_A);
        expect(second.issuers.sendmax).toBe(ISSUER_B);
    });

    it('names the account itself when it is the issuer (it pays with its own token)', () => {
        expect(reviewOf(CheckCreateTemplate, check({ SendMax: usd(OWNER) })).issuers).toEqual({ sendmax: OWNER });
    });

    it('shows no issuer for a native amount', () => {
        expect(reviewOf(CheckCreateTemplate, check({ SendMax: '1000000' })).issuers).toEqual({});
    });
});

describe('CheckCash review', () => {
    const cash = (changes: Record<string, unknown> = {}) =>
        new CheckCash({
            TransactionType: 'CheckCash',
            ...common,
            CheckID: HASH,
            Amount: usd(ISSUER_A, '100'),
            ...changes,
        } as any);
    const checkOf = (issuer: string) =>
        new CheckCreate({
            TransactionType: 'CheckCreate',
            Account: DESTINATION,
            Destination: OWNER,
            SendMax: usd(issuer, '110'),
        } as any);

    it('shows the issuer of the Check amount and of the amount to cash', () => {
        const { issuers, warned } = reviewOf(CheckCashTemplate, cash(), { checkObject: checkOf(ISSUER_A) });
        expect(issuers).toEqual({ checkamount: ISSUER_A, amount: ISSUER_A });
        expect(warned).toEqual([]);
    });

    it('shows the issuer of a minimum to cash', () => {
        const transaction = cash({ Amount: undefined, DeliverMin: usd(ISSUER_B, '90') });
        expect(reviewOf(CheckCashTemplate, transaction).issuers).toEqual({ amount: ISSUER_B });
    });

    it('warns when the amount to cash names another issuer than the Check', () => {
        const { issuers, warned } = reviewOf(CheckCashTemplate, cash({ Amount: usd(ISSUER_B, '100') }), {
            checkObject: checkOf(ISSUER_A),
        });
        expect(issuers).toEqual({ checkamount: ISSUER_A, amount: ISSUER_B });
        expect(warned).toEqual(['USD']);
    });

    it('shows no issuer for a native Check', () => {
        const check = new CheckCreate({ TransactionType: 'CheckCreate', Account: DESTINATION, SendMax: '5000000' } as any);
        const { issuers, warned } = reviewOf(CheckCashTemplate, cash({ Amount: '5000000' }), { checkObject: check });
        expect(issuers).toEqual({});
        expect(warned).toEqual([]);
    });
});

describe('Escrow and payment channel reviews (issued amounts: Xahau, and token escrow on the XRP Ledger)', () => {
    it('EscrowCreate: the issuer of the amount', () => {
        const transaction = new EscrowCreate({
            TransactionType: 'EscrowCreate',
            ...common,
            Destination: DESTINATION,
            Amount: usd(ISSUER_A),
            FinishAfter: 800000000,
        } as any);
        expect(reviewOf(EscrowCreateTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
    });

    it('EscrowCreate: nothing for a native amount and for an MPT amount', () => {
        const base = { TransactionType: 'EscrowCreate', ...common, Destination: DESTINATION, FinishAfter: 800000000 };
        expect(
            reviewOf(EscrowCreateTemplate, new EscrowCreate({ ...base, Amount: '1000000' } as any)).issuers,
        ).toEqual({});
        expect(
            reviewOf(
                EscrowCreateTemplate,
                new EscrowCreate({ ...base, Amount: { mpt_issuance_id: MPT_ID, value: '10' } } as any),
            ).issuers,
        ).toEqual({});
    });

    it('PaymentChannelCreate: the issuer of the amount', () => {
        const transaction = new PaymentChannelCreate({
            TransactionType: 'PaymentChannelCreate',
            ...common,
            Destination: DESTINATION,
            Amount: usd(ISSUER_B),
            SettleDelay: 60,
            PublicKey: '02'.padEnd(66, 'A'),
        } as any);
        expect(reviewOf(PaymentChannelCreateTemplate, transaction).issuers).toEqual({ amount: ISSUER_B });
    });

    it('PaymentChannelFund: the issuer of the amount', () => {
        const transaction = new PaymentChannelFund({
            TransactionType: 'PaymentChannelFund',
            ...common,
            Channel: HASH,
            Amount: usd(ISSUER_A),
        } as any);
        expect(reviewOf(PaymentChannelFundTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
    });

    it('PaymentChannelClaim: the issuer of the amount and of the balance', () => {
        const transaction = new PaymentChannelClaim({
            TransactionType: 'PaymentChannelClaim',
            ...common,
            Channel: HASH,
            Amount: usd(ISSUER_A, '10'),
            Balance: usd(ISSUER_A, '4'),
        } as any);
        expect(reviewOf(PaymentChannelClaimTemplate, transaction).issuers).toEqual({
            amount: ISSUER_A,
            balance: ISSUER_A,
        });
    });

    it('PaymentChannelClaim: nothing for native amounts', () => {
        const transaction = new PaymentChannelClaim({
            TransactionType: 'PaymentChannelClaim',
            ...common,
            Channel: HASH,
            Amount: '1000000',
            Balance: '400000',
        } as any);
        expect(reviewOf(PaymentChannelClaimTemplate, transaction).issuers).toEqual({});
    });
});

describe('AMM reviews', () => {
    const assets = { Asset: { currency: 'USD', issuer: ISSUER_A }, Asset2: { currency: 'USD', issuer: ISSUER_B } };

    it('AMMCreate: the issuer of both amounts, and a warning for one code from two issuers', () => {
        const transaction = new AMMCreate({
            TransactionType: 'AMMCreate',
            ...common,
            Amount: usd(ISSUER_A, '100'),
            Amount2: usd(ISSUER_B, '100'),
            TradingFee: 10,
        } as any);
        const { issuers, warned } = reviewOf(AMMCreateTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_A, amount2: ISSUER_B });
        expect(warned).toEqual(['USD']);
    });

    it('AMMCreate: one issuer row and no warning with a native side', () => {
        const transaction = new AMMCreate({
            TransactionType: 'AMMCreate',
            ...common,
            Amount: '100000000',
            Amount2: usd(ISSUER_B, '100'),
            TradingFee: 10,
        } as any);
        const { issuers, warned, warnings } = reviewOf(AMMCreateTemplate, transaction);
        expect(issuers).toEqual({ amount2: ISSUER_B });
        expect(warned).toEqual([]);
        // the check is there, it finds nothing
        expect(warnings).toBe(1);
    });

    it('AMMDeposit: the issuer of each amount and of the pool token', () => {
        const transaction = new AMMDeposit({
            TransactionType: 'AMMDeposit',
            ...common,
            ...assets,
            Amount: usd(ISSUER_A, '10'),
            Amount2: usd(ISSUER_B, '10'),
            LPTokenOut: lp(),
        } as any);
        const { issuers, warned } = reviewOf(AMMDepositTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_A, amount2: ISSUER_B, lptoken: POOL });
        expect(warned).toEqual(['USD']);
    });

    it('AMMDeposit: the issuer of the price limit', () => {
        const transaction = new AMMDeposit({
            TransactionType: 'AMMDeposit',
            ...common,
            Asset: { currency: 'XRP' },
            Asset2: { currency: 'USD', issuer: ISSUER_B },
            Amount: usd(ISSUER_B, '10'),
            EPrice: usd(ISSUER_B, '2'),
        } as any);
        const { issuers, warned } = reviewOf(AMMDepositTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_B, eprice: ISSUER_B });
        expect(warned).toEqual([]);
    });

    it('AMMDeposit: warns when an amount names another issuer than the asset of the pool', () => {
        const transaction = new AMMDeposit({
            TransactionType: 'AMMDeposit',
            ...common,
            Asset: { currency: 'XRP' },
            Asset2: { currency: 'USD', issuer: ISSUER_B },
            Amount: usd(ISSUER_A, '10'),
        } as any);
        expect(reviewOf(AMMDepositTemplate, transaction).warned).toEqual(['USD']);
    });

    it('AMMWithdraw: the issuer of each amount and of the pool token', () => {
        const transaction = new AMMWithdraw({
            TransactionType: 'AMMWithdraw',
            ...common,
            ...assets,
            Amount: usd(ISSUER_A, '10'),
            Amount2: usd(ISSUER_B, '10'),
            LPTokenIn: lp(),
        } as any);
        const { issuers, warned } = reviewOf(AMMWithdrawTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_A, amount2: ISSUER_B, lptoken: POOL });
        expect(warned).toEqual(['USD']);
    });

    it('AMMBid: the pool as the issuer of both bids', () => {
        const transaction = new AMMBid({
            TransactionType: 'AMMBid',
            ...common,
            Asset: { currency: 'XRP' },
            Asset2: { currency: 'USD', issuer: ISSUER_B },
            BidMin: lp('1'),
            BidMax: lp('2'),
        } as any);
        const { issuers, warned } = reviewOf(AMMBidTemplate, transaction);
        expect(issuers).toEqual({ bidmin: POOL, bidmax: POOL });
        expect(warned).toEqual([]);
    });

    it.each([
        ['AMMBid', AMMBid, AMMBidTemplate],
        ['AMMVote', AMMVote, AMMVoteTemplate],
        ['AMMDelete', AMMDelete, AMMDeleteTemplate],
    ])('%s: warns for a pool of one code from two issuers', (type, Transaction: any, Template) => {
        const transaction = new Transaction({ TransactionType: type, ...common, ...assets, TradingFee: 10 });
        expect(reviewOf(Template, transaction).warned).toEqual(['USD']);
    });

    it('AMMClawback: the issuer of the amount', () => {
        const transaction = new AMMClawback({
            TransactionType: 'AMMClawback',
            ...common,
            Holder: DESTINATION,
            Asset: { currency: 'USD', issuer: OWNER },
            Asset2: { currency: 'XRP' },
            Amount: usd(OWNER, '10'),
        } as any);
        const { issuers, warned } = reviewOf(AMMClawbackTemplate, transaction);
        expect(issuers).toEqual({ amount: OWNER });
        expect(warned).toEqual([]);
    });
});

describe('NFT offer reviews', () => {
    it('NFTokenCreateOffer: the issuer of the amount', () => {
        const transaction = new NFTokenCreateOffer({
            TransactionType: 'NFTokenCreateOffer',
            ...common,
            NFTokenID: HASH,
            Amount: usd(ISSUER_A),
            Flags: 1,
        } as any);
        expect(reviewOf(NFTokenCreateOfferTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
    });

    it('NFTokenCreateOffer: nothing for a native amount', () => {
        const transaction = new NFTokenCreateOffer({
            TransactionType: 'NFTokenCreateOffer',
            ...common,
            NFTokenID: HASH,
            Amount: '1000000',
            Flags: 1,
        } as any);
        expect(reviewOf(NFTokenCreateOfferTemplate, transaction).issuers).toEqual({});
    });

    it('NFTokenAcceptOffer: the issuer of the broker fee', () => {
        const transaction = new NFTokenAcceptOffer({
            TransactionType: 'NFTokenAcceptOffer',
            ...common,
            NFTokenSellOffer: HASH,
            NFTokenBuyOffer: HASH_2,
            NFTokenBrokerFee: usd(ISSUER_B, '1'),
        } as any);
        expect(reviewOf(NFTokenAcceptOfferTemplate, transaction).issuers).toEqual({ brokerfee: ISSUER_B });
    });

    it('the offer that is accepted or cancelled: the issuer of its amount', () => {
        const transaction = new NFTokenAcceptOffer({
            TransactionType: 'NFTokenAcceptOffer',
            ...common,
            NFTokenSellOffer: HASH,
        } as any);
        const offer = { Owner: DESTINATION, Amount: usd(ISSUER_A, '25'), Flags: { lsfSellNFToken: true } };
        const { issuers, accounts } = reviewOf(
            NFTokenOfferTemplate,
            transaction,
            { object: offer, isLoading: false },
            { nfTokenOffer: HASH },
        );
        expect(issuers).toEqual({ offeramount: ISSUER_A });
        expect(accounts).toEqual([DESTINATION]);
    });

    it('NFTokenMint with a price: the issuer of the amount', () => {
        const transaction = new NFTokenMint({
            TransactionType: 'NFTokenMint',
            ...common,
            NFTokenTaxon: 0,
            Amount: usd(ISSUER_A),
        } as any);
        expect(reviewOf(NFTokenMintTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
    });
});

describe('Clawback review', () => {
    it('an issued token: the holder is the `issuer` of the amount, the issuer is the account of the transaction', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            ...common,
            Amount: usd(DESTINATION, '10'),
        } as any);
        const { issuers, accounts } = reviewOf(ClawbackTemplate, transaction);
        // the account block of the holder (before issue 638 the review did not name the holder at all)
        expect(accounts).toEqual([DESTINATION]);
        expect(issuers).toEqual({ amount: OWNER });
    });

    it('an MPT: the Holder field, and no issuer row (the MPT block names the issuer)', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            ...common,
            Holder: DESTINATION,
            Amount: { mpt_issuance_id: MPT_ID, value: '10' },
        } as any);
        const { issuers, accounts } = reviewOf(ClawbackTemplate, transaction);
        expect(accounts).toEqual([DESTINATION]);
        expect(issuers).toEqual({});
    });
});

describe('Remit review', () => {
    const remit = (amounts: unknown[]) =>
        new Remit({
            TransactionType: 'Remit',
            ...common,
            Destination: DESTINATION,
            Amounts: amounts.map((Amount) => ({ AmountEntry: { Amount } })),
        } as any);

    it('warns when two amounts have one code from two issuers', () => {
        const { warned } = reviewOf(RemitTemplate, remit([usd(ISSUER_A), usd(ISSUER_B), '1000000']));
        expect(warned).toEqual(['USD']);
    });

    it.each([
        ['one issuer', [usd(ISSUER_A), usd(ISSUER_A, '2')]],
        ['two codes', [usd(ISSUER_A), { currency: 'EUR', issuer: ISSUER_B, value: '1' }]],
        ['a native amount only', ['1000000']],
        ['no amounts', []],
    ])('does not warn for %s', (_name, amounts) => {
        expect(reviewOf(RemitTemplate, remit(amounts)).warned).toEqual([]);
    });
});

describe('URIToken reviews', () => {
    it('URITokenCreateSellOffer: the issuer of the price', () => {
        const transaction = new URITokenCreateSellOffer({
            TransactionType: 'URITokenCreateSellOffer',
            ...common,
            URITokenID: HASH,
            Amount: usd(ISSUER_A),
        } as any);
        expect(reviewOf(URITokenCreateSellOfferTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
    });

    it('URITokenBuy: the issuer of the price', () => {
        const transaction = new URITokenBuy({
            TransactionType: 'URITokenBuy',
            ...common,
            URITokenID: HASH,
            Amount: usd(ISSUER_B),
        } as any);
        expect(reviewOf(URITokenBuyTemplate, transaction).issuers).toEqual({ amount: ISSUER_B });
    });

    it('URITokenBuy: gives another review when only the issuer of the price differs', () => {
        const base = { TransactionType: 'URITokenBuy', ...common, URITokenID: HASH };
        const first = reviewOf(URITokenBuyTemplate, new URITokenBuy({ ...base, Amount: usd(ISSUER_A) } as any));
        const second = reviewOf(URITokenBuyTemplate, new URITokenBuy({ ...base, Amount: usd(ISSUER_B) } as any));
        expect(first.signed).not.toBe(second.signed);
        expect(first.issuers).not.toEqual(second.issuers);
    });

    it('URITokenMint with a price: the issuer of the amount', () => {
        const transaction = new URITokenMint({
            TransactionType: 'URITokenMint',
            ...common,
            URI: '697066733A2F2F',
            Amount: usd(ISSUER_A),
        } as any);
        expect(reviewOf(URITokenMintTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
    });

    it('the sell offer that is cancelled: the issuer of its price', () => {
        const object = { Owner: DESTINATION, Amount: usd(ISSUER_B, '3'), URITokenID: HASH };
        const { issuers } = reviewOf(
            URITokenOfferTemplate,
            new URITokenBuy({ TransactionType: 'URITokenBuy', ...common, URITokenID: HASH } as any),
            { object, isLoading: false },
            { uriTokenId: HASH },
        );
        expect(issuers).toEqual({ offeramount: ISSUER_B });
    });

    it('nothing for a native price', () => {
        const transaction = new URITokenBuy({
            TransactionType: 'URITokenBuy',
            ...common,
            URITokenID: HASH,
            Amount: '1000000',
        } as any);
        expect(reviewOf(URITokenBuyTemplate, transaction).issuers).toEqual({});
    });
});

describe('Fields without a screen of their own (the fallback review and "Extra fields")', () => {
    const fieldsOf = (fields: { name: string; value: unknown }[]) =>
        renderer.create(<ExtraFields transaction={{ ExtraFields: fields } as any} omitIntro />);
    const blocks = (view: renderer.ReactTestRenderer) =>
        Object.fromEntries(view.root.findAllByType(AmountIssuer).map((node) => [node.props.row, node.props.issuer]));
    const shown = (view: renderer.ReactTestRenderer) =>
        view.root.findAllByType(Text).map((node) => ([] as any[]).concat(node.props.children).join(''));

    it('adds the account block to the issuer of an amount, and keeps each value as text', () => {
        const view = fieldsOf([{ name: 'Amount', value: usd(ISSUER_A, '10') }]);
        expect(blocks(view)).toEqual({ 'field-Amount.issuer': ISSUER_A });
        expect(shown(view)).toEqual(
            expect.arrayContaining(['Amount.currency', 'USD', 'Amount.issuer', ISSUER_A, 'Amount.value', '10']),
        );
    });

    it('finds amounts in arrays and nested objects, and warns for one code from two issuers', () => {
        const view = fieldsOf([
            { name: 'Amounts', value: [{ AmountEntry: { Amount: usd(ISSUER_A) } }] },
            { name: 'Asset', value: { currency: 'USD', issuer: ISSUER_B } },
        ]);
        expect(blocks(view)).toEqual({
            'field-Amounts[0].AmountEntry.Amount.issuer': ISSUER_A,
            'field-Asset.issuer': ISSUER_B,
        });
        const warning = view.root.findByType(SameCodeWarning);
        expect(currencyCodesWithMoreIssuers(warning.props.amounts)).toEqual(['USD']);
    });

    it('does not warn for one issuer', () => {
        const view = fieldsOf([
            { name: 'Amount', value: usd(ISSUER_A) },
            { name: 'Amount2', value: usd(ISSUER_A, '2') },
        ]);
        expect(currencyCodesWithMoreIssuers(view.root.findByType(SameCodeWarning).props.amounts)).toEqual([]);
    });

    it.each([
        ['an issuer that is no address', { currency: 'USD', issuer: 'not-an-address', value: '1' }],
        ['an issuer without a currency code', { issuer: ISSUER_A, value: '1' }],
        ['an account field with another name', { currency: 'USD', Owner: ISSUER_A }],
    ])('adds no account block for %s', (_name, value) => {
        expect(blocks(fieldsOf([{ name: 'Field', value }]))).toEqual({});
    });

    it('adds no account block for a plain text or a native amount', () => {
        const view = fieldsOf([
            { name: 'Amount', value: '1000000' },
            { name: 'Issuer', value: ISSUER_A },
        ]);
        expect(blocks(view)).toEqual({});
    });
});
