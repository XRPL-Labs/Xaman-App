/**
 * Dialogs of the system (an alert, a prompt, an action sheet) are a window of their own, over every
 * screen of the app, also over the lock screen. Two rules keep them away from the lock screen:
 *
 * 1. A dialog that code asks for while the user is not in the unlocked app waits for the user
 *    (`lockGate`). `installAlertGate()` (once, at the start of the app) puts that wait in front of
 *    `Alert.alert` and `Alert.prompt` of React Native, so every caller has it; the helpers `Prompt`
 *    and `ActionSheet` use `whenAllowed`. The lock screen and the start of the app have alerts that
 *    must show at once: they use `alertNow`.
 *
 * 2. A dialog that is open when the app locks is closed (`closeDialogsAtLock`), and its answer is
 *    "no": the `onDismiss` of the caller runs, or with none the handler of its cancel button. Never
 *    another button. The same on Android and iOS (iOS by itself gives no answer for a dialog that is
 *    closed by code; Android gives only `onDismiss`).
 *
 * Android shows one alert at a time: a new alert takes the place of the one on the screen. An alert
 * that waited, and a warning that the user must answer (`alertUntilAnswered`), are shown when no
 * dialog of the app is open, so they take the place of nothing. On iOS the same line is used: the
 * alerts and prompts that waited come one after the other, each one after the answer to the one
 * before it (iOS would show them all at the same moment, one over the other). An alert that code
 * asks for with the user in the unlocked app shows at once, as before.
 */
import { Alert, AlertButton, AlertOptions, Platform } from 'react-native';

import Localize from '@locale';

import { CloseOpenDialogs } from './app';
import { isUserInApp, whenUserInApp } from './lockGate';

type AlertArguments = Parameters<typeof Alert.alert>;
type PromptArguments = Parameters<typeof Alert.prompt>;

/* Open dialogs ==================================================================== */
interface OpenDialog {
    // an answer was given (a button, a dismiss): nothing more runs for this dialog
    answered: boolean;
    // the "no" of the caller
    onDismiss?: () => void;
    onCancel?: () => void;
    // Information with one way out (one plain button): it has no "no". When it is closed with no
    // answer it is shown again, and its button runs at the tap of the user.
    again?: () => void;
    // closes the dialog on the screen, for a dialog that the native close of the app does not know
    close?: () => void;
    // an alert of React Native (Android shows one of those at a time)
    alert?: boolean;
}

const openDialogs = new Set<OpenDialog>();
// dialogs that wait until no dialog of the app is open
let whenFreeLine: Array<() => void> = [];

// an alert of React Native is open (a prompt or an action sheet of the app is another window)
const alertIsOpen = () => [...openDialogs].some((dialog) => dialog.alert);

const showNextWhenFree = () => {
    if (alertIsOpen()) return;
    if (!isUserInApp()) {
        // The app locked while a dialog of the line was open (issue 710): every dialog of the line waits
        // for the user again, in the order of the line. (One at a time here put the later ones of the
        // line behind the first one, and the order after the unlock was 1, 3, 2.)
        const line = whenFreeLine;
        whenFreeLine = [];
        line.forEach((next) => next());
        return;
    }
    whenFreeLine.shift()?.();
};

const answer = (dialog: OpenDialog): boolean => {
    if (dialog.answered) return false;
    dialog.answered = true;
    openDialogs.delete(dialog);
    // after the handler of this answer (it can show a dialog of its own)
    if (whenFreeLine.length > 0) Promise.resolve().then(showNextWhenFree);
    return true;
};

// the answer "no" (for information with one way out: it comes again)
const answerNo = (dialog: OpenDialog) => {
    if (!answer(dialog)) return;
    try {
        (dialog.again ?? dialog.onDismiss ?? dialog.onCancel)?.();
    } catch {
        // the "no" of one caller does not stop the "no" of the others
    }
};

/**
 * A dialog that is shown now. The caller asks `answered()` when a button was used (true: run the
 * handler of the button), and tells `dismissed()` when the system says the dialog went with no button.
 */
const trackDialog = (no: Pick<OpenDialog, 'onDismiss' | 'onCancel' | 'again' | 'close' | 'alert'>) => {
    const dialog: OpenDialog = { answered: false, ...no };
    openDialogs.add(dialog);
    return {
        answered: (): boolean => {
            // A button of a dialog that is still on the screen while the user is not in the unlocked
            // app (the moment of a return, before the lock check has ended) is a "no".
            if (!isUserInApp()) {
                answerNo(dialog);
                return false;
            }
            return answer(dialog);
        },
        dismissed: () => {
            if (answer(dialog)) dialog.onDismiss?.();
        },
    };
};

