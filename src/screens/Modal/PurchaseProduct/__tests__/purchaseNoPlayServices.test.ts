/**
 * Issue 660: a phone with no Google Play services has no in-app purchase. The purchase screen says
 * that in plain words. It does not start a purchase or a restore, and it does not show an error
 * text that asks the user to try again or to contact support. Every other phone: as before.
 */
import { Alert, Platform } from 'react-native';
import { utils as firebaseUtils } from '@react-native-firebase/app';

import { InAppPurchase } from '@common/libs/iap';
import LoggerService from '@services/LoggerService';
import Localize from '@locale';

import PurchaseProductModal from '../PurchaseProductModal';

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
const TEXT = 'monetization.purchaseNotAvailableNoPlayServices';

const settle = async () => {
    for (let i = 0; i < 6; i++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
};

const modal = () => {
    const props = { productId: 'product-1', productDescription: '', onClose: jest.fn() };
    const screen = new PurchaseProductModal(props as any);
    screen.setState = jest.fn((patch: any) => {
        (screen as any).state = { ...screen.state, ...patch };
    }) as any;
    return screen;
};

beforeEach(() => {
    Platform.OS = 'android';
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(LoggerService, 'recordError').mockImplementation(() => {});
    jest.spyOn(InAppPurchase, 'purchase').mockResolvedValue([{ error: 'The purchase was cancelled' }] as any);
    jest.spyOn(InAppPurchase, 'restorePurchases').mockResolvedValue([] as any);
});

afterEach(() => {
    Platform.OS = platform;
    state.value = { isAvailable: true, status: 0 };
    jest.restoreAllMocks();
});

describe('the text', () => {
    it('names the cause, and does not ask to try again or to contact support', () => {
        const text = Localize.t(TEXT);
        expect(text).toContain('Google Play services');
        expect(text).toContain('not available on this device');
        expect(text).not.toMatch(/try again|support/i);
    });
});

describe('a phone with no Google Play services', () => {
    beforeEach(() => {
        state.value = MISSING;
    });

    it('"Pay now": one alert with the plain text, no purchase, no error report', async () => {
        const screen = modal();
        await screen.lunchPurchaseFlow();
        expect(Alert.alert).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith(Localize.t('global.unavailable'), Localize.t(TEXT));
        expect(InAppPurchase.purchase).not.toHaveBeenCalled();
        expect(LoggerService.recordError).not.toHaveBeenCalled();
        expect(screen.setState).not.toHaveBeenCalled();
        expect(screen.state.isPurchasing).toBe(false);
    });

    it('"Restore Purchase": one alert with the plain text, no restore', async () => {
        const screen = modal();
        screen.restorePurchase();
        await settle();
        expect(Alert.alert).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith(Localize.t('global.unavailable'), Localize.t(TEXT));
        expect(InAppPurchase.restorePurchases).not.toHaveBeenCalled();
        expect(screen.setState).not.toHaveBeenCalled();
        expect(screen.state.isRestoring).toBe(false);
    });
});

describe.each([
    ['Android with Google Play services', 'android', { isAvailable: true, status: 0 }],
    ['Android, Play services to update (status 2)', 'android', { isAvailable: false, status: 2 }],
    ['Android, Play services disabled (status 3)', 'android', { isAvailable: false, status: 3 }],
    ['iOS', 'ios', MISSING],
])('%s: as before', (_name, os, value) => {
    beforeEach(() => {
        Platform.OS = os as typeof Platform.OS;
        state.value = value;
    });

    it('"Pay now" starts the purchase; a failed purchase shows its own text', async () => {
        const screen = modal();
        await screen.lunchPurchaseFlow();
        expect(InAppPurchase.purchase).toHaveBeenCalledWith('product-1');
        expect(Alert.alert).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith(
            Localize.t('monetization.purchaseFailed'),
            'The purchase was cancelled',
        );
        expect(screen.state.isPurchasing).toBe(false);
    });

    it('"Restore Purchase" starts the restore; no purchase found shows its own text', async () => {
        const screen = modal();
        screen.restorePurchase();
        await settle();
        expect(InAppPurchase.restorePurchases).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith(
            Localize.t('monetization.noPurchaseFound'),
            Localize.t('monetization.noPreviousPurchases'),
        );
        expect(screen.state.isRestoring).toBe(false);
    });
});
