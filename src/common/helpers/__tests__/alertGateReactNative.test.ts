/**
 * The alert gate with React Native's own `Alert` code (no mock of `Alert.alert`): only the native
 * side is a mock. On iOS `Alert.alert` of React Native calls `Alert.prompt`, which is the function
 * that the gate replaces: that inner call must not wait and must not count the dialog again.
 */
import { ActionSheetIOS, Alert, AccessibilityInfo, NativeModules, Platform } from 'react-native';

import { alertNow, closeDialogsAtLock, installAlertGate, removeAlertGate } from '../alertGate';
import { ActionSheet, Prompt, PromptNow, Toast } from '../interface';
import { Announce } from '../accessibility';
import { setUserInApp } from '../lockGate';

jest.mock('react-native/Libraries/Alert/RCTAlertManager', () => ({ alertWithArgs: jest.fn() }));

// eslint-disable-next-line import/no-unresolved
const RCTAlertManager = require('react-native/Libraries/Alert/RCTAlertManager');

const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe('alert gate with the Alert code of React Native, iOS', () => {
    const native = RCTAlertManager.alertWithArgs as jest.Mock;
    // what iOS got for the newest alert, and its callback (button key, text)
    const shown = () => {
        const call = native.mock.calls[native.mock.calls.length - 1];
        return { args: call[0], answer: call[1] as (key: string, value?: string) => void };
    };

    beforeAll(() => {
        expect(Platform.OS).toBe('ios');
    });
    beforeEach(() => {
        native.mockClear();
        NativeModules.AppUtilsModule.closeOpenDialogs = jest.fn(async () => 1);
        installAlertGate();
    });
    afterEach(() => {
        removeAlertGate();
        setUserInApp(true);
        jest.restoreAllMocks();
    });

    it('with the user in the unlocked app an alert is on the screen in the same turn, one time', () => {
        Alert.alert('Title', 'Message', [{ text: 'OK' }]);
        expect(native).toHaveBeenCalledTimes(1);
        expect(shown().args.title).toBe('Title');
    });

    it('the alert of the lock screen shows while the app is locked', () => {
        setUserInApp(false);
        alertNow('Error', 'Face ID is not available');
        expect(native).toHaveBeenCalledTimes(1);
        expect(shown().args.message).toBe('Face ID is not available');
    });

    it('PromptNow shows while the app is locked, with the colours of the app theme', () => {
        setUserInApp(false);
        PromptNow('Error', 'Face ID is not available');
        expect(native).toHaveBeenCalledTimes(1);
        expect(['light', 'dark']).toContain(shown().args.userInterfaceStyle);
        // with buttons, and the kind that takes text
        PromptNow('Warning', 'Sure?', [{ text: 'No' }, { text: 'Yes' }], { type: 'default' });
        expect(native).toHaveBeenCalledTimes(2);
        PromptNow('Name', 'Type it', [{ text: 'Cancel' }, { text: 'Save' }], { type: 'plain-text' });
        expect(native).toHaveBeenCalledTimes(3);
        expect(shown().args.type).toBe('plain-text');
    });

    it('an alert and a prompt of a screen wait while the app is locked, and show one time after it', async () => {
        setUserInApp(false);
        Alert.alert('One', 'Message', [{ text: 'OK' }]);
        Prompt('Two', 'Message', [{ text: 'Cancel' }, { text: 'Save' }], { type: 'plain-text' });
        await flush();
        expect(native).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        // (one after the other: the prompt after the answer to the alert)
        expect(native.mock.calls.map((call) => call[0].title)).toEqual(['One']);
        shown().answer('0');
        await flush();
        expect(native.mock.calls.map((call) => call[0].title)).toEqual(['One', 'Two']);
    });

    it('the buttons answer through React Native, one time; the lock gives the cancel answer one time', async () => {
        const no = jest.fn();
        const yes = jest.fn();
        Alert.alert('T', 'M', [
            { text: 'No', style: 'cancel', onPress: no },
            { text: 'Yes', onPress: yes },
        ]);
        expect(shown().args.cancelButtonKey).toBe('0');
        // iOS: the user taps "Yes" (the key of the button is its place)
        shown().answer('1');
        expect(yes).toHaveBeenCalledTimes(1);
        await closeDialogsAtLock();
        expect(no).not.toHaveBeenCalled();

        Alert.alert('T', 'M', [
            { text: 'No', style: 'cancel', onPress: no },
            { text: 'Yes', onPress: yes },
        ]);
        await closeDialogsAtLock();
        expect(no).toHaveBeenCalledTimes(1);
        // an answer of iOS that comes after the lock closed the alert does nothing
        shown().answer('1');
        expect(yes).toHaveBeenCalledTimes(1);
    });

    // Issue 710
    it('alerts with a handler that waited come one after the other, not all at the unlock', async () => {
        const first = jest.fn();
        const second = jest.fn();
        setUserInApp(false);
        Alert.alert('One', 'Message', [{ text: 'OK', onPress: first }]);
        Alert.alert('Two', 'Message', [{ text: 'OK', onPress: second }]);
        setUserInApp(true);
        await flush();
        expect(native.mock.calls.map((call) => call[0].title)).toEqual(['One']);
        shown().answer('0');
        await flush();
        expect(first).toHaveBeenCalledTimes(1);
        expect(native.mock.calls.map((call) => call[0].title)).toEqual(['One', 'Two']);
        shown().answer('0');
        await flush();
        expect(second).toHaveBeenCalledTimes(1);
        expect(native).toHaveBeenCalledTimes(2);
    });

    // Issue 710
    it('Prompt with a callback function: "OK" gives the text; closed at the lock the callback never runs', async () => {
        const callback = jest.fn();
        Prompt('Name', 'Type it', callback, { type: 'plain-text', defaultValue: 'before' });
        expect(native).toHaveBeenCalledTimes(1);
        expect(shown().args.type).toBe('plain-text');
        expect(shown().args.defaultValue).toBe('before');
        // "Cancel" (key 0, the cancel button) and "OK" (key 1)
        expect(shown().args.buttons.map((button: any) => Object.keys(button)[0])).toEqual(['0', '1']);
        expect(shown().args.cancelButtonKey).toBe('0');
        shown().answer('1', 'typed');
        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith('typed');

        Prompt('Name', 'Type it', callback, { type: 'plain-text' });
        await closeDialogsAtLock();
        shown().answer('1', 'late');
        expect(callback).toHaveBeenCalledTimes(1);
        // the user's own "Cancel" runs nothing either
        Prompt('Name', 'Type it', callback, { type: 'plain-text' });
        shown().answer('0');
        expect(callback).toHaveBeenCalledTimes(1);
    });
});

