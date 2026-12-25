/**
 * Which screen the "Add a token" button of Home opens (issues 831 and 832).
 *
 * There are two: the tokens xApp and the "Add a token" panel of the app. The xApp opens only on a network that
 * the backend lists for it: on each other network the xApp screen stops with "This xApp is not available on the
 * network you are connected with", and the user can not add a token there.
 *
 * Before, the button followed the swap switch of the network alone. On a network with that switch on and without
 * the xApp (XRPL Testnet, XRPL Devnet) the button ended on that stop. The same would come on each network that
 * gets the swap switch later.
 *
 * Now the xApp opens when both are true for the connected network: the backend has the swap switch on, and the
 * backend lists the network for the tokens xApp. `addTokenRoute` is the rule.
 *
 * The button does not wait for the backend when it can do without:
 *  - the list of the last answer is used at once, also when it is old; an old list is asked again in the background;
 *  - the token list of Home asks for the list when it comes on screen (`prefetchTokensXAppNetworks`);
 *  - on the XRP Ledger main network the xApp opens at once when no list is known yet, as before this rule.
 * Only on another network with the swap switch and no list yet, the button waits a short time for the answer.
 */
import { AppConfig } from '@common/constants';

import BackendService from '@services/BackendService';
import NetworkService from '@services/NetworkService';

/* Types ==================================================================== */
// 'ask': not known yet, the answer of the backend decides (tokensXAppAnswer)
type AddTokenRoute = 'xapp' | 'panel' | 'ask';

/* Constants ==================================================================== */
// how long one answer of the backend counts as new, and the shortest time between two background requests
const NETWORKS_VALID_MS = 5 * 60 * 1000;
// the button does not wait longer than this for the answer
const ANSWER_LIMIT_MS = 1500;
// the network on which the button opened the xApp before this rule, with no question to the backend
const XAPP_FIRST_NETWORK = 'MAINNET';

/* State ==================================================================== */
// the last good answer: the network keys on which the tokens xApp can open
let known: { networks: string[]; at: number } | undefined;
// the start of the last request, also of a request that failed
let askedAt: number | undefined;
let pending: Promise<string[] | undefined> | undefined;

/* Rule ==================================================================== */
/**
 * The route of the "Add a token" button.
 *
 * @param key      the key of the connected network, if there is one
 * @param swap     the backend has the swap switch on for this network
 * @param networks the network keys of the last answer for the tokens xApp (also an old answer), if there is one
 */
const addTokenRoute = (key: string | undefined, swap: boolean, networks: string[] | undefined): AddTokenRoute => {
    if (!swap || !key) {
        return 'panel';
    }
    if (networks) {
        return networks.includes(key) ? 'xapp' : 'panel';
    }
    // nothing known yet
    return key === XAPP_FIRST_NETWORK ? 'xapp' : 'ask';
};

/* Functions ==================================================================== */
const isNew = (at: number | undefined): boolean => {
    if (typeof at !== 'number') {
        return false;
    }
    const age = Date.now() - at;
    return age >= 0 && age < NETWORKS_VALID_MS;
};

// One request at a time. The result is the list, or nothing for no answer / a bad answer: it never rejects.
// A request without a good answer keeps the list of the answer before.
const askNetworks = (): Promise<string[] | undefined> => {
    if (pending) {
        return pending;
    }

    askedAt = Date.now();
    const request: Promise<string[] | undefined> = Promise.resolve()
        .then(() => BackendService.getXAppInfo(AppConfig.xappIdentifiers.tokens))
        .then((info) => {
            if (!Array.isArray(info?.networks)) {
                return undefined;
            }
            const networks = info.networks.filter((key) => typeof key === 'string');
            known = { networks, at: Date.now() };
            return networks;
        })
        .catch(() => undefined)
        .finally(() => {
            if (pending === request) {
                pending = undefined;
            }
        });

    pending = request;
    return request;
};

// a request in the background, at most one per NETWORKS_VALID_MS, none while the list is new
const refreshWhenDue = () => {
    if (isNew(known?.at) || isNew(askedAt)) {
        return;
    }
    askNetworks();
};

// The key of the connected network, only when the swap switch is on for it. The switch is read first: a network
// without it needs no more work and no request. `network` is not set before the first connection.
const swapNetworkKey = (): string | undefined => {
    if (!NetworkService.hasSwap()) {
        return undefined;
    }
    return NetworkService.network?.key || undefined;
};

/**
 * The route of the "Add a token" button on the connected network, at once (no wait for the backend).
 * 'ask': the caller waits for `tokensXAppAnswer`.
 */
const addTokenRouteNow = (): AddTokenRoute => {
    const key = swapNetworkKey();
    if (!key) {
        return 'panel';
    }

    refreshWhenDue();
    return addTokenRoute(key, true, known?.networks);
};

/**
 * For the route 'ask': does the tokens xApp open on the connected network? Waits for the answer of the backend,
 * at most ANSWER_LIMIT_MS. No answer in that time: no (the panel of the app).
 */
const tokensXAppAnswer = async (): Promise<boolean> => {
    const key = swapNetworkKey();
    if (!key) {
        return false;
    }
    if (known) {
        return known.networks.includes(key);
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const networks = await Promise.race([
            askNetworks(),
            new Promise<undefined>((resolve) => {
                timer = setTimeout(() => resolve(undefined), ANSWER_LIMIT_MS);
            }),
        ]);
        return !!networks && networks.includes(key);
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
};

/**
 * Ask for the list before the user taps the button. Only on a network with the swap switch, and at most one
 * request per NETWORKS_VALID_MS.
 */
const prefetchTokensXAppNetworks = (): void => {
    if (!swapNetworkKey()) {
        return;
    }
    refreshWhenDue();
};

// for tests: forget the answers and the requests
const forgetTokensXAppNetworks = () => {
    known = undefined;
    askedAt = undefined;
    pending = undefined;
};

/* Export ==================================================================== */
export {
    addTokenRoute,
    addTokenRouteNow,
    tokensXAppAnswer,
    prefetchTokensXAppNetworks,
    forgetTokensXAppNetworks,
    NETWORKS_VALID_MS,
    ANSWER_LIMIT_MS,
};
export type { AddTokenRoute };
