/**
 * MultiPressDetector
 *
    <MultiPressDetector pressThreshold={3} />
 *
 * `onMultiPress` runs at press number `pressThreshold` of one series. A series is a row of presses with
 * less than `MAX_PRESS_GAP_MS` between each press and the press before it. A slower press starts a new
 * series, and that press is number 1 of it.
 */
import React, { PureComponent, PropsWithChildren } from 'react';

import { TouchableOpacity } from 'react-native';

/* Constants ==================================================================== */
// the longest time between two presses of one series
export const MAX_PRESS_GAP_MS = 500;

/* Types ==================================================================== */
export interface Props extends PropsWithChildren {
    testID?: string;
    pressThreshold?: number;
    onMultiPress?: () => void;
}

/* Component ==================================================================== */
class MultiPressDetector extends PureComponent<Props> {
    declare readonly props: Props & Required<Pick<Props, keyof typeof MultiPressDetector.defaultProps>>;

    static defaultProps: Partial<Props> = {
        pressThreshold: 3,
    };

    // The count is not in the state: nothing on the screen depends on it, and a press that comes before
    // React has applied the state of the press before it must count too.
    private pressCount = 0;
    private lastPress = 0;

    handleButtonPress = () => {
        const { pressThreshold } = this.props;

        const currentTime = Date.now();
        const inSeries = this.pressCount > 0 && currentTime - this.lastPress < MAX_PRESS_GAP_MS;

        this.pressCount = inSeries ? this.pressCount + 1 : 1;
        this.lastPress = currentTime;

        if (this.pressCount >= pressThreshold) {
            this.resetPressCount();
            this.executeCallback();
        }
    };

    resetPressCount = () => {
        this.pressCount = 0;
        this.lastPress = 0;
    };

    executeCallback = () => {
        const { onMultiPress } = this.props;

        if (typeof onMultiPress === 'function') {
            onMultiPress();
        }
    };

    render() {
        const { children, testID } = this.props;

        return (
            <TouchableOpacity
                testID={testID}
                hitSlop={{ top: 10, left: 10, right: 10, bottom: 10 }}
                activeOpacity={1}
                onPress={this.handleButtonPress}
            >
                {children}
            </TouchableOpacity>
        );
    }
}

/* Export Component ==================================================================== */
export default MultiPressDetector;