describe('the other dialogs and messages of the app', () => {
    beforeEach(() => {
        NativeModules.AppUtilsModule.closeOpenDialogs = jest.fn(async () => 0);
    });
    afterEach(() => {
        setUserInApp(true);
        jest.restoreAllMocks();
    });

    it('iOS: an action sheet that is open at the lock is closed by React Native, answer "cancel"', async () => {
        const show = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => {});
        const dismiss = jest.spyOn(ActionSheetIOS, 'dismissActionSheet').mockImplementation(() => {});
        const callback = jest.fn();
        ActionSheet({ options: ['Copy', 'Cancel'], cancelButtonIndex: 1 }, callback);
        expect(show).toHaveBeenCalledTimes(1);
        await closeDialogsAtLock();
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(1);
        // an item that iOS tells later does nothing, and a second lock closes nothing
        show.mock.calls[0][1](0);
        await closeDialogsAtLock();
        expect(callback).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledTimes(1);
    });

    it('an action sheet that was answered is not closed at the lock', async () => {
        const show = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => {});
        const dismiss = jest.spyOn(ActionSheetIOS, 'dismissActionSheet').mockImplementation(() => {});
        const callback = jest.fn();
        ActionSheet({ options: ['Copy', 'Cancel'], cancelButtonIndex: 1 }, callback);
        show.mock.calls[0][1](0);
        expect(callback).toHaveBeenCalledWith(0);
        await closeDialogsAtLock();
        expect(dismiss).not.toHaveBeenCalled();
        expect(callback).toHaveBeenCalledTimes(1);
    });

    // Issue 710: the Android prompt of the app with a callback function ("Cancel" + "OK")
    describe('Android: Prompt with a callback function', () => {
        let os: jest.ReplaceProperty<string>;
        const callback = jest.fn();
        // what the native prompt got, and its answer (action, button key, text)
        const answer = (...args: any[]) => {
            const { calls } = NativeModules.PromptAndroid.promptWithArgs.mock;
            return calls[calls.length - 1][1](...args);
        };
        beforeEach(() => {
            os = jest.replaceProperty(Platform, 'OS', 'android');
            callback.mockClear();
            NativeModules.PromptAndroid = {
                promptWithArgs: jest.fn(),
                buttonClicked: 'buttonClicked',
                dismissed: 'dismissed',
                buttonPositive: 'buttonPositive',
                buttonNegative: 'buttonNegative',
                buttonNeutral: 'buttonNeutral',
            };
        });
        afterEach(() => {
            os.restore();
            delete NativeModules.PromptAndroid;
        });

        it('"OK" gives the text to the callback; "Cancel" and a dismiss run nothing', () => {
            Prompt('Name', 'Type it', callback, { type: 'plain-text' });
            const config = NativeModules.PromptAndroid.promptWithArgs.mock.calls[0][0];
            expect([config.buttonNegative, config.buttonPositive]).toEqual(['Cancel', 'OK']);
            answer('buttonClicked', 'buttonPositive', 'typed');
            expect(callback).toHaveBeenCalledTimes(1);
            expect(callback).toHaveBeenCalledWith('typed');

            Prompt('Name', 'Type it', callback, { type: 'plain-text' });
            answer('buttonClicked', 'buttonNegative', '');
            Prompt('Name', 'Type it', callback, { type: 'plain-text' });
            answer('dismissed');
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('closed at the lock: the answer is "no", the callback never runs, and it does not come again', async () => {
            Prompt('Name', 'Type it', callback, { type: 'plain-text' });
            setUserInApp(false);
            await closeDialogsAtLock();
            // what Android tells after the close, and a tap that was on its way
            answer('dismissed');
            answer('buttonClicked', 'buttonPositive', 'late');
            setUserInApp(true);
            await flush();
            answer('buttonClicked', 'buttonPositive', 'late');
            expect(callback).not.toHaveBeenCalled();
            expect(NativeModules.PromptAndroid.promptWithArgs).toHaveBeenCalledTimes(1);
        });

        it('"OK" while the user is not in the unlocked app (the moment of a return) is a "no"', () => {
            Prompt('Name', 'Type it', callback, { type: 'plain-text' });
            setUserInApp(false);
            answer('buttonClicked', 'buttonPositive', 'typed');
            expect(callback).not.toHaveBeenCalled();
        });
    });

    it('a toast waits while the user is not in the unlocked app: the newest one comes, one time', async () => {
        NativeModules.Toast = { showWithGravity: jest.fn(), SHORT: 0 };
        const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        spoken.mockClear();
        setUserInApp(false);
        Toast('first');
        Toast('second');
        await flush();
        expect(NativeModules.Toast.showWithGravity).not.toHaveBeenCalled();
        expect(spoken).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        expect(NativeModules.Toast.showWithGravity).toHaveBeenCalledTimes(1);
        expect(NativeModules.Toast.showWithGravity.mock.calls[0][0]).toBe('second');
        expect(spoken).toHaveBeenCalledTimes(1);
    });

    it('nothing is spoken for a screen under the lock screen', async () => {
        const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        spoken.mockClear();
        Announce('in the app');
        expect(spoken).toHaveBeenCalledTimes(1);
        setUserInApp(false);
        Announce('dropped');
        let wanted = true;
        Announce('waits', { stillWanted: () => wanted });
        Announce('not wanted any more', { stillWanted: () => false });
        await flush();
        expect(spoken).toHaveBeenCalledTimes(1);
        setUserInApp(true);
        await flush();
        expect(spoken.mock.calls.map((call) => call[0])).toEqual(['in the app', 'waits']);
        wanted = false;
    });
});
