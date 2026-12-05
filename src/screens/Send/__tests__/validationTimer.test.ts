/**
 * The timer of the validation in the send flow (found with issue 718).
 *
 * `send` starts a timer of 15 seconds before the validation: when the validation gives no answer in that time,
 * the app shows "Transaction validation error (timeout)". The timer was stopped only when the validation said
 * yes. When the validation refused the payment (a frozen line, not enough balance, ...), the app showed the
 * alert with the reason, and 15 seconds later the timeout alert too, on whatever screen the user was by then.
 */

import { Navigator } from '@common/helpers/navigator';
import { PaymentValidation } from '@common/libs/ledger/transactions';

import SendView from '../SendView';

jest.mock('../Steps', () => ({}));
jest.mock('@components/General', () => ({}));
jest.mock('@components/Modules', () => ({}));
jest.mock('../styles', () => ({}));
jest.mock('@services/LedgerService');
jest.mock('@services/NetworkService');
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showAlertModal: jest.fn() } }));
jest.mock('@common/libs/ledger/mixin', () => ({ SignMixin: (base: any) => base }));
jest.mock('@common/libs/ledger/transactions', () => ({
    ...jest.requireActual('@common/libs/ledger/transactions'),
    PaymentValidation: jest.fn(async () => undefined),
}));
jest.mock('@store/repositories', () => ({
    AccountRepository: { getSpendableAccounts: () => [] },
    CoreRepository: { getSettings: () => ({ account: {} }) },
}));

const FROZEN = 'Your Trust Line for the requested asset (FRZ) has been frozen by the issuer.';
const TIMEOUT_ALERT = 'send-validation-timeout-alert';

const sendView = () => {
    const view = new SendView({ componentId: 'test' } as any);
    view.setState = ((state: any, callback?: () => void) => {
        Object.assign(view.state, state);
        callback?.();
    }) as any;
    Object.assign(view.state, {
        token: {
            currency: { currencyCode: 'FRZ', issuer: 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET' },
            isMPToken: () => false,
        },
        amount: '1',
        source: { address: 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY' },
        destination: { address: 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9' },
        selectedFee: { value: '12' },
    });
    (view.state.payment as any).sign = jest.fn().mockResolvedValue(undefined);
    jest.spyOn(view, 'submit').mockImplementation(() => undefined);
    return view;
};

const alerts = () => (Navigator.showAlertModal as jest.Mock).mock.calls.map(([options]) => options);

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
});

it('a validation that refuses the payment shows its reason, and no timeout alert later', async () => {
    (PaymentValidation as jest.Mock).mockRejectedValueOnce(new Error(FROZEN));
    const view = sendView();

    await view.send();

    expect((view.state.payment as any).sign).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toMatchObject({ testID: 'send-error-alert', type: 'error', text: FROZEN });

    // the 15 seconds of the timer, and more
    jest.advanceTimersByTime(60_000);

    expect(alerts()).toHaveLength(1);
    expect(jest.getTimerCount()).toBe(0);
});

it('a validation that says yes: the payment is signed, no alert, no timer left', async () => {
    const view = sendView();

    await view.send();
    jest.advanceTimersByTime(60_000);

    expect((view.state.payment as any).sign).toHaveBeenCalledTimes(1);
    expect(alerts()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
});

it('a validation that gives no answer in 15 seconds still gets the timeout alert, and nothing is signed', async () => {
    let answer: () => void = () => {};
    (PaymentValidation as jest.Mock).mockImplementationOnce(
        () => new Promise<void>((resolve) => { answer = resolve; }),
    );
    const view = sendView();

    const sending = view.send();
    // the steps of `send` before the validation
    for (let i = 0; i < 20; i += 1) {
        await Promise.resolve();
    }
    jest.advanceTimersByTime(14_999);
    expect(alerts()).toHaveLength(0);
    jest.advanceTimersByTime(2);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toMatchObject({ testID: TIMEOUT_ALERT, type: 'error' });

    // the answer comes late: nothing is signed after the timeout alert
    answer();
    await sending;
    expect((view.state.payment as any).sign).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);
});
