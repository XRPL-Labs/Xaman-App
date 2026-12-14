/**
 * Lock screen
 */

import React, { Component } from 'react';
import {
    AccessibilityInfo,
    BackHandler,
    Image,
    InteractionManager,
    Keyboard,
    NativeEventSubscription,
    Platform,
    SafeAreaView,
    Text,
    View,
} from 'react-native';

import { CoreRepository } from '@store/repositories';

import { AppService, AuthenticationService, StyleService } from '@services';
import { AppStateStatus } from '@services/AppService';

import { BiometricErrors } from '@common/libs/biometric';
import { isPasscodeCheckBusyError } from '@common/libs/passcodeScheme';

import { Navigator } from '@common/helpers/navigator';
import { PromptNow, VibrateHapticFeedback } from '@common/helpers/interface';
import { AppScreens } from '@common/constants';

import { BlurView, SecurePinInput } from '@components/General';

import Localize from '@locale';
import { biometricFailedText } from '@common/utils/biometricText';

import { AppStyles } from '@theme';
import { sideBleedAbsolute } from '@common/helpers/sideSafeArea';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import { AndroidPinEntryScroll, AndroidPinEntrySlot } from '@components/General/SecurePinInput/AndroidPinEntry';

import styles from './styles';

/* types ==================================================================== */
import { Props, State } from './types';

const NORMAL_BODY_STYLE = { alignItems: 'center' as const, justifyContent: 'center' as const };
const PANE_BODY_STYLE = { alignItems: 'center' as const };

