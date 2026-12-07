/**
 * MultiPressDetector: `onMultiPress` runs at press number `pressThreshold` of a series of fast presses
 * (issue 745: the developer settings open at 7 taps, not at 6).
 */
import React from 'react';
import { Text } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import MultiPressDetector, { MAX_PRESS_GAP_MS } from '../MultiPressDetector/MultiPressDetector';

describe('MultiPressDetector', () => {
    let now: number;
    let tree: ReactTestRenderer;
    let onMultiPress: jest.Mock;

    const mount = (pressThreshold?: number) => {
        act(() => {
            tree = renderer.create(
                <MultiPressDetector testID="taps" pressThreshold={pressThreshold} onMultiPress={onMultiPress}>
                    <Text>version</Text>
                </MultiPressDetector>,
            );
        });
    };

    const pressTarget = () =>
        tree.root.find((node) => node.props.testID === 'taps' && typeof node.props.onPress === 'function');

    // presses with `gap` ms between each press and the press before it
    const press = (times: number, gap = 100) => {
        const target = pressTarget();
        for (let i = 0; i < times; i++) {
            now += gap;
            act(() => target.props.onPress());
        }
    };

    beforeEach(() => {
        now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        onMultiPress = jest.fn();
    });

    afterEach(() => {
        act(() => tree.unmount());
        jest.restoreAllMocks();
    });

    it('runs at press 7 of a fast series, not before', () => {
        mount(7);
        press(6);
        expect(onMultiPress).not.toHaveBeenCalled();
        press(1);
        expect(onMultiPress).toHaveBeenCalledTimes(1);
    });

    it('does not run for 6 fast presses, also not some time later', () => {
        mount(7);
        press(6);
        now += 5000;
        expect(onMultiPress).not.toHaveBeenCalled();
    });

    it('a slow press starts a new series, and is press 1 of it', () => {
        mount(7);
        press(6);
        // press 7 comes too late: it is press 1 of a new series
        press(1, MAX_PRESS_GAP_MS);
        expect(onMultiPress).not.toHaveBeenCalled();
        press(5);
        expect(onMultiPress).not.toHaveBeenCalled();
        press(1);
        expect(onMultiPress).toHaveBeenCalledTimes(1);
    });

    it('takes presses that are just inside the longest gap', () => {
        mount(7);
        press(7, MAX_PRESS_GAP_MS - 1);
        expect(onMultiPress).toHaveBeenCalledTimes(1);
    });

    it('starts from zero after it ran: 7 more presses are needed for the next run', () => {
        mount(7);
        press(7);
        press(6);
        expect(onMultiPress).toHaveBeenCalledTimes(1);
        press(1);
        expect(onMultiPress).toHaveBeenCalledTimes(2);
    });

    it('counts presses that come in one batch, before React has rendered again', () => {
        mount(7);
        const target = pressTarget();
        act(() => {
            for (let i = 0; i < 7; i++) {
                now += 10;
                target.props.onPress();
            }
        });
        expect(onMultiPress).toHaveBeenCalledTimes(1);
    });

    it('has a threshold of 3 when none is given', () => {
        mount();
        press(2);
        expect(onMultiPress).not.toHaveBeenCalled();
        press(1);
        expect(onMultiPress).toHaveBeenCalledTimes(1);
    });
});
