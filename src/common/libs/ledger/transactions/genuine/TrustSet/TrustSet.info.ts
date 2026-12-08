import { isEmpty } from 'lodash';

import Localize from '@locale';

import { AccountModel } from '@store/models';

import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { isSameCurrencyCode } from '@common/utils/currencyCode';

import TrustSet from './TrustSet.class';

/* Types ==================================================================== */
import { MutationsMixinType } from '@common/libs/ledger/mixin/types';
import { ExplainerAbstract } from '@common/libs/ledger/factory/types';
import { OperationActions } from '@common/libs/ledger/parser/types';

/* Constants ==================================================================== */
// the flag of a transaction that is inside a Batch
const TF_INNER_BATCH_TXN = 0x40000000;

/* Descriptor ==================================================================== */
class TrustSetInfo extends ExplainerAbstract<TrustSet, MutationsMixinType> {
    constructor(item: TrustSet & MutationsMixinType, account: AccountModel) {
        super(item, account);
    }

    getEventsLabel(): string {
        // incoming TrustLine
        if (this.item.Account !== this.account.address) {
            if (this.item.Limit === 0) {
                return Localize.t('events.incomingTrustLineRemoved');
            }
            return Localize.t('events.incomingTrustLineAdded');
        }
        const ownerCountChange = this.item.OwnerCountChange(this.account.address);
        if (ownerCountChange) {
            if (ownerCountChange.action === OperationActions.INC) {
                return Localize.t('events.addedATrustLine');
            }
            return Localize.t('events.removedATrustLine');
        }
        // Not on the ledger yet (the review of a sign request): there is no result to read. A limit for a
        // token that the account has no line for adds that token; with a line, the transaction changes it.
        // An inner transaction of a Batch has no meta of its own when the ledger does not have it (history):
        // that is no sign request, the label stays as it was.
        if (
            isEmpty(this.item.MetaData) &&
            !this.isInnerOfBatch() &&
            this.item.Limit > 0 &&
            this.accountHasLine() === false
        ) {
            return Localize.t('events.addATrustLine');
        }
        return Localize.t('events.updatedATrustLine');
    }

    private isInnerOfBatch(): boolean {
        try {
            // eslint-disable-next-line no-bitwise
            return (Number(this.item.JsonRaw?.Flags) & TF_INNER_BATCH_TXN) !== 0;
        } catch {
            return false;
        }
    }

    /**
     * Does the account have a line for this token? From the lines as the app has them (the same lookup as
     * the review of a TrustSet). Undefined when the app has no lines to look in (no details of the account on
     * this network yet, or the store gives no answer): then the label stays as it was.
     */
    private accountHasLine(): boolean | undefined {
        const { Issuer, Currency } = this.item;
        try {
            const { lines } = this.account;
            if (!lines) {
                return undefined;
            }
            return !!lines.find(
                (line) => line.currency?.issuer === Issuer && isSameCurrencyCode(line.currency?.currencyCode, Currency),
            );
        } catch {
            return undefined;
        }
    }

    generateDescription(): string {
        const ownerCountChange = this.item.OwnerCountChange(this.account.address);

        if (ownerCountChange && ownerCountChange.action === OperationActions.DEC) {
            return Localize.t('events.itRemovedTrustLineCurrencyTo', {
                currency: NormalizeCurrencyCode(this.item.Currency),
                issuer: this.item.Issuer,
            });
        }

        return Localize.t('events.itEstablishesTrustLineTo', {
            limit: this.item.Limit,
            currency: NormalizeCurrencyCode(this.item.Currency),
            issuer: this.item.Issuer,
            address: this.item.Account,
        });
    }

    getParticipants() {
        return {
            start: { address: this.item.Account, tag: this.item.SourceTag },
            end: { address: this.item.Issuer, tag: undefined },
        };
    }

    getMonetaryDetails() {
        return {
            mutate: this.item.BalanceChange(this.account.address),
            factor: undefined,
        };
    }
}

/* Export ==================================================================== */
export default TrustSetInfo;
