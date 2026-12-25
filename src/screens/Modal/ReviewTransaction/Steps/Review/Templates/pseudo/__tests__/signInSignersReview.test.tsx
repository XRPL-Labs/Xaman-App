/**
 * The review of a sign-in request for one of several signers: the signers that signed already (issue 733).
 * Before, the review of a sign-in request had no rows for them (its template was an empty view).
 */
import React from 'react';
import renderer from 'react-test-renderer';
import { Text } from 'react-native';
import * as AccountLib from 'xrpl-accountlib';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';
import { SignIn } from '@common/libs/ledger/transactions/pseudo';
import Localize from '@locale';

import SignInTemplate from '../SignIn';
import styles from '../../styles';

jest.mock('@services/NetworkService');
jest.mock('@components/General', () => ({ InfoMessage: () => null }));
jest.mock('@components/Modules', () => ({ AccountElement: () => null }));
jest.mock('../../styles', () => ({ label: { role: 'label' }, signersContainer: { role: 'signers' } }));

const address = (name: string) => String(AccountLib.derive.passphrase(`xaman-test-signin-signers-${name}`).address);
const ONE = address('one');
const TWO = address('two');
const THREE = address('three');
const { classicAddressToXAddress } = AccountLib.libraries.rippleAddressCodec;

const signer = (Account: any, extra: Record<string, any> = {}) =>
    ({ Signer: { Account, SigningPubKey: 'AB', TxnSignature: 'CD', ...extra } });

const review = (Signers?: unknown, multiSign = true) => {
    const transaction = new SignIn({ ...(Signers === undefined ? {} : { Signers }) } as any);
    const props = { transaction, payload: { isMultiSign: () => multiSign }, source: { address: ONE } } as any;
    const { root } = renderer.create(React.createElement(SignInTemplate, props));
    return {
        notices: root.findAllByType(InfoMessage).map((el) => el.props.label),
        labels: root.findAllByType(Text).filter((el) => el.props.style === styles.label)
            .map((el) => [].concat(el.props.children).join('')),
        accounts: root.findAllByType(AccountElement).map((el) => el.props.address),
    };
};

describe('the review of a sign-in request with multi sign: the signers that signed already', () => {
    it('a row with the account of each signer, in the order of the request', () => {
        const { labels, accounts, notices } = review([signer(TWO), signer(ONE), signer(THREE)]);

        expect(labels).toStrictEqual([Localize.t('global.signers')]);
        expect(accounts).toStrictEqual([TWO, ONE, THREE]);
        expect(notices).toStrictEqual([]);
    });

    it('an X-address without a tag is shown as the classic address of that account', () => {
        expect(review([signer(classicAddressToXAddress(ONE, false, false)), signer(TWO)]).accounts)
            .toStrictEqual([ONE, TWO]);
    });

    it('an entry that names no valid account has no row, and the review says that an entry is left out', () => {
        const { accounts, notices } = review([
            signer(ONE), signer(classicAddressToXAddress(TWO, 9, false)), signer(''), signer(THREE, { SourceTag: 1 }),
        ]);

        expect(accounts).toStrictEqual([ONE]);
        expect(notices).toStrictEqual([Localize.t('global.invalidSignersOmitted')]);
    });

    it('a sign-in request that is not multi sign: the rows, and no line about an entry that is left out', () => {
        const { accounts, notices } = review([signer(ONE), signer('')], false);

        expect(accounts).toStrictEqual([ONE]);
        expect(notices).toStrictEqual([]);
    });

    it.each([
        ['no signers', undefined], ['an empty list', []],
    ])('%s: nothing in the review, as before', (_label, Signers) => {
        expect(review(Signers)).toStrictEqual({ notices: [], labels: [], accounts: [] });
    });
});
