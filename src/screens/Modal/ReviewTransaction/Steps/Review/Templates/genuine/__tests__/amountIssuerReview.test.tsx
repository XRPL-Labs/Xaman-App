/**
 * The review shows the issuer of each issued amount (issue 613).
 *
 * Two issuers can issue the same currency code. Before this change a Payment that spends "110 USD" of issuer A
 * and one that spends "110 USD" of issuer B gave the same review, while the signed transactions differ.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer from 'react-test-renderer';
import { libraries } from 'xrpl-accountlib';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';
import { OfferCreate, Payment } from '@common/libs/ledger/transactions';
import Localize from '@locale';

import PaymentTemplate from '../Payment';
import OfferCreateTemplate from '../OfferCreate';
import AmountIssuer, { anyIssuerOfPayment, currencyCodesWithMoreIssuers } from '../AmountIssuer';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    LedgerService: {},
    BackendService: {},
    StyleService: {},
}));
jest.mock('@services/NetworkService');
jest.mock('@components/General', () => ({
    AmountText: () => null,
    AmountInput: () => null,
    Button: () => null,
    InfoMessage: () => null,
}));
jest.mock('@components/Modules', () => ({
    AccountElement: () => null,
    MPTWidget: () => null,
    PaymentOptionsPicker: () => null,
}));
jest.mock('@store/repositories', () => ({}));
jest.mock('@common/utils/balance', () => ({ CalculateAvailableBalance: () => 100 }));
jest.mock('@screens/Send/Steps/Summary/styles', () => ({}));
jest.mock('../../styles', () => ({}));
jest.mock('@theme', () => ({ AppStyles: {} }));

const OWNER = 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY';
const DESTINATION = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const ISSUER_A = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';
const ISSUER_B = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const USD_HEX = '5553440000000000000000000000000000000000';
// "USD" with a space behind it, and "USD" with a zero width space in it: they look like "USD" on screen
const USD_SPACE_HEX = '5553442000000000000000000000000000000000';
const USD_ZERO_WIDTH_HEX = `${Buffer.from(`US${String.fromCharCode(0x200b)}D`, 'utf8').toString('hex').toUpperCase()}`.padEnd(40, '0');
// "USD" with a tag character behind it (outside the first plane), and two codes of one invisible character each
const USD_TAG_HEX = `${Buffer.from(`USD${String.fromCodePoint(0xe0041)}`, 'utf8').toString('hex').toUpperCase()}`.padEnd(40, '0');
const ZERO_WIDTH_SPACE_HEX = `${Buffer.from(String.fromCharCode(0x200b), 'utf8').toString('hex').toUpperCase()}`.padEnd(40, '0');
const ZERO_WIDTH_JOINER_HEX = `${Buffer.from(String.fromCharCode(0x200c), 'utf8').toString('hex').toUpperCase()}`.padEnd(40, '0');
// "USD" with a Cyrillic letter that looks like S: another alphabet, not seen as the same code
const USD_CYRILLIC_HEX = `${Buffer.from(`U${String.fromCharCode(0x0405)}D`, 'utf8').toString('hex').toUpperCase()}`.padEnd(40, '0');
const MPT_ID = '00000001'.padEnd(48, 'A');

const WARNING = (currency: string) => Localize.t('payload.sameCurrencyCodeDifferentIssuers', { currency });

const payment = {
    TransactionType: 'Payment',
    Account: OWNER,
    Destination: DESTINATION,
    Amount: { currency: 'USD', issuer: ISSUER_B, value: '100' },
    SendMax: { currency: 'USD', issuer: ISSUER_A, value: '110' },
    Fee: '12',
    Sequence: 7,
};

const elements = (node: any): any[] =>
    React.Children.toArray(node).flatMap((child: any) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );

const reviewOf = (changes: Record<string, unknown> = {}, state: Record<string, unknown> = {}) => {
    const transaction = new Payment({ ...payment, ...changes } as any);
    const signed = JSON.stringify(transaction.JsonForSigning);
    const view = new PaymentTemplate({
        source: { address: OWNER, balance: 100, lines: [] },
        transaction,
        payload: { isPathFinding: () => false },
    } as any);
    Object.assign(view.state, { account: OWNER }, state);
    const tree = elements(view.render());
    // the review is display only: what is signed does not change
    expect(JSON.stringify(transaction.JsonForSigning)).toBe(signed);
    const rows = tree.filter((el) => el.type === AmountIssuer);
    return {
        signed,
        // row -> issuer, or "any:<whose>" for the issuer values that mean any issuer; rows without issuer left out
        issuers: Object.fromEntries(
            rows
                .filter((el) => el.props.issuer)
                .map((el) => [el.props.row, el.props.anyIssuerOf ? `any:${el.props.anyIssuerOf}` : el.props.issuer]),
        ),
        warnings: tree
            .filter((el) => el.type === InfoMessage && el.props.type === 'warning')
            .map((el) => el.props.label),
    };
};

describe('currencyCodesWithMoreIssuers', () => {
    it('names a code that two issuers have', () => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: 'USD', issuer: ISSUER_A },
                { currency: 'USD', issuer: ISSUER_B },
            ]),
        ).toEqual(['USD']);
    });

    it('takes the code as the review shows it: a 40 character code and its short form are the same', () => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: USD_HEX, issuer: ISSUER_A },
                { currency: 'USD', issuer: ISSUER_B },
            ]),
        ).toEqual(['USD']);
    });

    it.each([
        ['a space behind the code', USD_SPACE_HEX],
        ['a zero width space in the code', USD_ZERO_WIDTH_HEX],
        ['a tag character behind the code', USD_TAG_HEX],
    ])('takes a code that only looks the same (%s) as the same', (_name, lookAlike) => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: lookAlike, issuer: ISSUER_A },
                { currency: 'USD', issuer: ISSUER_B },
            ]),
        ).toHaveLength(1);
    });

    it('takes two codes that are both invisible as the same', () => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: ZERO_WIDTH_SPACE_HEX, issuer: ISSUER_A },
                { currency: ZERO_WIDTH_JOINER_HEX, issuer: ISSUER_B },
            ]),
        ).toHaveLength(1);
    });

    it('does not put an invisible character in the text of the warning', () => {
        const [shown] = currencyCodesWithMoreIssuers([
            { currency: USD_ZERO_WIDTH_HEX, issuer: ISSUER_A },
            { currency: 'USD', issuer: ISSUER_B },
        ]);
        expect(shown).toBe('USD');
    });

    it('does not see a letter of another alphabet as the same letter (the issuer blocks are the answer there)', () => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: USD_CYRILLIC_HEX, issuer: ISSUER_A },
                { currency: 'USD', issuer: ISSUER_B },
            ]),
        ).toEqual([]);
    });

    it.each([
        ['one issuer', [{ currency: 'USD', issuer: ISSUER_A }, { currency: 'USD', issuer: ISSUER_A }]],
        ['different codes', [{ currency: 'USD', issuer: ISSUER_A }, { currency: 'EUR', issuer: ISSUER_B }]],
        ['codes that differ in case', [{ currency: 'USD', issuer: ISSUER_A }, { currency: 'usd', issuer: ISSUER_B }]],
        ['a native amount', [{ currency: 'XRP' }, { currency: 'USD', issuer: ISSUER_B }]],
        ['an MPT amount', [{ mpt_issuance_id: MPT_ID }, { currency: 'USD', issuer: ISSUER_B }]],
        ['no amounts', [undefined, undefined]],
    ])('names nothing for %s', (_name, amounts) => {
        expect(currencyCodesWithMoreIssuers(amounts as any)).toEqual([]);
    });
});

describe('anyIssuerOfPayment', () => {
    it('SendMax with the sender as issuer means any issuer', () => {
        expect(anyIssuerOfPayment('sendmax', OWNER, OWNER, DESTINATION)).toBe('sender');
        expect(anyIssuerOfPayment('sendmax', ISSUER_A, OWNER, DESTINATION)).toBeUndefined();
        expect(anyIssuerOfPayment('sendmax', DESTINATION, OWNER, DESTINATION)).toBeUndefined();
    });

    it('Amount and DeliverMin with the destination as issuer mean any issuer', () => {
        expect(anyIssuerOfPayment('amount', DESTINATION, OWNER, DESTINATION)).toBe('destination');
        expect(anyIssuerOfPayment('delivermin', DESTINATION, OWNER, DESTINATION)).toBe('destination');
        expect(anyIssuerOfPayment('amount', OWNER, OWNER, DESTINATION)).toBeUndefined();
        expect(anyIssuerOfPayment('amount', ISSUER_B, OWNER, DESTINATION)).toBeUndefined();
    });

    it('is nothing without an issuer', () => {
        expect(anyIssuerOfPayment('amount', undefined, OWNER, DESTINATION)).toBeUndefined();
    });
});

describe('Payment review', () => {
    it('shows the issuer of the delivered amount and of the Send Max, each in its own row', () => {
        expect(reviewOf().issuers).toEqual({ amount: ISSUER_B, sendmax: ISSUER_A });
    });

    it('gives another review when only the issuer of the Send Max differs (the case of the report)', () => {
        const first = reviewOf({ SendMax: { currency: 'USD', issuer: ISSUER_A, value: '110' } });
        const second = reviewOf({ SendMax: { currency: 'USD', issuer: ISSUER_B, value: '110' } });
        // two different signed transactions ...
        expect(first.signed).not.toBe(second.signed);
        // ... and now two different reviews
        expect(first.issuers.sendmax).toBe(ISSUER_A);
        expect(second.issuers.sendmax).toBe(ISSUER_B);
        expect(first.warnings).toEqual([WARNING('USD')]);
        expect(second.warnings).toEqual([]);
    });

    it('warns for a code that only looks the same', () => {
        const { warnings } = reviewOf({ Amount: { currency: USD_SPACE_HEX, issuer: ISSUER_B, value: '100' } });
        expect(warnings).toHaveLength(1);
    });

    it.each([
        ['one issuer for both amounts', { SendMax: { currency: 'USD', issuer: ISSUER_B, value: '110' } }],
        ['two currency codes', { SendMax: { currency: 'EUR', issuer: ISSUER_A, value: '110' } }],
        ['a native Send Max', { SendMax: '110000000' }],
        ['no Send Max', { SendMax: undefined }],
    ])('does not warn for %s', (_name, changes) => {
        expect(reviewOf(changes).warnings).toEqual([]);
    });

    it('says "any issuer" for a Send Max with the sender as issuer, and does not call it a second token', () => {
        const { issuers, warnings } = reviewOf({ SendMax: { currency: 'USD', issuer: OWNER, value: '110' } });
        expect(issuers).toEqual({ amount: ISSUER_B, sendmax: 'any:sender' });
        expect(warnings).toEqual([]);
    });

    it('says "any issuer" for an Amount with the destination as issuer', () => {
        const { issuers, warnings } = reviewOf({ Amount: { currency: 'USD', issuer: DESTINATION, value: '100' } });
        expect(issuers).toEqual({ amount: 'any:destination', sendmax: ISSUER_A });
        expect(warnings).toEqual([]);
    });

    it('takes the Account of the transaction as the sender, not the account that signs (multi sign)', () => {
        // the transaction is of ISSUER_A; OWNER only signs
        const asSigner = reviewOf({ Account: ISSUER_A, SendMax: { currency: 'USD', issuer: ISSUER_A, value: '110' } });
        expect(asSigner.issuers.sendmax).toBe('any:sender');
        const notTheSender = reviewOf({ Account: ISSUER_A, SendMax: { currency: 'USD', issuer: OWNER, value: '110' } });
        expect(notTheSender.issuers.sendmax).toBe(OWNER);
    });

    it('says "any issuer" for a minimum with the destination as issuer', () => {
        const { issuers } = reviewOf({
            Flags: 131072,
            DeliverMin: { currency: 'USD', issuer: DESTINATION, value: '90' },
        });
        expect(issuers.delivermin).toBe('any:destination');
    });

    it('shows the issuer of the minimum in the normal layout', () => {
        const { issuers } = reviewOf({
            Flags: 131072,
            DeliverMin: { currency: 'USD', issuer: ISSUER_B, value: '90' },
        });
        expect(issuers).toEqual({ amount: ISSUER_B, sendmax: ISSUER_A, delivermin: ISSUER_B });
    });

    it('shows the issuers in the layout that puts the minimum first', () => {
        // a partial payment whose limit is far above the minimum: minimum as the headline, the limit below
        const { issuers } = reviewOf({
            Flags: 131072,
            Amount: { currency: 'USD', issuer: ISSUER_B, value: '1000' },
            DeliverMin: { currency: 'USD', issuer: ISSUER_B, value: '90' },
        });
        expect(issuers).toEqual({ amount: ISSUER_B, sendmax: ISSUER_A, limit: ISSUER_B });
    });

    it('keeps the issuer row when the amount can be edited', () => {
        const { issuers } = reviewOf({ Amount: { currency: 'USD', issuer: ISSUER_B, value: '0' } });
        expect(issuers.amount).toBe(ISSUER_B);
    });

    it('does not warn about a Send Max that is not on screen (a chosen payment option)', () => {
        const { issuers, warnings } = reviewOf({}, { selectedPath: { paths_computed: [], source_amount: '1' } });
        expect(issuers).toEqual({ amount: ISSUER_B });
        expect(warnings).toEqual([]);
    });

    it('keeps the Send Max row and its warning in the minimum-first layout, also with a chosen payment option', () => {
        const { issuers, warnings } = reviewOf(
            {
                Flags: 131072,
                Amount: { currency: 'USD', issuer: ISSUER_B, value: '1000' },
                DeliverMin: { currency: 'USD', issuer: ISSUER_B, value: '90' },
            },
            { selectedPath: { paths_computed: [], source_amount: '1' } },
        );
        expect(issuers).toEqual({ amount: ISSUER_B, sendmax: ISSUER_A, limit: ISSUER_B });
        expect(warnings).toEqual([WARNING('USD')]);
    });

    it('shows no issuer row for a native amount', () => {
        expect(reviewOf({ Amount: '1000000', SendMax: undefined }).issuers).toEqual({});
    });

    // Issue 638 (audit of the follow-up): an issuer in another form, or a value that is no issuer
    describe('an issuer that is not a classic address', () => {
        // the row of the review for one amount, rendered as the real row
        const rowOf = (changes: Record<string, unknown>, row: string) => {
            const view = new PaymentTemplate({
                source: { address: OWNER, balance: 100, lines: [] },
                transaction: new Payment({ ...payment, ...changes } as any),
                payload: { isPathFinding: () => false },
            } as any);
            Object.assign(view.state, { account: OWNER });
            const [element] = elements(view.render()).filter((el) => el.type === AmountIssuer && el.props.row === row);
            const rendered = renderer.create(element);
            return {
                ids: Array.from(
                    new Set(
                        rendered.root
                            .findAll((node) => typeof node.props.testID === 'string')
                            .map((node) => node.props.testID as string),
                    ),
                ),
                accounts: rendered.root.findAllByType(AccountElement).map((node) => node.props.address),
            };
        };

        it.each([
            ['an empty text', ''],
            ['no text', { a: 1 }],
            ['no address', 'somebody'],
        ])('says so for a Send Max whose issuer is %s: no clean amount, and the review does not stop', (_n, issuer) => {
            const { ids, accounts } = rowOf({ SendMax: { currency: 'USD', issuer, value: '110' } }, 'sendmax');
            expect(ids).toEqual(['amount-issuer-invalid-sendmax']);
            expect(accounts).toEqual([]);
        });

        it('does not warn about a Send Max whose issuer is no address', () => {
            const view = new PaymentTemplate({
                source: { address: OWNER, balance: 100, lines: [] },
                transaction: new Payment({ ...payment, SendMax: { currency: 'USD', issuer: {}, value: '1' } } as any),
                payload: { isPathFinding: () => false },
            } as any);
            Object.assign(view.state, { account: OWNER });
            const warnings = elements(view.render()).filter(
                (el) => el.type === InfoMessage && el.props.type === 'warning',
            );
            expect(warnings).toHaveLength(0);
        });

        it.each([
            ['an empty text', ''],
            ['no text', { a: 1 }],
        ])('says so for an Amount whose issuer is %s', (_n, issuer) => {
            const { ids, accounts } = rowOf({ Amount: { currency: 'USD', issuer, value: '100' } }, 'amount');
            expect(ids).toEqual(['amount-issuer-invalid-amount']);
            expect(accounts).toEqual([]);
        });

        // an MPT Amount whose id has not the form of one
        const mptReview = (id: string, state: Record<string, unknown> = {}) => {
            const view = new PaymentTemplate({
                source: { address: OWNER, balance: 100, lines: [] },
                transaction: new Payment({
                    ...payment,
                    SendMax: undefined,
                    Amount: { mpt_issuance_id: id, value: '1' },
                } as any),
                payload: { isPathFinding: () => false },
            } as any);
            Object.assign(view.state, { account: OWNER }, state);
            let tree: any[] = [];
            expect(() => {
                tree = elements(view.render());
            }).not.toThrow();
            return {
                invalid: tree.filter((el) => el.props.testID === 'payment-mpt-issuer-invalid').length,
                accounts: tree.filter((el) => el.type === AccountElement).map((el) => el.props.address),
                errors: tree.filter((el) => el.type === InfoMessage && el.props.type === 'error').length,
            };
        };

        it('does not stop on an MPT Amount with an id that is too short: the issuer row says so', () => {
            expect(mptReview('00')).toEqual({ invalid: 1, accounts: [DESTINATION], errors: 0 });
        });

        it('an id of 48 characters that are no hex: the error of the read, and no stop', () => {
            // the screen first reads the issuance from the ledger; that read ends without one
            const read = mptReview('Z'.repeat(48), { mptIssuanceError: { error: 'entryNotFound' } });
            expect(read).toEqual({ invalid: 1, accounts: [DESTINATION], errors: 1 });
            // also when a node gives details for such an id, the issuer row does not stop the review
            const answered = mptReview('Z'.repeat(48), { mptIssuanceDetails: { AssetScale: 0 } });
            expect(answered).toEqual({ invalid: 1, accounts: [DESTINATION], errors: 0 });
        });

        it('keeps the requested fields visible when the issuance cannot be found and signing stays disabled', () => {
            const issuerHex = Buffer.from(libraries.rippleAddressCodec.decodeAccountID(ISSUER_A)).toString('hex');
            const id = `FFFFFFFF${issuerHex.toUpperCase()}`;
            const amount = { mpt_issuance_id: id, value: '9007199254740993' };
            const setReady = jest.fn();
            const view = new PaymentTemplate({
                source: { address: OWNER, balance: 100, lines: [] },
                transaction: new Payment({ ...payment, Amount: amount, SendMax: undefined, DestinationTag: 12 } as any),
                payload: { isPathFinding: () => false }, setReady,
            } as any);
            Object.assign(view.state, { mptLoading: false, mptIssuanceDetails: { AssetScale: 0 } });
            view.setIsReady();
            expect(setReady).toHaveBeenLastCalledWith(true);
            setReady.mockClear();
            Object.assign(view.state, { mptIssuanceDetails: undefined, mptIssuanceError: { error: 'entryNotFound' } });
            const tree = elements(view.render());
            expect(tree.filter((el) => el.type === AccountElement).map((el) => el.props.address))
                .toEqual([ISSUER_A, DESTINATION]);
            expect(tree.find((el) => el.props.address === DESTINATION)?.props.tag).toBe(12);
            const raw = tree.find((el) => el.props.testID === 'payment-mpt-requested-amount');
            expect(JSON.parse(raw?.props.children)).toEqual(amount);
            expect(tree.find((el) => el.type === InfoMessage)?.props.label).toContain(Localize.t('global.notFound'));
            view.setIsReady();
            expect(setReady).toHaveBeenCalledWith(false);
        });

        it('shows the block of the issuance for an MPT Send Max', () => {
            const { ids } = rowOf({ SendMax: { mpt_issuance_id: MPT_ID, value: '110' } }, 'sendmax');
            expect(ids).toEqual(['amount-mpt-sendmax']);
        });

        it('takes an account in its hex form as that account for the "any issuer" rule', () => {
            const ownerHex = Buffer.from(libraries.rippleAddressCodec.decodeAccountID(OWNER))
                .toString('hex')
                .toUpperCase();
            expect(ownerHex).toMatch(/^[0-9A-F]{40}$/);
            expect(anyIssuerOfPayment('sendmax', ownerHex, OWNER, DESTINATION)).toBe('sender');
            expect(anyIssuerOfPayment('amount', ownerHex, OWNER, DESTINATION)).toBeUndefined();
            expect(anyIssuerOfPayment('sendmax', { a: 1 }, OWNER, DESTINATION)).toBeUndefined();
        });
    });
});

describe('Offer review', () => {
    const offerOf = (changes: Record<string, unknown> = {}) => {
        const transaction = new OfferCreate({
            TransactionType: 'OfferCreate',
            Account: OWNER,
            TakerGets: { currency: 'USD', issuer: ISSUER_A, value: '110' },
            TakerPays: { currency: 'USD', issuer: ISSUER_B, value: '100' },
            Fee: '12',
            Sequence: 8,
            ...changes,
        } as any);
        const view = new OfferCreateTemplate({
            source: { address: OWNER, balance: 100, lines: [] },
            transaction,
            payload: { isPathFinding: () => false },
        } as any);
        const tree = elements(view.render());
        return {
            issuers: Object.fromEntries(
                tree
                    .filter((el) => el.type === AmountIssuer && el.props.issuer)
                    .map((el) => [el.props.row, el.props.issuer]),
            ),
            warnings: tree
                .filter((el) => el.type === InfoMessage && el.props.type === 'warning')
                .map((el) => el.props.label),
        };
    };

    it('shows the issuer of both sides and warns for one code from two issuers', () => {
        const { issuers, warnings } = offerOf();
        expect(issuers).toEqual({ takergets: ISSUER_A, takerpays: ISSUER_B });
        expect(warnings).toEqual([WARNING('USD')]);
    });

    it('shows one issuer row and no warning when the other side is the native asset', () => {
        const { issuers, warnings } = offerOf({ TakerPays: '100000000' });
        expect(issuers).toEqual({ takergets: ISSUER_A });
        expect(warnings).toEqual([]);
    });
});

describe('AmountIssuer', () => {
    it('shows nothing without an issuer', () => {
        expect(renderer.create(<AmountIssuer row="amount" />).toJSON()).toBeNull();
    });

    it('shows the regular account block for the issuer address', () => {
        const view = renderer.create(<AmountIssuer row="sendmax" issuer={ISSUER_A} currency="USD" />);
        const block = view.root.findByType(AccountElement);
        expect(block.props.address).toBe(ISSUER_A);
        expect(view.root.findAllByProps({ testID: `amount-issuer-sendmax-${ISSUER_A}` }).length).toBeGreaterThan(0);
    });

    it.each([
        ['sender', 'payload.amountIssuerAnySender'],
        ['destination', 'payload.amountIssuerAnyDestination'],
    ])('says in words that the issuer value means any issuer (%s), with no account block', (whose, key) => {
        const view = renderer.create(
            <AmountIssuer row="sendmax" issuer={OWNER} currency="USD" anyIssuerOf={whose as any} />,
        );
        expect(view.root.findAllByType(AccountElement)).toHaveLength(0);
        const texts = view.root.findAllByType(Text).map((node) => String(node.props.children));
        expect(texts).toContain(Localize.t(key, { currency: 'USD' }));
        expect(Localize.t(key, { currency: 'USD' })).toContain('USD');
    });
});
