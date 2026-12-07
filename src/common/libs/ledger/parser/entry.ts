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

    // The settings of each side are flags of the entry, one for the low and one for the high account:
    // "this account froze the line" / "the other account froze it", and the same for the authorisation of a
    // line (an issuer with RequireAuth). The quality values are fields of the side that set them.
    const flags = LedgerEntryFlags[LedgerEntryTypes.RippleState]!;
    const has = (flag: number): boolean => (ledgerEntry.Flags & flag) === flag;
    const [freeze, freeze_peer] = isHigh
        ? [has(flags.lsfHighFreeze), has(flags.lsfLowFreeze)]
        : [has(flags.lsfLowFreeze), has(flags.lsfHighFreeze)];
    const [deep_freeze, deep_freeze_peer] = isHigh
        ? [has(flags.lsfHighDeepFreeze), has(flags.lsfLowDeepFreeze)]
        : [has(flags.lsfLowDeepFreeze), has(flags.lsfHighDeepFreeze)];
    const [authorized, peer_authorized] = isHigh
        ? [has(flags.lsfHighAuth), has(flags.lsfLowAuth)]
        : [has(flags.lsfLowAuth), has(flags.lsfHighAuth)];
    const quality_in = (isHigh ? ledgerEntry.HighQualityIn : ledgerEntry.LowQualityIn) ?? 0;
    const quality_out = (isHigh ? ledgerEntry.HighQualityOut : ledgerEntry.LowQualityOut) ?? 0;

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
        quality_in,
        quality_out,
        authorized,
        peer_authorized,
        freeze,
        freeze_peer,
        deep_freeze,
        deep_freeze_peer,
    };
};
export { RippleStateToTrustLine };
