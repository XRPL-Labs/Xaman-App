/**
 * Setup Passcode Screen
 */

import React, { Component } from 'react';

import { SafeAreaView, View, Text, Image, LayoutAnimation, ImageBackground, Alert, Platform } from 'react-native';

import { CoreRepository } from '@store/repositories';
import { CoreModel } from '@store/models';
import { BiometryType } from '@store/types';

import { Biometric } from '@common/libs/biometric';
import { Images } from '@common/helpers/images';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { VibrateHapticFeedback, Toast } from '@common/helpers/interface';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import { supportsAndroidMultiWindowLayout } from '@common/helpers/androidMultiWindow';
import { AndroidPinEntryScroll, AndroidPinEntrySlot } from '@components/General/SecurePinInput/AndroidPinEntry';

import { PushNotificationsService, StyleService } from '@services';

import { Button, Spacer, Footer, SecurePinInput } from '@components/General';

import Localize from '@locale';

import { FinishSetupViewProps } from '@screens/Setup/Finish';
import { BiometrySetupViewProps } from '@screens/Setup/Biometry';
import { PushNotificationSetupViewProps } from '@screens/Setup/PushNotification';

import { AppStyles } from '@theme';
import styles from './styles';
import onboardingStyles from '../../Onboarding/styles';

/* types ==================================================================== */
enum Steps {
    EXPLANATION = 'EXPLANATION',
    ENTER_PASSCODE = 'ENTER_PASSCODE',
    CONFIRM_PASSCODE = 'CONFIRM_PASSCODE',
}

export interface Props {}

export interface State {
    coreSettings: CoreModel;
    passcode: string;
    passcodeConfirm: string;
    currentStep: Steps;
    isLoading: boolean;
}

/* Component ==================================================================== */
class PasscodeSetupView extends Component<Props, State> {
    static screenName = AppScreens.Setup.Passcode;

    static contextType = AndroidWindowSurroundContext;

    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;

    private pinInputRef: React.RefObject<SecurePinInput>;

    static options() {
        return { topBar: { visible: false } };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            coreSettings: CoreRepository.getSettings(),
            passcode: '',
            passcodeConfirm: '',
            currentStep: Steps.EXPLANATION,
            isLoading: false,
        };

