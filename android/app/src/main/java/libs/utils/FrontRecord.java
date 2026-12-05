package libs.utils;

/**
 * The leaves of the front that the native side saw, for this process: how many, and the elapsed real
 * time (whole seconds) of the last one.
 *
 * JS learns of a leave from an event, and an event waits while the JavaScript thread is busy. With this
 * record JS can tell the two cases of "JavaScript did not run for some time" apart: the count did not
 * move = the app stayed in front; the count moved = the app was away.
 *
 * The moment of a leave is the moment at which the native side handles it. When the device goes to
 * sleep before that, the moment is the one of the wake: with each leave the record keeps the time the
 * device was asleep so far, so that JS can see that the device slept in between.
 *
 * The values are static: a new React context (a reload of the JavaScript) reads the values that are
 * there. A new process starts at zero.
 */
public final class FrontRecord {
    private static long leaves = 0;
    private static long lastLeaveAt = -1;
    private static long lastLeaveAsleep = -1;

    private FrontRecord() {
    }

    /**
     * The time the device was asleep since its start, in ms: its elapsed real time goes on while it
     * sleeps, its uptime does not.
     */
    public static long asleep(long elapsedRealtimeMs, long uptimeMs) {
        return Math.max(0, elapsedRealtimeMs - uptimeMs);
    }

    /**
     * The app left the front.
     *
     * @param elapsedSeconds the elapsed real time of this moment, whole seconds
     * @param asleepMs       the time the device was asleep so far (see asleep), ms
     */
    public static synchronized void leave(long elapsedSeconds, long asleepMs) {
        leaves += 1;
        lastLeaveAt = elapsedSeconds;
        lastLeaveAsleep = asleepMs;
    }

    /**
     * @return { the number of leaves, the elapsed real time of the last one, the time asleep at the last
     * one (ms) }; -1 for the two times when there was no leave yet
     */
    public static synchronized long[] read() {
        return new long[]{leaves, lastLeaveAt, lastLeaveAsleep};
    }
}
