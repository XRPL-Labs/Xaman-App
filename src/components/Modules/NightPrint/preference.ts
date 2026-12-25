import { useSyncExternalStore } from 'react';
import type Realm from 'realm';

import type { UserInteractionModel } from '@store/models';
import type { InteractionDetails } from '@store/models/objects/userInteraction';
import { UserInteractionRepository } from '@store/repositories';
import { InteractionTypes } from '@store/types';

type Key = keyof InteractionDetails[InteractionTypes.APPEARANCE];
type Snapshot = { enabled: boolean; entry?: UserInteractionModel; chosen?: boolean };

/** One on/off choice for the look of the account switcher. On until the user turns it off. */
function appearanceChoice(key: Key) {
    const listeners = new Set<() => void>();
    const snapshots = new WeakMap<Realm, Snapshot>();

    // This runs in the render of each account card: a lookup that fails gives no answer, not an error.
    const stored = (): Snapshot | undefined => {
        try {
            const entry = UserInteractionRepository.findOne({ type: InteractionTypes.APPEARANCE });
            return { enabled: entry?.details?.[key] !== false, entry };
        } catch {
            return undefined;
        }
    };

    const enabled = (): boolean => {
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
    };

    const set = (value: boolean): void => {
        const realm = UserInteractionRepository?.realm;
        if (!realm || realm.isClosed || value === enabled()) return;

        try {
            UserInteractionRepository.updateInteraction(InteractionTypes.APPEARANCE, { [key]: value });
        } catch { /* The choice still counts for this session. */ }
        // Storage has the value at once in the normal case. If not, the choice counts until it has.
        const now = stored();
        snapshots.set(realm, now?.enabled === value ? now : { enabled: value, chosen: true });
        listeners.forEach(listener => listener());
    };

    const subscribe = (listener: () => void): (() => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
    };

    return { enabled, set, subscribe };
}

// The graphics and the colour of an account, on each account card in the app.
const icons = appearanceChoice('iconsInAccountSwitcher');
// The amount of the native asset on the rows of the account switcher.
const balance = appearanceChoice('balanceInAccountSwitcher');

export const accountIconsEnabled = icons.enabled;
export const setAccountIconsEnabled = icons.set;
export const subscribeAccountIcons = icons.subscribe;

export function useAccountIcons(): boolean {
    return useSyncExternalStore(icons.subscribe, icons.enabled);
}

export const switcherBalanceEnabled = balance.enabled;
export const setSwitcherBalanceEnabled = balance.set;
export const subscribeSwitcherBalance = balance.subscribe;

export function useSwitcherBalance(): boolean {
    return useSyncExternalStore(balance.subscribe, balance.enabled);
}
