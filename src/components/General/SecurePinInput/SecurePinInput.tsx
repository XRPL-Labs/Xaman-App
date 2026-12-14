/**
 * SecurePinInput
 *
    <SecurePinInput />
 *
 */
import { secretNoAutofillProps } from '../TextInput/noAutofill';

import React, { Component } from 'react';
import {
    View,
    Text,
    TouchableHighlight,
    TouchableWithoutFeedback,
    TextInput,
    Platform,
    NativeSyntheticEvent,
    TextInputKeyPressEventData,
    ViewStyle,
    ViewProps,
    UIManager,
    requireNativeComponent,
    AccessibilityInfo,
} from 'react-native';

import StyleService from '@services/StyleService';

import { VibrateHapticFeedback } from '@common/helpers/interface';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';

import Localize from '@locale';

import { Icon } from '@components/General/Icon';
import { LoadingIndicator } from '@components/General/LoadingIndicator';
import { SensitiveAccessibilityView } from '@components/General/SensitiveAccessibilityView';

import styles from './styles';
import { AppStyles } from '@theme/index';
import { AndroidPinPaneLayout, ANDROID_PIN_MIN_HEIGHT } from './AndroidPinEntry';

/* Types ==================================================================== */
interface Props {
    virtualKeyboard: boolean;
    // Opt in for passcodes only. The same component also accepts account secrets.
    hardwareKeyboard?: boolean;
    lockScreen?: boolean;
    // How many entries the caller can take after this one with no question to the user. The pad keeps that many
    // entries of the hardware key digits that come while a complete entry waits for the caller (a fast keyboard),
    // and that complete entry is not edited: the caller must clear it.
    typeAhead?: number;
    supportBiometric: boolean;
    condensed?: boolean;
    length: number;
    clearOnFinish: boolean;
    enableHapticFeedback?: boolean;
    isLoading?: boolean;
    pinPadStyle?: ViewStyle | ViewStyle[];
    /** Actual caller allocation, used only by an Android multi-window pane. */
    paneLayout?: AndroidPinPaneLayout;
    // what screen readers call the digits field; the passcode unless set
    accessibilityLabel?: string;
    accessibilityHint?: string;
    onInputFinish: (pin: string) => void;
    onBiometryPress: () => void;
}

type PinKeyEvent = NativeSyntheticEvent<{ key: string }>;
type KeyboardEvent = NativeSyntheticEvent<{ connected: boolean }>;
type PinPadProps = ViewProps & {
    lockScreen?: boolean;
    onPinKey?: (event: PinKeyEvent) => void;
    onHardwareKeyboardChange?: (event: KeyboardEvent) => void;
};
const NativePinPad = requireNativeComponent<PinPadProps>('XamanPinPadView');

interface State {
    digits: string;
    // Digits that came while a complete entry waits for the caller: see the `typeAhead` prop.
    typedAhead: string;
    // Counts the entries that started from `typedAhead`: such an entry can equal the entry before it.
    entry: number;
    voiceOver: boolean;
    keyboardConnected: boolean;
}

const BUTTONS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Y', '0', 'X'];
const ACTIVATE = [{ name: 'activate' }];
const PANE_CONTAINER = { width: '100%' as const };
const PANE_DIGITS = { height: 32 };
const PANE_KEYBOARD = { width: '100%' as const, marginTop: 8, paddingHorizontal: 0 };
const PANE_NUMBER = { fontSize: 24, lineHeight: 28 };
const PANE_ALPHA = { fontSize: 9, lineHeight: 10 };
const PANE_DELETE_ICON = { marginTop: 0 };
/* Component ==================================================================== */
class SecurePinInput extends Component<Props, State> {
    static contextType = AndroidWindowSurroundContext;

    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;

    private inputRef: React.RefObject<TextInput>;
    private clearInputTimeout: NodeJS.Timeout | undefined;
    private lastKeyEventTimestamp: number;
    private screenReaderListener?: ReturnType<typeof AccessibilityInfo.addEventListener>;

