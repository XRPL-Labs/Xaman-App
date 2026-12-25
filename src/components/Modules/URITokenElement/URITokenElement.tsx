import React, { PureComponent } from 'react';
import { Animated, InteractionManager, Text, View, ViewStyle } from 'react-native';

import LedgerService from '@services/LedgerService';
import BackendService from '@services/BackendService';
import StyleService from '@services/StyleService';

import { Avatar, InfoMessage } from '@components/General';

import { Truncate } from '@common/utils/string';

import { URIToken } from '@common/libs/ledger/objects';

import { URIToken as LedgerURIToken } from '@common/libs/ledger/types/ledger';
import { LedgerEntryTypes } from '@common/libs/ledger/types/enums';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from './styles';

/* Types ==================================================================== */
interface Props {
    object?: URIToken;
    uriTokenId: string;
    showBurnableStatus?: boolean;
    truncate: boolean;
    containerStyle?: ViewStyle | ViewStyle[];
}

interface State {
    isLoading: boolean;
    object?: URIToken;
    name?: string;
    image?: string;
}

// The look-up of the token asks the ledger and then the backend. Without an answer (no connection, a
// slow node) the placeholder would stay until both requests time out, which is minutes. After this
// long the card shows what it has: the token ID. An answer that comes later still fills the card in.
export const URITOKEN_PLACEHOLDER_MAX_MS = 6000;

/* Component ==================================================================== */
class URITokenElement extends PureComponent<Props, State> {
    private readonly animatedPlaceholder: Animated.Value;
    private mounted = false;
    private placeholderTimer?: ReturnType<typeof setTimeout>;

    declare readonly props: Props & Required<Pick<Props, keyof typeof URITokenElement.defaultProps>>;

    static defaultProps: Partial<Props> = {
        truncate: true,
        showBurnableStatus: false,
    };

    constructor(props: Props) {
        super(props);

        this.state = {
            isLoading: true,
            object: undefined,
            name: undefined,
            image: undefined,
        };

        this.animatedPlaceholder = new Animated.Value(1);
    }

    componentDidMount() {
        this.mounted = true;
        this.placeholderTimer = setTimeout(this.stopWaiting, URITOKEN_PLACEHOLDER_MAX_MS);
        InteractionManager.runAfterInteractions(this.fetchDetails);
    }

    componentWillUnmount() {
        this.mounted = false;
        if (this.placeholderTimer) clearTimeout(this.placeholderTimer);
        this.animatedPlaceholder.stopAnimation();
    }

    // no answer yet: show the token ID instead of the placeholder
    stopWaiting = () => {
        const { isLoading } = this.state;
        if (this.mounted && isLoading) {
            this.setState({ isLoading: false });
        }
    };

    fetchDetails = async () => {
        const { object } = this.props;

        if (!this.mounted) return;

        // start placeholder animation
        this.startPlaceholderAnimation();

        // try to fetch the object
        const uriTokenObject = object ?? (await this.fetchURITokenObject());
        if (!this.mounted) return;
        const tokenDetails = uriTokenObject?.Owner ? await this.getDetailsFromBackend(uriTokenObject) : undefined;

        if (!this.mounted) return;
        if (this.placeholderTimer) clearTimeout(this.placeholderTimer);

        this.setState({
            isLoading: false,
            object: uriTokenObject,
            name: tokenDetails?.name,
            image: tokenDetails?.image,
        });
    };

    fetchURITokenObject = (): Promise<URIToken | undefined> => {
        const { uriTokenId } = this.props;

        return LedgerService.getLedgerEntry<LedgerURIToken>({
            index: uriTokenId,
        })
            .then((resp) => {
                // something went wrong ?
                if ('error' in resp) {
                    return undefined;
                }

                if (resp.node?.LedgerEntryType === LedgerEntryTypes.URIToken) {
                    return new URIToken(resp.node);
                }

                return undefined;
            })
            .catch(() => {
                return undefined;
            });
    };

