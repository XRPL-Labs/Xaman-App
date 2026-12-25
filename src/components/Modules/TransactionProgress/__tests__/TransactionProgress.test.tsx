import React from 'react';
import { AccessibilityInfo, AppState, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import Localize from '@locale';

import TransactionProgress, { progressLayout } from '../TransactionProgress';

const screen = (verifying: boolean, network = 'Xahau Testnet') => (
    <TransactionProgress theme="dark" network={network} verifying={verifying} topInset={20} bottomInset={34} />
);

describe('transaction progress', () => {
    let tree: renderer.ReactTestRenderer;
    const advance = (ms: number) =>
        act(() => {
            jest.advanceTimersByTime(ms);
        });
    const copy = () => tree.root.findAllByType(Text).map((text) => text.props.children.replace(/\u00a0/g, ' '));

    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() });
        jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
        jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
        Localize.setLocale('en');
        act(() => {
            tree = renderer.create(screen(false));
        });
    });

    afterEach(() => {
        act(() => tree.unmount());
        jest.restoreAllMocks();
        jest.useRealTimers();
        Localize.setLocale('en');
    });

    it('keeps each introductory label for a second even when submission finishes early', () => {
        advance(400);
        act(() => tree.update(screen(true)));
        advance(599);
        expect(copy()).toEqual(['Signing', 'Xahau Testnet']);
        advance(1);
        expect(copy()).toEqual(['Submitting', 'Xahau Testnet']);
        advance(999);
        expect(copy()[0]).toBe('Submitting');
        advance(1);
        expect(copy()).toEqual(['Verifying', 'Waiting for Xahau Testnet to confirm.']);
        advance(60000);
        expect(copy()[0]).toBe('Verifying');
    });

    it('waits for the real verification step and allows a long localized caption to wrap', () => {
        advance(8000);
        expect(copy()[0]).toBe('Submitting');
        const network = 'XRP Ledger Community Development Testnet';
        Localize.setLocale('de');
        act(() => tree.update(screen(true, network)));
        expect(copy()).toEqual([Localize.t('send.verifying'), Localize.t('send.waitingForConfirmation', { network })]);
        expect(copy()[1]).toContain(network);
        expect(tree.root.findAllByType(Text)[1].props.children).toContain('Development\u00a0Testnet');
        expect(tree.root.findAllByType(Text)[1].props.numberOfLines).toBeUndefined();
    });

    it('clears both timers when a result or dismissal replaces the view early', () => {
        const clear = jest.spyOn(global, 'clearTimeout');
        act(() => tree.update(<Text>Result</Text>));
        expect(clear.mock.calls.length).toBeGreaterThanOrEqual(2);
        advance(3000);
        expect(copy()).toEqual(['Result']);
    });
});

describe('progress layout', () => {
    it.each([
        [320, 568],
        [430, 932],
        [338, 840],
        [674, 840],
    ])('centres the mark in a %i × %i pane', (width, height) => {
        const { top, center, unit } = progressLayout(width, height, 105, 20, 34);
        expect(center).toBe(height / 2);
        expect(378 * unit).toBeLessThan(width);
        expect(center + 250 * unit).toBeLessThan(top);
        expect(top + 105 + 34).toBeLessThan(height);
    });

    it('reserves space above the copy when it grows beyond the pane', () => {
        const { top, center, unit } = progressLayout(320, 480, 530, 20, 34);
        expect(unit).toBeGreaterThan(0);
        expect(center - 250 * unit).toBeGreaterThan(20);
        expect(center + 250 * unit).toBeLessThan(top);
    });
});
