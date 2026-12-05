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

/* Export ==================================================================== */
export { trustLineSide, trustLineWarning };
