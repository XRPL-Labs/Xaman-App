import { LedgerEntryFlags } from '@common/constants/flags';

/* Types ==================================================================== */
import { RippleState } from '@common/libs/ledger/types/ledger';
import { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { LedgerEntryTypes } from '@common/libs/ledger/types/enums';

/* Helpers ==================================================================== */
const isZero = (value: string): boolean => Number(value) === 0;

const isAboveZero = (value: string): boolean => !value.startsWith('-') && !isZero(value);

// the same amount with the other sign, as text: no arithmetic, so no digit of the ledger value changes
const negated = (value: string): string => {
    if (value.startsWith('-')) {
        return value.slice(1);
    }
    return isZero(value) ? value : `-${value}`;
};

/* Parser ==================================================================== */
const RippleStateToTrustLine = (ledgerEntry: RippleState, account: string): AccountLinesTrustline => {
    const parties = [ledgerEntry.HighLimit, ledgerEntry.LowLimit];
    const [self, counterparty] = ledgerEntry.HighLimit.issuer === account ? parties : parties.reverse();

    const ripplingFlags = [
        (LedgerEntryFlags[LedgerEntryTypes.RippleState]!.lsfHighNoRipple & ledgerEntry.Flags) ===
            LedgerEntryFlags[LedgerEntryTypes.RippleState]!.lsfHighNoRipple,
        (LedgerEntryFlags[LedgerEntryTypes.RippleState]!.lsfLowNoRipple & ledgerEntry.Flags) ===
            LedgerEntryFlags[LedgerEntryTypes.RippleState]!.lsfLowNoRipple,
    ];

    const [no_ripple, no_ripple_peer] =
        ledgerEntry.HighLimit.issuer === account ? ripplingFlags : ripplingFlags.reverse();

    // The ledger keeps `Balance` (and `LockedBalance`) as the LOW account sees it: above zero when the low
    // account holds, below zero when the low account owes. For the high account it is the other way round.
    // The result is the balance as `account` sees it, like `account_lines` gives it: below zero when
    // `account` owes (it is on the issuing side of this line).
    const isHigh = ledgerEntry.HighLimit.issuer === account;
    const balance = isHigh ? negated(ledgerEntry.Balance.value) : ledgerEntry.Balance.value;

    // A locked amount (an escrow, for example) is part of what the holding side holds: `account` has one
    // only when it is the side that holds.
    const lockedValue = ledgerEntry?.LockedBalance?.value;
    const locked = lockedValue !== undefined && isHigh ? negated(lockedValue) : lockedValue;
    const locked_balance = locked !== undefined && isAboveZero(balance) ? locked : undefined;

    const lock_count = ledgerEntry.LockCount;

    return {
        account: counterparty.issuer,
        balance,
        lock_count,
        locked_balance,
        currency: self.currency,
        limit: self.value,
        limit_peer: counterparty.value,
        no_ripple,
        no_ripple_peer,
        quality_in: 0,
        quality_out: 0,
    };
};

export { RippleStateToTrustLine };
