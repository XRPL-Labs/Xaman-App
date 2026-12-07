import NetworkService from '@services/NetworkService';
import LedgerService from '@services/LedgerService';

import { LedgerEntryFlags } from '@common/constants/flags';
import { LedgerEntryTypes } from '@common/libs/ledger/types/enums';
import { ErrorMessages } from '@common/constants';
import { AmountType } from '@common/libs/ledger/parser/types';
import { NormalizeAmount, NormalizeCurrencyCode } from '@common/utils/monetary';
import { isFrozenForPayment, spendableLineBalance } from '@common/utils/trustLineSide';

import Localize from '@locale';

import Payment from './Payment.class';

import LoggerService, { LoggerInstance } from '@services/LoggerService';

/* Types ==================================================================== */
import { ValidationType } from '@common/libs/ledger/factory/types';

const log: LoggerInstance = LoggerService.createLogger('PayValLogger');

/* Helpers ==================================================================== */
// how long the warning before signing waits for the account of the issuer (PaymentFreezeWarning)
const FREEZE_WARNING_WAIT_MS = 5_000;

/**
 * Does the payment spend `spent` (the Send Max, or the Amount) and deliver another asset (the Amount)? Then the
 * ledger exchanges it on the way: more than one step. A token, the native asset or an MPT that is not the same
 * token (code and issuer) is another asset.
 */
const isExchange = (spent: AmountType, delivered?: AmountType): boolean => {
    if (!delivered) {
        return false;
    }
    if (spent === delivered) {
        return false;
    }
    if (delivered.mpt_issuance_id || spent.mpt_issuance_id) {
        return delivered.mpt_issuance_id !== spent.mpt_issuance_id;
    }
    return delivered.currency !== spent.currency || delivered.issuer !== spent.issuer;
};

/**
 * A warning before signing a Payment, not a refusal (issue 718), or undefined.
 *
 * The Amount is a token of an issuer with a Global Freeze, and the payment pays with another asset (a Send Max
 * in the native asset or in another token). The ledger then can most likely not deliver the token: offers of
 * holders of a frozen token are not funded. It is not certain (an offer of the issuer itself can still deliver),
 * so the user can go on. A payment that spends the token itself is refused by `PaymentValidation`.
 *
 * No warning when the state of the issuer is not known: the ledger decides, as before.
 */
export const PaymentFreezeWarning = async (tx: Payment): Promise<string | undefined> => {
    const { Amount, SendMax } = tx;

    if (
        !Amount ||
        !SendMax ||
        !Amount.issuer ||
        Amount.mpt_issuance_id ||
        Amount.currency === NetworkService.getNativeAsset() ||
        // to the issuer itself, or the issuer pays: no step through a frozen token of another account
        Amount.issuer === tx.Destination ||
        Amount.issuer === tx.Account ||
        // the payment spends the same token: PaymentValidation checks it
        !isExchange(SendMax, Amount)
    ) {
        return undefined;
    }

    // a warning must never hold the user up: no answer within the time limit = no warning
    let timer: ReturnType<typeof setTimeout> | undefined;
    const issuer = await Promise.race([
        LedgerService.getAccountInfo(Amount.issuer).catch((): undefined => undefined),
        new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), FREEZE_WARNING_WAIT_MS);
        }),
    ]).finally(() => clearTimeout(timer));
    const issuerFlags = issuer && !('error' in issuer) ? Number(issuer.account_data?.Flags) : NaN;
    const { lsfGlobalFreeze } = LedgerEntryFlags[LedgerEntryTypes.AccountRoot];

    if (Number.isNaN(issuerFlags) || !(issuerFlags & lsfGlobalFreeze)) {
        return undefined;
    }

    return Localize.t('send.amountIssuerHasGlobalFreezeWarning', {
        currency: NormalizeCurrencyCode(Amount.currency),
    });
};

