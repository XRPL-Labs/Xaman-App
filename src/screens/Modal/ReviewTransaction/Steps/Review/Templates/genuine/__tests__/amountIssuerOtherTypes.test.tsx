/**
 * The review shows the issuer of each issued amount, for the transaction types after Payment and OfferCreate
 * (issue 638, the follow-up of issue 613).
 *
 * Each template is rendered as the review does it; the test reads which amount rows have an issuer block and
 * which amounts the same-code warning gets. Nothing here changes what is signed: each case checks that.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { InfoMessage } from '@components/General';
import { AccountElement, CurrencyElement } from '@components/Modules';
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
import { Amount as AmountField, Issue as IssueField } from '@common/libs/ledger/parser/fields';
import LedgerService from '@services/LedgerService';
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
import AmountIssuer, {
    anyIssuerOfPayment,
    classicAccount,
    classicIssuer,
    currencyCodesWithMoreIssuers,
    issuerOfMptIssuance,
    SameCodeWarning,
} from '../AmountIssuer';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    LedgerService: {},
    BackendService: {},
    StyleService: { value: () => '#000' },
}));
jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getLedgerEntry: jest.fn() } }));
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
// issuer A in the other forms that the ledger format takes, and a form that it does not take
const ISSUER_A_HEX = 'E5E961C6A025C9404AA7B662DD1DF975BE75D13E';
const ISSUER_A_X = 'XVdiazNJ3wJ9PEGv9XyDVAX8jSqFWA8X5Vcc3mMtNTgG2og';
const X_ADDRESS_WITH_TAG = 'XVdiazNJ3wJ9PEGv9XyDVAX8jSqFWAtSW3X6XZQq5aHbju7';
const USD_HEX = '5553440000000000000000000000000000000000';
// Issuer A with a character that the eye does not see after its first letter. The address check takes it and
// it gives the same account: one account, another text.
const ISSUER_A_OTHER_TEXT = `r${String.fromCharCode(0x200b)}${ISSUER_A.slice(1)}`;
// the code of the token of a pool (an LP token)
const LP_CODE = '03930D02208264E2E40EC1B0C09E4DB96EE197B1';

const usd = (issuer: string, value = '10') => ({ currency: 'USD', issuer, value });
const lp = (value = '5') => ({ currency: LP_CODE, issuer: POOL, value });

const common = { Account: OWNER, Fee: '12', Sequence: 7 };

const elements = (node: any): any[] =>
    React.Children.toArray(node).flatMap((child: any) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );

// the test ids in a rendered tree, each once (a view and its native view have the same id)
const testIdsOf = (root: any): string[] =>
    Array.from(
        new Set<string>(
            root.findAll((node: any) => typeof node.props.testID === 'string').map((node: any) => node.props.testID),
        ),
    );

/**
 * What one issuer row shows, from a render of the real row: the classic address of the issuer, "mpt" for the
 * block of an MPT issuance, "invalid" for the row that says the issuer is no address, "any:<whose>" for the
 * "any issuer" text. Undefined when the row shows nothing (a native amount).
 */
