/**
 * TrustLine Model
 *
 * @class
 * @extends Realm.Object
 */

import Realm from 'realm';
import { EXTERNAL_ASSET_LIMIT } from '@common/helpers/externalAssets';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { trustLineSide, trustLineWarning, TrustLineWarning } from '@common/utils/trustLineSide';

import CurrencyModel from '@store/models/objects/currency';
import type AccountDetails from './accountDetails';

import { TrustLineSchema } from '@store/models/schemas/latest';

import { Truncate } from '@common/utils/string';

import Localize from '@locale';

/* Model  ==================================================================== */
class TrustLine extends Realm.Object<TrustLine> {
    public static schema: Realm.ObjectSchema = TrustLineSchema.schema;

    public declare owners: Realm.Results<AccountDetails>;

    /** Balance identity scoped to account details (account/network) and currency. */
    public declare id: string;
    /** Currency model associated with the trust line. */
    public declare currency: CurrencyModel;
    /** The current balance held for this trust line. */
    public declare balance: string;
    /** Indicates if rippling is disabled on this trust line. */
    public declare no_ripple?: boolean;
    /** Reflects if the peer has disabled rippling on this trust line. */
    public declare no_ripple_peer?: boolean;
    /** The maximum amount the user is willing to owe the counterparty. */
    public declare limit?: string;
    /** The maximum amount the counterparty is willing to owe the user. */
    public declare limit_peer?: string;
    /** Quality or rate at which incoming funds are valued on this trust line. */
    public declare quality_in?: number;
    /** Quality or rate at which outgoing funds are valued on this trust line. */
    public declare quality_out?: number;
    /** Indicates if the user has authorized the counterparty to hold their issued currency. */
    public declare authorized?: boolean;
    /** Indicates if the counterparty has authorized the user to hold their issued currency. */
    public declare peer_authorized?: boolean;
    /** Specifies if the user has frozen this trust line, preventing all transfers. */
    public declare freeze?: boolean;
    /** Specifies if the counterparty has frozen this trust line. */
    public declare freeze_peer?: boolean;
    /** Reflects if this trust line represents an obligation or a regular balance. */
    public declare obligation?: boolean;
    /** Order in which the trust line should appear. */
    public declare order?: number;
    /** Indicates if this trust line is marked as a favorite by the user. */
    public declare favorite?: boolean;

    /**
     * Returns true if token is LP Token.
     *
     * @returns {boolean}
     */
    isLiquidityPoolToken(): boolean {
        // TODO: improve this check for LP token
        return this.currency.currencyCode.startsWith('03');
    }

    isMPToken(): boolean {
        // TODO: improve this check for LP token
        return this.currency.currencyCode.length === 48;
    }

    isExternalAsset(): boolean {
        // TODO: improve this check for Extenral Asset as set in
        return this.limit === EXTERNAL_ASSET_LIMIT;
    }

    /**
     * True when this row is one trust line and the account is on its ISSUING side: the other account of the
     * line (`currency.issuer` of this row) is a holder of what the account issues, not the issuer.
     * (A row with `obligation` is the total of what the account issued; it has its own handling.)
     *
     * @returns {boolean}
     */
    isIssuerSide(): boolean {
        if (this.obligation || this.isMPToken() || this.isLiquidityPoolToken() || this.isExternalAsset()) {
            return false;
        }
        return trustLineSide(this) === 'issuer';
    }

    /**
     * The configuration warning for this row, with a "Fix" that the ledger can take. None for a row that is
     * not a trust line of a holder.
     *
     * @returns {TrustLineWarning | undefined}
     */
    getConfigurationWarning(): TrustLineWarning | undefined {
        if (this.obligation || this.isMPToken() || this.isLiquidityPoolToken()) {
            return undefined;
        }
        return trustLineWarning(this);
    }

