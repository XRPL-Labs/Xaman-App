/**
 * Review of a sign request (issue 718): a Payment that delivers a token of an issuer with a Global Freeze, paid
 * with another asset. The ledger most likely refuses it: a warning with Back / Continue, never a refusal.
 * The rule itself (which payments) is in paymentFrozenLine.test.ts (`PaymentFreezeWarning`).
 */
import { Navigator } from '@common/helpers/navigator';
import { PaymentFreezeWarning } from '@common/libs/ledger/transactions/genuine/Payment';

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
jest.mock('@common/libs/ledger/utils/delegationDetails', () => ({ transactionHasCriticalDelegation: () => false }));
jest.mock('@common/helpers/advisory', () => ({ __esModule: true, default: { shouldWarnBlackHole: () => false } }));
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

beforeEach(() => jest.clearAllMocks());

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

it('does not check a request that is not submitted, or a multi sign request', async () => {
    (PaymentFreezeWarning as jest.Mock).mockResolvedValue('the warning text');
    await setup({ shouldSubmit: () => false }).view.onAccept();
    await setup({ isMultiSign: () => true }).view.onAccept();
    expect(PaymentFreezeWarning).not.toHaveBeenCalled();
    expect(Navigator.showAlertModal).not.toHaveBeenCalled();
});