    static defaultProps: Partial<Props> = {
        virtualKeyboard: false,
        supportBiometric: true,
        length: 6,
        clearOnFinish: false,
        enableHapticFeedback: true,
        onBiometryPress: () => {},
    };

    constructor(props: Props) {
        super(props);

        this.state = {
            digits: '',
            typedAhead: '',
            entry: 0,
            voiceOver: true,
            keyboardConnected: false,
        };

        this.lastKeyEventTimestamp = 0;

        this.inputRef = React.createRef();
    }

    componentDidMount() {
        const { hardwareKeyboard } = this.props;
        if (Platform.OS !== 'ios' || !hardwareKeyboard) return;

        // VoiceOver's typing modes need keyboard keys. Full Keyboard Access can navigate buttons.
        let changed = false;
        this.screenReaderListener = AccessibilityInfo.addEventListener('screenReaderChanged', (voiceOver) => {
            changed = true;
            this.setState({ voiceOver });
        });
        AccessibilityInfo.isScreenReaderEnabled().then((voiceOver) => {
            if (this.screenReaderListener && !changed) this.setState({ voiceOver });
        }).catch(() => {
            // Keep the existing keyboard key role if the initial query fails.
        });
    }

    onHardwareKeyboardChange = ({ nativeEvent: { connected } }: KeyboardEvent) => {
        this.setState({ keyboardConnected: connected });
    };

    componentDidUpdate(_: Props, previous: State) {
        const { length } = this.props;
        const { digits, entry } = this.state;
        if (digits === previous.digits && entry === previous.entry) return;

        // Submit once per completed entry, even when React batches several presses.
        if (digits.length === length) {
            try {
                this.onFinish(digits);
            } catch {
                // A failed caller must not unmount the lock or expose input in an error report.
                this.clearInput();
            }
        } else if (digits.length) {
            // A programmatic clear is silent. The caller announces a failed check.
            this.announceProgress(digits.length);
        }
    }

    componentWillUnmount() {
        this.screenReaderListener?.remove();
        this.screenReaderListener = undefined;
        if (this.clearInputTimeout) clearTimeout(this.clearInputTimeout);
    }

    public focus = () => {
        const { virtualKeyboard } = this.props;
        if (!virtualKeyboard) {
            // blur first
            if (this.inputRef.current) {
                this.inputRef.current.blur();
            }

            setTimeout(() => {
                if (this.inputRef.current) {
                    this.inputRef.current.focus();
                }
            }, 100);
        }
    };

    public blur = () => {
        const { virtualKeyboard } = this.props;
        if (!virtualKeyboard) {
            setTimeout(() => {
                if (this.inputRef.current) {
                    this.inputRef.current.blur();
                }
            }, 100);
        }
    };

    onFinish = (digits: string) => {
        const { clearOnFinish, onInputFinish } = this.props;

        // blur the input
        this.blur();

        // callback
        if (onInputFinish) {
            onInputFinish(digits);
        }

        // clear the input if necessary
        if (clearOnFinish) {
            this.clearInputTimeout = setTimeout(() => this.clearInput(), 1000);
        }
    };

    // screen readers: say how many digits are entered, never which
    announceProgress = (count: number) => {
        const { length } = this.props;

        AccessibilityInfo.announceForAccessibility(Localize.t('global.passcodeDigitsEntered', { count, length }));
    };

