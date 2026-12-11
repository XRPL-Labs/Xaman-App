/**
 * While the Batch widget looks its transactions up it shows a spinner. The look-up ends in one row of a
 * fixed height per transaction: the spinner keeps that height, so the widgets below do not move.
 */
import React from 'react';
import { StyleSheet } from 'react-native';

import BatchTransactions from '../BatchTransactions';

jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getTransaction: jest.fn() } }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissModal: jest.fn(), showModal: jest.fn() } }));
jest.mock('@theme', () => ({ AppStyles: {} }));
jest.mock('../styles', () => ({}));

const TransactionRow = () => null;
TransactionRow.Height = 64;

const elements = (node: React.ReactNode): React.ReactElement<any>[] =>
    React.Children.toArray(node).flatMap((child) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );

const widgetFor = (item: any, state: any, TransactionComponent: any = TransactionRow) => {
    const widget = new BatchTransactions({ item, account: { address: 'r' }, TransactionComponent } as any);
    Object.assign(widget.state, state);
    return widget;
};
const byTestId = (widget: BatchTransactions, testID: string) =>
    elements(widget.render()).filter((element) => element.props.testID === testID);
const rows = (widget: BatchTransactions) =>
    elements(widget.render()).filter((element) => element.type === TransactionRow);

describe('the Batch widget keeps the height of its rows while it loads', () => {
    const batch = { RawTransactions: [{}, {}, {}] };

    it('inner transactions: the spinner has the height of one row per transaction', () => {
        const widget = widgetFor(batch, { loadingInner: true });
        const holder = byTestId(widget, 'batch-inner-loading');

        expect(holder).toHaveLength(1);
        expect(StyleSheet.flatten(holder[0].props.style)).toEqual({ minHeight: 3 * 64 });
        expect(rows(widget)).toHaveLength(0);
    });

    it('inner transactions, loaded: one row per transaction and no spinner', () => {
        const innerTransactions = batch.RawTransactions.map((_, index) => ({
            transaction: {}, hash: `H${index}`, index, found: true,
        }));
        const widget = widgetFor(batch, { loadingInner: false, innerTransactions });

        expect(byTestId(widget, 'batch-inner-loading')).toHaveLength(0);
        expect(rows(widget)).toHaveLength(3);
    });

    it('the parent transaction: the spinner has the height of the one row', () => {
        const inner = { MetaData: { ParentBatchID: 'AB' } };
        const widget = widgetFor(inner, { loadingParent: true });
        const holder = byTestId(widget, 'batch-parent-loading');

        expect(holder).toHaveLength(1);
        expect(StyleSheet.flatten(holder[0].props.style)).toEqual({ minHeight: 64 });

        const loaded = widgetFor(inner, { loadingParent: false, parentTransaction: { hash: 'AB' } });
        expect(byTestId(loaded, 'batch-parent-loading')).toHaveLength(0);
        expect(rows(loaded)).toHaveLength(1);
    });

    it('the first render has the spinner already: the flags come from the transaction', () => {
        expect(byTestId(widgetFor(batch, {}), 'batch-inner-loading')).toHaveLength(1);
        expect(byTestId(widgetFor({ MetaData: { ParentBatchID: 'AB' } }, {}), 'batch-parent-loading')).toHaveLength(1);

        const plain = widgetFor({}, {});
        expect(plain.state.loadingInner).toBe(false);
        expect(plain.state.loadingParent).toBe(false);
    });

    it('a row component without a fixed height: nothing is reserved', () => {
        const Plain = () => null;
        const widget = widgetFor(batch, { loadingInner: true }, Plain);
        expect(StyleSheet.flatten(byTestId(widget, 'batch-inner-loading')[0].props.style)).toEqual({ minHeight: 0 });
    });
});
