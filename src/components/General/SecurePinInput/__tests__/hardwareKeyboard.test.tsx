import React from 'react';
import { AccessibilityInfo, Platform, TextInput, UIManager } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import SecurePinInput from '../SecurePinInput';

describe('Passcode keyboard', () => {
    const onBothPlatforms = it.each(['ios', 'android'] as const);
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

    onBothPlatforms('combines touch, rapid repeated digits and Backspace on %s', async (os) => {
        Platform.OS = os;
        await act(async () => { tree = renderer.create(pad()); });
        expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
        act(() => button('0').onPress());
        type('1', '1', '2', 'Backspace', '3', '4', '5', '6');
        expect(finish).toHaveBeenCalledTimes(1);
        expect(finish).toHaveBeenCalledWith('011345');
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('1 of 6 digits entered');
    });

    onBothPlatforms('ignores unrelated keys and accepts a retry after a clear on %s', async (os) => {
        Platform.OS = os;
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

    it('keeps the native key view on the keys on Android', async () => {
        Platform.OS = 'android';
        await act(async () => { tree = renderer.create(pad()); });
        expect(nativePads()).toHaveLength(1);
        expect(nativePads()[0].props.testID).toBe('virtual-keyboard');
        expect(holdsDots(nativePads()[0])).toBe(false);
    });

    it('only enables post-unlock key handling on the Android lock pad', async () => {
        Platform.OS = 'android';
        await act(async () => { tree = renderer.create(pad()); });
        expect(keys().lockScreen).toBeUndefined();
        act(() => tree.update(React.cloneElement(pad(), { lockScreen: true })));
        expect(keys().lockScreen).toBe(true);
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

    onBothPlatforms('allows retry after a synchronous failure on %s', async (os) => {
        Platform.OS = os;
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

    onBothPlatforms('drops key events while signing, including events already in flight on %s', async (os) => {
        Platform.OS = os;
        await act(async () => { tree = renderer.create(pad()); });
        const press = keys().onPinKey;
        act(() => tree.update(pad(true, true)));
        expect(keys().onPinKey).toBeUndefined();
        act(() => press({ nativeEvent: { key: '1' } }));
        expect(finish).not.toHaveBeenCalled();
        expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    });

    onBothPlatforms('keeps secrets and older binaries on the existing pad on %s', async (os) => {
        Platform.OS = os;
        await act(async () => { tree = renderer.create(pad(false)); });
        expect(keys().onPinKey).toBeUndefined();
        expect(button('1').accessibilityRole).toBe(os === 'ios' ? 'keyboardkey' : 'button');
        jest.mocked(UIManager.hasViewManagerConfig).mockReturnValue(false);
        act(() => tree.update(pad()));
        expect(keys().onPinKey).toBeUndefined();
    });

    it('leaves Android button activation to the focused native control', async () => {
        Platform.OS = 'android';
        await act(async () => { tree = renderer.create(pad()); });
        for (const id of ['y', '3', 'x', '2']) {
            expect(button(id).accessibilityRole).toBe('button');
            expect(button(id).onAccessibilityAction).toBeUndefined();
            act(() => button(id).onPress());
        }
        expect(biometric.mock.calls).toEqual([[]]);
        type('0', '0', '0', '0', '0');
        expect(finish).toHaveBeenCalledWith('200000');
    });

    // A fast keyboard sends the next digits while the caller still checks the complete entry.
    describe('digits that come while a complete entry waits for the caller', () => {
        const input = () => tree.root.findByType(SecurePinInput).instance;
        const one = (...presses: string[]) => presses.forEach((key) => type(key));
        // A caller that can take two more entries, as the first step of Change passcode.
        const ahead = (typeAhead = 2, isLoading = false) => React.cloneElement(pad(true, isLoading), { typeAhead });

        onBothPlatforms('keeps two entries of them and starts the next entries with them on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            type(...'123456', ...'958347');
            one(...'958347', '0');
            expect(finish.mock.calls).toEqual([['123456']]);
            expect(input().state.digits).toBe('123456');
            expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
            act(() => input().clearInput(true));
            expect(finish.mock.calls).toEqual([['123456'], ['958347']]);
            // The next entry has the same digits as the entry before it: it is submitted, once.
            act(() => input().clearInput(true));
            expect(finish.mock.calls).toEqual([['123456'], ['958347'], ['958347']]);
            // The 19th digit was over the limit of two entries.
            act(() => input().clearInput(true));
            expect(finish).toHaveBeenCalledTimes(3);
            expect(input().state.digits).toBe('');
            expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
        });

        onBothPlatforms('submits each entry once when the caller asks for the next entry at once on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            for (let entry = 0; entry < 3; entry++) finish.mockImplementationOnce(() => input().clearInput(true));
            type(...'123456', ...'958347', ...'958347');
            expect(finish.mock.calls).toEqual([['123456'], ['958347'], ['958347']]);
            expect(input().state).toMatchObject({ digits: '', typedAhead: '' });
        });

        onBothPlatforms('starts an entry that is not complete and says its length on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            one(...'123456', '9', '5');
            jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
            act(() => input().clearInput(true));
            expect(input().state.digits).toBe('95');
            expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
            expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('2 of 6 digits entered');
            one(...'8347');
            expect(finish.mock.calls).toEqual([['123456'], ['958347']]);
        });

        onBothPlatforms('drops them at each clear that does not ask for them on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            type(...'123456', ...'958347');
            act(() => input().clearInput());
            expect(input().state).toMatchObject({ digits: '', typedAhead: '' });
            act(() => input().clearInput(true));
            expect(input().state.digits).toBe('');
            expect(finish.mock.calls).toEqual([['123456']]);
        });

        onBothPlatforms('takes no digit from a touch on the full pad on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            type(...'12345');
            // A double tap on the last digit, and more taps while the caller checks the entry.
            act(() => ['6', '6', '9', '5'].forEach((key) => button(key).onPress()));
            expect(input().state).toMatchObject({ digits: '123456', typedAhead: '' });
            act(() => input().clearInput(true));
            expect(input().state.digits).toBe('');
            expect(finish.mock.calls).toEqual([['123456']]);
        });

        onBothPlatforms('does not edit the complete entry that the caller checks on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            type(...'123456', 'Backspace');
            act(() => button('x').onPress());
            act(() => button('x').onLongPress());
            expect(input().state.digits).toBe('123456');
            // Long press on Delete takes all digits that came after the entry, and only those.
            type('9', '5');
            act(() => button('x').onLongPress());
            expect(input().state).toMatchObject({ digits: '123456', typedAhead: '' });
            type('7');
            act(() => input().clearInput(true));
            expect(input().state.digits).toBe('7');
            // An entry that is not complete is edited as before.
            act(() => button('x').onLongPress());
            expect(input().state.digits).toBe('');
            expect(finish.mock.calls).toEqual([['123456']]);
        });

        onBothPlatforms('Backspace takes the last of them, and no digit of the complete entry on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            type(...'123456', '9', '5', 'Backspace', '8', '7', 'Backspace');
            expect(input().state.digits).toBe('123456');
            act(() => input().clearInput(true));
            expect(input().state.digits).toBe('98');
            type(...'3456');
            type('0', 'Backspace', 'Backspace');
            expect(input().state).toMatchObject({ digits: '983456', typedAhead: '' });
            expect(finish.mock.calls).toEqual([['123456'], ['983456']]);
        });

        onBothPlatforms('keeps none while signing and none for a caller that did not ask on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead()); });
            type(...'123456');
            act(() => tree.update(ahead(2, true)));
            act(() => '958347'.split('').forEach((key) => button(key).onPress()));
            act(() => tree.update(ahead()));
            expect(input().state.typedAhead).toBe('');
            act(() => tree.unmount());
            // The lock, Authenticate, signing, set-up and secret numbers: as before, also Backspace.
            await act(async () => { tree = renderer.create(pad()); });
            type(...'123456', ...'958347');
            expect(input().state).toMatchObject({ digits: '123456', typedAhead: '' });
            type('Backspace');
            expect(input().state.digits).toBe('12345');
            type('6', '9');
            act(() => input().clearInput(true));
            expect(input().state.digits).toBe('');
            expect(finish.mock.calls).toEqual([['123456'], ['123456'], ['123456']]);
        });

        onBothPlatforms('keeps only the entries that the caller can still take on %s', async (os) => {
            Platform.OS = os;
            await act(async () => { tree = renderer.create(ahead(1)); });
            type(...'123456', ...'958347', ...'958347');
            expect(input().state.typedAhead).toBe('958347');
            // The caller goes to its last step: the pad keeps nothing more.
            act(() => tree.update(ahead(0)));
            act(() => input().clearInput(true));
            expect(input().state).toMatchObject({ digits: '958347', typedAhead: '' });
            type('3', '3');
            expect(input().state).toMatchObject({ digits: '958347', typedAhead: '' });
            expect(finish.mock.calls).toEqual([['123456'], ['958347']]);
        });
    });
});
