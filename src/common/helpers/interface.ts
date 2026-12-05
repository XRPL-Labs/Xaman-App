import {
    AccessibilityInfo,
    Platform,
    ActionSheetIOS,
    ToastAndroid,
    Alert,
    NativeModules,
    AlertOptions,
    ActionSheetIOSOptions,
} from 'react-native';

import StyleService from '@services/StyleService';

import { alertNow, trackDialog, whenAllowed } from './alertGate';
import { isUserInApp, whenUserInApp } from './lockGate';

interface PromptOptions extends AlertOptions {
    type?: 'default' | 'plain-text';
    defaultValue?: string;
    keyboardType?: any;
    style?: string;
    placeholder?: string;
}

// the toast that waits for the user in the unlocked app: one, the newest
let waitingToast: { message: string; duration?: number } | undefined;

const Toast = (message: string, duration?: number) => {
    // A toast is over every screen (also over the lock screen) and it is spoken on iOS: not while the
    // user is not in the unlocked app. The newest one comes when the user is there again.
    if (!isUserInApp()) {
        const first = !waitingToast;
        waitingToast = { message, duration };
        if (first) {
            whenUserInApp().then(() => {
                const toast = waitingToast;
                waitingToast = undefined;
                if (toast) Toast(toast.message, toast.duration);
            });
        }
        return;
    }

    const toast = Platform.OS === 'android' ? ToastAndroid : NativeModules.Toast;
    toast.showWithGravity(
        message,
        duration === undefined ? toast.SHORT : duration,
        Platform.OS === 'android' ? ToastAndroid.CENTER : 2,
    );

    // TalkBack reads Android toasts; VoiceOver hears the iOS toast only when it is announced
    if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(message);
    }
};

const ActionSheet = (options: ActionSheetIOSOptions, callback: any, style?: 'dark' | 'light') => {
    const defaultOptions = { userInterfaceStyle: style || StyleService.isDarkMode() ? 'dark' : 'light' };
    const actionSheet = Platform.OS === 'android' ? NativeModules.ActionSheetAndroid : ActionSheetIOS;
    // A window of its own: not while the app is locked or away, and when the app locks it goes with
    // the answer "cancel" (see alertGate). Android gives no index for a cancel, iOS the cancel index.
    whenAllowed(() => {
        const cancelled = Platform.OS === 'android' ? undefined : options.cancelButtonIndex;
        const dialog = trackDialog({
            onDismiss: () => callback(cancelled),
            // iOS: React Native closes its newest action sheet (Android: the native close of the app)
            close: Platform.OS === 'ios' ? () => ActionSheetIOS.dismissActionSheet() : undefined,
        });
        actionSheet.showActionSheetWithOptions({ ...defaultOptions, ...options }, (...answer: any[]) => {
            if (dialog.answered()) callback(...answer);
        });
    });
};

// `now`: the dialog shows at once, also while the app is locked or its lock state is not known yet
// (the lock screen, an error of the start of the app); it is not closed when the app locks.
const showPrompt = (now: boolean, title: string, message: string, callbackOrButtons?: any, options?: PromptOptions) => {
    const defaultOptions = {
        userInterfaceStyle: options?.userInterfaceStyle ?? StyleService.isDarkMode() ? 'dark' : 'light',
    } as AlertOptions;

    if (!callbackOrButtons || !options || options.type === 'default') {
        // no input needed
        (now ? alertNow : Alert.alert)(title, message, callbackOrButtons, { ...defaultOptions, ...options });
    } else {
        // platform === ios
        if (Platform.OS === 'ios') {
            const show = () =>
                Alert.prompt(
                    title,
                    message,
                    callbackOrButtons,
                    options.type,
                    options.defaultValue,
                    options.keyboardType,
                    defaultOptions,
                );
            // (inside `alertNow` the prompt of React Native does not wait)
            if (now) alertNow.inner(show);
            else show();
            return;
        }

        // platform === android
        const { PromptAndroid } = NativeModules;
        const defaultButtons = [
            {
                text: 'Cancel',
            },
            {
                text: 'OK',
                onPress: callbackOrButtons,
            },
        ];

        const buttons = typeof callbackOrButtons === 'function' ? defaultButtons : callbackOrButtons;

        let config = {
            title: title || '',
            message: message || '',
            ...defaultOptions,
        } as any;

        if (options) {
            config = {
                ...config,
                cancelable: options.cancelable !== false,
                type: options.type ?? 'default',
                defaultValue: options.defaultValue ?? '',
                placeholder: options.placeholder ?? '',
            };
        }
        // At most three buttons (neutral, negative, positive). Ignore rest.
        // The text 'OK' should be probably localized. iOS Alert does that in native.
        const validButtons = buttons ? buttons.slice(0, 3) : [{ text: 'OK' }];
        const buttonPositive = validButtons.pop();
        const buttonNegative = validButtons.pop();
        const buttonNeutral = validButtons.pop();

        if (buttonNeutral) {
            config = { ...config, buttonNeutral: buttonNeutral.text || '' };
        }
        if (buttonNegative) {
            config = { ...config, buttonNegative: buttonNegative.text || '' };
        }
        if (buttonPositive) {
            config = {
                ...config,
                buttonPositive: buttonPositive.text || '',
            };
        }

        // A window of its own: not while the app is locked or away, and when the app locks it goes with
        // the answer of its cancel button (see alertGate).
        (now ? (show: () => void) => show() : whenAllowed)(() => {
            const cancel = Array.isArray(buttons)
                ? buttons.find((button: any) => button.style === 'cancel')
                : undefined;
            const dialog = now
                ? { answered: () => true, dismissed: () => undefined }
                : trackDialog({
                      onCancel: typeof cancel?.onPress === 'function' ? () => cancel.onPress() : undefined,
                      // one plain button: closed at the lock, it comes again after the unlock
                      again:
                          Array.isArray(buttons) && buttons.length === 1 && !cancel
                              ? () => showPrompt(false, title, message, callbackOrButtons, options)
                              : undefined,
                  });
            PromptAndroid.promptWithArgs(config, (action: string, buttonKey: string, input: string) => {
                if (action !== PromptAndroid.buttonClicked) {
                    dialog.dismissed();
                    return;
                }
                if (!dialog.answered()) return;
                if (buttonKey === PromptAndroid.buttonNeutral) {
                    typeof buttonNeutral.onPress === 'function' && buttonNeutral.onPress(input);
                } else if (buttonKey === PromptAndroid.buttonNegative) {
                    typeof buttonNegative.onPress === 'function' && buttonNegative.onPress();
                } else if (buttonKey === PromptAndroid.buttonPositive) {
                    typeof buttonPositive.onPress === 'function' && buttonPositive.onPress(input);
                }
            });
        });
    }
};

const Prompt = (title: string, message: string, callbackOrButtons?: any, options?: PromptOptions) =>
    showPrompt(false, title, message, callbackOrButtons, options);

/** As `Prompt`, for the lock screen and the start of the app: it shows at once. */
const PromptNow = (title: string, message: string, callbackOrButtons?: any, options?: PromptOptions) =>
    showPrompt(true, title, message, callbackOrButtons, options);

const VibrateHapticFeedback = (
    type:
        | 'impactLight'
        | 'impactMedium'
        | 'impactHeavy'
        | 'notificationSuccess'
        | 'notificationWarning'
        | 'notificationError',
) => {
    const { HapticFeedbackModule } = NativeModules;
    HapticFeedbackModule.trigger(type);
};

/* Export ==================================================================== */
export { Toast, ActionSheet, Prompt, PromptNow, VibrateHapticFeedback };