    getDetailsFromBackend = (object: URIToken) => {
        return BackendService.getNFTDetails(object.Owner, [object.URITokenID])
            .then((resp) => {
                const { tokenData } = resp;

                if (tokenData && object.URITokenID in tokenData) {
                    const { image, name } = tokenData[object.URITokenID];
                    return {
                        name,
                        image,
                    };
                }

                return undefined;
            })
            .catch(() => {
                // TODO: handle error
                return undefined;
            });
    };

    startPlaceholderAnimation = () => {
        const { isLoading } = this.state;

        if (!isLoading || !this.mounted) {
            return;
        }

        Animated.sequence([
            Animated.timing(this.animatedPlaceholder, {
                toValue: 0.3,
                duration: 1000,
                useNativeDriver: true,
            }),
            Animated.timing(this.animatedPlaceholder, {
                toValue: 0.8,
                duration: 1000,
                useNativeDriver: true,
            }),
        ]).start(this.startPlaceholderAnimation);
    };

    getTokenId = () => {
        const { uriTokenId, truncate, object: givenObject } = this.props;
        const { object } = this.state;
        const tokenId = object?.URITokenID || givenObject?.URITokenID || uriTokenId;

        if (!tokenId) {
            return 'No URIToken ID';
        }

        return truncate ? Truncate(tokenId, 32) : tokenId;
    };

    getTokenName = () => {
        const { name } = this.state;

        if (!name) {
            return `[${Localize.t('global.noNameFound')}]`;
        }

        return name;
    };

    getImageSource = () => {
        const { image } = this.state;

        if (!image) {
            return StyleService.getImage('ImageBlankNFT');
        }

        return { uri: image };
    };

    // The placeholder has the outer size of the loaded card: the same container style, picture and text
    // column, and the token ID itself (known before the look-up) in the bar, so that the ID takes the
    // same number of lines in both states. The content below the card does not move when the card loads.
    renderPlaceHolder = () => {
        const { containerStyle, truncate } = this.props;

        return (
            <View testID="uritoken-element-placeholder" style={[styles.container, containerStyle]}>
                <Animated.View style={[styles.tokenImageContainer, { opacity: this.animatedPlaceholder }]}>
                    <Avatar source={StyleService.getImage('ImageBlankNFT')} border size={35} />
                </Animated.View>
                <View style={[AppStyles.flex1, AppStyles.leftAligned]}>
                    <Animated.Text
                        style={[styles.label, styles.labelPlaceholder, { opacity: this.animatedPlaceholder }]}
                        numberOfLines={1}
                    >
                        &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
                    </Animated.Text>
                    <Animated.Text
                        style={[
                            styles.description,
                            styles.descriptionPlaceholder,
                            { opacity: this.animatedPlaceholder },
                        ]}
                        numberOfLines={truncate ? 1 : 3}
                        // the text is transparent (no glyph is drawn): it only gives the bar its size
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                    >
                        {this.getTokenId()}
                    </Animated.Text>
                </View>
            </View>
        );
    };

    render() {
        const { containerStyle, showBurnableStatus, truncate } = this.props;
        const { isLoading, object } = this.state;

        if (isLoading) {
            return this.renderPlaceHolder();
        }

        return (
            <>
                <View style={[styles.container, containerStyle]}>
                    <View style={styles.tokenImageContainer}>
                        <Avatar source={this.getImageSource()} border size={35} />
                    </View>
                    <View style={[AppStyles.flex1, AppStyles.leftAligned]}>
                        <Text style={styles.label} numberOfLines={1}>
                            {this.getTokenName()}
                        </Text>
                        <Text
                            testID="uritoken-element-id"
                            style={styles.description}
                            numberOfLines={truncate ? 1 : 3}
                        >
                            {this.getTokenId()}
                        </Text>
                    </View>
                </View>
                {showBurnableStatus && object?.Flags?.lsfBurnable && (
                    <InfoMessage
                        type="warning"
                        label={Localize.t('payload.theIssuerCanBurnThisToken')}
                        containerStyle={AppStyles.marginTopSml}
                    />
                )}
            </>
        );
    }
}

export default URITokenElement;
