/**
 * The accounts that can sign a request, as account blocks in a vertical list (issue 617).
 *
 * Each address shows once (the accounts of a request can have an address two times), in the first position.
 *
 * The list is as high as the free room of the message. When it has more accounts than it can show:
 *  - a fade at the top and/or the bottom edge shows that there are more accounts in that direction
 *  - a line under the list gives the number of accounts
 *  - iOS flashes the scroll indicator once
 */
import { uniq } from 'lodash';
import React, { PureComponent } from 'react';
import { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView, Text, View } from 'react-native';

import { AccountElement } from '@components/Modules/AccountElement';

import Localize from '@locale';

import styles from './styles';

/* Types ==================================================================== */
interface Props {
    accounts: string[];
}

interface State {
    visibleHeight: number;
    contentHeight: number;
    offset: number;
}

// the fade: strips in the color of the message box, from (almost) solid at the edge to clear
const FADE_STRIPS = [0.9, 0.78, 0.66, 0.54, 0.42, 0.3, 0.18, 0.08];
// less than this (dp) to scroll does not count
const SCROLL_SLACK = 1;

/* Component ==================================================================== */
class SignerAccountList extends PureComponent<Props, State> {
    private scrollView = React.createRef<ScrollView>();
    private flashed = false;

    constructor(props: Props) {
        super(props);

        this.state = {
            visibleHeight: 0,
            contentHeight: 0,
            offset: 0,
        };
    }

    componentDidUpdate() {
        // show the scroll indicator once when the list can scroll (iOS; Android shows it when scrolled)
        if (!this.flashed && this.canScroll()) {
            this.flashed = true;
            this.scrollView.current?.flashScrollIndicators?.();
        }
    }

    canScroll = () => {
        const { visibleHeight, contentHeight } = this.state;
        return visibleHeight > 0 && contentHeight - visibleHeight > SCROLL_SLACK;
    };

    onLayout = (event: LayoutChangeEvent) => {
        this.setState({ visibleHeight: event.nativeEvent.layout.height });
    };

    onContentSizeChange = (_width: number, height: number) => {
        this.setState({ contentHeight: height });
    };

    onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
        this.setState({
            offset: contentOffset.y,
            visibleHeight: layoutMeasurement.height,
            contentHeight: contentSize.height,
        });
    };

    renderFade = (edge: 'top' | 'bottom') => {
        const strips = edge === 'top' ? FADE_STRIPS : [...FADE_STRIPS].reverse();

        return (
            <View
                testID={`preflight-accounts-fade-${edge}`}
                pointerEvents="none"
                style={[styles.accountsFade, edge === 'top' ? styles.accountsFadeTop : styles.accountsFadeBottom]}
            >
                {strips.map((opacity) => (
                    <View key={opacity} style={[styles.accountsFadeStrip, { opacity }]} />
                ))}
            </View>
        );
    };

    render() {
        const { accounts } = this.props;
        const { visibleHeight, contentHeight, offset } = this.state;
        const addresses = uniq(accounts);

        const canScroll = this.canScroll();
        const moreAbove = canScroll && offset > SCROLL_SLACK;
        const moreBelow = canScroll && offset + visibleHeight < contentHeight - SCROLL_SLACK;

        return (
            <>
                <View style={styles.accountsListContainer}>
                    <ScrollView
                        ref={this.scrollView}
                        testID="preflight-accounts-list"
                        style={styles.accountsList}
                        contentContainerStyle={styles.accountsListContent}
                        onLayout={this.onLayout}
                        onContentSizeChange={this.onContentSizeChange}
                        onScroll={this.onScroll}
                        scrollEventThrottle={16}
                        indicatorStyle="white"
                        persistentScrollbar
                    >
                        {addresses.map((address) => (
                            <AccountElement key={address} address={address} containerStyle={styles.accountBlock} />
                        ))}
                    </ScrollView>
                    {moreAbove && this.renderFade('top')}
                    {moreBelow && this.renderFade('bottom')}
                </View>
                {canScroll && (
                    <Text testID="preflight-accounts-count" style={styles.accountsCount}>
                        {Localize.t('payload.accountsCount', { count: addresses.length })}
                    </Text>
                )}
            </>
        );
    }
}

/* Export Component ==================================================================== */
export default SignerAccountList;