const shownBy = (row: string, element: any): string | undefined => {
    const [id] = testIdsOf(renderer.create(element).root);
    if (!id) return undefined;
    if (id === `amount-mpt-${row}`) return 'mpt';
    if (id === `amount-issuer-invalid-${row}`) return 'invalid';
    if (id === `amount-any-issuer-${row}`) return `any:${element.props.anyIssuerOf}`;
    return id.replace(`amount-issuer-${row}-`, '');
};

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
        // row -> what the row shows (see shownBy); a row that shows nothing (a native amount) is left out
        issuers: Object.fromEntries(
            tree
                .filter((el) => el.type === AmountIssuer)
                .map((el) => [el.props.row, shownBy(el.props.row, el)])
                .filter(([, shown]) => shown !== undefined),
        ) as Record<string, string>,
        testIds: tree.filter((el) => typeof el.props.testID === 'string').map((el) => el.props.testID as string),
        // the "any issuer" text is for a Payment only: no other type has such a value
        anyIssuer: tree.filter((el) => el.type === AmountIssuer && el.props.anyIssuerOf).length,
        accounts: tree.filter((el) => el.type === AccountElement).map((el) => el.props.address),
        // the currency codes that the warning names
        warned: tree
            .filter((el) => el.type === SameCodeWarning)
            .flatMap((el) => testIdsOf(renderer.create(el).root).length
                ? currencyCodesWithMoreIssuers(el.props.amounts) : []),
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
        const check = new CheckCreate({
            TransactionType: 'CheckCreate',
            Account: DESTINATION,
            SendMax: '5000000',
        } as any);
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

    const escrowOf = (Amount: unknown) =>
        new EscrowCreate({
            TransactionType: 'EscrowCreate',
            ...common,
            Destination: DESTINATION,
            FinishAfter: 800000000,
            Amount,
        } as any);

    it('EscrowCreate: nothing for a native amount', () => {
        expect(reviewOf(EscrowCreateTemplate, escrowOf('1000000')).issuers).toEqual({});
    });

    it('EscrowCreate: an MPT amount is not a bare number: the block of its issuance shows', () => {
        expect(reviewOf(EscrowCreateTemplate, escrowOf({ mpt_issuance_id: MPT_ID, value: '10' })).issuers).toEqual({
            amount: 'mpt',
        });
    });

    it.each([
        ['an empty issuer', ''],
        ['an issuer that is no address', 'not-an-address'],
        ['an issuer that is no text', { a: 1 }],
        ['an X-address with a tag', X_ADDRESS_WITH_TAG],
        ['hex in small letters (the ledger format takes capitals only)', ISSUER_A_HEX.toLowerCase()],
    ])('EscrowCreate: %s gives the row that says so, not a clean amount and not a crash', (_name, issuer) => {
        const transaction = escrowOf({ currency: 'USD', issuer, value: '5' });
        expect(reviewOf(EscrowCreateTemplate, transaction).issuers).toEqual({ amount: 'invalid' });
    });

    it.each([
        ['its 40 character hex form', ISSUER_A_HEX],
        ['its X-address', ISSUER_A_X],
    ])('EscrowCreate: an issuer in %s shows as the classic address', (_name, issuer) => {
        const transaction = escrowOf({ currency: 'USD', issuer, value: '5' });
        expect(reviewOf(EscrowCreateTemplate, transaction).issuers).toEqual({ amount: ISSUER_A });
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
        const { issuers, warned } = reviewOf(PaymentChannelClaimTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_A, balance: ISSUER_A });
        expect(warned).toEqual([]);
    });

    it('PaymentChannelClaim: warns when the amount and the balance name different issuers', () => {
        const transaction = new PaymentChannelClaim({
            TransactionType: 'PaymentChannelClaim',
            ...common,
            Channel: HASH,
            Amount: usd(ISSUER_A, '10'),
            Balance: usd(ISSUER_B, '4'),
        } as any);
        const { issuers, warned } = reviewOf(PaymentChannelClaimTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_A, balance: ISSUER_B });
        expect(warned).toEqual(['USD']);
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

    it('AMMBid: warns when the two bids name different pools (one pool token code, two issuers)', () => {
        const transaction = new AMMBid({
            TransactionType: 'AMMBid',
            ...common,
            Asset: { currency: 'XRP' },
            Asset2: { currency: 'USD', issuer: ISSUER_B },
            BidMin: lp('1'),
            BidMax: { currency: LP_CODE, issuer: ISSUER_A, value: '2' },
        } as any);
        expect(reviewOf(AMMBidTemplate, transaction).warned).toHaveLength(1);
    });

    it.each([
        ['AMMDeposit', AMMDeposit, AMMDepositTemplate, 'LPTokenOut'],
        ['AMMWithdraw', AMMWithdraw, AMMWithdrawTemplate, 'LPTokenIn'],
    ])('%s: the pool token is in the warning of the screen', (type, Transaction: any, Template, field) => {
        const transaction = new Transaction({
            TransactionType: type,
            ...common,
            Asset: { currency: 'XRP' },
            // a pool whose asset has the code of the pool token, from another account
            Asset2: { currency: LP_CODE, issuer: ISSUER_A },
            [field]: lp(),
        });
        expect(reviewOf(Template, transaction).warned).toHaveLength(1);
    });

    it.each([
        ['AMMBid', AMMBid, AMMBidTemplate],
        ['AMMVote', AMMVote, AMMVoteTemplate],
        ['AMMDelete', AMMDelete, AMMDeleteTemplate],
    ])('%s: warns for a pool of one code from two issuers', (type, Transaction: any, Template) => {
        const transaction = new Transaction({ TransactionType: type, ...common, ...assets, TradingFee: 10 });
        expect(reviewOf(Template, transaction).warned).toEqual(['USD']);
    });

    it('AMMCreate: a 40 character code and its short form are one code', () => {
        const transaction = new AMMCreate({
            TransactionType: 'AMMCreate',
            ...common,
            Amount: { currency: USD_HEX, issuer: ISSUER_A, value: '100' },
            Amount2: usd(ISSUER_B, '100'),
            TradingFee: 10,
        } as any);
        expect(reviewOf(AMMCreateTemplate, transaction).warned).toEqual(['USD']);
    });

    it('AMMCreate: one issuer in two forms is one issuer', () => {
        const transaction = new AMMCreate({
            TransactionType: 'AMMCreate',
            ...common,
            Amount: usd(ISSUER_A, '100'),
            Amount2: { currency: 'USD', issuer: ISSUER_A_X, value: '100' },
            TradingFee: 10,
        } as any);
        const { issuers, warned } = reviewOf(AMMCreateTemplate, transaction);
        expect(issuers).toEqual({ amount: ISSUER_A, amount2: ISSUER_A });
        expect(warned).toEqual([]);
    });

    it('AMMWithdraw: warns when an amount names another issuer than the asset of the pool', () => {
        const transaction = new AMMWithdraw({
            TransactionType: 'AMMWithdraw',
            ...common,
            Asset: { currency: 'XRP' },
            Asset2: { currency: 'USD', issuer: ISSUER_B },
            Amount: usd(ISSUER_A, '10'),
        } as any);
        expect(reviewOf(AMMWithdrawTemplate, transaction).warned).toEqual(['USD']);
    });

    it('AMMClawback: warns when the amount names another issuer than the asset', () => {
        const transaction = new AMMClawback({
            TransactionType: 'AMMClawback',
            ...common,
            Holder: DESTINATION,
            Asset: { currency: 'USD', issuer: OWNER },
            Asset2: { currency: 'XRP' },
            Amount: usd(ISSUER_B, '10'),
        } as any);
        expect(reviewOf(AMMClawbackTemplate, transaction).warned).toEqual(['USD']);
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

    describe('NFTokenAcceptOffer: one warning for the two offers and the broker fee', () => {
        const accept = (fee?: unknown) =>
            new NFTokenAcceptOffer({
                TransactionType: 'NFTokenAcceptOffer',
                ...common,
                NFTokenSellOffer: HASH,
                NFTokenBuyOffer: HASH_2,
                NFTokenBrokerFee: fee,
            } as any);

        it.each([
            ['the sell offer and the buy offer', { sellAmount: usd(ISSUER_A), buyAmount: usd(ISSUER_B) }, undefined],
            ['an offer and the broker fee', { sellAmount: usd(ISSUER_A) }, usd(ISSUER_B, '1')],
        ])('warns when %s name different issuers', (_name, state, fee) => {
            expect(reviewOf(NFTokenAcceptOfferTemplate, accept(fee), state).warned).toEqual(['USD']);
        });

        it('does not warn for one issuer, and not before an offer is read from the ledger', () => {
            const one = { sellAmount: usd(ISSUER_A), buyAmount: usd(ISSUER_A, '11') };
            expect(reviewOf(NFTokenAcceptOfferTemplate, accept(usd(ISSUER_A, '1')), one).warned).toEqual([]);
            expect(reviewOf(NFTokenAcceptOfferTemplate, accept(usd(ISSUER_A, '1'))).warned).toEqual([]);
        });

        it('gets the amount of each offer from the offer block', () => {
            const view = new NFTokenAcceptOfferTemplate({
                source: { address: OWNER },
                transaction: accept(),
                payload: {},
            } as any);
            const set = jest.spyOn(view, 'setState').mockImplementation(() => undefined);
            const offers = elements(view.render()).filter((el) => el.type === NFTokenOfferTemplate);
            expect(offers.map((el) => el.props.nfTokenOffer)).toEqual([HASH, HASH_2]);
            offers[0].props.onAmount(usd(ISSUER_A));
            offers[1].props.onAmount(usd(ISSUER_B));
            expect(set.mock.calls).toEqual([[{ sellAmount: usd(ISSUER_A) }], [{ buyAmount: usd(ISSUER_B) }]]);
        });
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

    it('the offer block gives the amount of its offer to the review when the offer is read', async () => {
        (LedgerService.getLedgerEntry as jest.Mock).mockResolvedValue({
            node: {
                LedgerEntryType: 'NFTokenOffer',
                Owner: DESTINATION,
                NFTokenID: HASH_2,
                Amount: usd(ISSUER_A, '25'),
                Flags: 1,
            },
        });
        const onAmount = jest.fn();
        let tree: renderer.ReactTestRenderer;
        await act(async () => {
            // "created in the Batch": the block reads nothing by itself, the test starts the read
            tree = renderer.create(
                <NFTokenOfferTemplate
                    source={{ address: OWNER } as any}
                    nfTokenOffer={HASH}
                    createdInBatch
                    onAmount={onAmount}
                />,
            );
        });
        await act(async () => {
            await (tree!.getInstance() as any).fetchObject();
        });
        expect(onAmount).toHaveBeenCalledTimes(1);
        expect(onAmount.mock.calls[0][0]).toMatchObject({ currency: 'USD', issuer: ISSUER_A, value: '25' });
    });

    it.each([
        ['the ledger has no such offer', () => Promise.resolve({ error: 'entryNotFound' })],
        ['the read fails', () => Promise.reject(new Error('no connection'))],
    ])('the offer block says that it has no amount when %s', async (_name, answer) => {
        (LedgerService.getLedgerEntry as jest.Mock).mockImplementation(answer);
        const onAmount = jest.fn();
        let tree: renderer.ReactTestRenderer;
        await act(async () => {
            tree = renderer.create(
                <NFTokenOfferTemplate
                    source={{ address: OWNER } as any}
                    nfTokenOffer={HASH}
                    createdInBatch
                    onAmount={onAmount}
                />,
            );
        });
        await act(async () => {
            await (tree!.getInstance() as any).fetchObject();
        });
        expect(onAmount.mock.calls).toEqual([[undefined]]);
    });

    it('NFTokenAcceptOffer: an offer that could not be read gives no warning and no stop', () => {
        const transaction = new NFTokenAcceptOffer({
            TransactionType: 'NFTokenAcceptOffer',
            ...common,
            NFTokenSellOffer: HASH,
            NFTokenBuyOffer: HASH_2,
            NFTokenBrokerFee: usd(ISSUER_B, '1'),
        } as any);
        const state = { sellAmount: undefined, buyAmount: undefined };
        const { warned, issuers } = reviewOf(NFTokenAcceptOfferTemplate, transaction, state);
        expect(warned).toEqual([]);
        expect(issuers).toEqual({ brokerfee: ISSUER_B });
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
    it('an issued token: the holder is the `issuer` of the amount, the issuer is the account that signs', () => {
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

    it('an MPT: the Holder field, and the block of the issuance under the amount', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            ...common,
            Holder: DESTINATION,
            Amount: { mpt_issuance_id: MPT_ID, value: '10' },
        } as any);
        const { issuers, accounts, testIds } = reviewOf(ClawbackTemplate, transaction);
        expect(accounts).toEqual([DESTINATION]);
        expect(issuers).toEqual({ amount: 'mpt' });
        expect(testIds).not.toContain('clawback-holder-field');
    });

    it('an issued token with a Holder field: the holder stays the `issuer` of the amount', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            ...common,
            Holder: ISSUER_B,
            Amount: usd(DESTINATION, '10'),
        } as any);
        const { issuers, accounts, testIds } = reviewOf(ClawbackTemplate, transaction);
        // the account that loses the tokens, not the Holder field
        expect(accounts).toEqual([DESTINATION]);
        expect(issuers).toEqual({ amount: OWNER });
        // the Holder field is on screen as a field of its own
        expect(testIds).toContain('clawback-holder-field');
    });

    it('an issued token in a request without an Account: the account that signs is the issuer', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            Fee: '12',
            Sequence: 7,
            Amount: usd(DESTINATION, '10'),
        } as any);
        const { issuers, accounts } = reviewOf(ClawbackTemplate, transaction);
        expect(transaction.Account).toBeUndefined();
        expect(accounts).toEqual([DESTINATION]);
        // never the holder as the issuer
        expect(issuers).toEqual({ amount: OWNER });
    });

    it.each([
        ['an issued token with an empty issuer', { Amount: { currency: 'USD', issuer: '', value: '1' } }],
        ['an issued token whose issuer is no address', { Amount: { currency: 'USD', issuer: 'nobody', value: '1' } }],
        ['an MPT with an empty Holder', { Holder: '', Amount: { mpt_issuance_id: MPT_ID, value: '1' } }],
        ['an MPT without a Holder', { Amount: { mpt_issuance_id: MPT_ID, value: '1' } }],
    ])('%s: the review says that the holder is no address', (_name, fields) => {
        const transaction = new Clawback({ TransactionType: 'Clawback', ...common, ...fields } as any);
        const { accounts, testIds } = reviewOf(ClawbackTemplate, transaction);
        expect(accounts).toEqual([]);
        expect(testIds).toContain('clawback-holder-invalid');
    });

    it('an amount with the native code and an issuer: the issuer still shows as the holder', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            ...common,
            Amount: { currency: 'XRP', issuer: DESTINATION, value: '5' },
        } as any);
        expect(reviewOf(ClawbackTemplate, transaction).accounts).toEqual([DESTINATION]);
    });

    it('a request without an Amount: the review says so and does not stop', () => {
        const transaction = new Clawback({ TransactionType: 'Clawback', ...common } as any);
        let result: ReturnType<typeof reviewOf>;
        expect(() => {
            result = reviewOf(ClawbackTemplate, transaction);
        }).not.toThrow();
        expect(result!.testIds).toContain('clawback-no-amount');
        expect(result!.issuers).toEqual({});
    });

    it('a holder in the hex form shows as the classic address', () => {
        const transaction = new Clawback({
            TransactionType: 'Clawback',
            ...common,
            Amount: { currency: 'USD', issuer: ISSUER_A_HEX, value: '1' },
        } as any);
        expect(reviewOf(ClawbackTemplate, transaction).accounts).toEqual([ISSUER_A]);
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
        ['an empty issuer', ''],
        ['an issuer that is no address', 'nobody'],
    ])('an issued amount with %s is no clean row: it says that the issuer is no address', (_name, issuer) => {
        const view = new RemitTemplate({
            source: { address: OWNER },
            transaction: remit([{ currency: 'USD', issuer, value: '1' }]),
            payload: {},
        } as any);
        const tree = elements(view.render());
        const rows = tree.filter((el) => el.type === AmountIssuer);
        expect(rows.map((el) => shownBy(el.props.row, el))).toEqual(['invalid']);
        // not the row of a native amount, and no token block of an issuer
        expect(tree.filter((el) => el.props.testID === 'remit-native-amount')).toHaveLength(0);
        expect(tree.filter((el) => el.type === CurrencyElement)).toHaveLength(0);
    });

    it('an issuer in the hex form shows as the classic address', () => {
        const view = new RemitTemplate({
            source: { address: OWNER },
            transaction: remit([{ currency: 'USD', issuer: ISSUER_A_HEX, value: '1' }]),
            payload: {},
        } as any);
        const tree = elements(view.render());
        expect(tree.filter((el) => el.type === CurrencyElement).map((el) => el.props.issuer)).toEqual([ISSUER_A]);
    });

    it('a native amount keeps its own row', () => {
        const view = new RemitTemplate({
            source: { address: OWNER },
            transaction: remit(['1000000']),
            payload: {},
        } as any);
        const tree = elements(view.render());
        expect(tree.filter((el) => el.props.testID === 'remit-native-amount')).toHaveLength(1);
        expect(tree.filter((el) => el.type === AmountIssuer)).toHaveLength(0);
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
    // row -> what the row shows: the classic address, "mpt" or "invalid"
    const blocks = (view: renderer.ReactTestRenderer) =>
        Object.fromEntries(
            view.root.findAllByType(AmountIssuer).map((node) => {
                const [id] = testIdsOf(node);
                const { row } = node.props;
                if (id === `amount-mpt-${row}`) return [row, 'mpt'];
                if (id === `amount-issuer-invalid-${row}`) return [row, 'invalid'];
                return [row, String(id).replace(`amount-issuer-${row}-`, '')];
            }),
        );
    const warnedIn = (view: renderer.ReactTestRenderer) =>
        view.root.findAllByProps({ testID: 'amount-same-code-warning' }).length > 0;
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
        expect(warnedIn(view)).toBe(true);
    });

    it('does not warn for one issuer', () => {
        const view = fieldsOf([
            { name: 'Amount', value: usd(ISSUER_A) },
            { name: 'Amount2', value: usd(ISSUER_A, '2') },
        ]);
        expect(warnedIn(view)).toBe(false);
    });

    it.each([
        ['an issuer without a currency code', { issuer: ISSUER_A, value: '1' }],
        ['an account field with another name', { currency: 'USD', Owner: ISSUER_A }],
    ])('adds no account block for %s', (_name, value) => {
        expect(blocks(fieldsOf([{ name: 'Field', value }]))).toEqual({});
    });

    it.each([
        ['an empty issuer', ''],
        ['an issuer that is no address', 'not-an-address'],
        ['an issuer that is no text', { a: 1 }],
        ['an issuer that is nothing', null],
    ])('says that the issuer is no address for %s', (_name, issuer) => {
        const view = fieldsOf([{ name: 'Amount', value: { currency: 'USD', issuer, value: '1' } }]);
        expect(Object.values(blocks(view))).toEqual(['invalid']);
        const texts = shown(view);
        expect(texts).toContain(Localize.t('global.invalidAddress'));
    });

    it.each([
        ['40 characters of hex', ISSUER_A_HEX],
        ['an X-address', ISSUER_A_X],
    ])('shows an issuer in the form of %s as the classic address, and counts it as that issuer', (_name, issuer) => {
        const view = fieldsOf([
            { name: 'Amount', value: { currency: 'USD', issuer, value: '1' } },
            // the same account as a classic address: one issuer, no warning
            { name: 'SendMax', value: usd(ISSUER_A) },
        ]);
        expect(blocks(view)).toEqual({ 'field-Amount.issuer': ISSUER_A, 'field-SendMax.issuer': ISSUER_A });
        expect(warnedIn(view)).toBe(false);
        // another issuer in that form does count
        const other = fieldsOf([
            { name: 'Amount', value: { currency: 'USD', issuer, value: '1' } },
            { name: 'SendMax', value: usd(ISSUER_B) },
        ]);
        expect(warnedIn(other)).toBe(true);
    });

    it('shows the issuer of an MPT issuance under its id', () => {
        const view = fieldsOf([{ name: 'Amount', value: { mpt_issuance_id: MPT_ID, value: '10' } }]);
        expect(blocks(view)).toEqual({ 'field-Amount.mpt_issuance_id': 'mpt' });
        expect(view.root.findAllByType(AccountElement).map((node) => node.props.address)).toEqual([
            issuerOfMptIssuance(MPT_ID),
        ]);
        // the id is in the row of the field: the block does not show it a second time
        expect(shown(view).filter((text) => text === MPT_ID)).toHaveLength(1);
    });

    it('does not take the steps of a payment path as amounts: a block, no warning', () => {
        const view = fieldsOf([
            {
                name: 'Paths',
                value: [[{ currency: 'USD', issuer: ISSUER_A }, { currency: 'USD', issuer: ISSUER_B }]],
            },
        ]);
        expect(blocks(view)).toEqual({
            'field-Paths[0][0].issuer': ISSUER_A,
            'field-Paths[0][1].issuer': ISSUER_B,
        });
        expect(warnedIn(view)).toBe(false);
    });

    describe('with the amounts of the screen above it', () => {
        // a transaction type with a screen: its own Amount, and one field that the screen does not have
        class WithScreen {
            static Fields = { Amount: { type: AmountField }, Asset: { type: IssueField } };

            Amount: unknown;

            Asset: unknown;

            ExtraFields: { name: string; value: unknown }[];

            constructor(amount: unknown, asset: unknown, extra: { name: string; value: unknown }[]) {
                this.Amount = amount;
                this.Asset = asset;
                this.ExtraFields = extra;
            }
        }
        const reviewWith = (amount: unknown, asset: unknown, extra: { name: string; value: unknown }[]) =>
            renderer.create(<ExtraFields transaction={new WithScreen(amount, asset, extra) as any} />);

        it('warns when a field has the code of an amount of the screen from another issuer', () => {
            const view = reviewWith(usd(ISSUER_A), undefined, [{ name: 'SendMax', value: usd(ISSUER_B) }]);
            expect(warnedIn(view)).toBe(true);
        });

        it('warns for the asset of the screen too', () => {
            const view = reviewWith(undefined, { currency: 'USD', issuer: ISSUER_A }, [
                { name: 'SendMax', value: usd(ISSUER_B) },
            ]);
            expect(warnedIn(view)).toBe(true);
        });

        it('does not warn for the same issuer', () => {
            const view = reviewWith(usd(ISSUER_A), undefined, [{ name: 'SendMax', value: usd(ISSUER_A, '2') }]);
            expect(warnedIn(view)).toBe(false);
        });

        it('warns also when the screen has that code from two issuers already: no part waits for another', () => {
            const view = reviewWith(usd(ISSUER_A), { currency: 'USD', issuer: ISSUER_B }, [
                { name: 'SendMax', value: usd(ISSUER_B) },
            ]);
            expect(warnedIn(view)).toBe(true);
        });

        it('does not warn for a code that only the screen has (that is for the warning of the screen)', () => {
            const view = reviewWith(usd(ISSUER_A), { currency: 'USD', issuer: ISSUER_B }, [
                { name: 'SendMax', value: { currency: 'EUR', issuer: ISSUER_B, value: '1' } },
            ]);
            expect(warnedIn(view)).toBe(false);
        });
    });

    it('adds no account block for a plain text or a native amount', () => {
        const view = fieldsOf([
            { name: 'Amount', value: '1000000' },
            { name: 'Issuer', value: ISSUER_A },
        ]);
        expect(blocks(view)).toEqual({});
    });
});