    getLpAssetPair(): string[] {
        if (this.isLiquidityPoolToken()) {
            const assetPair = this.linkingObjects<{ pairs: Array<string | CurrencyModel> }>('AmmPair', 'line');

            // return pairs currency code
            if (!assetPair.isEmpty()) {
                if (
                    typeof assetPair?.[0]?.pairs === 'object' &&
                    assetPair[0].pairs &&
                    assetPair[0].pairs?.length === 2
                ) {
                    const img1 =
                        typeof assetPair[0].pairs[0] === 'string'
                            ? assetPair[0].pairs[0]
                            : typeof assetPair[0].pairs[0] === 'object' && assetPair[0].pairs[0]
                              ? assetPair[0].pairs[0]?.avatarUrl || assetPair[0].pairs[0]?.issuerAvatarUrl || ''
                              : '';
                    const img2 =
                        typeof assetPair[0].pairs[1] === 'string'
                            ? assetPair[0].pairs[1]
                            : typeof assetPair[0].pairs[1] === 'object' && assetPair[0].pairs[1]
                              ? assetPair[0].pairs[1]?.avatarUrl || assetPair[0].pairs[1]?.issuerAvatarUrl || ''
                              : '';

                    return [img1, img2];
                }
            }
        }

        return ['', ''];
    }

    getFormattedCurrency(): string {
        // if there is a name for currency return the name

        if (this.currency.name) {
            return `${this.currency.name}`;
        }

        if (this.currency.currencyCode.length === 48) {
            // MPT
            // TODO:
            return `${this.currency.currencyCode.slice(2, 8)}..${this.currency.currencyCode.slice(-2)}`;
        }

        // LP token
        if (this.isLiquidityPoolToken()) {
            const assetPair = this.linkingObjects<{ pairs: Array<string | CurrencyModel> }>('AmmPair', 'line');

            // return pairs currency code
            if (!assetPair.isEmpty()) {
                return assetPair[0]?.pairs
                    .map((pair) => (typeof pair === 'string' ? pair : NormalizeCurrencyCode(pair.currencyCode)))
                    .join(' / ');
            }
        }

        // normalized currency code
        return NormalizeCurrencyCode(this.currency.currencyCode);
    }

    private hasAmbiguousPeer(): boolean {
        if (Number(this.balance) !== 0 || !(Number(this.limit_peer) > 0) ||
            this.obligation || this.isMPToken() || this.isLiquidityPoolToken() || this.isExternalAsset()) {
            return false;
        }
        if (Number(this.limit) > 0) return true;
        const nonDefaultQuality = [this.quality_in, this.quality_out].some(
            (quality) => !!quality && quality !== 1_000_000_000,
        );
        if (this.freeze || nonDefaultQuality) return true;

        // No Ripple defaults to the opposite of the owning account's DefaultRipple flag.
        const details = this.owners?.[0];
        return !!details?.flagsString && !!this.no_ripple === !!details.flags.defaultRipple;
    }

    getFormattedIssuer(owner?: string, maxLength = 11, labeledAddressLength = maxLength): string {
        // self issued
        if (owner && this.currency.issuer === owner) {
            return Localize.t('home.selfIssued');
        }

        if (this.hasAmbiguousPeer()) {
            const peer = Truncate(this.currency.issuerName || this.currency.issuer, labeledAddressLength);
            return Localize.t('asset.counterpartyLabel', { counterparty: peer });
        }

        // the account is the issuer on this line: the other account is a holder
        if (this.isIssuerSide()) {
            return Localize.t('asset.holderLabel', {
                holder: Truncate(this.currency.issuerName || this.currency.issuer, labeledAddressLength),
            });
        }

        // issuer name + currency code
        if (this.currency.issuerName) {
            if (this.currency.currencyCode.length === 48) {
                // mpt
                return Truncate(this.currency.issuerName, maxLength);
            }
            return `${Truncate(this.currency.issuerName, maxLength)} ${Truncate(NormalizeCurrencyCode(this.currency.currencyCode), 11)}`;
        }

        // issuer address
        return Truncate(this.currency.issuer, maxLength);
    }
}

export default TrustLine;
