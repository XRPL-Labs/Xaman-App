/**
 * Settings Screen
 */

import React, { Component } from 'react';
import { View, Text, ScrollView, Linking, Alert } from 'react-native';
import {
    EventSubscription,
    Navigation,
    OptionsModalPresentationStyle,
    OptionsModalTransitionStyle,
} from 'react-native-navigation';

import { XAppOrigin } from '@common/libs/payload';

import { glassTabScrollPadding } from '@common/helpers/glassTabBar';
import { AppScreenKeys, Navigator } from '@common/helpers/navigator';
import { AppConfig, AppScreens } from '@common/constants';
import { WebLinks } from '@common/constants/endpoints';
import { GetHelpLink } from '@common/utils/helpLink';

import { TouchableDebounce, Header, Icon } from '@components/General';
import { MonetizationElement } from '@components/Modules';
import { prefetchAccountPrints, SETTINGS_ROWS } from '@components/Modules/NightPrint/prefetch';
import { accountIconsEnabled } from '@components/Modules/NightPrint/preference';
import { AccountRepository, CoreRepository } from '@store/repositories';

import Localize from '@locale';

import { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';

import { AppStyles } from '@theme';
import styles from './styles';
import { SettingsSection } from './SettingsSection';

/* types ==================================================================== */
export interface Props {}

export interface State {}

/* Component ==================================================================== */
class SettingsView extends Component<Props, State> {
    static screenName = AppScreens.TabBar.Settings;

    private navigationListener?: EventSubscription;
    private cancelPrints?: () => void;

    static options() {
        return {
            topBar: {
                visible: false,
            },
        };
    }

    componentDidMount() {
        this.navigationListener = Navigation.events().bindComponent(this);
    }

    componentDidAppear() {
        this.cancelPrints?.();
        if (accountIconsEnabled() && !CoreRepository.getSettings().discreetMode) {
            const accounts = AccountRepository.getAccounts().sorted([['order', false]]);
            this.cancelPrints = prefetchAccountPrints(accounts, SETTINGS_ROWS);
        }
    }

    componentDidDisappear() {
        this.cancelPrints?.();
    }

    componentWillUnmount() {
        this.cancelPrints?.();
        this.navigationListener?.remove();
    }

    onRowPress = (route: AppScreenKeys | 'xumm.support' | 'help.center') => {
        if (route === 'help.center') {
            Linking.openURL(GetHelpLink(WebLinks.HelpCenterURL)).catch(() => {
                Alert.alert(Localize.t('global.error'), Localize.t('global.cannotOpenLink'));
            });
        } else if (route === 'xumm.support') {
            Navigator.showModal<XAppBrowserModalProps>(
                AppScreens.Modal.XAppBrowser,
                {
                    identifier: AppConfig.xappIdentifiers.support,
                    origin: XAppOrigin.XUMM,
                },
                {
                    modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                    modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                },
            );
        } else {
            Navigator.push(route, {});
        }
    };

    renderRow = (
        icon: any,
        label: string,
        screen: AppScreenKeys | 'xumm.support' | 'help.center',
        testID: string,
    ) => {
        return (
            <TouchableDebounce
                testID={testID}
                onPress={() => {
                    this.onRowPress(screen);
                }}
            >
                <View style={styles.rowContainer}>
                    <Icon size={24} name={icon} style={styles.rowIcon} />
                    <Text style={styles.rowLabel}>{label}</Text>
                    <Icon size={18} name="IconChevronRight" style={styles.chevron} />
                </View>
            </TouchableDebounce>
        );
    };

    render() {
        return (
            <View testID="settings-tab-screen" style={AppStyles.tabContainer}>
                <Header
                    placement="left"
                    containerStyle={AppStyles.headerContainer}
                    leftComponent={{
                        text: Localize.t('global.settings'),
                        textStyle: AppStyles.h3,
                    }}
                />

                <MonetizationElement canSuppressWarnings={false} style={styles.monetizationContainer} />

                <View style={AppStyles.contentContainer}>
                    <ScrollView
                        testID="settings-scroll"
                        style={AppStyles.flex1}
                        contentContainerStyle={[
                            styles.content,
                            glassTabScrollPadding > 0 && { paddingBottom: glassTabScrollPadding + 16 },
                        ]}
                    >
                        <SettingsSection>
                            {this.renderRow(
                                'IconSlider',
                                Localize.t('global.general'),
                                AppScreens.Settings.General,
                                'general-button',
                            )}
                            {this.renderRow(
                                'IconAccount',
                                Localize.t('global.accounts'),
                                AppScreens.Account.List,
                                'accounts-button',
                            )}
                            {this.renderRow(
                                'IconBook',
                                Localize.t('global.addressBook'),
                                AppScreens.Settings.AddressBook.List,
                                'address-book-button',
                            )}
                        </SettingsSection>
                        <SettingsSection>
                            {this.renderRow(
                                'IconActivity',
                                Localize.t('global.advanced'),
                                AppScreens.Settings.Advanced,
                                'advanced-button',
                            )}
                            {this.renderRow(
                                'IconShield',
                                Localize.t('global.security'),
                                AppScreens.Settings.Security,
                                'security-button',
                            )}
                            {this.renderRow(
                                'IconToggleRight',
                                Localize.t('settings.thirdPartyApps'),
                                AppScreens.Settings.ThirdPartyApps.List,
                                'third_party-apps-button',
                            )}
                        </SettingsSection>
                        <SettingsSection>
                            {this.renderRow(
                                'IconBook',
                                Localize.t('global.helpCenter'),
                                'help.center',
                                'helpcenter-button',
                            )}
                            {this.renderRow(
                                'IconHelpCircle',
                                Localize.t('setupTermOfService.questionsAndSupport'),
                                'xumm.support',
                                'support-button',
                            )}
                            {this.renderRow(
                                'IconInfo',
                                Localize.t('settings.termsAndConditions'),
                                AppScreens.Settings.TermOfUse,
                                'tos-button',
                            )}
                            {this.renderRow(
                                'IconScrollText',
                                Localize.t('settings.openSourceLicenses'),
                                AppScreens.Settings.OpenSourceLicenses,
                                'oss-licenses-button',
                            )}
                        </SettingsSection>
                    </ScrollView>
                </View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default SettingsView;