/* Validation ==================================================================== */
const PaymentValidation: ValidationType<Payment> = (tx: Payment): Promise<void> => {
    // eslint-disable-next-line no-async-promise-executor
    return new Promise(async (resolve, reject) => {
        log.debug('PaymentValidation');

        try {
            // ignore validation if transaction including Path
            if (tx.Paths) {
                resolve();
                return;
            }

            log.debug('PaymentValidation#1');

            // check if amount is present
            if (!tx.Amount || !tx.Amount?.value || tx.Amount?.value === '0') {
                reject(new Error(Localize.t('send.pleaseEnterAmount')));
                return;
            }

            log.debug('PaymentValidation#2', tx.Amount);
            // ===== check if recipient have proper TrustLine when delivering IOU =====
            // Note: ignore if sending to the issuer
            if (
                tx.Amount.currency !== NetworkService.getNativeAsset() &&
                tx.Amount.issuer !== tx.Destination &&
                !tx.Amount?.mpt_issuance_id
            ) {
                log.debug('PaymentValidation#3');
                const destinationLine = await LedgerService.getFilteredAccountLine(tx.Destination, {
                    issuer: tx.Amount.issuer!,
                    currency: tx.Amount.currency,
                });

                // A deep freeze on the line of the destination: it cannot receive the token from other accounts.
                // The text says who set it, because only that account can lift it: the issuer, or the
                // destination itself.
                // A payment of the account to itself (an exchange), with a freeze that the account set on its own
                // line and no deep freeze of the issuer: the recipient is the account itself, so the text says
                // "you", and where the account lifts the freeze.
                const ownFreeze = destinationLine?.freeze || destinationLine?.deep_freeze;
                if (tx.Account === tx.Destination && ownFreeze && !destinationLine?.deep_freeze_peer) {
                    reject(
                        new Error(
                            Localize.t('send.ownTrustLineIsFrozenPaymentToYourself', {
                                currency: NormalizeCurrencyCode(tx.Amount.currency),
                                unfreeze: Localize.t('asset.unfreeze'),
                            }),
                        ),
                    );
                    return;
                }

                const deepFrozen = destinationLine?.deep_freeze_peer || destinationLine?.deep_freeze;
                if (tx.Account !== tx.Amount.issuer && deepFrozen) {
                    reject(
                        new Error(
                            Localize.t(
                                destinationLine?.deep_freeze_peer
                                    ? 'send.recipientTrustLineIsDeepFrozenByIssuer'
                                    : 'send.recipientTrustLineIsDeepFrozenByRecipient',
                                { currency: NormalizeCurrencyCode(tx.Amount.currency) },
                            ),
                        ),
                    );
                    return;
                }

                // An ordinary freeze that the destination set on its OWN side of the line (issue 718): the ledger
                // does not let the token come in from the issuer to the destination in a payment of another
                // account (the step "issuer -> destination" checks the freeze of the receiving side). An
                // ordinary freeze of the issuer on the line of the destination still lets it receive.
                if (tx.Account !== tx.Amount.issuer && destinationLine?.freeze) {
                    reject(
                        new Error(
                            Localize.t('send.recipientTrustLineIsFrozenByRecipient', {
                                currency: NormalizeCurrencyCode(tx.Amount.currency),
                            }),
                        ),
                    );
                    return;
                }

                if (
                    !destinationLine ||
                    (Number(destinationLine.limit) === 0 && Number(destinationLine.balance) === 0)
                ) {
                    reject(new Error(Localize.t('send.unableToSendPaymentRecipientDoesNotHaveTrustLine')));
                    return;
                }
            }

            let NativeAmount: AmountType | undefined;

            // SendMax have higher priority
            if (tx.SendMax && tx.SendMax.currency === NetworkService.getNativeAsset()) {
                NativeAmount = tx.SendMax;
            } else if (tx.Amount.currency === NetworkService.getNativeAsset() && !tx.SendMax) {
                NativeAmount = tx.Amount;
            }

            log.debug('PaymentValidation#4');

            if (NativeAmount) {
                log.debug('PaymentValidation#5');
                // ===== check balance =====
                try {
                    // fetch fresh account balance from ledger
                    const availableBalance = await LedgerService.getAccountAvailableBalance(tx.Account);
                    log.debug('PaymentValidation#6');
                    if (Number(NativeAmount.value) > Number(availableBalance)) {
                        reject(
                            new Error(
                                Localize.t('send.insufficientBalanceSpendableBalance', {
                                    spendable: Localize.formatNumber(availableBalance),
                                    currency: NetworkService.getNativeAsset(),
                                }),
                            ),
                        );
                        return;
                    }
                } catch (e) {
                    log.debug('PaymentValidation#7');
                    reject(new Error(Localize.t('account.unableGetAccountInfo')));
                    return;
                }
            }

            log.debug('PaymentValidation#8');

            let IOUAmount: AmountType | undefined;

            // SendMax have higher priority
            if (tx.SendMax && tx.SendMax.currency !== NetworkService.getNativeAsset()) {
                IOUAmount = tx.SendMax;
            } else if (tx.Amount.currency !== NetworkService.getNativeAsset() && !tx.SendMax) {
                IOUAmount = tx.Amount;
            }

            if (IOUAmount) {
                log.debug('PaymentValidation#9');
                // ===== check balances =====
                // sender is not issuer
                if (IOUAmount.issuer !== tx.Account) {
                    // check IOU balance
                    const sourceLine = await LedgerService.getFilteredAccountLine(tx.Account, {
                        issuer: IOUAmount.issuer!,
                        currency: IOUAmount.currency,
                    });

                    // A payment to the issuer that exchanges the token for another asset on its way (issue 718): the
                    // ledger takes a frozen token back only as itself (one direct step to the issuer). With an
                    // exchange there are more steps, and the ledger refuses the first one, out of the frozen line.
                    // The text says who froze it and who can lift it: the issuer (a freeze of the line, or a Global
                    // Freeze of all of its tokens), or the account itself (its own deep freeze).
                    const exchangesToIssuer =
                        tx.Destination === IOUAmount.issuer && isExchange(IOUAmount, tx.Amount);
                    const exchangeRefusal = (
                        key:
                            | 'send.globalFreezeOnlyBackWithoutExchange'
                            | 'send.frozenByIssuerOnlyBackWithoutExchange'
                            | 'send.deepFrozenByYouOnlyBackWithoutExchange',
                    ) =>
                        new Error(
                            Localize.t(key, {
                                currency: NormalizeCurrencyCode(IOUAmount!.currency),
                                unfreeze: Localize.t('asset.unfreeze'),
                            }),
                        );

                    if (
                        IOUAmount.issuer &&
                        !IOUAmount.mpt_issuance_id &&
                        (tx.Destination !== IOUAmount.issuer || exchangesToIssuer)
                    ) {
                        // Only a Global Freeze that the ledger gives refuses the payment. When the state of the
                        // issuer is not known (no answer of the node, an error), the payment goes on as before
                        // this check: the ledger decides.
                        const issuer = await LedgerService.getAccountInfo(IOUAmount.issuer).catch(() => undefined);
                        const issuerFlags =
                            issuer && !('error' in issuer) ? Number(issuer.account_data?.Flags) : NaN;
                        const { lsfGlobalFreeze } = LedgerEntryFlags[LedgerEntryTypes.AccountRoot];
                        if (!Number.isNaN(issuerFlags) && issuerFlags & lsfGlobalFreeze) {
                            reject(
                                exchangesToIssuer
                                    ? exchangeRefusal('send.globalFreezeOnlyBackWithoutExchange')
                                    : new Error(
                                        Localize.t('send.issuerHasGlobalFreeze', {
                                            currency: NormalizeCurrencyCode(IOUAmount.currency),
                                        }),
                                    ),
                            );
                            return;
                        }
                    }

                    // TODO: show proper error message
                    if (!sourceLine) {
                        resolve();
                        return;
                    }

                    // check if asset is frozen (a payment to the issuer itself is still possible). A freeze of
                    // the issuer comes first: the account cannot lift that one. With only a deep freeze of its
                    // own, the text says so, and where the account lifts it.
                    if (exchangesToIssuer && isFrozenForPayment(sourceLine)) {
                        reject(
                            exchangeRefusal(
                                sourceLine.freeze_peer || sourceLine.deep_freeze_peer
                                    ? 'send.frozenByIssuerOnlyBackWithoutExchange'
                                    : 'send.deepFrozenByYouOnlyBackWithoutExchange',
                            ),
                        );
                        return;
                    }

                    if (isFrozenForPayment(sourceLine, IOUAmount.issuer, tx.Destination)) {
                        const byIssuer = sourceLine.freeze_peer || sourceLine.deep_freeze_peer;
                        reject(
                            new Error(
                                byIssuer
                                    ? Localize.t('send.trustLineIsFrozenByIssuer', {
                                        currency: NormalizeCurrencyCode(sourceLine.currency),
                                    })
                                    : Localize.t('send.trustLineIsDeepFrozenByYou', {
                                        currency: NormalizeCurrencyCode(sourceLine.currency),
                                        unfreeze: Localize.t('asset.unfreeze'),
                                    }),
                            ),
                        );
                        return;
                    }

                    log.debug('PaymentValidation#10');

                    // Without the amount that an escrow locks: the ledger does not let it go (issue 718). Only when
                    // the checked amount is the Amount itself and the payment is not a partial payment: a SendMax is
                    // a maximum, and a partial payment can deliver less. Then the check is the one of the balance.
                    const lockedCounts = !tx.SendMax && !tx.Flags?.tfPartialPayment;
                    const spendable = lockedCounts ? spendableLineBalance(sourceLine) : sourceLine.balance;
                    if (Number(IOUAmount.value) > Number(spendable)) {
                        reject(
                            new Error(
                                Localize.t('send.insufficientBalanceSpendableBalance', {
                                    spendable: Localize.formatNumber(NormalizeAmount(spendable)),
                                    currency: NormalizeCurrencyCode(sourceLine.currency),
                                }),
                            ),
                        );
                        return;
                    }
                } else {
                    // sender is the issuer
                    // check for exceed the TrustLine Limit on obligations
                    log.debug('PaymentValidation#11');

                    const sourceLine = await LedgerService.getFilteredAccountLine(tx.Account, {
                        issuer: tx.Destination,
                        currency: IOUAmount.currency,
                    });

                    // TODO: show proper error message
                    if (!sourceLine) {
                        resolve();
                        return;
                    }

                    /**
                     * TODO: MPT: limit peer would be the amount max outstanding of the MPT
                     */
                    const limitPeer =
                        String(sourceLine.limit_peer || '').split('|').length > 1
                            ? Number(IOUAmount.value) + Math.abs(Number(sourceLine.balance)) // MPT
                            : Number(sourceLine.limit_peer);

                    if (Number(IOUAmount.value) + Math.abs(Number(sourceLine.balance)) > limitPeer) {
                        reject(
                            new Error(
                                Localize.t('send.trustLineLimitExceeded', {
                                    balance: Localize.formatNumber(
                                        NormalizeAmount(Math.abs(Number(sourceLine.balance))),
                                    ),
                                    peer_limit: Localize.formatNumber(NormalizeAmount(limitPeer)),
                                    available: Localize.formatNumber(
                                        NormalizeAmount(Number(limitPeer - Math.abs(Number(sourceLine.balance)))),
                                    ),
                                }),
                            ),
                        );
                        return;
                    }
                }
            }

            log.debug('PaymentValidation#12');

            resolve();
        } catch (e) {
            log.debug(`PaymentValidation#13: ${(e as Error)?.message}`);
            reject(new Error(ErrorMessages.unexpectedValidationError));
        }
    });
};

/* Export ==================================================================== */
export default PaymentValidation;
