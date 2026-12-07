/**
 * Which side of a trust line is the account on, and which warning (with its "Fix") is right for it.
 *
 * A trust line has two sides and no "issuer" field. The account is on the ISSUING side of a line when it owes
 * the balance (a balance below zero), or when the balance is zero and only the other account set a limit. In
 * every other state it is on the HOLDING side: the other account is the issuer of what the line holds.
 *
 * The token list shows a line of the account when the account's own side is not in the default state. For a
 * holder that is each token. For an issuer it is a line where its own side has a setting (No Ripple, a
 * freeze, ...): the other account of that line is then a holder, not the issuer.
 *
 * The warning on a token offers a "Fix": a TrustSet with a limit of 1,000,000,000 and tfSetNoRipple.
 *  - The ledger refuses tfSetNoRipple from an account with a balance below zero (tecNO_PERMISSION).
 *  - With a zero balance the ledger takes it, and the issuer then trusts its own holder for that limit.
 * So from the issuing side there is no warning and no Fix.
 */

import BigNumber from 'bignumber.js';

import { TransactionTypes } from '@common/libs/ledger/types/enums';

/* Types ==================================================================== */
export type TrustLineSideInput = {
    /** the balance as the account sees it: below zero when the account owes */
    balance?: string | number;
    /** the limit that the account set */
    limit?: string | number;
    /** the limit that the other account set */
    limit_peer?: string | number;
    /** No Ripple on the account's own side */
    no_ripple?: boolean;
};

export type TrustLineSide = 'holder' | 'issuer';

/**
 * rippling: No Ripple is off on the account's side ("Suboptimal configuration detected")
 * limit:    the account's limit is zero ("Restricting configuration detected")
 */
export type TrustLineWarning = 'rippling' | 'limit';

/* Functions ==================================================================== */
/**
 * The side of the line that the account is on.
 *
 * The values are compared as numbers, as the token list always did (`Number(limit) === 0`): only the sign and
 * "is it zero" count here, never an amount. A value that is not a number (the limit of the other side of an
 * MPT row, for example) is not below zero, not zero and not above zero.
 */
const trustLineSide = (line: TrustLineSideInput): TrustLineSide => {
    const balance = Number(line.balance ?? 0);

    // the account owes this balance: it issued it
    if (balance < 0) {
        return 'issuer';
    }

    // nothing issued yet, and only the other account takes this currency from the account
    if (balance === 0 && Number(line.limit ?? 0) === 0 && Number(line.limit_peer ?? 0) > 0) {
        return 'issuer';
    }

    return 'holder';
};

/**
 * The warning for a line, or undefined when there is none. A warning always comes with the "Fix", so it shows
 * only where the Fix can work and does the right thing: on the holding side.
 */
const trustLineWarning = (line: TrustLineSideInput): TrustLineWarning | undefined => {
    if (trustLineSide(line) === 'issuer') {
        return undefined;
    }

    if (!line.no_ripple) {
        return 'rippling';
    }

    if (Number(line.limit) === 0) {
        return 'limit';
    }

    return undefined;
};

/**
 * Can the account NOT spend the balance of this line in a payment to `destination`, because the issuer froze
 * the line? A holder of a frozen line can still pay the issuer itself; the ledger refuses each other payment
 * out of the line (tecPATH_DRY, and the fee is gone).
 *
 * @param line        the line as the account sees it
 * @param issuer      the other account of the line: the issuer of what the account holds
 * @param destination the account that the payment goes to
 */
const isFrozenForPayment = (
    line: { freeze_peer?: boolean; deep_freeze?: boolean; deep_freeze_peer?: boolean },
    issuer?: string,
    destination?: string,
): boolean => {
    if (!line.freeze_peer && !line.deep_freeze && !line.deep_freeze_peer) {
        return false;
    }
    return !issuer || destination !== issuer;
};

