/**
 * The NFTs of the account on the "Owned" tab of Events (issue 829): one block with their count. The NFTs
 * themselves are on Home; a tap goes there.
 */
import React, { PureComponent } from 'react';
import { Text, View } from 'react-native';

import StyleService from '@services/StyleService';

import { NFTKind, ownedNFTsTitle } from '@common/utils/nft';

import { Icon, TouchableDebounce } from '@components/General';

import Localize from '@locale';

import { AppFonts, AppSizes } from '@theme';

/* Types ==================================================================== */
interface Props {
    count: number;
    /** the account has more NFTs than were counted */
    more: boolean;
    kind: NFTKind;
    onPress: () => void;
}

/* Styles ==================================================================== */
const styles = StyleService.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: AppSizes.paddingSml,
        marginTop: 5,
        marginBottom: 5,
        paddingVertical: 12,
        paddingHorizontal: 15,
        borderRadius: 12,
        backgroundColor: '$tint',
    },
    texts: {
        flex: 1,
    },
    title: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.p.size,
        color: '$textPrimary',
        marginBottom: 2,
    },
    subtitle: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        color: '$grey',
    },
    icon: {
        tintColor: '$grey',
        marginLeft: 10,
    },
});

/* Component ==================================================================== */
class OwnedNFTsBlock extends PureComponent<Props> {
    render() {
        const { count, more, kind, onPress } = this.props;

        const title = ownedNFTsTitle(count, more);
        if (!title) {
            return null;
        }

        let text: string;
        if (title.count === undefined) {
            // the account has NFTs, their number is not known
            text = `${Localize.t('global.nfts')} (${kind})`;
        } else if (title.single) {
            text = Localize.t('nft.ownedTitleOne', { kind });
        } else {
            text = Localize.t('nft.ownedTitle', { count: title.count, kind });
        }

        return (
            <TouchableDebounce
                testID="owned-nfts-block"
                accessibilityRole="button"
                activeOpacity={0.7}
                style={styles.container}
                onPress={onPress}
            >
                <View style={styles.texts}>
                    <Text testID="owned-nfts-title" style={styles.title} numberOfLines={1}>
                        {text}
                    </Text>
                    <Text style={styles.subtitle} numberOfLines={2}>
                        {Localize.t('nft.viewOnHomeScreen')}
                    </Text>
                </View>
                <Icon name="IconChevronRight" size={22} style={styles.icon} />
            </TouchableDebounce>
        );
    }
}

export default OwnedNFTsBlock;
