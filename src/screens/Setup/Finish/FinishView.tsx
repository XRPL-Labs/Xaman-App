/**
 * Setup Agreement/Finish Screen
 */

import { isNumber } from 'lodash';
import React, { Component } from 'react';

import { View, SafeAreaView, Image, Alert } from 'react-native';

import { CoreRepository, ProfileRepository } from '@store/repositories';
import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';
import { WebLinks } from '@common/constants/endpoints';

import { BackendService, AuthenticationService, PushNotificationsService, StyleService } from '@services';

import Localize from '@locale';

// component
import { WebViewBrowser, Button, Footer } from '@components/General';

// style
import { AppStyles } from '@theme';
import styles from './styles';

/* types ==================================================================== */
export interface Props {}

export interface State {
    TOSVersion: number;
    isTOSLoaded: boolean;
    isLoading: boolean;
}

/* Component ==================================================================== */
class FinishView extends Component<Props, State> {
    static screenName = AppScreens.Setup.Finish;

    static options() {
        return {
            topBar: {
                visible: false,
            },
            popGesture: false,
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            TOSVersion: 0,
            isTOSLoaded: false,
            isLoading: false,
        };
    }

    onConfirmPress = async () => {
        const { TOSVersion } = this.state;

        this.setState({
            isLoading: true,
        });

        try {
            // initiate user in the Xaman backend
            const { user, device } = await BackendService.initUser();

            // register the device in Xaman backend
            // the set-up never waits long for the push token (issue 729): after the time limit it goes on
            const accessToken = await BackendService.activateDevice(user, device, {
                tokenWaitMs: PushNotificationsService.SETUP_TOKEN_WAIT_MS,
            });

            // persist profile before marking the app initialized
            await ProfileRepository.saveProfile({
                uuid: user.uuid,
                deviceUUID: device.uuid,
                accessToken,
                signedTOSDate: new Date(),
                signedTOSVersion: TOSVersion,
            });

            CoreRepository.saveSettings({ initialized: true });

            // run post services after success auth
            await AuthenticationService.onSuccessAuthentication();

            // navigate to default root
            Navigator.startDefault();
        } catch (error: any) {
            this.setState({
                isLoading: false,
            });
            Alert.alert('Error', error.message || error);
        }
    };

    fetchTOSVersion = (event: any) => {
        try {
            const { data } = event.nativeEvent;
            const { version } = JSON.parse(data);
            if (isNumber(version)) {
                this.setState({
                    TOSVersion: version,
                });
            }
        } catch {
            // ignore
        }
    };

    onTOSLoaded = () => {
        this.setState({
            isTOSLoaded: true,
        });
    };

    getHeaders = () => {
        return {
            'X-Xaman-Style': StyleService.getCurrentTheme(),
        };
    };

    getURI = () => {
        return `${WebLinks.TermOfUseURL}/${Localize.getCurrentLocale()}?xAppStyle=${StyleService.getCurrentTheme()}`;
    };

    render() {
        const { isLoading, isTOSLoaded, TOSVersion } = this.state;

        return (
            <SafeAreaView
                testID="agreement-setup-screen"
                style={[styles.container, AppStyles.androidSystemBarTop, AppStyles.androidSystemBarBottom]}
            >
                <View style={[AppStyles.flex1, AppStyles.centerContent, AppStyles.centerAligned]}>
                    <Image style={styles.logo} source={StyleService.getImage('XamanLogo')} />
                </View>
                <View style={AppStyles.flex8}>
                    <WebViewBrowser
                        startInLoadingState
                        onMessage={this.fetchTOSVersion}
                        onLoadEnd={this.onTOSLoaded}
                        source={{ uri: this.getURI(), headers: this.getHeaders() }}
                        errorMessage={Localize.t('errors.unableToLoadTermOfService')}
                    />
                </View>
                <Footer>
                    <Button
                        numberOfLines={1}
                        isDisabled={!isTOSLoaded || !TOSVersion}
                        testID="confirm-button"
                        isLoading={isLoading}
                        onPress={this.onConfirmPress}
                        label={Localize.t('global.confirm')}
                    />
                </Footer>
            </SafeAreaView>
        );
    }
}

/* Export Component ==================================================================== */
export default FinishView;
