import type { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { issuerLineBlocksTransfers, trustLineSide, type TrustLineSideInput } from './trustLineSide';

export const HOLDER_LIST_LIMIT = 100;

// hasBlockedLine: a line of the group blocks transfers between holders on the issuer's side (issue 725)
export type HolderGroup = { count: number; hasBlockedLine?: boolean; lines: AccountLinesTrustline[] };
export type IssuerHolders = Map<string, HolderGroup>;

type PeerSettings = TrustLineSideInput & { freeze?: boolean; quality_in?: number; quality_out?: number };

export function ambiguousPeer(line: PeerSettings, defaultRipple?: boolean): boolean {
    if (Number(line.balance) !== 0 || !(Number(line.limit_peer) > 0)) return false;
    const customQuality = [line.quality_in, line.quality_out].some(value => !!value && value !== 1_000_000_000);
    return Number(line.limit) > 0 || !!line.freeze || customQuality ||
        (defaultRipple !== undefined && !!line.no_ripple === defaultRipple);
}

// The reserve filter used to store an account's own settings excludes ordinary peer-owned lines.
// Index the same ledger pages before that filter. Once the list closes, retain only the count.
export function addIssuerHolder(index: IssuerHolders, line: AccountLinesTrustline, defaultRipple?: boolean) {
    if (line.currency.startsWith('03') || trustLineSide(line) !== 'issuer' || ambiguousPeer(line, defaultRipple)) {
        return;
    }
    let group = index.get(line.currency);
    if (!group) {
        group = { count: 0, lines: [] };
        index.set(line.currency, group);
    }
    group.count++;
    if (issuerLineBlocksTransfers(line)) group.hasBlockedLine = true;
    if (group.count < HOLDER_LIST_LIMIT) group.lines.push(line);
    if (group.count === HOLDER_LIST_LIMIT) group.lines = [];
}
