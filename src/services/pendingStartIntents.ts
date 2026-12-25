import { isUserInApp, whenUserInApp } from '@common/helpers/lockGate';

export interface PendingStart {
    key: string;
    url?: string;
    messageId?: string;
    /** A tap on the group of the notifications of the app (Android 15 and later): no link, no message. */
    group?: boolean;
}

interface Reader {
    peek: () => Promise<PendingStart | null>;
    finish: (key: string, messageRead: boolean) => Promise<void>;
    handle: (start: PendingStart) => Promise<boolean>;
    /**
     * The main screens are the root of the app (not the set-up, not "no root yet"). While this is
     * false nothing is read and nothing is handled: the entries stay on the native side.
     */
    mainRoot?: () => boolean;
    /** Resolves at the next change of the root (the reader then asks `mainRoot` again). */
    nextRoot?: () => Promise<void>;
    onError?: (step: 'handle' | 'finish' | 'slow', error: unknown) => void;
}

/**
 * One entry keeps the reader for this long at most (the same time as a waiting line of the lock
 * gate, `LINE_LIMIT_MS`): after it the entry is finished as read and the next one is handled. The
 * work of the slow entry is not stopped (it can wait for an unlock in its own line).
 */
export const HANDLE_LIMIT_MS = 15000;

// Root changes, returning to the foreground and tapping a notification can wake the same reader.
// Serialize those requests, including a wake delivered while the final empty peek is in flight.
export function pendingStartReader({ peek, finish, handle, mainRoot, nextRoot, onError }: Reader) {
    let running: Promise<void> | undefined;
    let requested = false;
    // Entries that were handled, and whose "finish" failed: the native side still has them at the
    // head. They are finished again at the next round, never handled a second time.
    const handledNotFinished = new Map<string, boolean>();

    // A link or an opened notification is handled only over the main screens, with the user in the
    // unlocked app. The lock gate is open during the set-up (there is no passcode yet), so the gate
    // alone is not enough: an entry that comes during the set-up is kept until the main screens are
    // the root, then it is handled one time, in its order.
    const canHandle = () => isUserInApp() && (!mainRoot || mainRoot());
    const untilCanHandle = async () => {
        while (!canHandle()) {
            if (!isUserInApp()) {
                // eslint-disable-next-line no-await-in-loop
                await whenUserInApp();
            } else if (nextRoot) {
                // eslint-disable-next-line no-await-in-loop
                await nextRoot();
            } else {
                return;
            }
        }
    };

    // An entry whose handling fails or takes too long counts as "read": it must not keep its place
    // at the head, where every later entry (also after a restart) would wait behind it.
    const handleWithLimit = (start: PendingStart): Promise<boolean> =>
        new Promise<boolean>((resolve) => {
            let settled = false;
            const limit = setTimeout(() => {
                if (settled) return;
                settled = true;
                onError?.('slow', new Error(`no result in ${HANDLE_LIMIT_MS} ms`));
                resolve(true);
            }, HANDLE_LIMIT_MS);
            const end = (messageRead: boolean, error?: unknown) => {
                // (after the limit: the result comes too late, the entry was finished already)
                if (error !== undefined) onError?.('handle', error);
                if (settled) return;
                settled = true;
                clearTimeout(limit);
                resolve(messageRead);
            };
            Promise.resolve()
                .then(() => handle(start))
                .then(
                    (messageRead) => end(messageRead),
                    (error) => end(true, error ?? new Error('handle failed')),
                );
        });

    const finishOrKeep = async (key: string, messageRead: boolean) => {
        try {
            await finish(key, messageRead);
            handledNotFinished.delete(key);
        } catch (error) {
            // (the same head comes at the next peek: `attempted` ends this round)
            handledNotFinished.set(key, messageRead);
            onError?.('finish', error);
        }
    };

    const run = async () => {
        do {
            requested = false;
            await untilCanHandle();
            const attempted = new Set<string>();
            let start = await peek();
            while (start && !attempted.has(start.key)) {
                attempted.add(start.key);
                const before = handledNotFinished.get(start.key);
                if (before !== undefined) {
                    await finishOrKeep(start.key, before);
                } else {
                    await untilCanHandle();
                    const messageRead = await handleWithLimit(start);
                    await finishOrKeep(start.key, messageRead);
                }
                start = await peek();
            }
        } while (requested);
    };
    return () => {
        requested = true;
        if (!running) running = run().finally(() => { running = undefined; });
        return running;
    };
}
