/**
 * Change Passcode Screen
 */

import React, { Component } from 'react';
import { View, Text, Alert, InteractionManager } from 'react-native';

import { CoreRepository } from '@store/repositories';

import { CoreModel } from '@store/models';

import { changePasscode } from '@common/libs/passcodeChange';
import { isPasscodeCheckBusyError } from '@common/libs/passcodeScheme';
import { Navigator } from '@common/helpers/navigator';
import { Prompt, Toast } from '@common/helpers/interface';
import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import { AndroidPinEntryScroll, AndroidPinEntrySlot } from '@components/General/SecurePinInput/AndroidPinEntry';

import { AuthenticationService } from '@services';

import { AppScreens } from '@common/constants';

import { Header, SecurePinInput } from '@components/General';
import { isStrong } from '@components/General/PinInput/PinInput';

import Localize from '@locale';

// style
import { AppStyles } from '@theme';
import styles from './styles';
import { CriticalProcessingOverlayProps } from '@screens/Overlay/CriticalProcessing';

/* types ==================================================================== */
enum Steps {
    ENTER_OLD_PASSCODE = 'ENTER_OLD_PASSCODE',
    ENTER_NEW_PASSCODE = 'ENTER_NEW_PASSCODE',
    CONFIRM_NEW_PASSCODE = 'CONFIRM_NEW_PASSCODE',
}

// The steps that can follow a step with no question to the user: the pad keeps that many entries of typed-ahead digits.
const STEPS_AFTER = {
    [Steps.ENTER_OLD_PASSCODE]: 2,
    [Steps.ENTER_NEW_PASSCODE]: 1,
    [Steps.CONFIRM_NEW_PASSCODE]: 0,
};

export interface Props {}

export interface State {
    coreSettings: CoreModel;
    newPasscode: string;
    currentStep: Steps;
    stepDescription: string;
}
/* Component ==================================================================== */
class ChangePasscodeView extends Component<Props, State> {
    static screenName = AppScreens.Settings.ChangePasscode;

    static contextType = AndroidWindowSurroundContext;

    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;
    private readonly pinInput: React.RefObject<SecurePinInput>;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    // a passcode change was started from this screen and has no answer yet
    private changeRuns = false;

    constructor(props: Props) {
        super(props);

        this.state = {
            coreSettings: CoreRepository.getSettings(),
            newPasscode: '',
            currentStep: Steps.ENTER_OLD_PASSCODE,
            stepDescription: Localize.t('settings.enterOldPasscode'),
        };

        this.pinInput = React.createRef();
    }

    componentDidMount() {
        InteractionManager.runAfterInteractions(this.focusPinInput);
    }

    // `keepTypedAhead`: only for a step that was accepted with no alert. A hardware keyboard sends the next
    // digits while the old passcode check runs and before the next frame: they start the next step.
    cleanPinInput = (keepTypedAhead = false) => {
        this.pinInput.current?.clearInput(keepTypedAhead);
    };

    focusPinInput = () => {
        requestAnimationFrame(() => {
            if (this.pinInput.current) {
                this.pinInput.current.focus();
            }
        });
    };

    // An error alert was answered. A digit that came after the clear and before the alert had the keys is not part
    // of the new try.
    retryPinInput = () => {
        this.cleanPinInput();
        this.focusPinInput();
    };

    changeStep = (step: Steps, keepTypedAhead = false) => {
        let stepDescription;
        switch (step) {
            case Steps.ENTER_OLD_PASSCODE:
                stepDescription = Localize.t('settings.enterOldPasscode');
                break;
            case Steps.ENTER_NEW_PASSCODE:
                stepDescription = Localize.t('settings.enterNewPasscode');
                break;
            case Steps.CONFIRM_NEW_PASSCODE:
                stepDescription = Localize.t('settings.enterNewPasscodeAgain');
                break;
            default:
                break;
        }

        this.setState(
            {
                currentStep: step,
                stepDescription,
            },
            () => {
                this.cleanPinInput(keepTypedAhead);
                this.focusPinInput();
            },
        );
    };

    onChangePasscodeSuccess = async () => {
        // everything went well
        await Navigator.pop();

        Toast(Localize.t('settings.passcodeChangedSuccess'));
    };

    onChangePasscodeError = () => {
        // the change ended without a new passcode: the user can try again
        this.changeRuns = false;
        Alert.alert(Localize.t('global.error'), Localize.t('global.unexpectedErrorOccurred'));
    };

    processChangePasscode = async (): Promise<void> => {
        const { newPasscode } = this.state;
        await changePasscode(newPasscode);
    };

    changePasscode = async () => {
        Navigator.showOverlay<CriticalProcessingOverlayProps>(AppScreens.Overlay.CriticalProcessing, {
            title: Localize.t('global.encrypting'),
            task: this.processChangePasscode,
            onSuccess: this.onChangePasscodeSuccess,
            onError: this.onChangePasscodeError,
        });
    };