    onInput = (key: string, hardwareKey = false) => {
        const { enableHapticFeedback, typeAhead, length, isLoading } = this.props;
        if (isLoading) return;

        if (enableHapticFeedback) {
            VibrateHapticFeedback('impactLight');
        }

        this.setState(({ digits, typedAhead }) => {
            // The caller checks a complete entry: Backspace takes only a digit that came after it.
            if (key === 'Backspace' && typeAhead && digits.length === length) {
                return typedAhead ? { digits, typedAhead: typedAhead.slice(0, -1) } : null;
            }
            const next = key === 'Backspace' ? digits.slice(0, -1) : digits + key;
            if (next.length <= length) return { digits: next, typedAhead };
            // The entry is complete and the caller has not cleared it yet. A caller that asked for it gets a
            // hardware key digit with `clearInput(true)`: it shows nothing and announces nothing. A touch on a
            // full pad (a double tap on the last digit) is dropped.
            if (!hardwareKey || !typeAhead || digits.length !== length) return null;
            return { digits, typedAhead: (typedAhead + key).slice(0, typeAhead * length) };
        }, () => {
            const { digits } = this.state;
            if (key === 'Backspace' && !digits.length) this.announceProgress(0);
        });
    };

    onPinKey = ({ nativeEvent: { key } }: PinKeyEvent) => {
        if (key === 'Backspace' || /^[0-9]$/.test(key)) this.onInput(key, true);
    };

    onKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
        // debounce
        if (Math.abs(this.lastKeyEventTimestamp - event.timeStamp) < 20) {
            return;
        }

        this.lastKeyEventTimestamp = event.timeStamp;

        // filter keys
        if (!event.nativeEvent.key.match(/^([0-9]+|Backspace)$/i)) {
            return;
        }

