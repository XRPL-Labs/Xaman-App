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
import { LedgerEntryTypes } from '@common/libs/ledger/types/enums';
import { DiffType, ModifiedNode } from '@common/libs/ledger/types/transaction';

/* Constants ==================================================================== */
// the flag of a transaction that is inside a Batch
const TF_INNER_BATCH_TXN = 0x40000000;

/* Descriptor ==================================================================== */
class TrustSetInfo extends ExplainerAbstract<TrustSet, MutationsMixinType> {
    constructor(item: TrustSet & MutationsMixinType, account: AccountModel) {
        super(item, account);
    }

    getEventsLabel(): string {
        // The TrustSet of another account (the other side of the line).
        if (this.item.Account !== this.account.address) {
            // On the ledger: what the ledger did with the line tells it. The limit of the sender does not: an
            // issuer sets a freeze or an authorization with a limit of 0 and the line stays, and a sender
            // that only changes its limit or a setting adds no line.
            if (!isEmpty(this.item.MetaData)) {
                if (this.lineOf(DiffType.CreatedNode)) {
                    return Localize.t('events.incomingTrustLineAdded');
                }
                if (this.lineOf(DiffType.DeletedNode)) {
                    return Localize.t('events.incomingTrustLineRemoved');
                }
                return Localize.t('events.updatedATrustLine');
            }
            // No result to read (not on the ledger yet): from the limit, as before.
            if (this.item.Limit === 0) {
                return Localize.t('events.incomingTrustLineRemoved');
            }
            return Localize.t('events.incomingTrustLineAdded');
        }
        const ownerCountChange = this.item.OwnerCountChange(this.account.address);
        if (ownerCountChange) {
            if (ownerCountChange.action === OperationActions.INC) {
                // One object more for the account is not always a token more: a setting on a line that was
                // there (an issuer that sets No Ripple or a freeze) makes the side of the sender count.
                if (this.lineChangedNotAdded()) {
                    return Localize.t('events.updatedATrustLine');
                }
                return Localize.t('events.addedATrustLine');
            }
            // One object less for the account is not always a token less. The result of the ledger tells it:
            // the label is "removed" when the ledger deleted the line, or when the account gave up its limit
            // on a line that stays for the other side. Another change of a line that stays (an issuer that
            // only clears No Ripple on its side; a Ticket that the transaction used) is "updated".
            if (this.lineChangedNotRemoved()) {
                return Localize.t('events.updatedATrustLine');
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

    /**
     * The owner count of the account went down. Did the transaction only change the line (true), or did the
     * account remove its token (false)? From the result of the ledger:
     *  - the ledger deleted the line: removed;
     *  - the ledger changed the line, and the side of the sender had a limit above zero and has a limit of zero
     *    now: removed. The line can stay on the ledger for the other side (a setting or a freeze there), but
     *    the sender gave up the token;
     *  - the ledger changed the line in another way: changed.
     * False also when the result does not tell it (no line in it, no side of the sender): the label then stays
     * as it was.
     */
    private lineChangedNotRemoved(): boolean {
        try {
            if (this.lineOf(DiffType.DeletedNode)) {
                return false;
            }
            const line: ModifiedNode | undefined = this.lineOf(DiffType.ModifiedNode);
            if (!line) {
                return false;
            }
            const side = (['LowLimit', 'HighLimit'] as const).find(
                (name) => line.FinalFields?.[name]?.issuer === this.item.Account,
            );
            if (!side) {
                return false;
            }
            const limitBefore = line.PreviousFields?.[side]?.value;
            const gaveUpLimit =
                limitBefore !== undefined &&
                Number(limitBefore) > 0 &&
                Number(line.FinalFields?.[side]?.value) === 0;
            return !gaveUpLimit;
        } catch {
            return false;
        }
    }

    /**
     * The owner count of the account went up. Did the transaction only change a line that was there (true), or
     * did the account add the token (false)? From the result of the ledger:
     *  - the ledger made the line: added;
     *  - the ledger changed the line, and the side of the sender had a limit of zero and has a limit above zero
     *    now: added (the sender takes the token on a line that the other side kept);
     *  - the ledger changed the line in another way (a setting of the sender, its limit stays): changed.
     * False also when the result does not tell it (no line in it, no side of the sender): the label then stays
     * as it was.
     */
    private lineChangedNotAdded(): boolean {
        try {
            if (this.lineOf(DiffType.CreatedNode)) {
                return false;
            }
            const line: ModifiedNode | undefined = this.lineOf(DiffType.ModifiedNode);
            if (!line) {
                return false;
            }
            const side = (['LowLimit', 'HighLimit'] as const).find(
                (name) => line.FinalFields?.[name]?.issuer === this.item.Account,
            );
            if (!side) {
                return false;
            }
            const limitBefore = line.PreviousFields?.[side]?.value;
            const tookLimit =
                limitBefore !== undefined &&
                Number(limitBefore) === 0 &&
                Number(line.FinalFields?.[side]?.value) > 0;
            return !tookLimit;
        } catch {
            return false;
        }
    }

    /**
     * The trust line in the result of the ledger: the node that the ledger made, changed or deleted.
     * Undefined when the result has no such node (or there is no result).
     */
    private lineOf(diffType: DiffType): any {
        try {
            const nodes = this.item.MetaData?.AffectedNodes;
            if (!Array.isArray(nodes)) {
                return undefined;
            }
            return nodes.find((node: any) => node?.[diffType]?.LedgerEntryType === LedgerEntryTypes.RippleState)?.[
                diffType
            ];
        } catch {
            return undefined;
        }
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

        if (ownerCountChange && ownerCountChange.action === OperationActions.DEC && !this.lineChangedNotRemoved()) {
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
