/**
 * The placeholder of the URIToken card has the outer size of the loaded card: the content below the
 * card must not move when the token is looked up (seen in the details of a transaction: the card grew
 * by its vertical padding).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Animated, InteractionManager, StyleSheet, Text, ViewStyle } from 'react-native';

import LedgerService from '@services/LedgerService';
import BackendService from '@services/BackendService';

import { Truncate } from '@common/utils/string';
import { outerStyle, sizeTree } from '@common/utils/__tests__/helpers/outerSize';

import detailsStyles from '@components/Modules/MutationWidgets/styles';
import reviewStyles from '@screens/Modal/ReviewTransaction/Steps/Review/Templates/styles';
import objectStyles from '@screens/Modal/ReviewTransaction/Steps/Review/Templates/objects/styles';

import URITokenElement from '../URITokenElement';

jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getLedgerEntry: jest.fn() } }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getNFTDetails: jest.fn() } }));

const Id = 'F22310B0CEFC2FE0A1B2C3D4E5F60718293A4B5C6D7E8F901B4295787CCD0CAB';
const Owner = 'rtipboteEEZ6JkTNvcYgUZbiYyrV2W7DQ';
const node = { LedgerEntryType: 'URIToken', index: Id, Owner, Issuer: Owner, URI: '6170', Flags: 0 };

const ledgerEntry = jest.mocked(LedgerService.getLedgerEntry);
const details = jest.mocked(BackendService.getNFTDetails);
const never = () => new Promise(() => {}) as any;

interface Case {
    truncate?: boolean;
    containerStyle?: ViewStyle;
    object?: boolean;
    showBurnableStatus?: boolean;
}

let tree: ReactTestRenderer;
const render = async ({ truncate, containerStyle, object, showBurnableStatus }: Case) => {
    await act(async () => {
        tree = renderer.create(
            <URITokenElement
                uriTokenId={object ? (undefined as any) : Id}
                object={object ? ({ URITokenID: Id, Owner } as any) : undefined}
                truncate={truncate as boolean}
                showBurnableStatus={showBurnableStatus}
                containerStyle={containerStyle}
            />,
        );
    });
};
const loading = async (props: Case) => {
    ledgerEntry.mockReturnValue(never());
    details.mockReturnValue(never());
    await render(props);
    const json = tree.toJSON();
    const texts = tree.root.findAllByType(Text).map((element) => element.props.children);
    act(() => tree.unmount());
    return { json, texts };
};
const loaded = async (props: Case, flags = 0) => {
    ledgerEntry.mockResolvedValue({ node: { ...node, Flags: flags } } as any);
    details.mockResolvedValue({ tokenData: { [Id]: { name: 'A token', image: 'https://x/y.png' } } } as any);
    await render(props);
    const json = tree.toJSON();
    const texts = tree.root.findAllByType(Text).map((element) => element.props.children);
    act(() => tree.unmount());
    return { json, texts };
};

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
    jest.useFakeTimers();
    jest.spyOn(Animated, 'sequence').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any);
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation(((task: () => void) => {
        task();
        return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() };
    }) as any);
});
afterEach(() => {
    jest.useRealTimers();
});

// every container style that a screen gives to the card
const containers: [string, ViewStyle | undefined][] = [
    ['no container style', undefined],
    ['the details of a transaction', detailsStyles.uriTokenContainer as ViewStyle],
    ['the review of a transaction', reviewStyles.uriTokenContainer as ViewStyle],
    ['the review of a ledger object', objectStyles.uriTokenContainer as ViewStyle],
];

describe('the URIToken card: the placeholder has the size of the loaded card', () => {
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

    it('the placeholder takes the padding of the container style (it had none: the card grew by 20)', async () => {
        const { json } = await loading({ containerStyle: detailsStyles.uriTokenContainer as ViewStyle });
        expect(outerStyle(json)).toMatchObject({ paddingVertical: 10, paddingHorizontal: 10 });
    });

    it('default truncate (the details of a transaction): one name line and one ID line in both states', async () => {
        const before = await loading({ containerStyle: detailsStyles.uriTokenContainer as ViewStyle });
        const after = await loaded({ containerStyle: detailsStyles.uriTokenContainer as ViewStyle });
        const lines = (json: typeof before.json) => sizeTree(json)[0].children[1].children.map((c) => c.numberOfLines);
        expect(lines(before.json)).toEqual([1, 1]);
        expect(lines(after.json)).toEqual([1, 1]);
    });

    it('a card that gets the ledger object and no ID: the placeholder has the ID of the object', async () => {
        const before = await loading({ truncate: false, object: true });
        expect(before.texts[1]).toBe(Id);
    });

    it('the ID in the bar is not drawn and not read by a screen reader', async () => {
        ledgerEntry.mockReturnValue(never());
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

        expect(testIds(before.json)).toEqual(['uritoken-element-placeholder']);
        expect(testIds(after.json)).toEqual(['uritoken-element-id']);
    });

    it('the "issuer can burn" message is not reserved: it comes below a card of the same size', async () => {
        const containerStyle = reviewStyles.uriTokenContainer as ViewStyle;
        const props = { truncate: false, showBurnableStatus: true, containerStyle };
        const before = await loading(props);
        const after = await loaded(props, 1);

        expect(sizeTree(before.json)).toHaveLength(1);
        expect(sizeTree(after.json)).toHaveLength(2);
        expect(sizeTree(after.json)[0]).toEqual(sizeTree(before.json)[0]);
    });
});
