import { Platform } from 'react-native';

import { AppStyles } from '@theme';
import LockOverlay from '../Lock/LockOverlay';
import ChangePasscodeView from '../../Settings/Security/ChangePasscode/ChangePasscodeView';
import PasscodeSetupView from '../../Setup/Passcode/PasscodeView';

let mockCapable = true;
jest.mock('@common/helpers/androidMultiWindow', () => ({
    supportsAndroidMultiWindowLayout: () => mockCapable && require('react-native').Platform.OS === 'android',
}));
jest.mock('@store/repositories', () => ({ CoreRepository: { getSettings: () => ({ hapticFeedback: false }) } }));
jest.mock('@store/types', () => ({ BiometryType: { None: 'none' } }));
jest.mock('@services', () => ({
    AppService: {}, AuthenticationService: {}, PushNotificationsService: {},
    StyleService: { getImage: () => 1, isDarkMode: () => false },
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true, default: { create: (styles: any) => styles },
}));
jest.mock('@services/AppService', () => ({ AppStateStatus: { Active: 'active' } }));
jest.mock('@common/libs/passcodeChange', () => ({ changePasscode: jest.fn() }));
jest.mock('@common/libs/biometric', () => ({ BiometricErrors: {}, Biometric: {} }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
jest.mock('@common/helpers/interface', () => ({
    Prompt: jest.fn(), Toast: jest.fn(), VibrateHapticFeedback: jest.fn(),
}));
jest.mock('@common/helpers/images', () => ({ Images: { Pincode: 1 } }));
jest.mock('@common/helpers/sideSafeArea', () => ({ sideBleedAbsolute: undefined }));
jest.mock('@common/constants', () => ({
    AppScreens: { Overlay: { Lock: 'Lock' }, Settings: { ChangePasscode: 'Change' }, Setup: { Passcode: 'Setup' } },
}));
jest.mock('@components/General', () => ({
    BlurView: 'BlurView', SecurePinInput: 'SecurePinInput', Header: 'Header',
    Button: 'Button', Spacer: 'Spacer', Footer: 'Footer',
}));
jest.mock('@components/General/PinInput/PinInput', () => ({ isStrong: jest.fn() }));
jest.mock('@components/General/SecurePinInput/AndroidPinEntry', () => ({
    AndroidPinEntryScroll: 'PinScroll', AndroidPinEntrySlot: 'PinSlot',
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: {
        flex1: { flex: 1 }, flex5: { flex: 5 }, flex8: { flex: 8 },
        paddingSml: { paddingVertical: 20, paddingHorizontal: 20 },
    },
    AppSizes: { screen: { width: 400, height: 800 }, paddingSml: 20, safeAreaBottomInset: 0, scale: (n: number) => n },
}));

const nativePayload = require(
    'react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload',
);

const flexAttributes = { style: { flex: true, flexGrow: true, flexShrink: true, flexBasis: true } };
const pane = { left: 0, width: 407, height: 387, columnWidth: 407, scale: 1, fullPane: true };
const elements = (element: any): any[] => (element?.props
    ? [element, ...[].concat(element.props.children || []).flatMap(elements)] : []);
const effectiveNativeFlex = (frames: any[]) => {
    const native: any = {};
    frames.forEach((style, index) => {
        const payload = index === 0 ? nativePayload.create({ style }, flexAttributes)
            : nativePayload.diff({ style: frames[index - 1] }, { style }, flexAttributes);
        Object.entries(payload ?? {}).forEach(([key, value]) => {
            // ReactAndroid/.../uimanager/LayoutShadowNode.java and
            // ViewManagersPropertyCache.java reset removed float props to native 0.
            native[key] = value === null ? key === 'flexBasis' ? undefined : 0 : value;
        });
    });
    // ReactCommon/yoga/yoga/node/Node.cpp gives defined grow priority over flex.
    return {
        grow: native.flexGrow ?? Math.max(0, native.flex ?? 0),
        basis: native.flexBasis != null && native.flexBasis !== 'auto'
            ? native.flexBasis : native.flex > 0 ? 0 : 'auto',
    };
};
const cases = [
    ['Lock body', () => new LockOverlay({}), AppStyles.flex5, 5],
    ['Change Passcode body', () => new ChangePasscodeView({}), AppStyles.flex8, 8],
    ['Setup explanation', () => new PasscodeSetupView({}), AppStyles.flex8, 8],
] as const;

afterEach(() => { Platform.OS = 'android'; mockCapable = true; });

it.each(cases)('restores %s native growth after two actual production-style pane returns', (
    _name, make, base, grow,
) => {
    Platform.OS = 'android';
    const screen: any = make();
    const bodyStyle = () => {
        const rendered = screen instanceof PasscodeSetupView ? screen.renderContent() : screen.render();
        return elements(rendered).find((node) => Array.isArray(node.props.style) &&
            node.props.style.includes(base))!.props.style;
    };
    const frames = [bodyStyle()];
    expect(effectiveNativeFlex(frames)).toEqual({ grow, basis: 0 });
    for (let cycle = 0; cycle < 2; cycle++) {
        screen.context = pane;
        frames.push(bodyStyle());
        screen.context = undefined;
        frames.push(bodyStyle());
        expect(effectiveNativeFlex(frames)).toEqual({ grow, basis: 0 });
    }
});

it.each([['android', false], ['ios', true]])(
    'keeps the original Setup explanation style on unsupported %s', (os, capable) => {
        Platform.OS = os as typeof Platform.OS;
        mockCapable = capable as boolean;
        const screen = new PasscodeSetupView({});
        expect(screen.renderContent().props.style).toEqual([AppStyles.flex8, AppStyles.paddingSml]);
    },
);
