import React from 'react';
import { AccessibilityInfo, Platform, TextInput, UIManager } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import SecurePinInput from '../SecurePinInput';

describe('iOS passcode keyboard', () => {
    const originalOS = Platform.OS;
    const finish = jest.fn();
    const remove = jest.fn();
    const biometric = jest.fn();
    let tree: renderer.ReactTestRenderer;
    let voiceOverChange: (enabled: boolean) => void;

    beforeEach(() => {
        Platform.OS = 'ios';
        jest.clearAllMocks();
        jest.spyOn(UIManager, 'hasViewManagerConfig').mockImplementation((name) => name === 'XamanPinPadView');
        jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
        jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((name, listener) => {
            if (name === 'screenReaderChanged') voiceOverChange = listener as (enabled: boolean) => void;
            return { remove } as any;
        });
    });

    afterEach(() => {
        act(() => tree.unmount());
        jest.restoreAllMocks();
        Platform.OS = originalOS;
    });

    const pad = (hardwareKeyboard = true, isLoading = false) => (
        <SecurePinInput virtualKeyboard hardwareKeyboard={hardwareKeyboard} onInputFinish={finish}
            enableHapticFeedback={false} length={6} isLoading={isLoading} onBiometryPress={biometric} />
    );
    // The native key view: the keys on Android, the row of dots and the keys on iOS.
    const keys = () => tree.root.findAll((node) => typeof node.type === 'string' &&
        node.props.testID === (Platform.OS === 'ios' ? 'pin-input-container' : 'virtual-keyboard'))[0].props;
    const nativePads = () => tree.root.findAll((node) => node.type === 'XamanPinPadView');
    const holdsDots = (node: renderer.ReactTestInstance) =>
        node.findAll((child) => /digits entered/.test(child.props.accessibilityValue?.text)).length > 0;
    const keyboard = (connected: boolean) => act(() => {
        keys().onHardwareKeyboardChange({ nativeEvent: { connected } });
    });
    const button = (key: string) => tree.root.findAllByProps({ testID: `${key}-key` })[0].props;
    const type = (...input: string[]) => act(() => {
        for (const key of input) keys().onPinKey({ nativeEvent: { key } });
    });

    it('combines touch, rapid repeated digits, numeric zero and Backspace in one submission', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
        act(() => button('0').onPress());
        type('1', '1', '2', 'Backspace', '3', '4', '5', '6');
        expect(finish).toHaveBeenCalledTimes(1);
        expect(finish).toHaveBeenCalledWith('011345');
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('1 of 6 digits entered');
    });

    it('ignores shortcuts, multi-character input and unrelated keys, and accepts a retry after a clear', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        type('Backspace', '123456', 'a', '!', 'Tab', ' ', 'Enter', 'Escape', 'ArrowUp');
        expect(finish).not.toHaveBeenCalled();
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('0 of 6 digits entered');
        jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
        type('1', '2', '3', '4', '5', '6');
        const input = tree.root.findByType(SecurePinInput).instance;
        act(() => input.clearInput());
        type('6', '5', '4', '3', '2', '1');
        expect(finish.mock.calls).toEqual([['123456'], ['654321']]);
        expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    });

    // Full Keyboard Access sends key presses to the focused item and up its responder chain.
    // The first focused item is the row of dots: it must be inside the native key view.
    it('takes the keys for the row of dots and the pad on iOS, also while VoiceOver is on', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        const check = () => {
            expect(nativePads()).toHaveLength(1);
            expect(nativePads()[0].props.onPinKey).toBeDefined();
            expect(holdsDots(nativePads()[0])).toBe(true);
            expect(nativePads()[0].findAllByProps({ testID: '1-key' }).length).toBeGreaterThan(0);
            expect(tree.root.findAllByProps({ testID: 'virtual-keyboard' }).length).toBeGreaterThan(0);
        };
        check();
        act(() => voiceOverChange(true));
        check();
    });

    it('keeps entered digits when VoiceOver switches between typing modes and focusable buttons', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        expect(button('1').accessibilityRole).toBe('keyboardkey');
        expect(button('1').onAccessibilityAction).toBeUndefined();
        keyboard(true);
        type('9');
        expect(button('1').accessibilityRole).toBe('button');
        expect(button('x').accessibilityRole).toBe('button');
        act(() => voiceOverChange(true));
        expect(button('1').accessibilityRole).toBe('keyboardkey');
        expect(button('x').accessibilityRole).toBe('keyboardkey');
        expect(button('1').onAccessibilityAction).toBeUndefined();
        expect(button('y').accessibilityRole).toBe('button');
        act(() => voiceOverChange(false));
        expect(button('1').accessibilityRole).toBe('button');
        type('0', '0', '0', '0', '0');
        expect(finish).toHaveBeenCalledWith('900000');
        keyboard(false);
        expect(button('1').accessibilityRole).toBe('keyboardkey');
        expect(button('x').onAccessibilityAction).toBeUndefined();
        act(() => tree.unmount());
        expect(remove).toHaveBeenCalledTimes(1);
    });

    it('activates the focused digit, Delete or biometric button without a touch', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        keyboard(true);
        for (const id of ['y', '3', 'x', '2']) {
            expect(button(id).accessibilityActions).toEqual([{ name: 'activate' }]);
            act(() => button(id).onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
        }
        expect(biometric.mock.calls).toEqual([[]]);
        type('0', '0', '0', '0', '0');
        expect(finish).toHaveBeenCalledWith('200000');
    });

    it('keeps the pad mounted and ready for retry when submission throws', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        finish.mockImplementationOnce(() => { throw new Error('test failure'); });
        type('1', '2', '3', '4', '5', '6');
        expect(tree.root.findByType(SecurePinInput).instance.state.digits).toBe('');
        type('1', '2');
        act(() => tree.root.findByType(SecurePinInput).instance.clearInput());
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
        type('6', '5', '4', '3', '2', '1');
        expect(finish).toHaveBeenLastCalledWith('654321');
    });

    it('drops key events while signing, including events already in flight', async () => {
        await act(async () => { tree = renderer.create(pad()); });
        const press = keys().onPinKey;
        act(() => tree.update(pad(true, true)));
        expect(keys().onPinKey).toBeUndefined();
        act(() => press({ nativeEvent: { key: '1' } }));
        expect(finish).not.toHaveBeenCalled();
        expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    });

    it('keeps account secrets, older iOS binaries and Android on their existing pad', async () => {
        await act(async () => { tree = renderer.create(pad(false)); });
        expect(keys().onPinKey).toBeUndefined();
        expect(button('1').accessibilityRole).toBe('keyboardkey');
        jest.mocked(UIManager.hasViewManagerConfig).mockReturnValue(false);
        act(() => tree.update(pad()));
        expect(keys().onPinKey).toBeUndefined();
        Platform.OS = 'android';
        jest.mocked(UIManager.hasViewManagerConfig).mockReturnValue(true);
        act(() => tree.update(pad()));
        expect(keys().onPinKey).toBeUndefined();
        expect(button('1').accessibilityRole).toBe('button');
    });
});
