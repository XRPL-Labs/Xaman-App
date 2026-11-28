import { Platform } from 'react-native';

import { AppStyles } from '@theme';
import AuthenticateOverlay from '../AuthenticateOverlay';

let mockCapable = true;
jest.mock('@common/helpers/androidMultiWindow', () => ({
    supportsAndroidMultiWindowLayout: () => mockCapable && require('react-native').Platform.OS === 'android',
}));
jest.mock('react-native', () => ({
    View: 'View', Text: 'Text', SafeAreaView: 'SafeAreaView',
    Platform: { OS: 'android' },
    Animated: { Value: class { interpolate() { return 'scale'; } } },
}));
jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: () => ({ hapticFeedback: false }) },
}));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
jest.mock('@common/helpers/keyboard', () => ({
    __esModule: true, default: { addListener: jest.fn(), removeListener: jest.fn() },
}));
jest.mock('@common/constants', () => ({ AppScreens: { Overlay: { Auth: 'Auth' } } }));
jest.mock('@services', () => ({ AuthenticationService: {} }));
jest.mock('@common/libs/biometric', () => ({ BiometricErrors: {} }));
jest.mock('@components/General', () => ({ Button: 'Button', SecurePinInput: 'SecurePinInput', BlurView: 'BlurView' }));
jest.mock('@services/StyleService', () => ({
    __esModule: true, default: { create: (styles: any) => styles, isDarkMode: () => false },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: {
        row: { left: 0, right: 0, flexDirection: 'row' },
        flex1: { flex: 1 }, centerContent: { justifyContent: 'center' },
    },
    AppSizes: { screen: { width: 400, height: 800 }, paddingSml: 20, safeAreaBottomInset: 0 },
}));
jest.mock('@common/helpers/sideSafeArea', () => ({ sideBleedAbsolute: undefined }));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({
    AnimatedAndroidPaneCard: 'PaneCard',
}));
jest.mock('@components/General/SecurePinInput/AndroidPinEntry', () => ({ AndroidPinEntrySlot: 'PinSlot' }));

const nativePayload = require(
    'react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload',
);

const flexAttributes = { style: { flex: true, flexBasis: true } };
const pane = { left: 0, width: 407, height: 387, columnWidth: 407, scale: 1, fullPane: true };

const footerStyle = (overlay: AuthenticateOverlay) => {
    // Actual production render, without mounting or starting authentication:
    // BlurView > SafeAreaView > AndroidPaneCard > the third child (Cancel row).
    return overlay.render().props.children.props.children.props.children[2].props.style;
};

afterEach(() => { Platform.OS = 'android'; mockCapable = true; });

it('invalidates the unchanged Cancel row basis when the same Auth returns from an intrinsic pane', () => {
    const overlay = new AuthenticateOverlay({ canAuthorizeBiometrics: false, onSuccess: jest.fn() });
    const normal = footerStyle(overlay);
    const cold = nativePayload.create({ style: normal }, flexAttributes);
    // Yoga node/Node.cpp resolves positive flex to basis0 on a cold definite parent.
    expect(cold.flexBasis ?? (cold.flex > 0 ? 0 : 'auto')).toBe(0);
    let previous = normal;
    for (let cycle = 0; cycle < 2; cycle++) {
        overlay.context = pane;
        const split = footerStyle(overlay);
        const toPane = nativePayload.diff({ style: previous }, { style: split }, flexAttributes);
        overlay.context = undefined;
        const returned = footerStyle(overlay);
        const toNormal = nativePayload.diff({ style: split }, { style: returned }, flexAttributes);
        // CalculateLayout.cpp computeFlexBasisForChild retains a computed basis
        // unless undefined or WebFlexBasis is enabled. A real0 payload changes
        // the footer style and dirties that cache; absent/null cannot establish it.
        expect(toNormal?.flexBasis).toBe(0);
        expect(toPane?.flexBasis).toBe('auto');
        previous = returned;
    }
});

it.each([
    ['android', false],
    ['ios', true],
])('retains the exact three legacy footer style entries on unsupported %s', (os, capable) => {
    Platform.OS = os as typeof Platform.OS;
    mockCapable = capable as boolean;
    const overlay = new AuthenticateOverlay({ canAuthorizeBiometrics: false, onSuccess: jest.fn() });
    expect(footerStyle(overlay)).toEqual([AppStyles.row, AppStyles.flex1, AppStyles.centerContent]);
});
