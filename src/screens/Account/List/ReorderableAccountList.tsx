import React from 'react';
import { FlatList, Pressable } from 'react-native';
import { ReorderableList } from '@components/General/ReorderableList';
import { SETTINGS_ROWS } from '@components/Modules/NightPrint/prefetch';
import styles from './styles';

export default class ReorderableAccountList<T> extends ReorderableList<T> {
    static defaultProps = {
        testID: 'account-list-scroll',
        contentContainerStyle: styles.listContent,
        rowStyle: styles.listItem,
    };

    componentDidUpdate(previous: ReorderableAccountList<T>['props']) {
        const { sortable } = this.props;
        // Reorder mode mounts a new scroll view at the top. The offset of an
        // earlier reorder session must not place the held row.
        if (sortable && !previous.sortable) this.offset = 0;
        super.componentDidUpdate(previous);
    }

    render() {
        const { sortable, data, keyExtractor, renderItem, onPress, testID, contentContainerStyle, rowStyle } =
            this.props;
        // Only drag mode needs every variable-height row measured and kept alive.
        if (sortable) return super.render();

        return (
            <FlatList
                testID={testID}
                style={styles.list}
                contentContainerStyle={contentContainerStyle}
                data={data}
                keyExtractor={keyExtractor}
                initialNumToRender={SETTINGS_ROWS}
                maxToRenderPerBatch={3}
                updateCellsBatchingPeriod={32}
                windowSize={5}
                bounces={false}
                renderItem={({ item, index }) => (
                    <Pressable
                        testID={`${testID}-row-${keyExtractor(item)}`}
                        accessibilityRole="button"
                        onPress={() => onPress(item, index)}
                        style={rowStyle}
                    >
                        {renderItem(item, index)}
                    </Pressable>
                )}
            />
        );
    }
}
