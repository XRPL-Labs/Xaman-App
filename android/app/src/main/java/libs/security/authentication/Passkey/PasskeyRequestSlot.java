package libs.security.authentication.Passkey;

import java.util.ArrayList;
import java.util.List;

/**
 * The open request of the passkey module: at most one, answered once.
 *
 * Plain Java, no Android classes, so that a JVM test can drive it: the answers of Credential Manager, a cancel,
 * a time limit, a provider that never answers, a late answer.
 */
public final class PasskeyRequestSlot {
    /** What {@link #end} did (the value cancel() gives to JS). */
    public static final String ENDED = "ENDED";
    public static final String FORCED = "FORCED";
    public static final String CANNOT_CLOSE = "CANNOT_CLOSE";
    public static final String NOTHING_OPEN = "NOTHING_OPEN";

    /** The time limit of a request: 1 ms to 24 hours. */
    public static final long MAX_TIME_LIMIT_MS = 24L * 60 * 60 * 1000;

    /** How a request gives its answer to JS. */
    public interface Answer {
        void resolve(String response);

        /** byModule: the module itself ended the request (cancel(), the time limit); code is that end. */
        void reject(String code, String message, Object raw, boolean byModule);
    }

    /** Runs a task after the time the system gets to answer a close. */
    public interface Later {
        void run(Runnable task);
    }

    /** One create or get. */
    public static final class Pending {
        private final Answer answer;
        // the module instance that started the request: after a reload of JS only that instance ends it
        private final Object owner;
        private boolean settled;
        // set when the module itself ends the request (cancel(), the time limit): the error value JS gets
        private String endCode;
        private String endMessage;
        // asks the system to close the sheet of this request; null: the system cannot (Android 9 to 13)
        private Runnable closer;

        private Pending(Answer answer, Object owner) {
            this.answer = answer;
            this.owner = owner;
        }

        // what to do when the request has its answer (stop its timers): each runs once
        private final List<Runnable> whenSettled = new ArrayList<>();

        public synchronized void setCloser(Runnable closer) {
            this.closer = closer;
        }

        /** Runs the task when the request has its answer; at once when it has one already. */
        public void whenSettled(Runnable task) {
            synchronized (this) {
                if (!settled) {
                    whenSettled.add(task);
                    return;
                }
            }
            task.run();
        }

        public synchronized boolean isSettled() {
            return settled;
        }

        public synchronized String getEndCode() {
            return endCode;
        }
    }

    private Pending current;

    /** The open request, or null. */
    public synchronized Pending current() {
        return current;
    }

    /** A new request. Null: another request is open (IN_PROGRESS). */
    public Pending begin(Answer answer) {
        return begin(answer, null);
    }

    /** A new request of one module instance (the owner). Null: another request is open (IN_PROGRESS). */
    public synchronized Pending begin(Answer answer, Object owner) {
        if (current != null) {
            return null;
        }
        current = new Pending(answer, owner);
        return current;
    }

    /**
     * The open request, when this module instance started it; else null. After a reload of JS the old instance
     * ends its own request only: a request that the new JS side has started by then is not touched.
     */
    public synchronized Pending currentOf(Object owner) {
        return current != null && owner != null && current.owner == owner ? current : null;
    }

    private boolean settle(Pending pending) {
        synchronized (this) {
            synchronized (pending) {
                if (pending.settled) {
                    return false;
                }
                pending.settled = true;
            }
            if (current == pending) {
                current = null;
            }
        }
        final List<Runnable> tasks;
        synchronized (pending) {
            tasks = new ArrayList<>(pending.whenSettled);
            pending.whenSettled.clear();
        }
        for (Runnable task : tasks) {
            try {
                task.run();
            } catch (Throwable e) {
                // a timer that cannot be stopped does no harm: it finds a request with its answer
            }
        }
        return true;
    }

    /**
     * The result of a request, given to JS once. A result for a request that already has its answer (a late
     * callback, after a forced end) is dropped, and it does not touch a newer request.
     */
    public boolean resolve(Pending pending, String response) {
        if (!settle(pending)) {
            return false;
        }
        pending.answer.resolve(response);
        return true;
    }

