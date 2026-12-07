/**
 * Feature test: Post-quantum engine (issue 745)
 *
 * Not built yet: this is the empty page of part 1. The page is built in this folder only: see README.md
 * of the Feature tests folder for the rules.
 */
import React, { Component } from 'react';
import { Text } from 'react-native';

import { AppScreens } from '@common/constants';

import { FeatureTestScreen } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.PostQuantum;

// the texts of a test page are English only
const NOT_BUILT_YET = 'Not built yet';

/* types ==================================================================== */
export interface Props {}

/* Component ==================================================================== */
class PostQuantumTestView extends Component<Props> {
    static screenName = AppScreens.Settings.FeatureTests.PostQuantum;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    render() {
        return (
            <FeatureTestScreen page={PAGE}>
                <Text testID={`${PAGE.viewTestID}-not-built`} style={styles.note}>
                    {NOT_BUILT_YET}
                </Text>
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default PostQuantumTestView;
