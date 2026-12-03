package libs.security.authentication.Passkey;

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
        private boolean settled;
        // set when the module itself ends the request (cancel(), the time limit): the error value JS gets
        private String endCode;
        private String endMessage;
        // asks the system to close the sheet of this request; null: the system cannot (Android 9 to 13)
        private Runnable closer;

        private Pending(Answer answer) {
            this.answer = answer;
        }

        public synchronized void setCloser(Runnable closer) {
            this.closer = closer;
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
    public synchronized Pending begin(Answer answer) {
        if (current != null) {
            return null;
        }
        current = new Pending(answer);
        return current;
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
