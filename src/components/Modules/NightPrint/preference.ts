import { useSyncExternalStore } from 'react';
import type Realm from 'realm';

import type { UserInteractionModel } from '@store/models';
import { UserInteractionRepository } from '@store/repositories';
import { InteractionTypes } from '@store/types';

const listeners = new Set<() => void>();
type Snapshot = { enabled: boolean; entry?: UserInteractionModel; chosen?: boolean };
const snapshots = new WeakMap<Realm, Snapshot>();

// This runs in the render of each account card: a lookup that fails gives no answer, not an error.
function stored(): Snapshot | undefined {
    try {
        const entry = UserInteractionRepository.findOne({ type: InteractionTypes.APPEARANCE });
        return { enabled: entry?.details?.iconsInAccountSwitcher !== false, entry };
    } catch {
        return undefined;
    }
}

export function accountIconsEnabled(): boolean {
    const realm = UserInteractionRepository?.realm;
    if (!realm || realm.isClosed) return true;

    // Share one lookup across rows. Reopening storage replaces the Realm, while
    // an in-place app reset invalidates its managed interaction object.
    const cached = snapshots.get(realm);
    if (cached && !cached.chosen && (!cached.entry || cached.entry.isValid())) return cached.enabled;
    const now = stored();
    // Storage can do the write a moment later. Until it has the value, the choice of the user counts.
    if (cached?.chosen && now && now.enabled !== cached.enabled) return cached.enabled;
    const next = now ?? { enabled: cached?.chosen ? cached.enabled : true };
    snapshots.set(realm, next);
    return next.enabled;
}

export function setAccountIconsEnabled(enabled: boolean): void {
    const realm = UserInteractionRepository?.realm;
    if (!realm || realm.isClosed || enabled === accountIconsEnabled()) return;

    try {
        UserInteractionRepository.updateInteraction(InteractionTypes.APPEARANCE, { iconsInAccountSwitcher: enabled });
    } catch { /* The choice still counts for this session. */ }
    // Storage has the value at once in the normal case. If not, the choice counts until it has.
    const now = stored();
    snapshots.set(realm, now?.enabled === enabled ? now : { enabled, chosen: true });
    listeners.forEach(listener => listener());
}

export function subscribeAccountIcons(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function useAccountIcons(): boolean {
    return useSyncExternalStore(subscribeAccountIcons, accountIconsEnabled);
}
