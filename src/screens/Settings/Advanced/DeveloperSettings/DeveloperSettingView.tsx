/**
 * Developer settings Screen
 *
 * Settings > Advanced, with developer mode on: 7 fast taps on the version open this screen.
 */

import React, { Component } from 'react';
import { View, ScrollView } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { Prompt, Toast } from '@common/helpers/interface';

import { AppScreens } from '@common/constants';

import ResolverService from '@services/ResolverService';

import { Header } from '@components/General';

import Localize from '@locale';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';
import sectionStyles from '@screens/Settings/sectionStyles';

import { FEATURE_TEST_PAGE_LIST, FeatureTestPage } from './FeatureTests/pages';

// style
import styles from './styles';

/* types ==================================================================== */
export interface Props {}

/* Component ==================================================================== */
class DeveloperSettingView extends Component<Props> {
    static screenName = AppScreens.Settings.DeveloperSettings;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    // The question before the cache is cleared. It has the text about the restart. Only "Proceed" clears:
    // "Cancel", and a dialog that goes because the app locks, change nothing.
    askClearResolverCache = () => {
        Prompt(
            Localize.t('settings.clearResolverCache'),
            Localize.t('settings.restartRequired'),
            [
                { text: Localize.t('global.cancel'), style: 'cancel' },
                { text: Localize.t('global.proceed'), onPress: this.clearResolverCache },
            ],
            { type: 'default' },
        );
    };

    clearResolverCache = () => {
        ResolverService.clearCache().then(() => {
            Toast(Localize.t('settings.cacheClearedSuccessfully'));
        });
    };

    showFeatureTest = (page: FeatureTestPage) => {
        Navigator.push(page.screen, {});
    };

    render() {
        return (
            <View testID="developer-settings-view" style={styles.container}>
                <Header
                    centerComponent={{ text: Localize.t('settings.developerSettings') }}
                    leftComponent={{
                        testID: 'back-button',
                        icon: 'IconChevronLeft',
                        onPress: Navigator.pop,
                    }}
                />
                <ScrollView testID="developer-settings-scroll" contentContainerStyle={sectionStyles.content}>
                    <SettingsSection title={Localize.t('settings.cache')}>
                        <SettingsRow
                            testID="clear-resolver-cache-button"
                            label={Localize.t('settings.clearResolverCache')}
                            onPress={this.askClearResolverCache}
                        />
                    </SettingsSection>
                    <SettingsSection title={Localize.t('settings.featureTests')}>
                        {FEATURE_TEST_PAGE_LIST.map((page) => (
                            <SettingsRow
                                key={page.id}
                                testID={page.rowTestID}
                                // the names of the test pages are English only (not in the locale files)
                                label={page.title}
                                onPress={() => this.showFeatureTest(page)}
                            />
                        ))}
                    </SettingsSection>
                </ScrollView>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default DeveloperSettingView;