    checkOldPasscode = (oldPasscode: string) => {
        AuthenticationService.authenticatePasscode(oldPasscode)
            .then(() => {
                this.changeStep(Steps.ENTER_NEW_PASSCODE, true);
            })
            .catch((e) => {
                // a check runs already: its answer comes, this entry is dropped
                if (isPasscodeCheckBusyError(e)) return;

                this.cleanPinInput();
                Alert.alert(Localize.t('global.error'), e.toString(), [{ text: 'OK', onPress: this.retryPinInput }], {
                    cancelable: false,
                });
            });
    };

    checkNewPasscode = (newPasscode: string) => {
        if (isStrong(newPasscode)) {
            this.setState({
                newPasscode,
            });
            this.changeStep(Steps.CONFIRM_NEW_PASSCODE, true);
        } else {
            // The question can close with no answer (the app lock): no entry and no typed-ahead digit stays in the pad.
            this.cleanPinInput();
            Prompt(
                Localize.t('setupPasscode.weakPasscode'),
                Localize.t('setupPasscode.weakPasscodeDescription'),
                [
                    {
                        text: Localize.t('setupPasscode.useAnyway'),
                        onPress: () => {
                            this.setState({
                                newPasscode,
                            });
                            this.changeStep(Steps.CONFIRM_NEW_PASSCODE);
                        },
                        style: 'destructive',
                    },
                    {
                        text: Localize.t('setupPasscode.changePasscode'),
                        onPress: () => {
                            this.cleanPinInput();
                            this.focusPinInput();
                        },
                    },
                ],
                { type: 'default' },
            );
        }
    };

    checkConfirmPasscode = async (newPasscodeConfirm: string) => {
        const { newPasscode } = this.state;

        if (newPasscode !== newPasscodeConfirm) {
            this.changeStep(Steps.ENTER_NEW_PASSCODE);
            Alert.alert(
                Localize.t('global.error'),
                Localize.t('settings.newOldPasscodeNotMatch'),
                [{ text: 'OK', onPress: this.retryPinInput }],
                { cancelable: false },
            );
            return;
        }

        // The pad keeps its digits while the change runs, so the same entry can finish a second time (delete one
        // digit, type it again): one change only. After a change that worked this screen closes.
        if (this.changeRuns) {
            return;
        }
        this.changeRuns = true;

        // change passcode if everything looks good
        try {
            await this.changePasscode();
        } catch (error) {
            // the overlay with the change could not be started: nothing runs
            this.changeRuns = false;
            throw error;
        }
    };

    onPasscodeEntered = (passcode: string) => {
        const { currentStep } = this.state;

        switch (currentStep) {
            case Steps.ENTER_OLD_PASSCODE:
                this.checkOldPasscode(passcode);
                break;
            case Steps.ENTER_NEW_PASSCODE:
                this.checkNewPasscode(passcode);
                break;
            case Steps.CONFIRM_NEW_PASSCODE:
                this.checkConfirmPasscode(passcode);
                break;
            default:
                break;
        }
    };

    render() {
        const { stepDescription, coreSettings, currentStep } = this.state;
        const { context } = this;
        const fullPane = context?.fullPane === true;

        return (
            <View testID="change-passcode-screen" style={styles.container}>
                <Header
                    leftComponent={{
                        icon: 'IconChevronLeft',
                        onPress: Navigator.pop,
                    }}
                    centerComponent={{ text: Localize.t('settings.changePasscode') }}
                />

                <AndroidPinEntryScroll>
                    <View style={[AppStyles.flex1, AppStyles.flexStart, AppStyles.paddingTop,
                    ...(fullPane ? [{ flex: 0, paddingTop: 4, paddingBottom: 4, paddingHorizontal: 8 }] : [])]}>
                        <Text style={[AppStyles.p, AppStyles.textCenterAligned]}>{stepDescription}</Text>
                    </View>
                    <View style={[AppStyles.flex8, AppStyles.paddingSml, AppStyles.centerAligned,
                    ...(fullPane ? [{ paddingTop: 8, paddingBottom: 8, paddingLeft: 8, paddingRight: 8,
                        flex: 1, flexShrink: 0 }] : [])]}>
                        <AndroidPinEntrySlot>{(paneLayout) => <SecurePinInput
                        ref={this.pinInput}
                        virtualKeyboard
                        hardwareKeyboard
                        typeAhead={STEPS_AFTER[currentStep]}
                        onInputFinish={this.onPasscodeEntered}
                        supportBiometric={false}
                        enableHapticFeedback={coreSettings.hapticFeedback}
                        length={6}
                        paneLayout={paneLayout}
                    />}</AndroidPinEntrySlot>
                        {/* <PinInput
                        ref={this.pinInput}
                        autoFocus={false}
                        codeLength={6}
                        checkStrength={currentStep === Steps.ENTER_NEW_PASSCODE}
                        onFinish={this.onPasscodeEntered}
                    /> */}
                    </View>
                </AndroidPinEntryScroll>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default ChangePasscodeView;
