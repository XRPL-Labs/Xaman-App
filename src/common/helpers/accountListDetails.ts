import type { AccountModel } from '@store/models';

// Resolve access once per list, retaining the first matching owner in the user's order.
export function accountListDetails(accounts: AccountModel[], signable: AccountModel[]) {
    const signableAddresses = new Set(signable.map(account => account.address));
    const owners = new Map<string, string>();
    for (const { regularKey, label } of accounts) {
        if (regularKey && !owners.has(regularKey)) owners.set(regularKey, label);
    }

    const details: Record<string, { isRegularKeyFor: string | false; isSignable: boolean }> = {};
    for (const { address } of accounts) {
        details[address] = {
            isRegularKeyFor: owners.get(address) || false,
            isSignable: signableAddresses.has(address),
        };
    }
    return details;
}