/**
 * The app locks (or its activity was made again): the dialogs of the system that are on the screen
 * go, each with the answer "no".
 */
const closeDialogsAtLock = (): Promise<number> => {
    const open = [...openDialogs];
    open.forEach((dialog) => {
        try {
            dialog.close?.();
        } catch {
            // the native close below is the fall-back
        }
    });
    // the answers now: an answer of the system that comes later finds the dialog answered
    open.forEach(answerNo);
    return CloseOpenDialogs();
};

/* The wait ==================================================================== */
/** Runs `show` now with the user in the unlocked app, else when the user is there again. */
const whenAllowed = (show: () => void) => {
    if (isUserInApp()) {
        show();
        return;
    }
    whenUserInApp().then(show);
};

/** As `whenAllowed`, and not before the alerts of the app that are open have an answer. */
const whenFree = (show: () => void) => {
    whenAllowed(() => {
        if (!alertIsOpen()) {
            show();
            // A dialog whose answer the app can not know (iOS: one with no list of buttons) is not an open
            // dialog of the line: the dialogs after it do not wait for its answer (issue 710).
            if (whenFreeLine.length > 0 && !alertIsOpen()) Promise.resolve().then(showNextWhenFree);
            return;
        }
        whenFreeLine.push(() => whenFree(show));
    });
};

/* React Native's Alert ==================================================================== */
let alertOfReactNative: typeof Alert.alert | undefined;
let promptOfReactNative: typeof Alert.prompt | undefined;
// React Native's own alert code runs now (on iOS its `Alert.alert` calls `Alert.prompt`): that inner
// call is not a new dialog, it does not wait and it is not counted again
let inner = 0;
// alerts with no handler (information only) that wait: the same one is not added a second time
const waitingInformation = new Set<string>();

const showInner = (show: () => void) => {
    inner += 1;
    try {
        show();
    } finally {
        inner -= 1;
    }
};

// The same buttons and options, with the answers told to the list of open dialogs.
//
// An alert with no buttons of the caller gets the "OK" that React Native adds by itself (Android: the
// same text; iOS: the "OK" of the app's language, in the same style), so that its answer is known.
//
// `again` shows the same alert again. It is used for information with one way out (no buttons, or
// one plain button, and no `onDismiss`): closed at the lock, such an alert comes again after the
// unlock and its button runs at the tap of the user. No handler runs from the close.
const withAnswers = (
    buttons: AlertButton[] | undefined,
    options: AlertOptions | undefined,
    again: () => void,
    plainDefault: boolean,
): { buttons?: AlertButton[]; options?: AlertOptions } => {
    const ofCaller = Array.isArray(buttons) && buttons.length > 0 ? buttons : undefined;
    let list = ofCaller;
    if (!list && plainDefault && !Array.isArray(buttons)) {
        list = Platform.OS === 'android' ? [{ text: 'OK' }] : [{ text: Localize.t('global.ok'), style: 'cancel' }];
    }
    if (!list) {
        // (Android tells a dismiss also for an alert with an empty list of buttons)
        if (Platform.OS !== 'android') return { buttons, options };
        list = [];
    }
    const cancel = ofCaller?.find((button) => button.style === 'cancel');
    const oneWayOut = !options?.onDismiss && list.length === 1 && !cancel;
    const dialog = trackDialog({
        alert: true,
        onDismiss: options?.onDismiss ?? undefined,
        onCancel: cancel?.onPress ? () => cancel.onPress!() : undefined,
        again: oneWayOut ? again : undefined,
    });
    return {
        buttons: list.map((button) => ({
            ...button,
            onPress: (value?: string) => {
                if (dialog.answered()) button.onPress?.(value);
            },
        })),
        options: { ...options, onDismiss: dialog.dismissed },
    };
};

// The buttons that iOS gives a prompt with a callback function: "Cancel" + "OK" for a prompt that
// takes text, one "OK" for a prompt of the type 'default' (no text field).
const promptButtons = (callback: (text: string) => void, type?: string): AlertButton[] => {
    const ok: AlertButton = { text: Localize.t('global.ok'), onPress: (value?: string) => callback(value as string) };
    if (type === 'default') return [ok];
    return [{ text: Localize.t('global.cancel'), style: 'cancel' }, ok];
};