describe('classicIssuer: the issuer in each form that the ledger format takes', () => {
    it('gives the classic address for a classic address, its hex form and its X-address', () => {
        expect(classicIssuer(ISSUER_A)).toBe(ISSUER_A);
        expect(classicIssuer(ISSUER_A_HEX)).toBe(ISSUER_A);
        expect(classicIssuer(ISSUER_A_X)).toBe(ISSUER_A);
    });

    it.each([
        ['an empty text', ''],
        ['a text that is no address', 'not-an-address'],
        ['an address with a wrong check', `${ISSUER_A.slice(0, -1)}x`],
        ['hex in small letters', ISSUER_A_HEX.toLowerCase()],
        ['hex of another length', ISSUER_A_HEX.slice(2)],
        ['an X-address with a tag', X_ADDRESS_WITH_TAG],
        ['an object', { a: 1 }],
        ['a number', 5],
        ['nothing', undefined],
    ])('gives nothing for %s', (_name, value) => {
        expect(classicIssuer(value)).toBeUndefined();
    });
});

describe('The issuer row (the real row)', () => {
    const idsOf = (element: any) => testIdsOf(renderer.create(element).root);
    const textsOf = (element: any) =>
        renderer
            .create(element)
            .root.findAllByType(Text)
            .map((node) => ([] as any[]).concat(node.props.children).join(''));

    it.each([
        ['hex', ISSUER_A_HEX],
        ['an X-address', ISSUER_A_X],
    ])('shows the account block of the classic address for an issuer in %s', (_name, issuer) => {
        const view = renderer.create(<AmountIssuer row="amount" issuer={issuer} amount={usd(issuer)} />);
        expect(view.root.findByType(AccountElement).props.address).toBe(ISSUER_A);
        expect(testIdsOf(view.root)).toEqual([`amount-issuer-amount-${ISSUER_A}`]);
    });

    it.each([
        ['an empty issuer', '', undefined],
        ['an issuer that is no address', 'not-an-address', 'not-an-address'],
        ['an issuer that is no text', { a: 1 }, '{"a":1}'],
    ])('says "no valid address" for %s, with the value, and no account block', (_name, issuer, shownValue) => {
        const element = <AmountIssuer row="amount" issuer={issuer} amount={{ currency: 'USD', issuer }} />;
        expect(idsOf(element)).toEqual(['amount-issuer-invalid-amount']);
        expect(renderer.create(element).root.findAllByType(AccountElement)).toHaveLength(0);
        const texts = textsOf(element);
        expect(texts).toContain(Localize.t('global.invalidAddress'));
        if (shownValue) expect(texts).toContain(shownValue);
    });

    it('says so for an issued amount without an issuer field', () => {
        const element = <AmountIssuer row="amount" amount={{ currency: 'USD' }} />;
        expect(idsOf(element)).toEqual(['amount-issuer-invalid-amount']);
    });

    it('shows nothing for a native amount', () => {
        expect(renderer.create(<AmountIssuer row="amount" amount={{ currency: 'XRP' }} />).toJSON()).toBeNull();
        expect(renderer.create(<AmountIssuer row="amount" issuer={undefined} />).toJSON()).toBeNull();
    });

    it('shows the id of an MPT issuance and the issuer that the id holds', () => {
        const element = <AmountIssuer row="amount" amount={{ mpt_issuance_id: MPT_ID }} />;
        const view = renderer.create(element);
        expect(testIdsOf(view.root)).toEqual(['amount-mpt-amount']);
        expect(view.root.findByType(AccountElement).props.address).toBe(issuerOfMptIssuance(MPT_ID));
        const texts = textsOf(element);
        expect(texts).toEqual(expect.arrayContaining([Localize.t('global.mpTokenIssuanceID'), MPT_ID]));
    });

    it('does not show the id a second time when it is on screen already', () => {
        const element = <AmountIssuer row="amount" amount={{ mpt_issuance_id: MPT_ID }} mptIdShown />;
        expect(textsOf(element)).not.toContain(MPT_ID);
        expect(renderer.create(element).root.findAllByType(AccountElement)).toHaveLength(1);
    });

    it('says so for an MPT id that has not the form of one', () => {
        const element = <AmountIssuer row="amount" amount={{ mpt_issuance_id: 'ABC' }} />;
        expect(renderer.create(element).root.findAllByType(AccountElement)).toHaveLength(0);
        expect(textsOf(element)).toEqual(expect.arrayContaining(['ABC', Localize.t('global.invalidAddress')]));
    });

    it('the issuer of an MPT issuance is the account in the last 40 characters of the id', () => {
        expect(issuerOfMptIssuance(`00000001${ISSUER_A_HEX}`)).toBe(ISSUER_A);
        expect(issuerOfMptIssuance('ABC')).toBeUndefined();
        expect(issuerOfMptIssuance(undefined)).toBeUndefined();
    });
});