    /**
     * The error of a request, given to JS once. An error after the module asked for the end is that end
     * (CANCELLED, TIMED_OUT), with the raw values of the error.
     */
    public boolean reject(Pending pending, String code, String message, Object raw) {
        if (!settle(pending)) {
            return false;
        }
        final String endCode;
        final String endMessage;
        synchronized (pending) {
            endCode = pending.endCode;
            endMessage = pending.endMessage;
        }
        if (endCode != null) {
            pending.answer.reject(endCode, endMessage != null ? endMessage : message, raw, true);
        } else {
            pending.answer.reject(code, message, raw, false);
        }
        return true;
    }

    /**
     * The module ends a request: cancel() or the time limit. It acts on this request only: a request that has its
     * answer, or that is not the open one, is left alone (a time limit that fires late cannot end a newer request).
     *
     * ENDED: the system was asked to close its sheet; the request gets `code` from the system's own answer, or
     * from `later` when no answer comes. Also when the end was already asked.
     * CANNOT_CLOSE: the system cannot close the sheet of this request and `force` is false. The request stays
     * open and gives its real result when the user ends the sheet.
     * FORCED: the system cannot close the sheet and `force` is true. The request is answered with `code` now and
     * the next request can start. The sheet stays on the screen; what the user does in it after this is dropped.
     * NOTHING_OPEN: no open request.
     */
    public String end(Pending pending, String code, String message, boolean force, Later later) {
        final Runnable closer;
        synchronized (this) {
            if (pending == null || current != pending) {
                return NOTHING_OPEN;
            }
            synchronized (pending) {
                if (pending.settled) {
                    return NOTHING_OPEN;
                }
                if (pending.endCode != null) {
                    return ENDED;
                }
                if (pending.closer == null && !force) {
                    return CANNOT_CLOSE;
                }
                pending.endCode = code;
                pending.endMessage = message;
                closer = pending.closer;
            }
        }
        if (closer == null) {
            return reject(pending, code, message, null) ? FORCED : NOTHING_OPEN;
        }
        try {
            closer.run();
        } catch (Throwable e) {
            // the forced end below answers the request in any case
        }
        later.run(() -> reject(pending, code, message, null));
        return ENDED;
    }

    /**
     * The JS side that asked is gone (a reload of JS): nobody waits for the answer of this request.
     *
     * ENDED: the system can close the sheet of this request. It is asked to, and the request is answered now (to
     * the old JS side, where it reaches nobody), so that the new JS side can start a request at once.
     * CANNOT_CLOSE: the system cannot close the sheet (Android 9 to 13). The request stays the open one until
     * the sheet ends, so that no second sheet can start over it; a forced end can free it.
     * NOTHING_OPEN: no open request.
     */
    public String abandon(Pending pending, String code, String message) {
        final Runnable closer;
        synchronized (this) {
            if (pending == null || current != pending) {
                return NOTHING_OPEN;
            }
            synchronized (pending) {
                if (pending.settled) {
                    return NOTHING_OPEN;
                }
                closer = pending.closer;
                if (closer == null) {
                    return CANNOT_CLOSE;
                }
                if (pending.endCode == null) {
                    pending.endCode = code;
                    pending.endMessage = message;
                }
            }
        }
        try {
            closer.run();
        } catch (Throwable e) {
            // the request is answered below in any case
        }
        return reject(pending, code, message, null) ? ENDED : NOTHING_OPEN;
    }

    /**
     * The time limit JS gave, in milliseconds: 0 for no limit (no number, not above 0), else 1 ms to 24 hours.
     * A value below 1 is 1 (not "no limit"), and a very large one cannot overflow the time of the timer.
     */
    public static long timeLimit(double value) {
        if (Double.isNaN(value) || value <= 0) {
            return 0;
        }
        if (value >= MAX_TIME_LIMIT_MS) {
            return MAX_TIME_LIMIT_MS;
        }
        return Math.max(1, Math.round(value));
    }
}