/**
 * "Remove" puts the own side of a line back in the default state, with one TrustSet (limit 0). Is it right to
 * offer it for this line, as the ledger has it now?
 *  - Only without a balance (as before: below 0.0001 for a holder, where the rest goes back to the issuer
 *    first). A balance below zero is what the account issued on the line: not an amount that can go back.
 *  - Never on a line that the account itself froze, on whatever side of the line it is: the default state
 *    has no freeze, so Remove would lift a freeze that the account set on purpose (and the other account
 *    could then make a new line that is not frozen). The account lifts its freeze first, with a TrustSet of
 *    its own; after that Remove is there again.
 */
const canRemoveTrustLine = (line: TrustLineSideInput & { freeze?: boolean }): boolean => {
    const balance = Number(line.balance ?? 0);

    if (!(balance >= 0 && balance < 0.0001)) {
        return false;
    }

    if (line.freeze) {
        return false;
    }

    return true;
};

/* Flags of TrustSet */
const tfSetNoRipple = 0x00020000;
const tfClearNoRipple = 0x00040000;
const tfClearFreeze = 0x00200000;
const tfClearDeepFreeze = 0x00800000;

/**
 * The flags of the TrustSet of "Remove" (limit 0).
 *  - No Ripple as the default of the account: with DefaultRipple the default is "rippling on" (clear the
 *    flag), without it the default is No Ripple (set the flag).
 *  - tfClearFreeze only from the holding side (as before; `canRemoveTrustLine` says there is no own freeze,
 *    so it changes nothing). From the issuing side the flag is never sent.
 */
const trustLineRemoveFlags = (options: { defaultRipple: boolean; issuingSide: boolean }): number => {
    // eslint-disable-next-line no-bitwise
    return (options.defaultRipple ? tfClearNoRipple : tfSetNoRipple) | (options.issuingSide ? 0 : tfClearFreeze);
};

/**
 * The TrustSet of "Remove": limit 0 for the other account of the line, with `trustLineRemoveFlags`.
 *
 * `line` is the line as the ledger has it now. The answer "may Remove do this?" and the side for the flags
 * come from that one line: undefined when Remove is not right for it (`canRemoveTrustLine`).
 */
const trustLineRemoveTransaction = (options: {
    account: string;
    currency: string;
    peer: string;
    defaultRipple: boolean;
    line: TrustLineSideInput & { freeze?: boolean; quality_in?: number; quality_out?: number };
}) => {
    if (!canRemoveTrustLine(options.line)) {
        return undefined;
    }

    // Quality values on the own side are not the default state either (issue 718): with them the line stays, with
    // its reserve. A value of 0 in the TrustSet takes them away. Only when the line has them, so that the
    // TrustSet of every other line is the same as before.
    const { quality_in: qualityIn, quality_out: qualityOut } = options.line;
    const resetQuality = {
        ...(Number(qualityIn) > 0 ? { QualityIn: 0 } : {}),
        ...(Number(qualityOut) > 0 ? { QualityOut: 0 } : {}),
    };

    return {
        TransactionType: TransactionTypes.TrustSet as const,
        Account: options.account,
        LimitAmount: {
            currency: options.currency,
            issuer: options.peer,
            value: 0,
        },
        Flags: trustLineRemoveFlags({
            defaultRipple: options.defaultRipple,
            issuingSide: trustLineSide(options.line) === 'issuer',
        }),
        ...resetQuality,
    };
};

/**
 * "Unfreeze" lifts a freeze that the account itself set on a line. Is it right to offer it for this line?
 *  - Only the account that set a freeze can lift it: the own freeze of the line (`freeze`), on whatever side
 *    of the line the account is. Not for a line that only the other account froze, not for a line that is
 *    not frozen.
 *  - A deep freeze is always on top of a freeze (the ledger takes it only on a frozen line, and takes the
 *    freeze away only together with it). It is read here too, so that the answer does not depend on that
 *    rule of the ledger.
 */
