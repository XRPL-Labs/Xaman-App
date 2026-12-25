/**
 * The token of a review as a block: its icon, its currency code and its name (issue 804).
 *
 * The code is from the transaction and shows at once. The icon and the name are what Xaman knows for this
 * code of this issuer: what the app has already shows first, then the token list of the backend is asked and
 * its answer wins (a token that left the list loses its name and icon). A token that Xaman does not know
 * shows the code and the icon for an unknown token. The name is never shown in place of the code: the code
 * is what the transaction has.
 */
import React, { PureComponent } from 'react';
import { InteractionManager, Text, View } from 'react-native';

import BackendService from '@services/BackendService';
import StyleService from '@services/StyleService';

import CurrencyRepository from '@store/repositories/currency';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { canonicalCurrencyCode, isCurrencyCodeForm, isSameCurrencyCode } from '@common/utils/currencyCode';

import { Avatar } from '@components/General';

import styles from '../styles';

/* Types ==================================================================== */
interface Props {
    issuer: string;
    currency: string;
}

interface State {
    name?: string;
    avatar?: string;
}

/* Constants ==================================================================== */
// the form of a classic address (the characters of the address alphabet only)
const ACCOUNT_ADDRESS = /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/;

/* Component ==================================================================== */
class TokenDetails extends PureComponent<Props, State> {
    private mounted = false;

    constructor(props: Props) {
        super(props);

        this.state = { name: undefined, avatar: undefined };
    }

    componentDidMount() {
        this.mounted = true;
        InteractionManager.runAfterInteractions(this.loadDetails);
    }

    componentWillUnmount() {
        this.mounted = false;
    }

    // What the app has for this token already (a token of one of the accounts, or a token it showed before).
    // It shows at once; the answer of the token list comes after it and wins.
    fromStore = (): State | undefined => {
        const { issuer } = this.props;
        const code = this.getCode();
        // the store query is made from these two texts: only an address and a code in a form that can be signed
        if (!ACCOUNT_ADDRESS.test(issuer) || !isCurrencyCodeForm(code)) {
            return undefined;
        }
        try {
            const known = CurrencyRepository.findOne({ issuer, currencyCode: code });
            if (known?.name || known?.avatarUrl) {
                return { name: known.name || undefined, avatar: known.avatarUrl || undefined };
            }
        } catch {
            // no answer from the store: the token list is asked in each case
        }
        return undefined;
    };

    /**
     * The token list of the backend, for this issuer. Only the entry with this code AND this issuer counts.
     * An answer without such an entry is an answer too (the token is not in the list): no name, no icon.
     * Undefined when there is no answer (no connection): what the store had stays.
     */
    fromBackend = async (): Promise<State | undefined> => {
        const { issuer } = this.props;
        const code = this.getCode();
        try {
            const { details } = await BackendService.getCuratedIOUs({ issuer });
            if (!details || typeof details !== 'object') {
                return undefined;
            }
            for (const party of Object.values(details)) {
                for (const [key, token] of Object.entries(party?.currencies ?? {})) {
                    if (
                        token?.issuer === issuer &&
                        (isSameCurrencyCode(key, code) || isSameCurrencyCode(token?.currency, code))
                    ) {
                        return { name: token.name || undefined, avatar: token.avatar || undefined };
                    }
                }
            }
            return { name: undefined, avatar: undefined };
        } catch {
            return undefined;
        }
    };

    // the code in one form: a three character code can come as 40 hex characters
    getCode = (): string => {
        const { currency } = this.props;
        return canonicalCurrencyCode(currency);
    };

    loadDetails = async () => {
        const { issuer, currency } = this.props;

        if (!issuer || !currency) {
            return;
        }

        const stored = this.fromStore();
        if (stored && this.mounted) {
            this.setState(stored);
        }

        const listed = await this.fromBackend();
        if (listed && this.mounted) {
            this.setState(listed);
        }
    };

    render() {
        const { issuer, currency } = this.props;
        const { name, avatar } = this.state;

        const code = NormalizeCurrencyCode(currency);

        return (
            <View testID={`token-details-${issuer}-${currency}`} style={styles.tokenDetails}>
                <Avatar source={avatar ? { uri: avatar } : StyleService.getImage('ImageUnknownTrustLine')} border />
                <View style={styles.tokenDetailsText}>
                    {/* the code is what the transaction has: it is never cut, a long one goes on the next line */}
                    <Text testID="token-details-code" style={styles.tokenDetailsCode}>
                        {code}
                    </Text>
                    {!!name && name !== code && (
                        <Text testID="token-details-name" numberOfLines={1} style={styles.tokenDetailsName}>
                            {name}
                        </Text>
                    )}
                </View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default TokenDetails;
