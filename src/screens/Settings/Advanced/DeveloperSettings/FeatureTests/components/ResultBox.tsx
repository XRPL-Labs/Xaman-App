/**
 * The result box of a test page: the raw result and the raw error of one call, as text that the user can
 * select and copy.
 *
 * Shared: a page imports it and does not edit it (see README.md of the Feature tests folder).
 *
 * Test ids: `testID` on the box, `<testID>-result` on the result text, `<testID>-error` on the error text,
 * `<testID>-empty` on the line that shows while there is no result and no error.
 */
import React from 'react';
import { Text, View } from 'react-native';

import { formatRaw } from './formatRaw';
import styles from './styles';

export interface ResultBoxProps {
    testID: string;
    /** what the box is for, for example the name of the call */
    title?: string;
    /** the raw result of the call; `undefined`: no result */
    result?: unknown;
    /** the raw error of the call; `undefined`: no error */
    error?: unknown;
}

export const ResultBox = ({ testID, title, result, error }: ResultBoxProps) => {
    const hasResult = result !== undefined;
    const hasError = error !== undefined;

    return (
        <View testID={testID} style={styles.resultBox}>
            {!!title && <Text style={styles.resultTitle}>{title}</Text>}
            {hasResult && (
                <>
                    <Text style={styles.resultLabel}>Result</Text>
                    <Text testID={`${testID}-result`} selectable style={styles.resultText}>
                        {formatRaw(result)}
                    </Text>
                </>
            )}
            {hasError && (
                <>
                    <Text style={styles.resultLabel}>Error</Text>
                    <Text testID={`${testID}-error`} selectable style={[styles.resultText, styles.errorText]}>
                        {formatRaw(error)}
                    </Text>
                </>
            )}
            {!hasResult && !hasError && (
                <Text testID={`${testID}-empty`} style={styles.resultEmpty}>
                    No result yet
                </Text>
            )}
        </View>
    );
};