const canUnfreezeTrustLine = (line: { freeze?: boolean; deep_freeze?: boolean }): boolean => {
    return !!line.freeze || !!line.deep_freeze;
};

/**
 * What the dialog of "Unfreeze" tells about a line: the side of the account (what a freeze does is not the
 * same on the two sides) and whether a deep freeze goes with the freeze. The dialog and the TrustSet must come
 * from the same facts: Proceed makes the TrustSet only when the line still has the facts that the dialog told.
 */
export type UnfreezeDialogFacts = { side: TrustLineSide; deepFreeze: boolean };

const unfreezeDialogFacts = (line: TrustLineSideInput & { deep_freeze?: boolean }): UnfreezeDialogFacts => {
    return { side: trustLineSide(line), deepFreeze: !!line.deep_freeze };
};

/**
 * The flags of the TrustSet of "Unfreeze": tfClearFreeze, and tfClearDeepFreeze only for a line with an own
 * deep freeze. The ledger refuses tfClearFreeze alone on such a line (tecNO_PERMISSION), and a network with
 * no deep freeze does not know the second flag: it is never sent there, because no line has a deep freeze.
 *
 * No other flag: No Ripple and the authorisation of the line stay as they are.
 */
const trustLineUnfreezeFlags = (line: { deep_freeze?: boolean }): number => {
    // eslint-disable-next-line no-bitwise
    return tfClearFreeze | (line.deep_freeze ? tfClearDeepFreeze : 0);
};

/**
 * The TrustSet of "Unfreeze", from the line as the ledger has it now (`line`).
 *
 * A TrustSet always carries a limit: it is the limit that the account has on the line now, as the ledger
 * gives it (the text, not a number: no rounding). The quality values are not in the transaction: the ledger
 * then leaves them as they are. So the one change is the freeze.
 *
 * undefined when the line has no own freeze (`canUnfreezeTrustLine`), or when it has no limit to keep (a row
 * that is not a trust line).
 */
const trustLineUnfreezeTransaction = (options: {
    account: string;
    currency: string;
    peer: string;
    line: { limit?: string | number; freeze?: boolean; deep_freeze?: boolean };
}) => {
    const { line } = options;

    if (!canUnfreezeTrustLine(line)) {
        return undefined;
    }

    const limit = typeof line.limit === 'number' ? String(line.limit) : line.limit;
    if (typeof limit !== 'string' || limit === '' || Number.isNaN(Number(limit))) {
        return undefined;
    }

    return {
        TransactionType: TransactionTypes.TrustSet as const,
        Account: options.account,
        LimitAmount: {
            currency: options.currency,
            issuer: options.peer,
            value: limit,
        },
        Flags: trustLineUnfreezeFlags(line),
    };
};

/**
 * What the account can spend of a line: the balance without the amount that an escrow locks (issue 718).
 *
 * The ledger gives the balance WITH the locked amount in it (`locked_balance`, Xahau token escrow). The token list
 * takes it out already (AccountService); a check that reads the line from the ledger must do the same, or it lets
 * the user send (or pay back) an amount that the ledger refuses. As text: no rounding of the ledger value.
 *
 * The parser gives `locked_balance` only to the holding side; an issuing side has a balance below zero and no
 * locked amount of its own, so its balance stays as it is.
 */
const spendableLineBalance = (line: { balance: string; locked_balance?: string }): string => {
    if (!line.locked_balance || Number(line.locked_balance) === 0) {
        return line.balance;
    }
    return new BigNumber(line.balance).minus(new BigNumber(line.locked_balance)).toString(10);
};

/* Export ==================================================================== */
export {
    spendableLineBalance,
    trustLineSide,
    trustLineWarning,
    isFrozenForPayment,
    canRemoveTrustLine,
    trustLineRemoveFlags,
    trustLineRemoveTransaction,
    canUnfreezeTrustLine,
    unfreezeDialogFacts,
    trustLineUnfreezeFlags,
    trustLineUnfreezeTransaction,
};
