/**
 * The frame of a test page: the header with the back button and the name of the module, and a scroll view
 * for the content of the page.
 *
 * Shared: a page imports it and does not edit it (see README.md of the Feature tests folder).
 *
 * Test ids: `page.viewTestID` on the root view, `back-button` on the back button, `<page.viewTestID>-scroll`
 * on the scroll view.
 */
import React, { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { Navigator } from '@common/helpers/navigator';

import { Header } from '@components/General';

import sectionStyles from '@screens/Settings/sectionStyles';

import { FeatureTestPage } from '../pages';
import styles from './styles';

export interface FeatureTestScreenProps {
    page: FeatureTestPage;
    children?: ReactNode;
}

export const FeatureTestScreen = ({ page, children }: FeatureTestScreenProps) => (
    <View testID={page.viewTestID} style={styles.screen}>
        <Header
            leftComponent={{ testID: 'back-button', icon: 'IconChevronLeft', onPress: Navigator.pop }}
            centerComponent={{ text: page.title }}
        />
        <ScrollView
            testID={`${page.viewTestID}-scroll`}
            contentContainerStyle={sectionStyles.content}
            keyboardShouldPersistTaps="handled"
        >
            {children}
        </ScrollView>
    </View>
);
