/**
 * Send, recipient: an account that takes no direct payment and names an xApp (`no_direct_send` with an
 * `xapp_identifier`). The step shows an alert; "Continue" goes to the xApp.
 *
 * Issue 719: the alert calls the handler of its button after it closed itself (AlertOverlay `dismiss`). The
 * handler closed the alert overlay by its name again: that closed nothing, or another alert that showed at that
 * moment. The handler now closes the send flow and opens the xApp, and no alert.
 */
import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { XAppOrigin } from '@common/libs/payload';

import RecipientStep from '../RecipientStep';

jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: () => ({ developerMode: false }) },
    AccountRepository: { getAccounts: () => ({ sorted: () => [] }) },
    ContactRepository: { getContacts: () => [] },
}));

jest.mock('@services', () => ({
    BackendService: { lookup: jest.fn(), getAddressInfo: jest.fn() },
    ResolverService: { getAccountName: jest.fn() },
    LedgerService: {},
    NetworkService: {},
    StyleService: { value: (v: any) => v, create: (v: any) => v, select: (v: any) => v },
}));

jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        showAlertModal: jest.fn(),
        popToRoot: jest.fn(),
        dismissModal: jest.fn(),
        dismissOverlay: jest.fn(),
        showModal: jest.fn(),
        showOverlay: jest.fn(),
        push: jest.fn(),
    },
}));

const DESTINATION = 'rJ9uJ32u3Y46RenZrfvdYWjVf5ReKwf5Wr';
const SOURCE = 'rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ';
const XAPP = 'some.xapp';

// the step with a search result for an account that names an xApp
const makeStep = () => {
    const step = new RecipientStep({}) as any;
    step.context = {
        setDestinationInfo: jest.fn(),
        setCredentials: jest.fn(),
        setDestination: jest.fn(),
        destination: { address: DESTINATION },
        source: { address: SOURCE },
        destinationInfo: undefined,
    };
    step.setState = (patch: any, callback?: () => void) => {
        Object.assign(step.state, typeof patch === 'function' ? patch(step.state) : patch);
        if (typeof callback === 'function') callback();
    };
    step.state.dataSource = [
        {
            data: [
                {
                    address: DESTINATION,
                    addressInfo: { no_direct_send: 1, xapp_identifier: XAPP },
                },
            ],
        },
    ];
    return step;
};

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('an account that takes payments only in its xApp', () => {
    it('shows the alert; "Continue" opens the xApp and closes no alert overlay (issue 719)', async () => {
        const step = makeStep();

        await step.checkAndNext();
        await jest.advanceTimersByTimeAsync(100);

        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        const { buttons } = (Navigator.showAlertModal as jest.Mock).mock.calls[0][0];
        expect(buttons.map((button: any) => button.type)).toEqual(['dismiss', 'continue']);

        // the alert closed itself, then it calls the handler of the button (AlertOverlay `dismiss`)
        buttons[1].onPress();
        await jest.advanceTimersByTimeAsync(1000);

        expect(Navigator.popToRoot).toHaveBeenCalledTimes(1);
        expect(Navigator.dismissModal).toHaveBeenCalledTimes(1);
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
        expect((Navigator.showModal as jest.Mock).mock.calls[0][0]).toBe(AppScreens.Modal.XAppBrowser);
        expect((Navigator.showModal as jest.Mock).mock.calls[0][1]).toEqual({
            identifier: XAPP,
            origin: XAppOrigin.MANUAL_SEND,
            originData: {},
        });
        // no close of an alert by its name: that would close another alert that shows now
        expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
    });
});
