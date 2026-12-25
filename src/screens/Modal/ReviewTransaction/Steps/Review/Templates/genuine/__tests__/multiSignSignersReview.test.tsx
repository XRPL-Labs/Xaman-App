/**
 * The review of a request for one of several signers: the signers that signed already (issue 733).
 * Each one has a row with its account. Before, each row had no account ("No name found").
 */
import React from 'react';
import { Text } from 'react-native';
import * as AccountLib from 'xrpl-accountlib';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';
import { AccountSet } from '@common/libs/ledger/transactions';
import Localize from '@locale';

import GlobalTemplate from '../Global';
import styles from '../../styles';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    LedgerService: {},
    BackendService: {},
    StyleService: {},
}));
jest.mock('@services/NetworkService');
jest.mock('@components/General', () => ({ InfoMessage: () => null, ServiceFeeSpendable: () => null }));
jest.mock('@components/Modules', () => ({
    AccountElement: () => null,
    FeePicker: () => null,
    ServiceFee: () => null,
    HooksExplainer: () => null,
}));
jest.mock('@components/Modules/HooksExplainer/HooksExplainer', () => ({ HookExplainerOrigin: {} }));
jest.mock('@store/repositories', () => ({ AccountRepository: {} }));
jest.mock('@common/utils/balance', () => ({ CalculateAvailableBalance: () => 100 }));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: {} }));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('../../styles', () => ({ label: { role: 'label' }, signersContainer: { role: 'signers' } }));
jest.mock('@theme/index', () => ({ AppStyles: {} }));

const address = (name: string) => String(AccountLib.derive.passphrase(`xaman-test-review-signers-${name}`).address);
const ACCOUNT = address('account');
const ONE = address('one');
const TWO = address('two');
const THREE = address('three');
const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;

const elements = (node: any): any[] =>
    React.Children.toArray(node).flatMap((child: any) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );
const text = (node: any): string =>
    React.Children.toArray(node)
        .map((child: any) => (React.isValidElement(child) ? text((child.props as any).children) : String(child)))
        .join('');
const signer = (Account: any, extra: Record<string, any> = {}) =>
    ({ Signer: { Account, SigningPubKey: 'AB', TxnSignature: 'CD', ...extra } });

const signerRows = (Signers?: unknown) => {
    const transaction = new AccountSet({
        TransactionType: 'AccountSet', Account: ACCOUNT, Sequence: 7, Fee: '12', SigningPubKey: '',
        ...(Signers === undefined ? {} : { Signers }),
    } as any);
    const view = new GlobalTemplate({
        transaction, payload: { isMultiSign: () => true }, source: { address: ONE }, setServiceFee: jest.fn(),
        canSendFee: jest.fn(), setTransaction: jest.fn(),
    } as any);
    const all = elements(view.renderSigners());
    return {
        notices: all.filter((el) => el.type === InfoMessage).map((el) => el.props.label),
        labels: all
            .filter((el) => el.type === Text && el.props.style === styles.label)
            .map((el) => text(el.props.children)),
        accounts: all.filter((el) => el.type === AccountElement).map((el) => el.props.address),
        keys: all.filter((el) => el.type === AccountElement).map((el) => el.key),
    };
};

describe('the review of a multi sign request: the signers that signed already', () => {
    it('a row with the account of each signer, in the order of the request', () => {
        const { labels, accounts, keys } = signerRows([signer(TWO), signer(ONE), signer(THREE)]);

        expect(labels).toStrictEqual([Localize.t('global.signers')]);
        expect(accounts).toStrictEqual([TWO, ONE, THREE]);
        expect(new Set(keys).size).toBe(3);
    });

    it('one signer: one row with its account (not a row without an account)', () => {
        expect(signerRows([signer(ONE)]).accounts).toStrictEqual([ONE]);
    });

    it('an X-address without a tag is shown as the classic address of that account', () => {
        const { accounts } = signerRows([signer(classicAddressToXAddress(ONE, false, false)), signer(TWO)]);
        expect(accounts).toStrictEqual([ONE, TWO]);
    });

    it('an entry that names no valid account has no row: it is not a signer, and not in the signed transaction', () => {
        const { accounts } = signerRows([
            signer(ONE), signer(classicAddressToXAddress(TWO, 9, false)), signer(''), signer(undefined), signer(THREE),
        ]);
        expect(accounts).toStrictEqual([ONE, THREE]);
    });

    it.each([
        { entries: [signer(ONE), signer(classicAddressToXAddress(TWO, 12, false))], omitted: true },
        { entries: [signer('')], omitted: true },
        { entries: [signer(ONE), signer(TWO, { SourceTag: 0 })], omitted: true },
        { entries: [signer(classicAddressToXAddress(ONE, false, false))], omitted: false },
    ])('discloses omitted entries once (omitted = $omitted)', ({ entries, omitted }) => {
        expect(signerRows(entries).notices).toEqual(omitted ? [Localize.t('global.invalidSignersOmitted')] : []);
    });

    it('the same account in two entries: two rows (the request has it two times)', () => {
        const { accounts, keys } = signerRows([signer(ONE), signer(ONE, { TxnSignature: 'EF' })]);
        expect(accounts).toStrictEqual([ONE, ONE]);
        expect(new Set(keys).size).toBe(2);
    });

    it.each([['no signers', undefined], ['an empty list', []], ['only entries without an account', [signer('')]]])(
        '%s: no "Signers" part in the review', (_label, Signers) => {
            const { labels, accounts } = signerRows(Signers);
            expect(labels).toStrictEqual([]);
            expect(accounts).toStrictEqual([]);
        },
    );
});
