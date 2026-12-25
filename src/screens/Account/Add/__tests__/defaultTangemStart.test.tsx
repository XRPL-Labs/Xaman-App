/**
 * "Add a Tangem card" from Home opens the add account screen with a spinner, and the card scan starts when the
 * push of the screen is done (issue 544).
 *
 * On the open iPhone Duo that signal did not come: the spinner stayed, and the scan started only after the app
 * went to the background and back. The scan now starts 2 seconds after the screen is ready at the latest, and
 * only once.
 */
import { InteractionManager } from 'react-native';
import RNTangemSdk from 'tangem-sdk-react-native';

import AccountAddView from '../AccountAddView';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: {
        addListener: jest.fn(() => ({ remove: jest.fn() })),
        getNFCStatus: jest.fn(async () => ({ support: true, enabled: true })),
        startSession: jest.fn(async () => undefined),
        stopSession: jest.fn(async () => undefined),
        scanCard: jest.fn(),
    },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    default: { recordError: jest.fn(), createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { push: jest.fn(), pop: jest.fn(), showAlertModal: jest.fn() },
}));
jest.mock('@components/General', () => ({
    Button: 'Button',
    Header: 'Header',
    Spacer: 'Spacer',
    LoadingIndicator: 'LoadingIndicator',
    InfoMessage: 'InfoMessage',
}));

type Ready = { promise: Promise<void>; resolve: () => void };
const navigation = (): Ready => {
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
};

const mount = (ready: Ready) => {
    const view = new AccountAddView({ DefaultTangem: true, NavigationReadyPromise: ready.promise } as any) as any;
    view.setState = (next: any) => Object.assign(view.state, next);
    view.onAddTangemCardPress = jest.fn();
    // the phone has NFC and it is on: what componentDidMount finds
    view.state.NFCSupported = true;
    view.state.NFCEnabled = true;
    view.componentDidUpdate();
    return view;
};

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation(((task: any) => {
        task();
        return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() };
    }) as any);
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe('the Tangem scan of "add a Tangem card"', () => {
    it('starts when the push of the screen is done, as before', async () => {
        const ready = navigation();
        const view = mount(ready);
        expect(view.onAddTangemCardPress).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(300);
        ready.resolve();
        await jest.advanceTimersByTimeAsync(0);
        expect(view.onAddTangemCardPress).toHaveBeenCalledTimes(1);

        // the timer does not start it a second time
        await jest.advanceTimersByTimeAsync(5000);
        expect(view.onAddTangemCardPress).toHaveBeenCalledTimes(1);
    });

    it('the signal of the push never comes (the open iPhone Duo): the scan starts after 2 seconds', async () => {
        const view = mount(navigation());
        await jest.advanceTimersByTimeAsync(1900);
        expect(view.onAddTangemCardPress).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(200);
        expect(view.onAddTangemCardPress).toHaveBeenCalledTimes(1);
    });

    it('the signal comes late (after the app was in the background): not a second scan', async () => {
        const ready = navigation();
        const view = mount(ready);
        await jest.advanceTimersByTimeAsync(2100);
        expect(view.onAddTangemCardPress).toHaveBeenCalledTimes(1);
        ready.resolve();
        await jest.advanceTimersByTimeAsync(100);
        expect(view.onAddTangemCardPress).toHaveBeenCalledTimes(1);
    });

    it('a later update of the screen does not start it again', async () => {
        const view = mount(navigation());
        await jest.advanceTimersByTimeAsync(2100);
        view.componentDidUpdate();
        await jest.advanceTimersByTimeAsync(5000);
        expect(view.onAddTangemCardPress).toHaveBeenCalledTimes(1);
    });

    it('the user leaves the screen before it: nothing starts, not by the timer and not by a late signal', async () => {
        const ready = navigation();
        const view = mount(ready);
        await jest.advanceTimersByTimeAsync(500);
        view.componentWillUnmount();
        await jest.advanceTimersByTimeAsync(5000);
        ready.resolve();
        await jest.advanceTimersByTimeAsync(100);
        expect(view.onAddTangemCardPress).not.toHaveBeenCalled();
        expect(RNTangemSdk.stopSession).toHaveBeenCalledTimes(1);
    });

    it('the normal add account screen (not from the Tangem button) starts no scan', async () => {
        const view = new AccountAddView({} as any) as any;
        view.setState = (next: any) => Object.assign(view.state, next);
        view.onAddTangemCardPress = jest.fn();
        view.state.NFCEnabled = true;
        view.componentDidUpdate();
        await jest.advanceTimersByTimeAsync(5000);
        expect(view.onAddTangemCardPress).not.toHaveBeenCalled();
    });
});
