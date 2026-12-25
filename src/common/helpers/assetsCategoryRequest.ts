/**
 * A request of another screen to show a category of the asset list on Home (issue 829): the "Owned" tab of
 * Events sends the user to the NFTs of the account.
 *
 * The asset list is on another tab, so the two screens share no props. The list takes the request when it
 * is on screen; a list that is made a moment later (the account data were still loading) takes it when it
 * mounts. A request that nobody took in time is dropped: the list must not jump to another category long
 * after the tap.
 */
import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';

type Listener = (category: ASSETS_CATEGORY) => void;

// how long a request waits for a list that is not on screen yet
const REQUEST_LIFETIME_MS = 5000;

const listeners = new Set<Listener>();
let pending: { category: ASSETS_CATEGORY; at: number } | undefined;

/** Ask the asset list on Home to show a category. */
const requestAssetsCategory = (category: ASSETS_CATEGORY, now = Date.now()) => {
    pending = { category, at: now };
    listeners.forEach((listener) => listener(category));
};

/** The request that waits, if it is not too old. The caller acts on it: it does not wait any more. */
const takeAssetsCategoryRequest = (now = Date.now()): ASSETS_CATEGORY | undefined => {
    const request = pending;
    pending = undefined;
    if (!request || now - request.at > REQUEST_LIFETIME_MS || now < request.at) {
        return undefined;
    }
    return request.category;
};

/** Listen for requests. Returns the function that ends the listening. */
const onAssetsCategoryRequest = (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export { REQUEST_LIFETIME_MS, requestAssetsCategory, takeAssetsCategoryRequest, onAssetsCategoryRequest };
