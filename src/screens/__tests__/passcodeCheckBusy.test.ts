/**
 * The four screens that take a passcode (issue 621): a passcode that comes while a check runs is refused by
 * AuthenticationService with PasscodeCheckBusyError. The screen drops it: no message, no cleared input, no
 * "wrong passcode" answer. The answer of the check that runs comes after it. Every other error is handled as
 * before.
 */
import { Alert } from 'react-native';

import { PasscodeCheckBusyError } from '@common/libs/passcodeScheme';

const mockAuthenticate = jest.fn();
const mockVibrate = jest.fn();

jest.mock('@services', () => ({
    AppService: {},
    AuthenticationService: { authenticatePasscode: (...args: any[]) => mockAuthenticate(...args) },
    StyleService: { getImage: () => 1, isDarkMode: () => false, value: () => 'colour' },
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: {
        create: (styles: any) => styles,
        isDarkMode: () => false,
        getImage: () => 1,
        value: () => 'colour',
        getBackdropInterpolateColor: () => ['a', 'b'],
    },
}));
jest.mock('@store/repositories', () => ({ CoreRepository: { getSettings: () => ({ hapticFeedback: true }) } }));
jest.mock('@store/models', () => ({}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
jest.mock('@common/helpers/interface', () => ({
    Prompt: jest.fn(),
    Toast: jest.fn(),
    VibrateHapticFeedback: (...args: any[]) => mockVibrate(...args),
}));
jest.mock('@common/helpers/keyboard', () => ({
    __esModule: true,
    default: { addListener: jest.fn(), removeListener: jest.fn() },
}));
jest.mock('@common/helpers/adaptiveOverlayKeyboard', () => ({
    AdaptiveOverlayKeyboard: class {
        cancel = jest.fn();
    },
}));
jest.mock('@common/libs/biometric', () => ({ BiometricErrors: {} }));
jest.mock('@common/libs/passcodeChange', () => ({ changePasscode: jest.fn() }));
jest.mock('@common/utils/biometricText', () => ({ biometricFailedText: () => 'biometric failed' }));
jest.mock('@components/General', () => ({
    BlurView: 'BlurView',
    Button: 'Button',
    Header: 'Header',
    SecurePinInput: 'SecurePinInput',
}));
jest.mock('@components/General/PinInput/PinInput', () => ({ isStrong: () => true }));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({
    __esModule: true,
    default: 'PaneCard',
    AnimatedAndroidPaneCard: 'PaneCard',
}));
jest.mock('@components/General/SecurePinInput/AndroidPinEntry', () => ({
    AndroidPinEntrySlot: 'PinSlot',
    AndroidPinEntryScroll: 'PinScroll',
}));
jest.mock('@common/helpers/sideSafeArea', () => ({ sideBleedAbsolute: undefined }));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));

const flush = async () => {
    for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
    }
};

type Screen = {
    name: string;
    make: () => { enter: (passcode: string) => void; clear: jest.Mock; other: jest.Mock };
};

const screens: Screen[] = [
    {
        name: 'the lock screen',
        make: () => {
            const LockOverlay = require('../Overlay/Lock/LockOverlay').default;
            const overlay: any = new LockOverlay({});
            const clear = jest.fn();
            overlay.securePinInputRef = { current: { clearInput: clear } };
            overlay.setState = jest.fn();
            return { enter: overlay.onPasscodeEntered, clear, other: overlay.setState };
        },
    },
    {
        name: 'the authentication overlay',
        make: () => {
            const AuthenticateOverlay = require('../Overlay/Authenticate/AuthenticateOverlay').default;
            const overlay: any = new AuthenticateOverlay({});
            const clear = jest.fn();
            overlay.securePinInputRef = { current: { clearInput: clear } };
            return { enter: overlay.onPasscodeEntered, clear, other: jest.fn() };
        },
    },
    {
        name: 'the passcode method of the signing overlay',
        make: () => {
            // the default export is a wrapper that gives the Android window values: the class is inside it
            const wrapper = require('../Overlay/Vault/Methods/Passcode/PasscodeMethod').default;
            const PasscodeMethod = wrapper.render({}, null).props.children(undefined).type;
            const onInvalidAuth = jest.fn();
            const context = { onInvalidAuth, coreSettings: { hapticFeedback: true } };
            const method: any = new PasscodeMethod({}, context);
            const clear = jest.fn();
            method.securePinInputRef = { current: { clearInput: clear } };
            method.context = context;
            return { enter: method.onPasscodeEntered, clear, other: onInvalidAuth };
        },
    },
    {
        name: 'the old passcode of "Change passcode"',
        make: () => {
            const ChangePasscodeView = require('../Settings/Security/ChangePasscode/ChangePasscodeView').default;
            const view: any = new ChangePasscodeView({});
            const clear = jest.fn();
            view.cleanPinInput = clear;
            view.changeStep = jest.fn();
            return { enter: view.checkOldPasscode, clear, other: view.changeStep };
        },
    },
];

let alertSpy: jest.SpyInstance;

beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe.each(screens)('$name', ({ make }) => {
    it('drops a passcode that came while a check runs: no message, the input stays', async () => {
        mockAuthenticate.mockRejectedValue(new PasscodeCheckBusyError());
        const screen = make();

        screen.enter('123456');
        await flush();

        expect(mockAuthenticate).toHaveBeenCalledWith('123456');
        expect(screen.clear).not.toHaveBeenCalled();
        expect(screen.other).not.toHaveBeenCalled();
        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockVibrate).not.toHaveBeenCalled();
    });

    it('handles a wrong passcode as before: the input is cleared', async () => {
        mockAuthenticate.mockRejectedValue(new Error('global.invalidPasscode'));
        const screen = make();

        screen.enter('123456');
        await flush();

        expect(screen.clear).toHaveBeenCalledTimes(1);
    });
});

describe('"Change passcode": the confirm entry can finish two times (issue 621)', () => {
    const make = () => {
        const { Navigator } = require('@common/helpers/navigator');
        Navigator.showOverlay = jest.fn();
        const ChangePasscodeView = require('../Settings/Security/ChangePasscode/ChangePasscodeView').default;
        const view: any = new ChangePasscodeView({});
        view.state = { ...view.state, newPasscode: '958347' };
        view.changeStep = jest.fn();
        return { view, showOverlay: Navigator.showOverlay as jest.Mock };
    };

    it('starts one change for the same entry, also when the pad finishes again', async () => {
        const { view, showOverlay } = make();
        await view.checkConfirmPasscode('958347');
        await view.checkConfirmPasscode('958347');
        await view.checkConfirmPasscode('958347');
        expect(showOverlay).toHaveBeenCalledTimes(1);
        expect(showOverlay.mock.calls[0][1].task).toBe(view.processChangePasscode);
    });

    it('lets the user try again after a change that failed', async () => {
        const { view, showOverlay } = make();
        await view.checkConfirmPasscode('958347');
        showOverlay.mock.calls[0][1].onError();
        expect(alertSpy).toHaveBeenCalledTimes(1);
        await view.checkConfirmPasscode('958347');
        expect(showOverlay).toHaveBeenCalledTimes(2);
    });

    it('starts no change for a confirm entry that is not the new passcode', async () => {
        const { view, showOverlay } = make();
        await view.checkConfirmPasscode('111111');
        expect(showOverlay).not.toHaveBeenCalled();
        // and the flag is not set: the correct entry starts the change
        await view.checkConfirmPasscode('958347');
        expect(showOverlay).toHaveBeenCalledTimes(1);
    });
});
