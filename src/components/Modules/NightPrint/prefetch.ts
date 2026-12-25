import { WebLinks } from '@common/constants/endpoints';
import { getAccountPrint } from './printPalette';
import { accountIconsEnabled } from './preference';

// Keep speculative work to the first batch of the corresponding FlatList.
export const SETTINGS_ROWS = 8;
export const PICKER_ROWS = 9;

export const avatarUri = (address?: string) => address ? `${WebLinks.AvatarURL}/${address}_180_50.png` : '';

type Account = { address: string; hidden?: boolean; isValid?: () => boolean };

/** Share the native image loader and the bounded sampling queue with mounted rows.
 * Read just the first few entries of live Realm results, in the order the user will see. */
export function prefetchAccountPrints(accounts: ArrayLike<Account>, count: number) {
    let active = true;
    const prepare = (account: Account) => {
        const eligible = () => active && accountIconsEnabled() && account.isValid?.() !== false && !account.hidden;
        if (eligible() && account.address) {
            getAccountPrint(avatarUri(account.address), eligible);
        }
    };
    const end = Math.min(count, accounts.length);
    for (let i = 0; i < end; i++) prepare(accounts[i]);
    return () => { active = false; };
}