const hasHandler = (buttons?: AlertButton[], options?: AlertOptions) =>
    !!options?.onDismiss || (Array.isArray(buttons) && buttons.some((button) => !!button.onPress));

/**
 * An alert that shows now, also while the app is locked or its lock state is not known yet. For the
 * lock screen and for the errors of the start of the app. It is not closed when the app locks.
 */
const alertNow = (...args: AlertArguments) => {
    // through `Alert.alert` of this moment: inside `showInner` the gate passes it on as it is
    showInner(() => Alert.alert(...args));
};
/** Runs `show` as a part of `alertNow`: a call of `Alert.alert` / `Alert.prompt` in it shows at once. */
alertNow.inner = showInner;

/**
 * A warning that the user must answer with its one button. When it goes with no answer (the app
 * locked, or on Android another alert took its place), it comes again when the user is in the
 * unlocked app and no other dialog of the app is open.
 */
const alertUntilAnswered = (title: string, message: string, button: string) => {
    const show = () => {
        whenFree(() => {
            const dialog = trackDialog({ onDismiss: show, alert: true });
            showInner(() =>
                Alert.alert(title, message, [{ text: button, onPress: () => dialog.answered() }], {
                    cancelable: false,
                    onDismiss: dialog.dismissed,
                }),
            );
        });
    };
    show();
};

const installAlertGate = () => {
    if (alertOfReactNative) return;
    const { alert, prompt } = Alert;
    alertOfReactNative = alert;
    promptOfReactNative = prompt;
    Alert.alert = (title, message, buttons, options) => {
        if (inner > 0) {
            alert.call(Alert, title, message, buttons, options);
            return;
        }
        const show = () => {
            const again = () => Alert.alert(title, message, buttons, options);
            const tracked = withAnswers(buttons, options, again, true);
            showInner(() => alert.call(Alert, title, message, tracked.buttons, tracked.options));
        };
        if (isUserInApp()) {
            show();
            return;
        }
        // It waits. Information only (no handler): one of the same text is enough.
        const information = hasHandler(buttons, options) ? undefined : `${title}\n${message}`;
        if (information !== undefined) {
            if (waitingInformation.has(information)) return;
            waitingInformation.add(information);
        }
        whenFree(() => {
            if (information !== undefined) waitingInformation.delete(information);
            show();
        });
    };
    Alert.prompt = (title, message, callbackOrButtons, type, defaultValue, keyboardType, options) => {
        if (inner > 0) {
            prompt.call(Alert, title, message, callbackOrButtons, type, defaultValue, keyboardType, options);
            return;
        }
        const show = () => {
            // A callback function in place of a list of buttons (the callback gets the text of the
            // "OK"): the same dialog as a list of buttons, so that its answers are known too. Closed
            // at the lock, its answer is "no" as for a cancel by the user: the callback does not run,
            // also not for an "OK" that comes later or while the user is not in the unlocked app.
            const list =
                typeof callbackOrButtons === 'function' ? promptButtons(callbackOrButtons, type) : callbackOrButtons;
            if (!Array.isArray(list)) {
                prompt.call(Alert, title, message, list, type, defaultValue, keyboardType, options);
                return;
            }
            const again = () =>
                Alert.prompt(title, message, callbackOrButtons, type, defaultValue, keyboardType, options);
            const tracked = withAnswers(list, options, again, false);
            prompt.call(Alert, title, message, tracked.buttons, type, defaultValue, keyboardType, tracked.options);
        };
        if (isUserInApp()) {
            show();
            return;
        }
        // it waited: after the alerts of the app that are open, as an alert that waited
        whenFree(show);
    };
};

/** For tests: React Native's own functions again, and no open dialog. */
const removeAlertGate = () => {
    openDialogs.clear();
    whenFreeLine = [];
    waitingInformation.clear();
    inner = 0;
    if (!alertOfReactNative) return;
    Alert.alert = alertOfReactNative;
    Alert.prompt = promptOfReactNative!;
    alertOfReactNative = undefined;
    promptOfReactNative = undefined;
};

export type { AlertArguments, PromptArguments };
export {
    installAlertGate,
    removeAlertGate,
    alertNow,
    alertUntilAnswered,
    whenAllowed,
    trackDialog,
    closeDialogsAtLock,
};