describe('currencyCodesWithMoreIssuers with issuers in other forms', () => {
    it('takes one account in two forms as one issuer', () => {
        expect(
            currencyCodesWithMoreIssuers([usd(ISSUER_A), usd(ISSUER_A_HEX), usd(ISSUER_A_X)]),
        ).toEqual([]);
    });

    it('counts an issuer in the hex form', () => {
        expect(currencyCodesWithMoreIssuers([usd(ISSUER_A_HEX), usd(ISSUER_B)])).toEqual(['USD']);
    });

    it('leaves out a value that is no issuer', () => {
        expect(
            currencyCodesWithMoreIssuers([
                usd(ISSUER_A),
                { currency: 'USD', issuer: '' },
                { currency: 'USD', issuer: {} },
            ]),
        ).toEqual([]);
    });
});

describe('SameCodeWarning for the codes of one part of the review', () => {
    const eur = (issuer: string) => ({ currency: 'EUR', issuer, value: '1' });

    it('warns for a code of that part, with the issuers of the whole review', () => {
        const view = renderer.create(
            <SameCodeWarning amounts={[usd(ISSUER_A), usd(ISSUER_B)]} onlyCodesOf={[usd(ISSUER_B)]} />,
        );
        expect(view.root.findAllByType(InfoMessage)).toHaveLength(1);
    });

    it('does not warn for a code that the part does not have', () => {
        const view = renderer.create(
            <SameCodeWarning amounts={[usd(ISSUER_A), usd(ISSUER_B), eur(ISSUER_A)]} onlyCodesOf={[eur(ISSUER_A)]} />,
        );
        expect(view.toJSON()).toBeNull();
        expect(currencyCodesWithMoreIssuers([usd(ISSUER_A), usd(ISSUER_B), eur(ISSUER_A)], [eur(ISSUER_A)])).toEqual(
            [],
        );
    });
});

