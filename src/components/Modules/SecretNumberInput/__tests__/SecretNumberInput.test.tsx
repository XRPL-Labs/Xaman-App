/**
 * Secret numbers for screen reader users: one element per row, read digit by digit, always inside
 * the sensitive view (on Android 14+ only accessibility tools such as TalkBack can read it).
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import renderer from 'react-test-renderer';

import { SecurePinInput } from '@components/General';
import { SensitiveAccessibilityView } from '@components/General/SensitiveAccessibilityView';

import { AppFonts } from '@theme';

import SecretNumberInput from '../SecretNumberInput';
import SecretNumberRow from '../SecretNumberRow';

jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: jest.fn(() => ({ hapticFeedback: false })) },
}));

const SECRET = ['482917', '000000', '111111', '222222', '333333', '444444', '555555', '666666'];

describe('[SecretNumberInput] for screen readers', () => {
    it('reads the shown row as one element, digit by digit', () => {
        const tree = renderer.create(<SecretNumberInput secretNumbers={SECRET} currentRow={0} readonly />);

        const rows = tree.root.findAll(
            (node) => typeof node.type === 'string' && node.props.accessibilityValue?.text !== undefined,
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].props.accessible).toBe(true);
        expect(rows[0].props.accessibilityLabel).toBe('Secret numbers of row A');
        expect(rows[0].props.accessibilityValue).toEqual({ text: '4 8 2 9 1 7' });
    });

    it('keeps the secret inside the sensitive view', () => {
        const tree = renderer.create(<SecretNumberInput secretNumbers={SECRET} currentRow={2} readonly />);

        const sensitive = tree.root.findByType(SensitiveAccessibilityView);
        expect(sensitive.findAllByType(SecretNumberRow)).toHaveLength(8);

        const labelled = tree.root.findAll(
            (node) => typeof node.props.accessibilityValue?.text === 'string' && node.props.accessible,
        );
        labelled.forEach((node) => {
            let { parent } = node;
            let inside = false;
            while (parent) {
                if (parent.type === SensitiveAccessibilityView) inside = true;
                parent = parent.parent;
            }
            expect(inside).toBe(true);
        });
    });

    it('names the pin pad after the row being entered, not the passcode', () => {
        const tree = renderer.create(<SecretNumberInput currentRow={3} />);

        const pad = tree.root.findByType(SecurePinInput);
        expect(pad.props.accessibilityLabel).toBe('Secret numbers of row D');
        expect(pad.props.accessibilityHint).toBe('');
    });
});

// Issue 800: the zero of the mono font has a dot in the middle, and a reader can take it for an 8.
describe('[SecretNumberInput] font of the digits', () => {
    it('shows each digit in the font with a plain zero, with the same width for each digit', () => {
        const tree = renderer.create(<SecretNumberInput secretNumbers={SECRET} currentRow={1} readonly />);

        const digits = tree.root.findAll(
            (node) => typeof node.type === 'string' && /^1\.[0-5]$/.test(node.props.testID ?? ''),
        );
        expect(digits).toHaveLength(6);

        digits.forEach((digit) => {
            const style = StyleSheet.flatten(digit.props.style);
            expect(style.fontFamily).toBe(AppFonts.base.familyBold);
            expect(style.fontFamily).not.toBe(AppFonts.base.familyMonoBold);
            expect(style.fontFamily).not.toBe(AppFonts.base.familyMono);
            expect(style.fontVariant).toEqual(['tabular-nums']);
        });
    });
});

// The rows are 80 % as wide as the view around them. That view must take the full width of its parent:
// without it the bars of the rows shrink and the row letter is not in the centre.
describe('[SecretNumberInput] width of the rows that are shown', () => {
    it('gives the view around the rows the full width of its parent', () => {
        const tree = renderer.create(<SecretNumberInput secretNumbers={SECRET} currentRow={0} readonly />);

        const sensitive = tree.root.findByType(SensitiveAccessibilityView);
        expect(StyleSheet.flatten(sensitive.props.style)).toMatchObject({ alignSelf: 'stretch' });
    });
});

