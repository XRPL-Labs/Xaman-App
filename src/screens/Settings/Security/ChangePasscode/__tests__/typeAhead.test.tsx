/**
 * Change passcode with a fast hardware keyboard: the digits that come while the old passcode check runs, or before
 * the next step shows, start the next step. A lost digit gave a new passcode that the user did not type.
 * A step that ends with an alert takes none of them.
 */
import React from 'react';
import { Alert, UIManager } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { Prompt } from '@common/helpers/interface';
import { changePasscode } from '@common/libs/passcodeChange';
import SecurePinInput from '@components/General/SecurePinInput/SecurePinInput';

import ChangePasscodeView from '../ChangePasscodeView';

const mockAuthenticate = jest.fn();
const mockShowOverlay = jest.fn();

jest.mock('@services', () => ({
    AuthenticationService: { authenticatePasscode: (...args: any[]) => mockAuthenticate(...args) },
}));
jest.mock('@store/repositories', () => ({ CoreRepository: { getSettings: () => ({ hapticFeedback: false }) } }));
jest.mock('@store/models', () => ({}));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { showOverlay: (...args: any[]) => mockShowOverlay(...args), pop: jest.fn() },
}));
jest.mock('@common/helpers/interface', () => ({
    Prompt: jest.fn(), Toast: jest.fn(), VibrateHapticFeedback: jest.fn(),
}));
jest.mock('@common/libs/passcodeChange', () => ({ changePasscode: jest.fn() }));
jest.mock('@components/General', () => ({
    Header: 'Header',
    SecurePinInput: jest.requireActual('@components/General/SecurePinInput/SecurePinInput').default,
}));
jest.mock('@components/General/SecurePinInput/AndroidPinEntry', () => ({
    AndroidPinEntryScroll: ({ children }: any) => children,
    AndroidPinEntrySlot: ({ children }: any) => children(undefined),
}));

const OLD = '271828';
const NEW = '958347';

