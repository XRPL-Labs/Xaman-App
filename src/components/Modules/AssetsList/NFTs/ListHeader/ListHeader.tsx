import React, { PureComponent } from 'react';
import { View } from 'react-native';

import { Icon, TouchableDebounce } from '@components/General';

import Localize from '@locale';

import styles from './styles';
import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';
import CategoryTabs from '../../CategoryTabs';
import { NFTViewMode } from '../viewMode';

/* Types ==================================================================== */
interface Props {
    onTitlePress: (selectedCategory?: ASSETS_CATEGORY) => void;
    /** the list / grid buttons show (issue 829): only with NFTs */
    showViewToggle?: boolean;
    viewMode?: NFTViewMode;
    onViewModeChange?: (mode: NFTViewMode) => void;
}

/* Component ==================================================================== */
class ListHeader extends PureComponent<Props> {
    onTitlePress = (selectedCategory?: ASSETS_CATEGORY) => {
        const { onTitlePress } = this.props;

        if (typeof onTitlePress === 'function') {
            onTitlePress(selectedCategory);
        }
    };

    onViewModePress = (mode: NFTViewMode) => {
        const { viewMode, onViewModeChange } = this.props;

        if (mode !== viewMode && typeof onViewModeChange === 'function') {
            onViewModeChange(mode);
        }
    };

    renderViewToggle = () => {
        const { viewMode } = this.props;

        const buttons: Array<{ mode: NFTViewMode; icon: 'IconReorderHandle' | 'IconApps'; label: string }> = [
            { mode: 'list', icon: 'IconReorderHandle', label: Localize.t('nft.listView') },
            { mode: 'grid', icon: 'IconApps', label: Localize.t('nft.gridView') },
        ];

        return (
            <View testID="nft-view-toggle" style={styles.viewToggle} accessibilityRole="radiogroup">
                {buttons.map(({ mode, icon, label }) => {
                    const selected = viewMode === mode;
                    return (
                        <TouchableDebounce
                            key={mode}
                            testID={`nft-view-${mode}`}
                            accessibilityRole="radio"
                            accessibilityLabel={label}
                            accessibilityState={{ selected, checked: selected }}
                            hitSlop={{ top: 8, bottom: 8 }}
                            activeOpacity={0.7}
                            style={[styles.viewButton, selected && styles.viewButtonSelected]}
                            onPress={() => this.onViewModePress(mode)}
                        >
                            <Icon
                                name={icon}
                                size={16}
                                style={[styles.viewIcon, selected && styles.viewIconSelected]}
                            />
                        </TouchableDebounce>
                    );
                })}
            </View>
        );
    };

    render() {
        const { showViewToggle } = this.props;

        return (
            <View style={[
                styles.container,
            ]}>
                <CategoryTabs active={ASSETS_CATEGORY.NFTs} onPress={this.onTitlePress} />
                {showViewToggle && this.renderViewToggle()}
            </View>
        );
    }
}

export default ListHeader;
