/**
 * The placeholder of the NFToken card has the outer size of the loaded card: the content below the
 * card must not move when the token details come.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Animated, InteractionManager, StyleSheet, Text, ViewStyle } from 'react-native';

import BackendService from '@services/BackendService';

import { Truncate } from '@common/utils/string';
import { outerStyle, sizeTree } from '@common/utils/__tests__/helpers/outerSize';

import detailsStyles from '@components/Modules/MutationWidgets/styles';
import reviewStyles from '@screens/Modal/ReviewTransaction/Steps/Review/Templates/styles';
import objectStyles from '@screens/Modal/ReviewTransaction/Steps/Review/Templates/objects/styles';

import NFTokenElement from '../NFTokenElement';

jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getNFTDetails: jest.fn() } }));

const Id = '000827103B94ECBB7BF0A0A6ED62B3607801A27B65F4679F4AD1D4850000000C';
const Account = 'rtipboteEEZ6JkTNvcYgUZbiYyrV2W7DQ';

const details = jest.mocked(BackendService.getNFTDetails);
const never = () => new Promise(() => {}) as any;

interface Case {
    truncate?: boolean;
    containerStyle?: ViewStyle;
}

let tree: ReactTestRenderer;
const render = async ({ truncate, containerStyle }: Case) => {
    await act(async () => {
        tree = renderer.create(
            <NFTokenElement
                account={Account}
                nfTokenId={Id}
                truncate={truncate as boolean}
                containerStyle={containerStyle}
            />,
        );
    });
};
const state = async (props: Case, answer: any) => {
    details.mockReturnValue(answer);
    await render(props);
    const json = tree.toJSON();
    const texts = tree.root.findAllByType(Text).map((element) => element.props.children);
    act(() => tree.unmount());
    return { json, texts };
};
const loading = (props: Case) => state(props, never());
const loaded = (props: Case) =>
    state(props, Promise.resolve({ tokenData: { [Id]: { name: 'A token', image: 'https://x/y.png' } } }));

// every testID of a rendered tree
const testIds = (json: any): string[] =>
    [json]
        .flat()
        .flatMap((item: any) =>
            !item || typeof item === 'string' ? [] : [item.props?.testID, ...testIds(item.children)],
        )
        .filter(Boolean);

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Animated, 'sequence').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any);
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation(((task: () => void) => {
        task();
        return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() };
    }) as any);
});

// every container style that a screen gives to the card
const containers: [string, ViewStyle | undefined][] = [
    ['no container style', undefined],
    ['the details of a transaction', detailsStyles.nfTokenContainer as ViewStyle],
    ['the review of a transaction', reviewStyles.nfTokenContainer as ViewStyle],
    ['the review of a ledger object', objectStyles.nfTokenContainer as ViewStyle],
];

describe('the NFToken card: the placeholder has the size of the loaded card', () => {
    describe.each(containers)('%s', (_name, containerStyle) => {
        it.each([true, false])('truncate %s: the same container, picture, text column and lines', async (truncate) => {
            const before = await loading({ truncate, containerStyle });
            const after = await loaded({ truncate, containerStyle });

            expect(sizeTree(before.json)).toEqual(sizeTree(after.json));
            // the ID line of the placeholder holds the ID that the loaded card shows: the same number of lines
            expect(before.texts[1]).toBe(truncate ? Truncate(Id, 32) : Id);
            expect(after.texts[1]).toBe(before.texts[1]);
        });
    });

    it('the placeholder takes the padding of the container style', async () => {
        const details10 = await loading({ containerStyle: detailsStyles.nfTokenContainer as ViewStyle });
        expect(outerStyle(details10.json)).toMatchObject({ paddingVertical: 10, paddingHorizontal: 10 });

        // the review gives no side padding: the placeholder had the 20 of the card's own style
        const review = await loading({ truncate: false, containerStyle: reviewStyles.nfTokenContainer as ViewStyle });
        expect(outerStyle(review.json)).toMatchObject({ paddingHorizontal: 0 });
    });

    it('default truncate (the details of a transaction): one name line and one ID line in both states', async () => {
        const before = await loading({ containerStyle: detailsStyles.nfTokenContainer as ViewStyle });
        const after = await loaded({ containerStyle: detailsStyles.nfTokenContainer as ViewStyle });
        const lines = (json: typeof before.json) => sizeTree(json)[0].children[1].children.map((c) => c.numberOfLines);
        expect(lines(before.json)).toEqual([1, 1]);
        expect(lines(after.json)).toEqual([1, 1]);
    });

    it('the ID in the bar is not drawn and not read by a screen reader', async () => {
        details.mockReturnValue(never());
        await render({ truncate: false });
        const [nameLine, idLine] = tree.root.findAllByType(Text);
        // a text in the colour of the bar is not enough: the pulse (opacity) makes it readable on Android
        expect(StyleSheet.flatten(idLine.props.style).color).toBe('transparent');
        expect(idLine.props.accessibilityElementsHidden).toBe(true);
        expect(idLine.props.importantForAccessibility).toBe('no');
        // the name line is a run of spaces: it has nothing to draw
        expect([nameLine.props.children].flat().join('').trim()).toBe('');
        act(() => tree.unmount());
    });

    it('test IDs tell the placeholder from the loaded card (both hold the token ID)', async () => {
        const before = await loading({ truncate: false });
        const after = await loaded({ truncate: false });

        expect(testIds(before.json)).toEqual(['nftoken-element-placeholder']);
        expect(testIds(after.json)).toEqual(['nftoken-element-id']);
    });
});
