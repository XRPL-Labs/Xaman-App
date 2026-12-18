import React from 'react';
import { StyleSheet, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import AccountPicker from '@components/Modules/AccountPicker/AccountPicker';
import NightPrint, { PrintOnCard, textRoom } from '../NightPrint';
import { accountPrint, themedPrint } from '../printPalette';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn() } }));

const dark = 0xff030a28;
const bright = 0xfffffd57;
// The picker card of a 390 point phone: 350 × 52, a hashicon that shows on the last 133 points.
const faded = (color: number, theme?: 'dark'): PrintOnCard => {
    const print = accountPrint(new Array(1024).fill(color))!;
    return {
        width: 350, height: 52, print: theme ? themedPrint(print, theme) : print,
        place: { left: 173, top: -97, side: 246, fade: 133 },
    };
};
const start = 350 - 133;
const middle = 350 - 133 / 2;

describe('room for the name and the address to the left of the artwork', () => {
    it('goes to the middle of the fade when the text colour stays readable there', () => {
        expect(textRoom(faded(bright), false)).toBeCloseTo(middle - 4);
        expect(textRoom(faded(dark, 'dark'), true)).toBeCloseTo(middle - 4);
    });

    it('stops earlier where the artwork takes the contrast of the text away', () => {
        const darkOnDark = textRoom(faded(dark), false);
        expect(darkOnDark).toBeLessThan(middle - 4);
        expect(darkOnDark).toBeGreaterThanOrEqual(start - 4);
        const lightOnBright = textRoom(faded(bright, 'dark'), true);
        expect(lightOnBright).toBeLessThan(middle - 4);
        expect(lightOnBright).toBeGreaterThanOrEqual(start - 4);
    });

    it('goes up to the visible ink of a contained logo', () => {
        const print = { ...accountPrint(new Array(1024).fill(bright))!, bounds: { x: 0.5, y: 0.5, size: 0.5 } };
        const logo: PrintOnCard = { width: 350, height: 52, print, place: { left: 243, top: -14, side: 81, fade: 0 } };
        expect(textRoom(logo, false)).toBeCloseTo(243 + 81 * 0.25 - 8);
        // the same logo while it still has its white paper: all of the square counts
        const onPaper = { ...logo, print: { ...print, paper: true } };
        expect(textRoom(onPaper, true)).toBeCloseTo(243 - 8);
        const cleaned = { ...logo, print: { ...print, paper: true, logo: 'png' } };
        expect(textRoom(cleaned, true)).toBeCloseTo(243 + 81 * 0.25 - 8);
    });
});

describe('the account picker of Send and Review', () => {
    const first = { address: 'rSenderWithALongAddress', label: 'Sender' };
    const accounts = [first, { address: 'rOther' }];
    const picker = (discreet?: boolean) => (
        <AccountPicker nightPrint="send" discreet={discreet} accounts={accounts} selectedItem={first} />
    );
    const width = (tree: renderer.ReactTestRenderer) => StyleSheet.flatten(
        tree.root.findAllByType(Text).find(text => text.props.children === first.address)!.props.style,
    ).maxWidth;

    it('gives the address the measured room, and never less than before', () => {
        let tree!: renderer.ReactTestRenderer;
        act(() => { tree = renderer.create(picker()); });
        try {
            expect(width(tree)).toBe('78%');
            const report = tree.root.findByType(NightPrint).props.onPrint;
            act(() => report(faded(bright)));
            expect(width(tree)).toBeCloseTo(middle - 4 - 11);
            // 78% of the column (card, less the paddings and the chevron) is the least
            act(() => report({ ...faded(bright), place: { left: 173, top: -97, side: 246, fade: 300 } }));
            expect(width(tree)).toBeCloseTo((350 - 13 - 40) * 0.78);
            act(() => report(undefined));
            expect(width(tree)).toBe('78%');
        } finally {
            act(() => tree.unmount());
        }
    });

    it('has no limit in discreet mode, where the card has no artwork', () => {
        let tree!: renderer.ReactTestRenderer;
        act(() => { tree = renderer.create(picker(true)); });
        try {
            expect(width(tree)).toBeUndefined();
        } finally {
            act(() => tree.unmount());
        }
    });
});