        this.pinInputRef = React.createRef();
    }

    onFinishStep = async () => {
        const { passcode } = this.state;

        try {
            // set loading
            this.setState({
                isLoading: true,
            });

            // hash/save passcode
            const hashedPasscode = await CoreRepository.setPasscode(passcode);

            // reload the core settings
            const coreSettings = CoreRepository.getSettings();

            // check if passcode is saved correctly
            if (!hashedPasscode || !coreSettings || coreSettings.passcode !== hashedPasscode) {
                Alert.alert(Localize.t('global.error'), Localize.t('setupPasscode.UnableToStoreThePasscode'));
                return;
            }
            // if biometric auth supported move to page
            if (await this.isBiometricSupported()) {
                Navigator.push<BiometrySetupViewProps>(AppScreens.Setup.Biometric, {});
                return;
            }

            // biometric is not supported
            CoreRepository.saveSettings({ biometricMethod: BiometryType.None });

            // if push notification already granted then go to last part
            // the set-up never waits long for the push token (issue 729): after the time limit it goes on
            const granted = await PushNotificationsService.checkPermission({
                tokenWaitMs: PushNotificationsService.SETUP_TOKEN_WAIT_MS,
            });
            if (granted) {
                Navigator.push<FinishSetupViewProps>(AppScreens.Setup.Finish, {});
                return;
            }

            // go to the next step
            Navigator.push<PushNotificationSetupViewProps>(AppScreens.Setup.PushNotification, {});
        } catch (e) {
            Alert.alert(Localize.t('global.error'), Localize.t('global.unexpectedErrorOccurred'));
        } finally {
            // clear state
            setTimeout(() => {
                this.setState({
                    passcode: '',
                    passcodeConfirm: '',
                    currentStep: Steps.EXPLANATION,
                    isLoading: false,
                });
            }, 500);
        }
    };

    onNext = () => {
        const { currentStep } = this.state;

        LayoutAnimation.easeInEaseOut();

        if (currentStep === Steps.EXPLANATION) {
            this.setState({
                currentStep: Steps.ENTER_PASSCODE,
            });
        } else if (currentStep === Steps.ENTER_PASSCODE) {
            this.setState(
                {
                    currentStep: Steps.CONFIRM_PASSCODE,
                },
                () => {
                    if (this.pinInputRef?.current) {
                        this.cleanPinInput();
                        // this.pinInputRef?.current.focus();
                    }
                },
            );
        } else {
            this.onFinishStep();
        }
    };

    onBack = () => {
        const { currentStep } = this.state;

        // animation the step change
        LayoutAnimation.easeInEaseOut();

        if (currentStep === Steps.ENTER_PASSCODE) {
            this.setState({
                passcode: '',
                currentStep: Steps.EXPLANATION,
            });
        } else {
            this.setState(
                {
                    passcode: '',
                    passcodeConfirm: '',
                    currentStep: Steps.ENTER_PASSCODE,
                },
                () => {
                    if (this.pinInputRef?.current) {
                        this.cleanPinInput();
                    }
                },
            );
        }
    };

    isBiometricSupported = () => {
        // console.log('isBiometricSupported')
        return new Promise((resolve) => {
            Biometric.isSensorAvailable()
                .then(() => {
                    // console.log('isBiometricSupported true')
                    resolve(true);
                })
                .catch(() => {
                    // console.log('isBiometricSupported false')
                    resolve(false);
                });
        });
    };

    cleanPinInput = () => {
        requestAnimationFrame(() => {
            if (this.pinInputRef.current) {
                this.pinInputRef.current?.setState({
                    digits: '',
                });    
                this.pinInputRef.current.focus();
            }
        });
    };

    checkPasscode = (passcode: string) => {
        VibrateHapticFeedback('impactLight');
        this.setState(
            {
                passcode,
            },
            this.onNext,
        );
    };

    checkPasscodeConfirm = (passcodeConfirm: string) => {
        const { passcode } = this.state;

        // passcode doesn't match the confirmation pin
        if (passcode !== passcodeConfirm) {
            Toast(Localize.t('setupPasscode.passcodeDoNotMatch'));
            VibrateHapticFeedback('notificationError');

            // clean pin code
            if (this.pinInputRef?.current) {
                this.cleanPinInput();
                // this.pinInputRef?.current.focus();
            }

            // go back to entry step
            this.setState({
                passcode: '',
                currentStep: Steps.ENTER_PASSCODE,
            });
            return;
        }

        VibrateHapticFeedback('impactLight');
        this.setState({
            passcodeConfirm,
        });
    };

    onPasscodeEnter = (code: string) => {
        const { currentStep } = this.state;

        switch (currentStep) {
            case Steps.ENTER_PASSCODE:
                this.checkPasscode(code);
                break;
            case Steps.CONFIRM_PASSCODE:
                this.checkPasscodeConfirm(code);
                break;
            default:
                break;
        }
    };

    renderFooter = () => {
        const { currentStep, passcode, passcodeConfirm, isLoading } = this.state;
        const { context } = this;
        const fullPane = Platform.OS === 'android' && context?.fullPane === true;

        if (currentStep === Steps.EXPLANATION) {
            return (
                <Button testID="go-button" onPress={this.onNext} label={Localize.t('global.okLetsGo')} />
            );
        }

        return (
            <Footer style={[AppStyles.row, AppStyles.paddingBottom,
                ...(fullPane ? [{ paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 }] : [])]}>
                <View style={[AppStyles.flex1, AppStyles.paddingRightSml]}>
                    <Button
                        light
                        isDisabled={isLoading}
                        icon="IconChevronLeft"
                        iconStyle={styles.IconChevronLeft}
                        onPress={this.onBack}
                    />
                </View>

                <View style={AppStyles.flex4}>
                    <Button
                        testID="next-button"
                        isDisabled={
                            currentStep === Steps.ENTER_PASSCODE ? passcode.length < 6 : passcode !== passcodeConfirm
                        }
                        onPress={this.onNext}
                        label={
                            currentStep === Steps.ENTER_PASSCODE ? Localize.t('global.next') : Localize.t('global.save')
                        }
                        isLoading={isLoading}
                    />
                </View>
            </Footer>
        );
    };

    renderContent() {
        const { currentStep, coreSettings } = this.state;
        const { context } = this;
        const fullPane = Platform.OS === 'android' && context?.fullPane === true;

        if (currentStep === Steps.EXPLANATION) {
            return (
                <View testID="pin-code-explanation-view" style={[AppStyles.flex8, AppStyles.paddingSml,
                    // A removed native grow becomes zero and overrides flex:8.
                    ...(!fullPane && supportsAndroidMultiWindowLayout()
                        ? [{ flexGrow: 8, flexShrink: 0, flexBasis: 0 }] : []),
                    ...(fullPane ? [{ flex: 0, flexGrow: 1, flexShrink: 0, flexBasis: 'auto' as const }] : [])]}>
                    <View style={[AppStyles.centerAligned]}>
                        <Text style={[AppStyles.h5, AppStyles.strong]}>
                            {Localize.t('setupPasscode.setupAPasscode')}
                        </Text>
                        <Spacer size={20} />
                        <Text style={[AppStyles.p, AppStyles.textCenterAligned, AppStyles.colorSilver]}>
                            {Localize.t('setupPasscode.passCodeDescription')}
                        </Text>
                    </View>
                    <View style={[AppStyles.centerAligned, AppStyles.centerContent]}>
                        <Image style={[styles.instructionImage]} source={Images.Pincode} />
                    </View>
                </View>
            );
        }

        return (
            <View testID="pin-code-entry-view" style={[
                AppStyles.paddingTop,
                AppStyles.marginTop,
                AppStyles.paddingHorizontal,
                ...(fullPane ? [{ paddingTop: 4, marginTop: 0, paddingHorizontal: 8,
                    flexGrow: 1, flexShrink: 0 }] : []),
            ]}>
                <Text style={[
                    AppStyles.p,
                    AppStyles.textCenterAligned,
                    AppStyles.marginBottomSml,
                    ...(fullPane ? [{ marginBottom: 4 }] : []),
                ]}>
                    {currentStep === Steps.ENTER_PASSCODE
                        ? Localize.t('setupPasscode.setPasscode')
                        : Localize.t('setupPasscode.repeatPasscode')}
                </Text>
                { currentStep === Steps.ENTER_PASSCODE &&
                    <Text style={[
                        AppStyles.smalltext,
                        AppStyles.bold,
                        AppStyles.textCenterAligned,
                        AppStyles.marginTopNegativeSml,
                        AppStyles.colorPrimary,
                        ...(fullPane ? [{ marginTop: 0 }] : []),
                    ]}>
                        {Localize.t('setupPasscode.warnNeedPasscode')}
                    </Text>
                }
                {/* <Spacer size={11} /> */}
                <AndroidPinEntrySlot>{(paneLayout) => <SecurePinInput
                    // autoFocus
                    ref={this.pinInputRef}
                    virtualKeyboard
                    condensed
                    // checkStrength={currentStep === Steps.ENTER_PASSCODE}
                    length={6}
                    pinPadStyle={[
                    ]}
                    supportBiometric={false}
                    enableHapticFeedback={coreSettings.hapticFeedback}
                    onInputFinish={this.onPasscodeEnter}
                    paneLayout={paneLayout}
                />}</AndroidPinEntrySlot>
            </View>
        );
    }

    render() {
        const { context } = this;
        const fullPane = Platform.OS === 'android' && context?.fullPane === true;
        return (
            <ImageBackground
                testID="setup-passcode-screen"
                resizeMode="cover"
                source={StyleService.getImageIfLightModeIfDarkMode('BackgroundPatternLight', 'BackgroundPattern')}
                style={onboardingStyles.backgroundImageStyle}
                imageStyle={onboardingStyles.backgroundImageStyle}
            >
                <AndroidPinEntryScroll>
                    <SafeAreaView style={[AppStyles.flex2, AppStyles.centerAligned, AppStyles.padding,
                    AppStyles.androidSystemBarTop, ...(fullPane ? [{ flex: 0,
                        paddingTop: (context?.topInset ?? 0) + 8, paddingBottom: 8,
                        paddingLeft: 8, paddingRight: 8 }] : [])]}>
                        <Image
                        style={fullPane ? [onboardingStyles.logo, { width: 96, height: 28 }] : onboardingStyles.logo}
                        source={StyleService.getImageIfLightModeIfDarkMode('XamanLogo', 'XamanLogoLight')}
                    />
                    </SafeAreaView>
                    {this.renderContent()}
                    <SafeAreaView style={[
                    AppStyles.flex2,
                    AppStyles.marginTop,
                    ...(fullPane ? [{ flex: 0, marginTop: 0, paddingTop: 8, paddingBottom: 8,
                        paddingLeft: 8, paddingRight: 8 }] : []),
                ]}>
                        <SafeAreaView style={[
                        onboardingStyles.container,
                        ...(fullPane ? [{ flex: 0 }] : []),
                    ]}>
                            <Footer style={[
                            AppStyles.paddingBottom,
                            AppStyles.paddingTopNone,
                            AppStyles.androidSystemBarBottom,
                            ...(fullPane ? [{ paddingTop: 0, paddingBottom: 0, paddingLeft: 0,
                                paddingRight: 0 }] : []),
                        ]}>
                                {this.renderFooter()}
                            </Footer>
                        </SafeAreaView>
                    </SafeAreaView>
                </AndroidPinEntryScroll>
            </ImageBackground>
        );
    }
}

/* Export Component ==================================================================== */
export default PasscodeSetupView;