describe('Change passcode: digits typed ahead', () => {
    let tree: renderer.ReactTestRenderer;
    let answer: { resolve: () => void; reject: (error: Error) => void };
    let alertSpy: jest.SpyInstance;

    const view = () => tree.root.findByType(ChangePasscodeView).instance;
    const pad = () => tree.root.findByType(SecurePinInput).instance;
    // Hardware keys go to the native key view; a touch goes to the button of the digit.
    const keyView = () => tree.root.findAll((node) => typeof node.type === 'string' && !!node.props.onPinKey)[0].props;
    const type = (...keys: string[]) => act(() => {
        for (const key of keys.join('').match(/Backspace|\d/g)!) keyView().onPinKey({ nativeEvent: { key } });
    });
    const touch = (digits: string) => act(() => {
        for (const key of digits) tree.root.findAllByProps({ testID: `${key}-key` })[0].props.onPress();
    });
    const settle = () => act(async () => { await Promise.resolve(); });
    const savedPasscode = async () => {
        expect(mockShowOverlay).toHaveBeenCalledTimes(1);
        await mockShowOverlay.mock.calls[0][1].task();
        expect(changePasscode).toHaveBeenCalledTimes(1);
        return jest.mocked(changePasscode).mock.calls[0][0];
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        jest.spyOn(UIManager, 'hasViewManagerConfig').mockImplementation((name) => name === 'XamanPinPadView');
        mockAuthenticate.mockImplementation(() => new Promise<void>((resolve, reject) => {
            answer = { resolve, reject };
        }));
        await act(async () => { tree = renderer.create(<ChangePasscodeView />); });
    });

    afterEach(() => {
        act(() => tree.unmount());
        jest.restoreAllMocks();
    });

    it('takes the new passcode and its confirmation that were typed while the old passcode check ran', async () => {
        type(`${OLD}${NEW}${NEW}111`);
        expect(mockAuthenticate.mock.calls).toEqual([[OLD]]);
        expect(view().state.currentStep).toBe('ENTER_OLD_PASSCODE');
        expect(mockShowOverlay).not.toHaveBeenCalled();
        answer.resolve();
        await settle();
        expect(mockAuthenticate).toHaveBeenCalledTimes(1);
        expect(view().state.currentStep).toBe('CONFIRM_NEW_PASSCODE');
        expect(await savedPasscode()).toBe(NEW);
        expect(alertSpy).not.toHaveBeenCalled();
    });

    it('loses no digit when the check answers in the middle of the new passcode', async () => {
        type(OLD + NEW.slice(0, 2));
        answer.resolve();
        await settle();
        expect(view().state.currentStep).toBe('ENTER_NEW_PASSCODE');
        expect(pad().state.digits).toBe(NEW.slice(0, 2));
        // No gap between the new passcode and its confirmation.
        type(`${NEW.slice(2)}${NEW}12`);
        expect(await savedPasscode()).toBe(NEW);
        // The last step: the pad keeps the entry for a new try after a failed change, and no digit more.
        expect(pad().state).toMatchObject({ digits: NEW, typedAhead: '' });
    });

    it('takes no digit from a double tap on the last digit of the old passcode', async () => {
        touch(`${OLD}${OLD.slice(-1)}`);
        answer.resolve();
        await settle();
        expect(view().state.currentStep).toBe('ENTER_NEW_PASSCODE');
        expect(pad().state).toMatchObject({ digits: '', typedAhead: '' });
        touch(NEW);
        touch(NEW);
        expect(await savedPasscode()).toBe(NEW);
    });

    it('does not edit the old passcode while its check runs', async () => {
        type(OLD, 'Backspace');
        touch(OLD.slice(-1));
        expect(pad().state.digits).toBe(OLD);
        type(NEW, NEW);
        answer.resolve();
        await settle();
        expect(mockAuthenticate.mock.calls).toEqual([[OLD]]);
        expect(await savedPasscode()).toBe(NEW);
    });

    it('takes no digit after a wrong old passcode', async () => {
        type(OLD + NEW + NEW);
        answer.reject(new Error('Invalid passcode'));
        await settle();
        expect(alertSpy).toHaveBeenCalledTimes(1);
        expect(view().state.currentStep).toBe('ENTER_OLD_PASSCODE');
        expect(pad().state).toMatchObject({ digits: '', typedAhead: '' });
        expect(mockAuthenticate).toHaveBeenCalledTimes(1);
        expect(mockShowOverlay).not.toHaveBeenCalled();
        // A key of the burst that came before the alert had the keys: the answer to the alert takes it away.
        type('9');
        expect(pad().state.digits).toBe('9');
        act(() => alertSpy.mock.calls[0][2][0].onPress());
        expect(pad().state.digits).toBe('');
    });

    it('takes no digit after the question about a weak passcode', async () => {
        type(OLD);
        answer.resolve();
        await settle();
        type('123456123456');
        expect(Prompt).toHaveBeenCalledTimes(1);
        // The question can close with no answer (the app lock): the pad is empty at once.
        expect(pad().state).toMatchObject({ digits: '', typedAhead: '' });
        const [useAnyway, change] = jest.mocked(Prompt).mock.calls[0][2];
        act(() => useAnyway.onPress());
        expect(view().state.currentStep).toBe('CONFIRM_NEW_PASSCODE');
        expect(pad().state).toMatchObject({ digits: '', typedAhead: '' });
        type('123456');
        expect(await savedPasscode()).toBe('123456');
        act(() => change.onPress());
        expect(pad().state).toMatchObject({ digits: '', typedAhead: '' });
    });

    it('takes no digit after a confirmation that is not the new passcode', async () => {
        type(OLD);
        answer.resolve();
        await settle();
        type(`${NEW}958348${NEW}`);
        expect(alertSpy).toHaveBeenCalledTimes(1);
        expect(view().state.currentStep).toBe('ENTER_NEW_PASSCODE');
        expect(pad().state).toMatchObject({ digits: '', typedAhead: '' });
        expect(mockShowOverlay).not.toHaveBeenCalled();
        type('9');
        act(() => alertSpy.mock.calls[0][2][0].onPress());
        expect(pad().state.digits).toBe('');
    });
});
