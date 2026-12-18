import { useSyncExternalStore } from 'react';
import type Realm from 'realm';

import type { UserInteractionModel } from '@store/models';
import { UserInteractionRepository } from '@store/repositories';
import { InteractionTypes } from '@store/types';

const listeners = new Set<() => void>();
const snapshots = new WeakMap<Realm, { enabled: boolean; entry?: UserInteractionModel }>();

export function accountIconsEnabled(): boolean {
    const realm = UserInteractionRepository?.realm;
    if (!realm || realm.isClosed) return true;

    // Share one lookup across rows. Reopening storage replaces the Realm, while
    // an in-place app reset invalidates its managed interaction object.
    const cached = snapshots.get(realm);
    if (cached && (!cached.entry || cached.entry.isValid())) return cached.enabled;
    const entry = UserInteractionRepository.findOne({ type: InteractionTypes.APPEARANCE });
    const enabled = entry?.details?.iconsInAccountSwitcher !== false;
    snapshots.set(realm, { enabled, entry });
    return enabled;
}

export function setAccountIconsEnabled(enabled: boolean): void {
    const realm = UserInteractionRepository?.realm;
    if (!realm || realm.isClosed || enabled === accountIconsEnabled()) return;

    UserInteractionRepository.updateInteraction(InteractionTypes.APPEARANCE, { iconsInAccountSwitcher: enabled });
    snapshots.delete(realm);
    listeners.forEach(listener => listener());
}

export function subscribeAccountIcons(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function useAccountIcons(): boolean {
    return useSyncExternalStore(subscribeAccountIcons, accountIconsEnabled);
}