        // trigger onChange
        this.onInput(event.nativeEvent.key);
    };

    // `keepTypedAhead`: the caller accepted the entry and asks for the next one, so the digits that came in the
    // meantime start it. Each other clear (a wrong entry, an alert) drops them: nothing is entered unseen.
    clearInput = (keepTypedAhead = false) => {
        const { length, typeAhead } = this.props;
        const keep = keepTypedAhead === true;
        this.setState(({ typedAhead, entry }) => {
            const digits = keep ? typedAhead.slice(0, length) : '';
            const rest = keep ? typedAhead.slice(length, length + (typeAhead || 0) * length) : '';
            return { digits, typedAhead: rest, entry: digits ? entry + 1 : entry };
        });
    };

    // long press on delete
    clearAllInput = () => {
        const { typeAhead, length } = this.props;
        const { digits } = this.state;
        // The caller checks a complete entry: only the digits that came after it go.
        if (typeAhead && digits.length === length) {
            this.setState({ typedAhead: '' });
            return;
        }
        this.clearInput();
        this.announceProgress(0);
    };

    private paneKeyStyle = (): ViewStyle | undefined => {
        const { virtualKeyboard, paneLayout } = this.props;
        const { context } = this;
        if (Platform.OS !== 'android' || !context?.fullPane || !virtualKeyboard) return undefined;
        const height = typeof paneLayout?.height === 'number' && Number.isFinite(paneLayout.height)
            ? paneLayout.height : ANDROID_PIN_MIN_HEIGHT;
        return { width: undefined, minWidth: 44, maxWidth: 90, flex: 1,
            height: Math.max(44, Math.min(48, (height - 56) / 4)), margin: 2 };
    };

    renderNumText = (flag: number) => {
        const { supportBiometric, onBiometryPress, hardwareKeyboard } = this.props;
        const { voiceOver, keyboardConnected } = this.state;
        const navigate = Platform.OS === 'ios' && hardwareKeyboard && keyboardConnected && !voiceOver;
        const keyRole = Platform.OS === 'ios' && !navigate ? 'keyboardkey' : 'button';
        const actions = navigate ? ACTIVATE : undefined;
        const paneKey = this.paneKeyStyle();

        return BUTTONS.slice(flag, flag + 3).map((item, index) => {
            // Space on a focused button and a tap have the same effect. Leave Space itself to UIKit.
            const press = () => {
                if (item === 'Y') {
                    onBiometryPress?.();
                } else {
                    this.onInput(item === 'X' ? 'Backspace' : item);
                }
            };
            if (item === 'X') {
                return (
                    <TouchableHighlight
                        testID="x-key"
                        underlayColor={StyleService.value('$transparentContrast')}
                        activeOpacity={0.7}
                        style={[
                            styles.line,
                            ...(paneKey ? [paneKey] : []),
                        ]}
                        key="x-key"
                        accessible
                        accessibilityRole={keyRole}
                        accessibilityLabel={Localize.t('global.delete')}
                        onPress={press}
                        accessibilityActions={actions}
                        onAccessibilityAction={actions && press}
                        onLongPress={this.clearAllInput}
                    >
                        <Icon name="IconChevronLeft" style={[
                            styles.iconStyle,
                            AppStyles.marginTopNegativeSml,
                            ...(paneKey ? [PANE_DELETE_ICON] : []),
                        ]} size={35} />
                    </TouchableHighlight>
                );
            }
            if (item === 'Y') {
                if (supportBiometric) {
                    return (
                        <TouchableHighlight
                            testID="y-key"
                            underlayColor={StyleService.value('$transparentContrast')}
                            style={[
                                styles.line,
                                ...(paneKey ? [paneKey] : []),
                            ]}
                            accessible
                            accessibilityRole="button"
                            accessibilityLabel={Localize.t('settings.biometricAuthentication')}
                            activeOpacity={0.7}
                            key="y-key"
                            onPress={press}
                            accessibilityActions={actions}
                            onAccessibilityAction={actions && press}
                        >
                            <Icon name="IconFingerprint" style={styles.iconStyle} size={35} />
                        </TouchableHighlight>
                    );
                }

                return <View key={`${index}-line`} style={paneKey ? [styles.line, paneKey] : styles.line} />;
            }

            const alpha = (n: string): string => {
                const alphabet = 'ABC.DEF.GHI.JKL.MNO.PQRS.TUV.WXYZ';
                switch (n) {
                    case '2':
                    case '3':
                    case '4':
                    case '5':
                    case '6':
                    case '7':
                    case '8':
                    case '9':
                        return alphabet.split('.')[Number(n) - 2];
                    default:
                        return '';
                }
            };

            return (
                <TouchableHighlight
                    testID={`${item}-key`}
                    underlayColor={StyleService.value('$transparentContrast')}
                    style={[
                        styles.line,
                        ...(paneKey ? [paneKey] : []),
                    ]}
                    activeOpacity={0.7}
                    key={`${item}-key`}
                    onPress={press}
                    accessibilityActions={actions}
                    onAccessibilityAction={actions && press}
                    accessible
                    accessibilityRole={keyRole}
                    accessibilityLabel={item}
                >
                    <>
                        <Text style={paneKey ? [styles.numTextInt, PANE_NUMBER] : styles.numTextInt}>{item}</Text>
                        <Text style={paneKey ? [styles.numTextAlpha, PANE_ALPHA] : styles.numTextAlpha}>
                            {alpha(item)}
                        </Text>
                    </>
                </TouchableHighlight>
            );
        });
    };
    renderNum() {
        return BUTTONS.map((item, index) => {
            if (index % 3 === 0) {
                return (
                    <View style={styles.numWrap} key={`num-${index}`}>
                        {this.renderNumText(index)}
                    </View>
                );
            }

            return null;
        });
    }

    renderDots = () => {
        const { length } = this.props;
        const { digits } = this.state;

        const elements = [];
        for (let i = 0; i < length; i++) {
            elements.push(
                <View
                    key={`dot-${i}`}
                    style={[styles.pinStyle, digits.length > i ? { ...styles.pinActiveStyle } : {}]}
                />,
            );
        }

        return elements;
    };

    renderLoading = () => {
        return <LoadingIndicator />;
    };

    render() {
        const {
            condensed, virtualKeyboard, hardwareKeyboard, lockScreen, length, isLoading, pinPadStyle,
            accessibilityLabel, accessibilityHint,
        } = this.props;
        const { digits } = this.state;
        const paneKey = this.paneKeyStyle();

        // Older binaries without the native key handler keep the existing touch pad.
        const nativeKeys = hardwareKeyboard && virtualKeyboard && UIManager.hasViewManagerConfig('XamanPinPadView');
        const keysOnContainer = nativeKeys && Platform.OS === 'ios';
        const Pad = nativeKeys && Platform.OS === 'android' ? NativePinPad : View;
        // iOS with Full Keyboard Access: UIKit sends key presses to the item that has the focus ring and up
        // its responder chain, not to the first responder. The first item with the ring is the row of dots,
        // so the native key view holds the row of dots and the keys there.
        const Container: React.ComponentType<PinPadProps & { captureShield?: boolean }> = keysOnContainer
            ? NativePinPad
            : SensitiveAccessibilityView;
        const onPinKey = isLoading ? undefined : this.onPinKey;
        let props: {};

        // ios
        if (Platform.OS === 'ios') {
            props = { display: 'none' };
        } else {
            // android
            props = { style: styles.hiddenInput };
        }

        // Sensitive on Android 14+: apps that aren't accessibility tools (TalkBack is one)
        // can't see which keys are pressed.
        // No iOS capture cover here: the pad is also the app lock, which has to work while
        // the screen is mirrored. Secret numbers add the cover around this pad themselves.
        return (
            <TouchableWithoutFeedback testID="pin-input-container" onPress={this.focus} accessible={false}>
                <Container
                    captureShield={keysOnContainer ? undefined : false}
                    onPinKey={keysOnContainer ? onPinKey : undefined}
                    onHardwareKeyboardChange={keysOnContainer ? this.onHardwareKeyboardChange : undefined}
                    style={[
                        styles.container,
                        ...(paneKey ? [PANE_CONTAINER] : []),
                    ]}
                >
                    {!virtualKeyboard && (
                        <TextInput
                    // eslint-disable-next-line react/jsx-props-no-spreading
                            ref={this.inputRef}
                            testID="pin-input"
                            returnKeyType="done"
                            keyboardType="number-pad"
                            accessible
                            onKeyPress={this.onKeyPress}
                            disableFullscreenUI
                            secureTextEntry
                            caretHidden
                            value={digits}
                            maxLength={length}
                            // eslint-disable-next-line
                            {...props}
                            // a passcode is a secret: last, so that no prop of a caller can take the guard away
                            // eslint-disable-next-line react/jsx-props-no-spreading
                            {...secretNoAutofillProps}
                        />
                    )}
                    <View
                        style={[
                            styles.digits,
                            condensed && styles.digitsCondensed,
                            ...(paneKey ? [PANE_DIGITS] : []),
                        ]}
                        accessible
                        accessibilityLabel={accessibilityLabel ?? Localize.t('global.passcode')}
                        accessibilityHint={accessibilityHint ?? Localize.t('global.pleaseEnterYourPasscode')}
                        accessibilityValue={{
                            text: Localize.t('global.passcodeDigitsEntered', { count: digits.length, length }),
                        }}
                        accessibilityState={{ busy: !!isLoading }}
                    >{isLoading ? this.renderLoading() : this.renderDots()}</View>

                    {virtualKeyboard && (
                        <Pad testID="virtual-keyboard"
                            onPinKey={Pad === View ? undefined : onPinKey}
                            lockScreen={Pad === View ? undefined : lockScreen}
                            nativeID={keysOnContainer ? 'passcode-keys' : undefined}
                            style={[
                                styles.keyboardWrap,
                                pinPadStyle,
                                condensed && styles.keyboardWrapCondensed,
                                ...(paneKey ? [PANE_KEYBOARD] : []),
                            ]}
                        >
                            {this.renderNum()}
                        </Pad>
                    )}
                </Container>
            </TouchableWithoutFeedback>
        );
    }
}

/* Export Component ==================================================================== */
export default SecurePinInput;
