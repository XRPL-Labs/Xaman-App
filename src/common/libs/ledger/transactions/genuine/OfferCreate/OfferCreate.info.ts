import moment from 'moment-timezone';

import NetworkService from '@services/NetworkService';

import { AccountModel } from '@store/models';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { OfferStatus, OperationActions } from '@common/libs/ledger/parser/types';

import Localize from '@locale';

import OfferCreate from './OfferCreate.class';

/* Types ==================================================================== */
import { MutationsMixinType } from '@common/libs/ledger/mixin/types';
import { ExplainerAbstract, MonetaryStatus } from '@common/libs/ledger/factory/types';

/* Descriptor ==================================================================== */

class OfferCreateInfo extends ExplainerAbstract<OfferCreate, MutationsMixinType> {
    constructor(item: OfferCreate & MutationsMixinType, account: AccountModel) {
        super(item, account);
    }

    getEventsLabel(): string {
        if (
            [OfferStatus.FILLED, OfferStatus.PARTIALLY_FILLED].includes(
                this.item.GetOfferStatus(this.account.address),
            ) &&
            this.tradedFor(this.account.address)
        ) {
            return Localize.t('events.exchangedAssets');
        }
        return Localize.t('events.createOffer');
    }

    /**
     * Did this transaction trade for the account? For the sender the offer status tells it. For another account
     * the status is "partially filled" for every transaction that touched it, also one that only removed its
     * unfunded or expired offer: there, only a balance change of that account is a trade.
     */
    private tradedFor(address: string): boolean {
        if (address === this.item.Account) {
            return true;
        }
        try {
            const changes = this.item.BalanceChange(address);
            return (
                (changes?.[OperationActions.INC]?.length ?? 0) > 0 || (changes?.[OperationActions.DEC]?.length ?? 0) > 0
            );
        } catch {
            return false;
        }
    }

    generateDescription(): string {
        const content: string[] = [];

        content.push(
            Localize.t('events.offerTransactionExplain', {
                address: this.item.Account,
                takerGetsValue: this.item.TakerGets!.value,
                takerGetsCurrency: NormalizeCurrencyCode(this.item.TakerGets!.currency),
                takerPaysValue: this.item.TakerPays!.value,
                takerPaysCurrency: NormalizeCurrencyCode(this.item.TakerPays!.currency),
            }),
        );

        content.push(
            Localize.t('events.theExchangeRateForThisOfferIs', {
                rate: this.item.Rate,
                takerPaysCurrency:
                    this.item.TakerGets!.currency === NetworkService.getNativeAsset()
                        ? NormalizeCurrencyCode(this.item.TakerPays!.currency)
                        : NormalizeCurrencyCode(this.item.TakerGets!.currency),
                takerGetsCurrency:
                    this.item.TakerGets!.currency !== NetworkService.getNativeAsset()
                        ? NormalizeCurrencyCode(this.item.TakerPays!.currency)
                        : NormalizeCurrencyCode(this.item.TakerGets!.currency),
            }),
        );

        if (typeof this.item.OfferSequence !== 'undefined') {
            content.push(
                Localize.t('events.theTransactionIsAlsoCancelOffer', {
                    address: this.item.Account,
                    offerSequence: this.item.OfferSequence,
                }),
            );
        }

        if (typeof this.item.OfferID !== 'undefined') {
            content.push(Localize.t('events.theTransactionHasAOfferId', { offerId: this.item.OfferID }));
        }

        if (typeof this.item.Expiration !== 'undefined') {
            content.push(
                Localize.t('events.theOfferExpiresAtUnlessCanceledOrConsumed', {
                    expiration: moment(this.item.Expiration).format('LLLL'),
                }),
            );
        }

        return content.join('\n');
    }

    // TODO: hide participants if async offer https://github.com/XRPL-Labs/Xaman-Issue-Tracker/issues/260
    getParticipants() {
        return {
            start: { address: this.item.Account, tag: this.item.SourceTag },
        };
    }

    getMonetaryDetails() {
        return {
            mutate: this.item.BalanceChange(this.account.address),
            factor: [
                {
                    ...this.item.TakerPays!,
                    effect: MonetaryStatus.POTENTIAL_EFFECT,
                    action: OperationActions.INC,
                },
                {
                    ...this.item.TakerGets!,
                    effect: MonetaryStatus.POTENTIAL_EFFECT,
                    action: OperationActions.DEC,
                },
            ],
        };
    }
}

/* Export ==================================================================== */
export default OfferCreateInfo;
