/**
 * The gate for work that must wait until the user is in the app with the app unlocked.
 *
 * AuthenticationService owns the facts (the lock status, the app in front since a lock check that
 * passed or an authentication, the onboarding) and tells the gate at every change. Code that starts
 * by itself (a deep link, a push action, an alert of a service, a command of an xApp page) and the
 * helpers that show something (an overlay, a modal, a dialog of the system, an announcement) wait
 * here. This module has no import of a service: every service can use it.
 */

// "Not known" counts as locked: the gate is closed from the start of the process (and again after a
// soft boot) until the lock service opens it.
let open = false;
let waiters: Array<() => void> = [];

/** For AuthenticationService only: the user is / is not in the app with the app unlocked. */
const setUserInApp = (value: boolean) => {
    open = value;
    if (!open || waiters.length === 0) return;
    const ready = waiters;
    waiters = [];
    ready.forEach((resolve) => resolve());
};

/** The user is in the app with the app unlocked. */
const isUserInApp = (): boolean => open;

const nextOpening = () =>
    new Promise<void>((resolve) => {
        waiters.push(resolve);
    });

/**
 * Resolves when the user is in the app with the app unlocked: at the next unlock or lock check that
 * passes with the app in front. It does not resolve while the app is locked or away. Code that must
 * run in the same turn when the user is in the app asks `isUserInApp()` first.
 */
const whenUserInApp = async (): Promise<void> => {
    // (again when the gate closed in the same turn that it opened)
    while (!open) {
        // eslint-disable-next-line no-await-in-loop
        await nextOpening();
    }
};

// a piece of work that does not end keeps the line for this long at most
const LINE_LIMIT_MS = 15000;

/**
 * A line for work of one kind (the links, the opened notifications). Work that comes while the user
 * is not in the unlocked app waits; when the user is there again, the pieces run one after the
 * other, in the order they came: each one starts when the one before it has ended.
 */
const waitingLine = () => {
    let tail: Promise<void> = Promise.resolve();
    return async <T>(work: () => T | Promise<T>): Promise<T> => {
        const before = tail;
        let leave: () => void = () => undefined;
        tail = new Promise<void>((resolve) => {
            leave = resolve;
        });
        let limit: ReturnType<typeof setTimeout> | undefined;
        try {
            await before;
            await whenUserInApp();
            limit = setTimeout(leave, LINE_LIMIT_MS);
            return await work();
        } finally {
            if (limit) clearTimeout(limit);
            leave();
        }
    };
};

// what waits to be shown, one per kind: the first one stays, the same kind again is not added
const waitingShows = new Map<string, { cancelled: boolean }>();

/**
 * Runs `show` when the user is in the unlocked app. One waits per `kind`: a second one of the same
 * kind that comes in that time gets `false` (the same answer as "it is on the screen already").
 */
const showWhenUserInApp = <T>(kind: string, show: () => Promise<T>): Promise<T | false> => {
    if (waitingShows.has(kind)) return Promise.resolve(false);
    const waiting = { cancelled: false };
    waitingShows.set(kind, waiting);
    return whenUserInApp().then((): T | false | Promise<T> => {
        if (waitingShows.get(kind) === waiting) waitingShows.delete(kind);
        return waiting.cancelled ? false : show();
    });
};

/**
 * The owner closes what it asked for while that still waits to be shown: it is not shown any more.
 * @returns true when a show of this kind waited
 */
const cancelWaitingShow = (kind: string): boolean => {
    const waiting = waitingShows.get(kind);
    if (!waiting) return false;
    waiting.cancelled = true;
    waitingShows.delete(kind);
    return true;
};

/**
 * The screens that asked for these shows are gone (a soft boot): nothing of what waits is shown.
 */
const dropWaitingShows = () => {
    waitingShows.forEach((waiting) => {
        waiting.cancelled = true;
    });
    waitingShows.clear();
};

export {
    setUserInApp,
    isUserInApp,
    whenUserInApp,
    waitingLine,
    showWhenUserInApp,
    cancelWaitingShow,
    dropWaitingShows,
};
