/**
 * issue 804: the type of a TrustSet as the review header and the result screen show it. Both read it from
 * the same place; this test is for the wiring of the two screens.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import Localize from '@locale';

import { MutationsMixin } from '@common/libs/ledger/mixin';
import { TrustSet } from '@common/libs/ledger/transactions';
import trustSetTemplate from '@common/libs/ledger/transactions/genuine/__tests__/fixtures/TrustSetTx.json';

import AppInfo from '@components/Modules/ReviewTransaction/AppInfo/AppInfo';

import ResultStep from '../Steps/Result/ResultStep';

jest.mock('@services/NetworkService');

const { tx, meta }: any = trustSetTemplate;
const Mixed = MutationsMixin(TrustSet);
const line = { currency: { issuer: tx.LimitAmount.issuer, currencyCode: tx.LimitAmount.currency } };
const payload = {
    getApplicationIcon: () => 'https://example.test/app.png',
    getApplicationName: () => 'Test app',
    getCustomInstruction: (): string | undefined => undefined,
    getReturnURL: (): string | undefined => undefined,
};

describe('TrustSet: the type in the review header and on the result screen', () => {
    let tree: ReactTestRenderer | undefined;

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
    });

    const headerTexts = async (lines: object[]) => {
        const source = { address: tx.Account, lines };
        await act(async () => {
            tree = renderer.create(
                <AppInfo source={source as any} transaction={new Mixed(tx) as any} payload={payload as any} />,
            );
        });
        return tree!.root.findAllByType(Text).map((node) => node.props.children);
    };

    it('the header says "Add a token" for a token the account has no line for', async () => {
        const texts = await headerTexts([]);
        expect(texts).toContain(Localize.t('events.addATrustLine'));
        expect(texts).not.toContain(Localize.t('events.updatedATrustLine'));
    });

    it('the header says "Token Updated" for a token the account has a line for', async () => {
        const texts = await headerTexts([line]);
        expect(texts).toContain(Localize.t('events.updatedATrustLine'));
        expect(texts).not.toContain(Localize.t('events.addATrustLine'));
    });

    it('the result screen reads the result of the ledger, not what the review knew', () => {
        const transaction: any = new Mixed(tx);
        const source = { address: tx.Account, lines: [] };
        const context: any = { payload, source, transaction };
        const step: any = new ResultStep({}, context);
        step.context = context;

        // the review (no meta yet)
        expect(step.getTransactionLabel()).toEqual(Localize.t('events.addATrustLine'));
        // what `verify` does when the ledger has the transaction
        transaction._meta = meta;
        expect(step.getTransactionLabel()).toEqual(Localize.t('events.addedATrustLine'));
    });
});
