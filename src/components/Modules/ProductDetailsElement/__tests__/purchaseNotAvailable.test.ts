/**
 * Issue 660: the product details can not load on a phone with no Google Play services. The details
 * area then says that purchases are not available on this device, with no "try again" button. Every
 * other phone keeps the error text and the button from before.
 */
import { Platform } from 'react-native';
import { utils as firebaseUtils } from '@react-native-firebase/app';

import Localize from '@locale';

import ProductDetailsElement from '../ProductDetailsElement';

jest.mock('@react-native-firebase/app', () => {
    const state: { value: any } = { value: { isAvailable: true, status: 0 } };
    const utils = () => ({
        get playServicesAvailability() {
            return state.value;
        },
    });
    (utils as any).state = state;
    return { utils };
});

const state = (firebaseUtils as any).state as { value: any };
const platform = Platform.OS;
const MISSING = { isAvailable: false, status: 1, isUserResolvableError: true };

// all elements of a tree that a render method gives back (nothing is mounted)
const elements = (node: any): any[] => {
    if (node === null || node === undefined || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
};
const texts = (tree: any) =>
    elements(tree)
        .map((element) => element.props?.children)
        .filter((children) => typeof children === 'string');
const buttons = (tree: any) => elements(tree).filter((element) => typeof element.props?.onPress === 'function');

const failedDetails = () => {
    const element = new ProductDetailsElement({ productId: 'product-1' });
    (element as any).state = { productDetails: undefined, hasError: true };
    return element.render();
};

afterEach(() => {
    Platform.OS = platform;
    state.value = { isAvailable: true, status: 0 };
});

it('no Google Play services: the plain text, no "try again" button', () => {
    Platform.OS = 'android';
    state.value = MISSING;
    const tree = failedDetails();
    expect(texts(tree)).toEqual([Localize.t('monetization.purchaseNotAvailableNoPlayServices')]);
    expect(buttons(tree)).toHaveLength(0);
    expect(elements(tree).filter((element) => element.props?.testID === 'purchase-not-available-text')).toHaveLength(1);
});

it.each([
    ['Android with Google Play services', 'android', { isAvailable: true, status: 0 }],
    ['Android, Play services to update (status 2)', 'android', { isAvailable: false, status: 2 }],
    ['iOS', 'ios', MISSING],
])('%s: the error text and the "try again" button from before', (_name, os, value) => {
    Platform.OS = os as typeof Platform.OS;
    state.value = value;
    const tree = failedDetails();
    expect(texts(tree)).toEqual([Localize.t('monetization.couldNotFetchProductDetails')]);
    expect(buttons(tree)).toHaveLength(1);
    expect(buttons(tree)[0].props.label).toBe(Localize.t('global.tryAgain'));
});