describe('Accounts are compared in one canonical form', () => {
    it('gives one text for an address that comes in another text', () => {
        expect(ISSUER_A_OTHER_TEXT).not.toBe(ISSUER_A);
        expect(classicIssuer(ISSUER_A_OTHER_TEXT)).toBe(ISSUER_A);
        expect(classicAccount(ISSUER_A_OTHER_TEXT)).toBe(ISSUER_A);
    });

    it('takes the two texts as one issuer: no warning', () => {
        expect(currencyCodesWithMoreIssuers([usd(ISSUER_A), usd(ISSUER_A_OTHER_TEXT)])).toEqual([]);
        expect(currencyCodesWithMoreIssuers([usd(ISSUER_A_OTHER_TEXT), usd(ISSUER_B)])).toEqual(['USD']);
    });

    it('shows the account block with the canonical address', () => {
        const view = renderer.create(<AmountIssuer row="amount" amount={usd(ISSUER_A_OTHER_TEXT)} />);
        expect(view.root.findByType(AccountElement).props.address).toBe(ISSUER_A);
    });

    it('keeps the "any issuer" rule of a Payment for each form of the issuer, the sender and the destination', () => {
        // the issuer in another text, the sender as it is
        expect(anyIssuerOfPayment('sendmax', ISSUER_A_OTHER_TEXT, ISSUER_A, DESTINATION)).toBe('sender');
        // the sender in another text or in hex, the issuer as it is
        expect(anyIssuerOfPayment('sendmax', ISSUER_A, ISSUER_A_OTHER_TEXT, DESTINATION)).toBe('sender');
        expect(anyIssuerOfPayment('sendmax', ISSUER_A, ISSUER_A_HEX, DESTINATION)).toBe('sender');
        // the destination as an X-address, also with a tag (a destination can have one)
        expect(anyIssuerOfPayment('amount', ISSUER_A, OWNER, ISSUER_A_X)).toBe('destination');
        expect(anyIssuerOfPayment('delivermin', ISSUER_A, OWNER, X_ADDRESS_WITH_TAG)).toBe('destination');
        expect(anyIssuerOfPayment('amount', ISSUER_A_OTHER_TEXT, OWNER, ISSUER_A)).toBe('destination');
        // other accounts: no
        expect(anyIssuerOfPayment('sendmax', ISSUER_A, ISSUER_B, DESTINATION)).toBeUndefined();
        expect(anyIssuerOfPayment('amount', ISSUER_A, OWNER, 'nobody')).toBeUndefined();
    });

    it('an X-address with a tag is an account of the transaction, and no issuer', () => {
        expect(classicAccount(X_ADDRESS_WITH_TAG)).toBe(ISSUER_A);
        expect(classicIssuer(X_ADDRESS_WITH_TAG)).toBeUndefined();
    });
});
