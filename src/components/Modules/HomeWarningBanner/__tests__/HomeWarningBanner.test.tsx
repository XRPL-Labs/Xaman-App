/**
 * The warning banner on Home. With a longer title (issue 567: "No back-up card configured (on this network)"
 * on Xahau), the longer one is shown only when it fits on one line; when it would break, the short title is
 * shown. The long title is never squeezed or cut off.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { HomeWarningBanner } from '../index';

const SHORT = 'No back-up card configured';
const LONG = 'No back-up card configured (on this network)';

const render = (props: Partial<React.ComponentProps<typeof HomeWarningBanner>> = {}) => {
    let tree: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            // eslint-disable-next-line react/jsx-props-no-spreading
            <HomeWarningBanner variant="orange" title={SHORT} subtitle="Tap to link" onPress={jest.fn()} {...props} />,
        );
    });
    return tree!;
};
const texts = (tree: TestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType('Text' as any).map((node) => node.props.children);
const title = (tree: TestRenderer.ReactTestRenderer) => tree.root.findByProps({ testID: 'home-backup-warning-title' });
const measure = (tree: TestRenderer.ReactTestRenderer) =>
    tree.root.findAllByProps({ testID: 'home-backup-warning-title-measure' }).filter((node) => node.type === 'Text');
const laidOut = (tree: TestRenderer.ReactTestRenderer, lines: number) => {
    act(() => {
        measure(tree)[0].props.onTextLayout({ nativeEvent: { lines: new Array(lines).fill({ text: 'x' }) } });
    });
};
const flat = (style: any): Record<string, unknown> => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

describe('without a longer title (every banner before issue 567, and the XRP Ledger)', () => {
    it('shows the title as it always did, with nothing to measure', () => {
        const tree = render();
        expect(texts(tree)).toEqual([SHORT, 'Tap to link']);
        expect(measure(tree)).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'home-backup-warning-title' })).toHaveLength(0);
    });
});

describe('with a longer title', () => {
    it('nothing is shown until the longer title is measured, so the text does not jump', () => {
        const tree = render({ longTitle: LONG });
        expect(measure(tree)).toHaveLength(1);
        expect(measure(tree)[0].props.children).toBe(LONG);
        expect(flat(title(tree).props.style).opacity).toBe(0);
        // the text that is measured is out of sight, and not for a screen reader
        expect(flat(measure(tree)[0].props.style)).toMatchObject({ position: 'absolute', opacity: 0 });
        expect(measure(tree)[0].props.accessible).toBe(false);
        expect(measure(tree)[0].props.importantForAccessibility).toBe('no-hide-descendants');
    });

    it('it fits on one line: the longer title is shown', () => {
        const tree = render({ longTitle: LONG });
        laidOut(tree, 1);
        expect(title(tree).props.children).toBe(LONG);
        expect(flat(title(tree).props.style).opacity).toBeUndefined();
        expect(measure(tree)).toHaveLength(0);
    });

    it.each([2, 3])('it would take %d lines (a small screen, a long language): the short title is shown', (lines) => {
        const tree = render({ longTitle: LONG });
        laidOut(tree, lines);
        expect(title(tree).props.children).toBe(SHORT);
        expect(flat(title(tree).props.style).opacity).toBeUndefined();
        expect(texts(tree)).not.toContain(LONG);
    });

    it('the title is never limited to one line or made smaller to fit', () => {
        const tree = render({ longTitle: LONG });
        laidOut(tree, 1);
        expect(title(tree).props.numberOfLines).toBeUndefined();
        expect(title(tree).props.adjustsFontSizeToFit).toBeUndefined();
    });

    it('another width (a fold, a split window): it is measured again', () => {
        const tree = render({ longTitle: LONG });
        const box = title(tree).parent!;
        act(() => box.props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
        laidOut(tree, 1);
        expect(title(tree).props.children).toBe(LONG);

        act(() => box.props.onLayout({ nativeEvent: { layout: { width: 180 } } }));
        expect(measure(tree)).toHaveLength(1);
        laidOut(tree, 2);
        expect(title(tree).props.children).toBe(SHORT);

        // the same width again: nothing to do
        act(() => box.props.onLayout({ nativeEvent: { layout: { width: 180 } } }));
        expect(measure(tree)).toHaveLength(0);
    });

    it('another text (another language, another network): it is measured again', () => {
        const tree = render({ longTitle: LONG });
        laidOut(tree, 1);
        act(() => {
            tree.update(
                <HomeWarningBanner variant="orange" title="Kort" longTitle="Kort (op dit netwerk)" subtitle="s"
                    onPress={jest.fn()} />,
            );
        });
        expect(measure(tree)).toHaveLength(1);
        laidOut(tree, 2);
        expect(title(tree).props.children).toBe('Kort');
    });

    it('the longer title goes away with the network: the plain title again', () => {
        const tree = render({ longTitle: LONG });
        laidOut(tree, 1);
        act(() => {
            tree.update(<HomeWarningBanner variant="orange" title={SHORT} subtitle="s" onPress={jest.fn()} />);
        });
        expect(texts(tree)).toEqual([SHORT, 's']);
    });
});
