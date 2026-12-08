/**
 * Review of a sign request (issue 718): a Payment that delivers a token of an issuer with a Global Freeze, paid
 * with another asset. The ledger most likely refuses it: a warning with Back / Continue, never a refusal.
 * The rule itself (which payments) is in paymentFrozenLine.test.ts (`PaymentFreezeWarning`).
 */
import { Navigator } from '@common/helpers/navigator';
import Advisory from '@common/helpers/advisory';
import { PaymentFreezeWarning } from '@common/libs/ledger/transactions/genuine/Payment';
import { transactionHasCriticalDelegation } from '@common/libs/ledger/utils/delegationDetails';

import ReviewTransactionModal from '../ReviewTransactionModal';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    PushNotificationsService: {},
    ResolverService: { getAccountAdvisoryInfo: jest.fn(() => Promise.resolve({})) },
}));
jest.mock('@store/repositories', () => ({ CoreRepository: { getSettings: () => ({}) } }));
jest.mock('@common/libs/ledger/factory/validation', () => ({
    __esModule: true,
    default: { fromTransaction: () => undefined },
}));
jest.mock('@common/libs/ledger/transactions/genuine/Payment', () => ({ PaymentFreezeWarning: jest.fn() }));
jest.mock('@common/libs/ledger/utils/delegationDetails', () => ({ transactionHasCriticalDelegation: jest.fn() }));
jest.mock('@common/helpers/advisory', () => ({ __esModule: true, default: { shouldWarnBlackHole: jest.fn() } }));
jest.mock('@common/libs/payload', () => ({}));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showAlertModal: jest.fn() } }));
jest.mock('@services/LedgerService', () => ({}));
jest.mock('@services/BackendService', () => ({}));
jest.mock('../Steps', () => ({}));
jest.mock('../Shared/ErrorView', () => ({}));

const payload = (values: object = {}) => ({
    isGenerated: () => true,
    isPseudoTransaction: () => true,
    isMultiSign: () => false,
    shouldSubmit: () => true,
    ...values,
});

const transaction = {
    Type: 'Payment',
    Account: 'rSender',
    Destination: 'rRecipient',
    Amount: { currency: 'FRZ', issuer: 'rIssuer', value: '1' },
    SendMax: { currency: 'XRP', value: '2' },
};

const setup = (payloadValues: object = {}) => {
    const view = new ReviewTransactionModal({ payload: payload(payloadValues) } as any);
    (view as any).mounted = true;
    Object.assign(view.state, { source: { address: 'rSender' }, transaction });
    view.setState = jest.fn();
    const sign = jest.spyOn(view, 'prepareAndSignTransaction').mockResolvedValue(undefined);
    return { view, sign };
};

beforeEach(() => {
    jest.clearAllMocks();
    (Advisory.shouldWarnBlackHole as jest.Mock).mockReturnValue(false);
    (transactionHasCriticalDelegation as jest.Mock).mockReturnValue(false);
});

it('shows the warning with Back / Continue, and signs only after Continue', async () => {
    (PaymentFreezeWarning as jest.Mock).mockResolvedValue('the warning text');
    const { view, sign } = setup();

    await view.onAccept();

    expect(PaymentFreezeWarning).toHaveBeenCalledWith(transaction);
    expect(sign).not.toHaveBeenCalled();
    const alert = (Navigator.showAlertModal as jest.Mock).mock.calls[0][0];
    expect(alert).toMatchObject({ testID: 'payment-global-freeze-warning', type: 'warning', text: 'the warning text' });
    const [back, proceed] = alert.buttons;
    expect(back.testID).toBe('back-button');
    expect(back.onPress).toBeUndefined();
    expect(proceed.testID).toBe('continue-button');
    expect(proceed.onPress).toBe(view.prepareAndSignTransaction);
});

it('signs as before when there is no warning', async () => {
    (PaymentFreezeWarning as jest.Mock).mockResolvedValue(undefined);
    const { view, sign } = setup();
    await view.onAccept();
    expect(Navigator.showAlertModal).not.toHaveBeenCalled();
    expect(sign).toHaveBeenCalledTimes(1);
});

it('signs as before when the check fails (no answer of the node): no warning, no stop', async () => {
    (PaymentFreezeWarning as jest.Mock).mockRejectedValue(new Error('timeout'));
    const { view, sign } = setup();
    await view.onAccept();
    expect(Navigator.showAlertModal).not.toHaveBeenCalled();
    expect(sign).toHaveBeenCalledTimes(1);
});

/**
 * A warning that shows before this one (a black-holed recipient, a red delegation permission): its Continue goes
 * to the Global Freeze warning, not straight to the signature, so that warning is never hidden (issue 718).
 */
describe('after the Continue of a warning before it', () => {
    const alerts = () => (Navigator.showAlertModal as jest.Mock).mock.calls.map((call) => call[0]);
    const continueOf = (alert: any) => alert.buttons[alert.buttons.length - 1];

    it.each([
        ['a black-holed recipient', () => (Advisory.shouldWarnBlackHole as jest.Mock).mockReturnValue(true)],
        ['a red delegation permission', () => (transactionHasCriticalDelegation as jest.Mock).mockReturnValue(true)],
    ])('%s: Continue gives the Global Freeze warning; its Continue signs', async (_name, warnBefore) => {
        (PaymentFreezeWarning as jest.Mock).mockResolvedValue('the warning text');
        warnBefore();
        const { view, sign } = setup();

        await view.onAccept();

        // the first warning only: the check of the freeze waits for its Continue
        expect(alerts()).toHaveLength(1);
        expect(PaymentFreezeWarning).not.toHaveBeenCalled();
        await continueOf(alerts()[0]).onPress();

        expect(PaymentFreezeWarning).toHaveBeenCalledWith(transaction);
        expect(sign).not.toHaveBeenCalled();
        expect(alerts()).toHaveLength(2);
        expect(alerts()[1]).toMatchObject({ testID: 'payment-global-freeze-warning', text: 'the warning text' });
        expect(continueOf(alerts()[1]).onPress).toBe(view.prepareAndSignTransaction);
    });

    it('a black-holed recipient and no Global Freeze: Continue signs, as before', async () => {
        (PaymentFreezeWarning as jest.Mock).mockResolvedValue(undefined);
        (Advisory.shouldWarnBlackHole as jest.Mock).mockReturnValue(true);
        const { view, sign } = setup();

        await view.onAccept();
        await continueOf(alerts()[0]).onPress();

        expect(alerts()).toHaveLength(1);
        expect(sign).toHaveBeenCalledTimes(1);
    });

    it('another transaction than a Payment: the Continue of a warning signs at once, as before', async () => {
        (transactionHasCriticalDelegation as jest.Mock).mockReturnValue(true);
        const { view, sign } = setup();
        Object.assign(view.state, { transaction: { ...transaction, Type: 'TrustSet' } });

        await view.onAccept();
        await continueOf(alerts()[0]).onPress();

        expect(PaymentFreezeWarning).not.toHaveBeenCalled();
        expect(alerts()).toHaveLength(1);
        expect(sign).toHaveBeenCalledTimes(1);
    });
});

it('does not check a request that is not submitted, or a multi sign request', async () => {
    (PaymentFreezeWarning as jest.Mock).mockResolvedValue('the warning text');
    await setup({ shouldSubmit: () => false }).view.onAccept();
    await setup({ isMultiSign: () => true }).view.onAccept();
    expect(PaymentFreezeWarning).not.toHaveBeenCalled();
    expect(Navigator.showAlertModal).not.toHaveBeenCalled();
});