/* Component ==================================================================== */
class LockOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.Lock;

    static contextType = AndroidWindowSurroundContext;

    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;

    private pendingBiometricAuthentication?: boolean;
    private backHandler?: NativeEventSubscription;
    private securePinInputRef: React.RefObject<SecurePinInput>;

    static options() {
        return {
            statusBar: {
                style: StyleService.isDarkMode() ? 'light' : 'dark',
            },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            coreSettings: CoreRepository.getSettings(),
            isBiometricAvailable: false,
            error: undefined,
        };

        this.securePinInputRef = React.createRef();

        // keep track of pending biometric authentications
        this.pendingBiometricAuthentication = false;
    }

    componentDidMount() {
        // add app state change listener
        AppService.addListener('appStateChange', this.onAppStateChange);

        // Back does nothing while the app is locked. This listener is the newest one, so it is the
        // first that gets Back: the screens under the lock screen do not get it.
        this.backHandler = BackHandler.addEventListener('hardwareBackPress', this.onBackPress);

        // check for biometric authentication
        InteractionManager.runAfterInteractions(() => {
            // dismiss any keyboard when it's locked
            Keyboard.dismiss();
            // first set the biometric status and then start authentication
            this.setBiometricStatus().then(this.startAuthentication);
        });
    }

    componentWillUnmount() {
        AppService.removeListener('appStateChange', this.onAppStateChange);
        this.backHandler?.remove();
        this.backHandler = undefined;
    }

    onBackPress = () => {
        return true;
    };

    onAppStateChange = (nextState: AppStateStatus) => {
        // resume the biometric authentication
        if (this.pendingBiometricAuthentication && nextState === AppStateStatus.Active) {
            this.pendingBiometricAuthentication = false;
            this.startAuthentication();
        }
    };

    setBiometricStatus = () => {
        return new Promise((resolve) => {
            AuthenticationService.isBiometricAvailable().then((status) => {
                this.setState(
                    {
                        isBiometricAvailable: status,
                    },
                    () => resolve(null),
                );
            });
        });
    };

    startAuthentication = () => {
        const { isBiometricAvailable } = this.state;

        // if any biometric method available then start the biometric authentication
        if (isBiometricAvailable) {
            if (AppService.currentAppState !== AppStateStatus.Active) {
                // so we wait for the app to come back to the Active state
                this.pendingBiometricAuthentication = true;
            } else {
                // start the authentication
                this.requestBiometricAuthenticate(true);
            }
        }
    };

    onUnlock = () => {
        const { onUnlock } = this.props;

        // Close the lock overlay, by its own id: an overlay that came after it (it is over the lock
        // screen) must not go in its place.
        Navigator.dismissLockOverlay();

        // run any callback
        if (typeof onUnlock === 'function') {
            onUnlock();
        }
    };

    onPasscodeEntered = (passcode: string) => {
        const { coreSettings } = this.state;

        AuthenticationService.authenticatePasscode(passcode)
            .then(this.onUnlock)
            .catch((e) => {
                // a check runs already: its answer comes, this entry is dropped
                if (isPasscodeCheckBusyError(e)) return;

                // wrong passcode entered
                if (coreSettings.hapticFeedback) {
                    VibrateHapticFeedback('notificationError');
                }

                // clear passcode input
                if (this.securePinInputRef.current) {
                    this.securePinInputRef.current.clearInput();
                }

                // set the error message
                const error = e.toString().replace('Error: ', '');
                this.setState({
                    error,
                });

                // screen readers: the red text under the logo is silent otherwise
                AccessibilityInfo.announceForAccessibility(error);
            });
    };

    requestBiometricAuthenticate = (system?: boolean) => {
        AuthenticationService.authenticateBiometrics(Localize.t('global.unlock'))
            .then(this.onUnlock)
            .catch((error) => {
                let errorMessage;
                // biometric's has been changed
                if (error.name === BiometricErrors.ERROR_BIOMETRIC_HAS_BEEN_CHANGED) {
                    errorMessage = Localize.t('global.biometricChangeError');
                    // disable biometrics
                    this.setState({
                        isBiometricAvailable: false,
                    });
                } else if (error.name !== BiometricErrors.ERROR_USER_CANCEL) {
                    // craft a new Error and ignore errors from user cancel
                    errorMessage = biometricFailedText();
                }

                if (errorMessage && !system) {
                    // an alert of the lock screen itself: it shows while the app is locked
                    PromptNow(Localize.t('global.error'), errorMessage);
                }
            });
    };

    render() {
        const { error, coreSettings, isBiometricAvailable } = this.state;
        const { plainBackdrop } = this.props;
        const { context } = this;
        const fullPane = Platform.OS === 'android' && context?.fullPane === true;
        const topInset = context?.topInset ?? 0;
        return (
            <BlurView
                style={sideBleedAbsolute ? [styles.blurView, sideBleedAbsolute] : styles.blurView}
                contentStyle={styles.blurView}
                blurAmount={Platform.OS === 'ios' ? 15 : 20}
                blurType={StyleService.isDarkMode() ? 'dark' : 'light'}
                // nothing of the app is behind the lock screen: the background of the theme, not a blur
                plainColor={plainBackdrop ? StyleService.value('$background') : undefined}
            >
                <SafeAreaView
                    testID="lock-overlay"
                    style={fullPane ? [styles.container, { paddingTop: topInset + 8, paddingBottom: 8,
                        paddingHorizontal: 8, marginBottom: 0 }] : styles.container}
                    // VoiceOver can't move to the app behind the lock screen
                    accessibilityViewIsModal
                >
                    <AndroidPinEntryScroll normalContentStyle={NORMAL_BODY_STYLE} paneContentStyle={PANE_BODY_STYLE}>
                        <View style={[AppStyles.centerAligned, AppStyles.paddingSml,
                        ...(fullPane ? [{ paddingTop: 4, paddingBottom: 4, paddingLeft: 4, paddingRight: 4 }] : [])]}>
                            <Image style={fullPane ? [styles.logo, { width: 96, height: 28 }] : styles.logo}
                            source={StyleService.getImage('XamanLogo')} />
                        </View>
                        <View style={[AppStyles.centerAligned, AppStyles.paddingSml,
                        ...(fullPane ? [{ paddingTop: 4, paddingBottom: 4, paddingLeft: 4, paddingRight: 4,
                            alignSelf: 'stretch' as const }] : [])]}>
                            <Text style={[AppStyles.p, AppStyles.bold,
                            ...(fullPane ? [AppStyles.textCenterAligned] : [])]}>
                                {Localize.t('global.pleaseEnterYourPasscode')}
                            </Text>
                        </View>

                        <View
                        style={[
                            AppStyles.flex5,
                            AppStyles.flexEnd,
                            ...(fullPane ? [{ alignSelf: 'stretch' as const, flex: 1, flexShrink: 0 }] : []),
                        ]}
                    >
                            <Text
                            style={[
                                AppStyles.p,
                                AppStyles.bold,
                                AppStyles.textCenterAligned,
                                AppStyles.colorRed,
                                AppStyles.paddingSml,
                                ...(fullPane ? [{ paddingTop: 4, paddingBottom: 4, paddingLeft: 4,
                                    paddingRight: 4 }] : []),
                            ]}
                        >
                                {error}
                            </Text>
                            <AndroidPinEntrySlot>{(paneLayout) => <SecurePinInput
                            ref={this.securePinInputRef}
                            virtualKeyboard
                            hardwareKeyboard
                            lockScreen
                            supportBiometric={isBiometricAvailable}
                            onBiometryPress={this.requestBiometricAuthenticate}
                            onInputFinish={this.onPasscodeEntered}
                            enableHapticFeedback={coreSettings.hapticFeedback}
                            length={6}
                            paneLayout={paneLayout}
                        />}</AndroidPinEntrySlot>
                        </View>
                    </AndroidPinEntryScroll>
                </SafeAreaView>
            </BlurView>
        );
    }
}

/* Export Component ==================================================================== */
export default LockOverlay;
