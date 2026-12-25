import { Alert, NativeModules, Platform } from 'react-native';

import {
    alertNow,
    alertUntilAnswered,
    closeDialogsAtLock,
    installAlertGate,
    removeAlertGate,
    whenAllowed,
} from '../alertGate';
import { setUserInApp } from '../lockGate';

import Localize from '@locale';

const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe('alert gate', () => {
    let alert: jest.SpyInstance;
    let prompt: jest.SpyInstance;
    let closeBefore: any;

    // what React Native got for the newest alert
    const shown = () => {
        const call = alert.mock.calls[alert.mock.calls.length - 1];
        return { buttons: call[2] as any[], options: call[3] as any };
    };

    beforeEach(() => {
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        prompt = jest.spyOn(Alert, 'prompt').mockImplementation(() => {});
        closeBefore = NativeModules.AppUtilsModule.closeOpenDialogs;
        NativeModules.AppUtilsModule.closeOpenDialogs = jest.fn(async () => 1);
        installAlertGate();
    });
    afterEach(() => {
        removeAlertGate();
        setUserInApp(true);
        NativeModules.AppUtilsModule.closeOpenDialogs = closeBefore;
        alert.mockRestore();
        prompt.mockRestore();
    });

    describe('a dialog waits while the app is locked or away', () => {
        it('with the user in the unlocked app an alert and a prompt show at once', () => {
            Alert.alert('Title', 'Message');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Title', 'Message']);
            Alert.prompt('Title', 'Message');
            expect(prompt).toHaveBeenCalledTimes(1);
        });

        it('while the app is locked or away an alert waits, and shows when the user is in the app again', async () => {
            setUserInApp(false);
            Alert.alert('One');
            Alert.prompt('Two');
            await flush();
            expect(alert).not.toHaveBeenCalled();
            expect(prompt).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert.mock.calls[0][0]).toBe('One');
            // (one after the other: the prompt after the answer to the alert)
            expect(prompt).not.toHaveBeenCalled();
            alert.mock.calls[0][2][0].onPress();
            await flush();
            expect(prompt).toHaveBeenCalledTimes(1);
        });

        it('alertNow shows also while the app is locked (the alert of the lock screen)', () => {
            setUserInApp(false);
            alertNow('Error', 'text');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Error', 'text']);
        });

        it('whenAllowed runs its work at once or after the gate opens', async () => {
            const work = jest.fn();
            whenAllowed(work);
            expect(work).toHaveBeenCalledTimes(1);
            setUserInApp(false);
            whenAllowed(work);
            await flush();
            expect(work).toHaveBeenCalledTimes(1);
            setUserInApp(true);
            await flush();
            expect(work).toHaveBeenCalledTimes(2);
        });

        it('a second install changes nothing, and removeAlertGate gives the functions of React Native back', () => {
            installAlertGate();
            setUserInApp(false);
            Alert.alert('One');
            expect(alert).not.toHaveBeenCalled();
            removeAlertGate();
            Alert.alert('Two');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert).toHaveBeenCalledWith('Two');
        });
    });

    describe('a dialog that is open when the app locks goes with the answer "no"', () => {
        const yes = jest.fn();
        const no = jest.fn();
        const dismiss = jest.fn();
        beforeEach(() => {
            yes.mockClear();
            no.mockClear();
            dismiss.mockClear();
        });

        it('the system dialogs are closed', async () => {
            await closeDialogsAtLock();
            expect(NativeModules.AppUtilsModule.closeOpenDialogs).toHaveBeenCalledTimes(1);
        });

        it('a button of the user gives its own answer, one time', () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            shown().buttons[1].onPress();
            shown().buttons[1].onPress();
            shown().buttons[0].onPress();
            expect(yes).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
        });

        it('closed at the lock: the cancel button answers, never another button', async () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
            // a button press that comes after it does nothing
            shown().buttons[1].onPress();
            expect(yes).not.toHaveBeenCalled();
            // and a second lock does not answer again
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
        });

        it('closed at the lock: onDismiss of the caller answers when there is one, not the cancel button', async () => {
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }, { text: 'Yes', onPress: yes }], {
                onDismiss: dismiss,
            });
            await closeDialogsAtLock();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
            expect(yes).not.toHaveBeenCalled();
        });

        it('closed at the lock, Android: the dismiss that the system tells is the same answer, one time', async () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            const closing = closeDialogsAtLock();
            // React Native on Android calls onDismiss when the dialog goes
            shown().options.onDismiss();
            await closing;
            shown().options.onDismiss();
            expect(no).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
        });

        it('a dismiss by the user (Android: a tap beside the dialog) is not a lock: only onDismiss', async () => {
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }], { onDismiss: dismiss });
            shown().options.onDismiss();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }]);
            shown().options.onDismiss();
            expect(no).not.toHaveBeenCalled();
            // such a dialog is gone: a later lock gives it no answer
            await closeDialogsAtLock();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
        });

        it('information with one way out (one plain button): closed at the lock, it comes again', async () => {
            Alert.alert('Done', 'The passcode is changed', [{ text: 'OK', onPress: yes }]);
            expect(alert).toHaveBeenCalledTimes(1);
            setUserInApp(false);
            await closeDialogsAtLock();
            await flush();
            // no handler runs from the close, and the text is not lost
            expect(yes).not.toHaveBeenCalled();
            expect(alert).toHaveBeenCalledTimes(1);
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
            expect(alert.mock.calls[1].slice(0, 2)).toEqual(['Done', 'The passcode is changed']);
            // the handler runs at the tap of the user, one time
            shown().buttons[0].onPress();
            expect(yes).toHaveBeenCalledTimes(1);
            setUserInApp(false);
            await closeDialogsAtLock();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
        });

        it('an alert with no buttons of the caller is information too: it gets an "OK" and comes again', async () => {
            Alert.alert('Error', 'The request is expired');
            expect(shown().buttons).toHaveLength(1);
            setUserInApp(false);
            await closeDialogsAtLock();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
            shown().buttons[0].onPress();
            setUserInApp(false);
            await closeDialogsAtLock();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
        });

        it('one cancel button, or an alert with onDismiss, has its "no": it does not come again', async () => {
            Alert.alert('T', 'M', [{ text: 'Close', style: 'cancel', onPress: no }]);
            Alert.alert('T', 'M', [{ text: 'OK', onPress: yes }], { onDismiss: dismiss });
            setUserInApp(false);
            await closeDialogsAtLock();
            setUserInApp(true);
            await flush();
            expect(no).toHaveBeenCalledTimes(1);
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
            expect(alert).toHaveBeenCalledTimes(2);
        });

        it('a prompt with buttons has the same rule', async () => {
            Alert.prompt('T', 'M', [
                { text: 'Cancel', style: 'cancel', onPress: no },
                { text: 'Save', onPress: yes },
            ]);
            expect(prompt).toHaveBeenCalledTimes(1);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
        });

        it('the dialogs are closed also when the system call fails', async () => {
            NativeModules.AppUtilsModule.closeOpenDialogs = jest.fn(async () => {
                throw new Error('no activity');
            });
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }]);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
        });
    });
    describe('the answer "no" comes at the lock itself', () => {
        const yes = jest.fn();
        const no = jest.fn();
        beforeEach(() => {
            yes.mockClear();
            no.mockClear();
        });

        it('a "no" that throws does not stop the "no" of the other dialogs', async () => {
            Alert.alert('One', 'M', [
                {
                    text: 'No',
                    style: 'cancel',
                    onPress: () => {
                        throw new Error('handler');
                    },
                },
            ]);
            Alert.alert('Two', 'M', [{ text: 'No', style: 'cancel', onPress: no }]);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
        });

        it('a dialog that is opened right after the lock (a fast unlock): a plain dismiss is no cancel', async () => {
            Alert.alert('Old', 'M', [{ text: 'No', style: 'cancel', onPress: jest.fn() }]);
            closeDialogsAtLock();
            // the unlock a moment later, then a new dialog; the user closes it with Back
            Alert.alert('New', 'M', [{ text: 'No', style: 'cancel', onPress: no }]);
            shown().options.onDismiss();
            expect(no).not.toHaveBeenCalled();
        });

        it('a button that is used while the user is not in the unlocked app (the moment of a return) is a "no"', () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            // the app went away and came back: the lock check of the return has not ended yet
            setUserInApp(false);
            shown().buttons[1].onPress();
            expect(yes).not.toHaveBeenCalled();
            expect(no).toHaveBeenCalledTimes(1);
            // and nothing more for this dialog
            setUserInApp(true);
            shown().buttons[1].onPress();
            expect(yes).not.toHaveBeenCalled();
        });
    });

    describe('alerts that wait: one per message', () => {
        it('the same information three times while locked is one alert after the unlock', async () => {
            setUserInApp(false);
            Alert.alert('Error', 'The request is expired');
            Alert.alert('Error', 'The request is expired');
            Alert.alert('Error', 'The request is expired');
            Alert.alert('Error', 'Another text');
            setUserInApp(true);
            await flush();
            // (one after the other: the second one after the answer to the first)
            alert.mock.calls[0][2][0].onPress();
            await flush();
            expect(alert.mock.calls.map((call) => call[1])).toEqual(['The request is expired', 'Another text']);
            alert.mock.calls[1][2][0].onPress();
            // after it was shown the same text can come again
            setUserInApp(false);
            Alert.alert('Error', 'The request is expired');
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(3);
        });

        it('an alert with a handler is a question to its caller: each one stays', async () => {
            const first = jest.fn();
            const second = jest.fn();
            setUserInApp(false);
            Alert.alert('Question', 'Same text', [{ text: 'OK', onPress: first }]);
            Alert.alert('Question', 'Same text', [{ text: 'OK', onPress: second }]);
            setUserInApp(true);
            await flush();
            alert.mock.calls[0][2][0].onPress();
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
            alert.mock.calls[1][2][0].onPress();
            expect(first).toHaveBeenCalledTimes(1);
            expect(second).toHaveBeenCalledTimes(1);
        });
    });

    // Issue 710. iOS puts each alert on the screen at once, one over the other: the alerts that waited
    // for the unlock all came at the same moment, the newest one on top.
    describe('iOS: dialogs that waited come one after the other', () => {
        const press = (index: number, button = 0) => alert.mock.calls[index][2][button].onPress();
        const titles = () => alert.mock.calls.map((call) => call[0]);
        beforeAll(() => {
            expect(Platform.OS).toBe('ios');
        });

        it('three alerts with a handler: each one when the one before it has an answer, in their order', async () => {
            const answers: string[] = [];
            setUserInApp(false);
            ['One', 'Two', 'Three'].forEach((title) => {
                Alert.alert(title, 'M', [{ text: 'OK', onPress: () => answers.push(title) }]);
            });
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            press(0);
            await flush();
            expect(titles()).toEqual(['One', 'Two']);
            press(1);
            await flush();
            expect(titles()).toEqual(['One', 'Two', 'Three']);
            press(2);
            await flush();
            expect(alert).toHaveBeenCalledTimes(3);
            expect(answers).toEqual(['One', 'Two', 'Three']);
        });

        it('a cancel button is an answer too: the next one comes', async () => {
            setUserInApp(false);
            Alert.alert('One', 'M', [{ text: 'No', style: 'cancel' }, { text: 'Yes', onPress: jest.fn() }]);
            Alert.alert('Two', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            press(0, 0);
            await flush();
            expect(titles()).toEqual(['One', 'Two']);
        });

        it('a lock while the first one is on the screen: after the unlock the next one comes, one time', async () => {
            const no = jest.fn();
            const second = jest.fn();
            setUserInApp(false);
            Alert.alert('One', 'M', [{ text: 'No', style: 'cancel', onPress: no }, { text: 'Yes' }]);
            Alert.alert('Two', 'M', [{ text: 'OK', onPress: second }]);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            setUserInApp(false);
            await closeDialogsAtLock();
            await flush();
            expect(no).toHaveBeenCalledTimes(1);
            // locked: the second one still waits
            expect(titles()).toEqual(['One']);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One', 'Two']);
            press(1);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
            expect(second).toHaveBeenCalledTimes(1);
        });

        // Issue 710 (low point of the review of PR 783): the order was 1, 3, 2
        it('one-button information that the lock closed comes first again; the rest keep their order', async () => {
            const answers: string[] = [];
            setUserInApp(false);
            Alert.alert('One', 'M', [{ text: 'OK' }]);
            Alert.alert('Two', 'M', [{ text: 'OK', onPress: () => answers.push('Two') }]);
            Alert.alert('Three', 'M', [{ text: 'OK', onPress: () => answers.push('Three') }]);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            // a lock while "One" is on the screen
            setUserInApp(false);
            await closeDialogsAtLock();
            await flush();
            expect(titles()).toEqual(['One']);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One', 'One']);
            press(1);
            await flush();
            expect(titles()).toEqual(['One', 'One', 'Two']);
            press(2);
            await flush();
            expect(titles()).toEqual(['One', 'One', 'Two', 'Three']);
            press(3);
            await flush();
            expect(answers).toEqual(['Two', 'Three']);
            expect(alert).toHaveBeenCalledTimes(4);
        });

        it('a lock with "One" open, then a new dialog while locked: all come after the unlock, in order', async () => {
            setUserInApp(false);
            Alert.alert('One', 'M', [{ text: 'OK' }]);
            Alert.alert('Two', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            setUserInApp(true);
            await flush();
            setUserInApp(false);
            await closeDialogsAtLock();
            Alert.alert('Three', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            await flush();
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One', 'One']);
            press(1);
            await flush();
            press(2);
            await flush();
            expect(titles()).toEqual(['One', 'One', 'Two', 'Three']);
        });

        // Issue 710 (low point of the review of PR 783): such a dialog stopped the line
        it('a dialog with no list of buttons (its answer is not known) does not stop the ones after it', async () => {
            setUserInApp(false);
            Alert.alert('One', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            Alert.prompt('Bare prompt', 'M');
            Alert.alert('Bare alert', 'M', []);
            Alert.alert('After', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            expect(prompt).not.toHaveBeenCalled();
            press(0);
            await flush();
            expect(prompt).toHaveBeenCalledTimes(1);
            expect(prompt.mock.calls[0][2]).toBeUndefined();
            expect(titles()).toEqual(['One', 'Bare alert', 'After']);
        });

        it('a prompt that waited is in the same line', async () => {
            setUserInApp(false);
            Alert.alert('One', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            Alert.prompt('Two', 'M', [{ text: 'Cancel', style: 'cancel' }, { text: 'Save', onPress: jest.fn() }]);
            Alert.alert('Three', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            expect(prompt).not.toHaveBeenCalled();
            press(0);
            await flush();
            expect(prompt).toHaveBeenCalledTimes(1);
            expect(titles()).toEqual(['One']);
            (prompt.mock.calls[0][2] as any[])[1].onPress('text');
            await flush();
            expect(titles()).toEqual(['One', 'Three']);
        });

        it('an alert that code asks for with the user in the unlocked app shows at once, as before', async () => {
            Alert.alert('One', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            Alert.alert('Two', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            Alert.prompt('Three', 'M', [{ text: 'Cancel', style: 'cancel' }, { text: 'Save' }]);
            expect(titles()).toEqual(['One', 'Two']);
            expect(prompt).toHaveBeenCalledTimes(1);
        });

        it('two warnings that the user must answer: the second one after the answer to the first', async () => {
            alertUntilAnswered('Rooted', 'M', 'I understand');
            alertUntilAnswered('Screen reader', 'M', 'OK');
            await flush();
            expect(titles()).toEqual(['Rooted']);
            press(0);
            await flush();
            expect(titles()).toEqual(['Rooted', 'Screen reader']);
        });
    });

    // Issue 710. A prompt with a callback function (iOS gives it "Cancel" + "OK", the callback gets the
    // text of "OK") was not in the list of open dialogs: closed by the app it had no answer, and an "OK"
    // that came later ran the callback.
    describe('a prompt with a callback function', () => {
        const callback = jest.fn();
        const buttons = () => prompt.mock.calls[prompt.mock.calls.length - 1][2] as any[];
        beforeEach(() => {
            callback.mockClear();
        });

        it('has the buttons of iOS ("Cancel" + "OK"), and "OK" gives the text to the callback', () => {
            Alert.prompt('Name', 'Type it', callback, 'plain-text', 'before', 'default');
            expect(prompt).toHaveBeenCalledTimes(1);
            expect(prompt.mock.calls[0].slice(0, 2)).toEqual(['Name', 'Type it']);
            expect(prompt.mock.calls[0].slice(3, 6)).toEqual(['plain-text', 'before', 'default']);
            expect(buttons().map((button) => [button.text, button.style])).toEqual([
                [Localize.t('global.cancel'), 'cancel'],
                [Localize.t('global.ok'), undefined],
            ]);
            buttons()[1].onPress('typed');
            expect(callback).toHaveBeenCalledTimes(1);
            expect(callback).toHaveBeenCalledWith('typed');
        });

        it('"Cancel" of the user: the callback does not run (as iOS does)', () => {
            Alert.prompt('Name', 'Type it', callback);
            buttons()[0].onPress();
            expect(callback).not.toHaveBeenCalled();
        });

        it('closed at the lock: the answer is "no", the callback does not run, also not for a late "OK"', async () => {
            Alert.prompt('Name', 'Type it', callback);
            setUserInApp(false);
            await closeDialogsAtLock();
            // an answer of iOS that comes after the app closed the prompt
            buttons()[1].onPress('late');
            setUserInApp(true);
            buttons()[1].onPress('late');
            await flush();
            expect(callback).not.toHaveBeenCalled();
            // a question with a "no": it does not come again
            expect(prompt).toHaveBeenCalledTimes(1);
        });

        it('"OK" while the user is not in the unlocked app (the moment of a return) is a "no"', () => {
            Alert.prompt('Name', 'Type it', callback);
            setUserInApp(false);
            buttons()[1].onPress('typed');
            setUserInApp(true);
            buttons()[1].onPress('typed');
            expect(callback).not.toHaveBeenCalled();
        });

        it('it is an open dialog: an alert that waited comes after its answer', async () => {
            Alert.prompt('Name', 'Type it', callback);
            setUserInApp(false);
            Alert.alert('Waited', 'M', [{ text: 'OK', onPress: jest.fn() }]);
            setUserInApp(true);
            await flush();
            expect(alert).not.toHaveBeenCalled();
            buttons()[0].onPress();
            await flush();
            expect(alert).toHaveBeenCalledTimes(1);
        });

        it('the type "default" (no text field) has one "OK", as iOS gives it', () => {
            Alert.prompt('Title', 'Message', callback, 'default');
            expect(buttons().map((button) => button.text)).toEqual([Localize.t('global.ok')]);
            buttons()[0].onPress();
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('a prompt with no callback and no buttons goes to React Native as it is', () => {
            Alert.prompt('Title', 'Message');
            expect(prompt.mock.calls[0][2]).toBeUndefined();
        });
    });

    describe('Android shows one alert at a time', () => {
        let os: jest.ReplaceProperty<string>;
        beforeEach(() => {
            os = jest.replaceProperty(Platform, 'OS', 'android');
        });
        afterEach(() => {
            os.restore();
        });
        // React Native on Android: a new alert takes the place of the one on the screen, which tells "dismissed"
        const replaced = (index: number) => alert.mock.calls[index][3].onDismiss();
        const press = (index: number, button = 0) => alert.mock.calls[index][2][button].onPress();
        const titles = () => alert.mock.calls.map((call) => call[0]);

        it('every alert is known to be open, also the plain one (React Native adds its "OK")', async () => {
            Alert.alert('Plain', 'M');
            expect(shown().buttons.map((button) => button.text)).toEqual(['OK']);
            // so a warning does not take its place
            alertUntilAnswered('Warning', 'M', 'I understand');
            await flush();
            expect(titles()).toEqual(['Plain']);
            press(0);
            await flush();
            expect(titles()).toEqual(['Plain', 'Warning']);
        });

        it('alerts that waited come one after the other: each one when the one before it has an answer', async () => {
            setUserInApp(false);
            Alert.alert('One', 'M');
            Alert.alert('Two', 'M');
            setUserInApp(true);
            await flush();
            expect(titles()).toEqual(['One']);
            press(0);
            await flush();
            expect(titles()).toEqual(['One', 'Two']);
        });

        it('a warning that another alert took the place of comes again after that alert, not over it', async () => {
            alertUntilAnswered('Warning', 'M', 'I understand');
            expect(titles()).toEqual(['Warning']);
            Alert.alert('Other', 'M');
            replaced(0);
            await flush();
            // (before: the warning came again at once and removed the other alert)
            expect(titles()).toEqual(['Warning', 'Other']);
            press(1);
            await flush();
            expect(titles()).toEqual(['Warning', 'Other', 'Warning']);
            press(2);
            await flush();
            expect(titles()).toEqual(['Warning', 'Other', 'Warning']);
        });

        it('two warnings do not remove each other: the second one comes after the answer to the first', async () => {
            alertUntilAnswered('Rooted', 'M', 'I understand');
            alertUntilAnswered('Screen reader', 'M', 'OK');
            await flush();
            expect(titles()).toEqual(['Rooted']);
            press(0);
            await flush();
            expect(titles()).toEqual(['Rooted', 'Screen reader']);
            press(1);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
        });
    });

    describe('a warning that the user must answer', () => {
        it('has one button, can not be dismissed, and is over when the button is used', async () => {
            alertUntilAnswered('Warning', 'Text', 'I understand');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Warning', 'Text']);
            expect(shown().buttons.map((button) => button.text)).toEqual(['I understand']);
            expect(shown().options.cancelable).toBe(false);
            shown().buttons[0].onPress();
            await closeDialogsAtLock();
            setUserInApp(false);
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(1);
        });

        it('closed at the lock: it comes again after the unlock, one time', async () => {
            alertUntilAnswered('Warning', 'Text', 'I understand');
            setUserInApp(false);
            await closeDialogsAtLock();
            await flush();
            expect(alert).toHaveBeenCalledTimes(1);
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
            shown().buttons[0].onPress();
            setUserInApp(false);
            await closeDialogsAtLock();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(2);
        });

        it('asked for while the app is locked: it waits', async () => {
            setUserInApp(false);
            alertUntilAnswered('Warning', 'Text', 'I understand');
            await flush();
            expect(alert).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(1);
        });
    });
});
