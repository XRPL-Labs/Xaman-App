package libs.nfc;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;

/**
 * The session of the NFC transport: its state, the order of the reader mode calls, the exchange with a
 * tag and every failure path. Plain Java, no Android class: NFCTransportModule gives it the Android
 * parts through {@link Host} and {@link IsoLink}, and the JVM tests give it fakes
 * (android/app/src/test/java/libs/nfc/NFCTransportCoreTest.java).
 *
 * Rules that this class keeps:
 * - A call into the tag (IsoLink) can throw anything at any time (Android 13 and later throw a
 *   SecurityException for a tag that is out of date, also from isConnected()). No such exception leaves
 *   this class: it becomes a failure, or "the tag is not available".
 * - Reader mode and the lifecycle listener change on the React native modules thread only, in one method
 *   ({@link #reconcile()}) that makes them fit the session state of that moment. The Tangem module
 *   starts and stops its session on that same thread (its reader mode goes on BEFORE its flag is set), so
 *   on that thread the look at the Tangem state and the reader mode call that follows it cannot have a
 *   Tangem start or stop between them. A call from any other thread changes the session state at once
 *   and leaves reader mode to the modules thread.
 * - Android has one reader mode for each activity. When the Tangem SDK has the reader, this class does
 *   not switch reader mode off and does not touch the tag.
 * - No call into the NFC service is made on the UI thread. close() of a tag runs on a thread of its own,
 *   and the status does not ask the tag while an exchange is going.
 * - The reader mode calls themselves ARE made on the modules thread, and they can wait: in the NFC service
 *   of Android (read in the source of Android 11 and 13: setReaderMode, applyRouting, isTagPresent) they
 *   take the lock of the tag, which a running exchange holds. So the end of a session, restartPolling or a
 *   pause DURING an exchange with a card that does not answer can wait until that exchange ends, at most
 *   its time limit (timeoutMs), and every module call of the app waits behind it. Not measured on a phone.
 */
public final class NFCTransportCore {
    public static final int DEFAULT_TIMEOUT_MS = 10000;
    public static final int MAX_TIMEOUT_MS = 600000;
    // the blocking call holds the JS thread: its time limit is short
    public static final int DEFAULT_SYNC_TIMEOUT_MS = 3000;
    public static final int MAX_SYNC_TIMEOUT_MS = 10000;
    // how often an open session looks at the Tangem state (modules thread)
    public static final long WATCH_MS = 250;
    // how long the modules thread waits for the close of a tag (the NFC service can make a close wait for
    // an exchange that is going); the close goes on after that
    public static final long CLOSE_WAIT_MS = 250;
    // a blocking call with less time left than this does not start its exchange
    private static final int MIN_EXCHANGE_MS = 20;
    private static final int MAX_PASSES = 8;

    /** The ISO-DEP connection to a tag (android.nfc.tech.IsoDep). Every method can throw. */
    public interface IsoLink {
        boolean isConnected() throws Exception;

        void connect() throws Exception;

        void close() throws Exception;

        void setTimeout(int ms) throws Exception;

        int maxTransceiveLength() throws Exception;

        boolean extendedLengthSupported() throws Exception;

        byte[] transceive(byte[] apdu) throws Exception;
    }

    /** The answer to one call of JS. Exactly one of the two is called, one time. */
    public interface Reply {
        void resolve(Map<String, Object> value);

        void reject(NFCTransportFailure failure);
    }

    /** An NDEF call with the tag object of the OS. */
    public interface TagWork {
        void run(Object tag) throws Exception;
    }

    /** The Android parts. */
    public interface Host {
        NFCTransportOtherSession otherSession();

        /** The calling thread is the React native modules thread. */
        boolean onModulesThread();

        /** Runs the work on the modules thread, after the work that waits there. */
        void runOnModules(Runnable work);

        void runOnModulesLater(Runnable work, long delayMs);

        /** The activity is in front. */
        boolean isResumed();

        String lifecycleName();

        /** Modules thread. */
        void enableReaderMode(int flags) throws Exception;

        /** Modules thread. */
        void disableReaderMode() throws Exception;

        void setLifecycleListener(boolean on);

        void emit(String type, Map<String, Object> event);

        /** Milliseconds of a clock that only goes forward. */
        long now();
    }

    /** A session that ended; the modules thread does the rest (reader mode, its tag, its event). */
    private static final class Ended {
        final int id;
        final String requested;
        @Nullable
        final NFCTransportFailure failure;
        // false: JS never got this session (its start still waited): the answer of the start tells the end
        final boolean announce;
        @Nullable
        final IsoLink link;

        Ended(int id, String requested, @Nullable NFCTransportFailure failure, boolean announce, @Nullable IsoLink link) {
            this.id = id;
            this.requested = requested;
            this.failure = failure;
            this.announce = announce;
            this.link = link;
        }
    }

    /** One answer, also when two threads want to give it. An answer that cannot be given stops nothing. */
    private static final class Once implements Reply {
        private final Reply to;
        private final AtomicBoolean done = new AtomicBoolean(false);

        Once(Reply to) {
            this.to = to;
        }

        static Reply of(Reply reply) {
            return reply instanceof Once ? reply : new Once(reply);
        }

        @Override
        public void resolve(Map<String, Object> value) {
            if (done.compareAndSet(false, true)) {
                try {
                    to.resolve(value);
                } catch (Throwable e) {
                    // the answer could not be given
                }
            }
        }

        @Override
        public void reject(NFCTransportFailure failure) {
            if (done.compareAndSet(false, true)) {
                try {
                    to.reject(failure);
                } catch (Throwable e) {
                    // the answer could not be given
                }
            }
        }
    }

    private interface Throwing {
        void run() throws Exception;
    }

    private final Host host;

    // state
    private final Object lock = new Object();
    // one exchange with the tag at a time
    private final ReentrantLock ioLock = new ReentrantLock();

    private int sessionCounter = 0;
    private int sessionId = 0;
    private boolean sessionActive = false;
    private int readerFlags = 0;
    private int timeoutMs = DEFAULT_TIMEOUT_MS;
    private int syncTimeoutMs = DEFAULT_SYNC_TIMEOUT_MS;
    @Nullable
    private Object tag;
    @Nullable
    private IsoLink iso;
    @Nullable
    private Map<String, Object> tagInfo;
    // the last answer of the tag to "are you there"
    private boolean tagAvailable = false;
    // the start that waits for reader mode
    private int pendingStartId = 0;
    @Nullable
    private Reply pendingStart;
    // work for the modules thread
    private final List<Ended> ended = new ArrayList<>();
    // connections of a tag that was found for a session that is no more
    private final List<IsoLink> loose = new ArrayList<>();
    // calls that wait until reader mode fits the state (the answer of endSession)
    private final List<Runnable> afters = new ArrayList<>();
    @Nullable
    private ExecutorService closer;

    // reader mode: the modules thread (and the teardown)
    private final Object readerMonitor = new Object();
    // the session that reader mode is on for (0: this class has no reader mode on)
    private int readerSession = 0;
    private boolean reconciling = false;
    private boolean reconcileAgain = false;

    private final long closeWaitMs;

    public NFCTransportCore(Host host) {
        this(host, CLOSE_WAIT_MS);
    }

    /** For the tests: the time that the modules thread waits for the close of a tag. */
    NFCTransportCore(Host host, long closeWaitMs) {
        this.host = host;
        this.closeWaitMs = closeWaitMs;
    }

    public ReentrantLock ioLock() {
        return ioLock;
    }

    /* Status ==================================================================== */

    /**
     * @param supported the device has NFC
     * @param enabled   NFC is switched on
     */
    public Map<String, Object> status(boolean supported, boolean enabled) {
        NFCTransportOtherSession other = host.otherSession();
        // the Tangem SDK took the reader: the session ends here too, so that JS that asks for the status
        // while it waits for a tag gets the sessionEnded event
        if (other.isTangem()) {
            end(NFCTransportSessionEnd.OTHER_SESSION, null);
        } else if (onModules()) {
            // an end from another thread can wait for this thread: its event goes before this answer
            reconcile();
        }

        final IsoLink link;
        final Object current;
        boolean available;
        synchronized (lock) {
            link = iso;
            current = tag;
            available = current != null && tagAvailable;
        }
        // The NFC service is asked only when no exchange is going: the question could wait for the
        // exchange, on the thread that every module call of the app needs. During an exchange the status
        // has the last answer.
        if (link != null && ioLock.tryLock()) {
            final Boolean connected;
            try {
                connected = connected(link);
            } finally {
                ioLock.unlock();
            }
            if (connected == null) {
                // the tag is out of date: it is gone for this session
                dropTag(link);
                available = false;
            } else {
                available = connected;
                synchronized (lock) {
                    if (iso == link) {
                        tagAvailable = connected;
                    }
                }
            }
        }

        Map<String, Object> status = new LinkedHashMap<>();
        status.put("supported", supported);
        status.put("enabled", supported && enabled);
        synchronized (lock) {
            status.put("sessionActive", sessionActive);
            status.put("sessionId", sessionActive ? (Object) sessionId : null);
            status.put("tagConnected", tag != null);
            status.put("tagAvailable", tag != null && available);
            status.put("tag", tagInfo != null ? new LinkedHashMap<>(tagInfo) : null);
        }
        status.put("otherSession", other.state);
        status.put("otherSessionDetail", other.detail);
        status.put("lifecycle", host.lifecycleName());
        return status;
    }

    /** true / false, or null when the tag threw: it is out of date. */
    @Nullable
    private static Boolean connected(IsoLink link) {
        try {
            return link.isConnected();
        } catch (Throwable e) {
            return null;
        }
    }

    /* Session ==================================================================== */

    /**
     * @param blocker asked after "is there a session" and "does the Tangem SDK have the reader": a failure
     *                of the device (no NFC, NFC off, no activity), or null
     */
    public void start(int flags, int timeout, int syncTimeout, Callable<NFCTransportFailure> blocker, Reply answer) {
        final Reply reply = Once.of(answer);
        synchronized (lock) {
            if (sessionActive) {
                reply.reject(NFCTransportFailure.of("SESSION_ACTIVE", "This module has a session", "start"));
                return;
            }
        }
        NFCTransportOtherSession other = host.otherSession();
        if (other.isTangem()) {
            reply.reject(NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "start")
                    .with("otherSessionDetail", other.detail));
            return;
        }
        NFCTransportFailure blocked;
        try {
            blocked = blocker.call();
        } catch (Throwable e) {
            blocked = NFCTransportFailure.of(e, "start");
        }
        if (blocked != null) {
            reply.reject(blocked);
            return;
        }

        final Reply replaced;
        synchronized (lock) {
            if (sessionActive) {
                reply.reject(NFCTransportFailure.of("SESSION_ACTIVE", "This module has a session", "start"));
                return;
            }
            // a start that still waits belongs to a session that was ended before it started
            replaced = pendingStart;
            sessionCounter += 1;
            sessionId = sessionCounter;
            sessionActive = true;
            readerFlags = flags;
            timeoutMs = Math.max(100, Math.min(MAX_TIMEOUT_MS, timeout));
            syncTimeoutMs = Math.max(100, Math.min(MAX_SYNC_TIMEOUT_MS, syncTimeout));
            tag = null;
            iso = null;
            tagInfo = null;
            tagAvailable = false;
            pendingStartId = sessionId;
            pendingStart = reply;
        }
        if (replaced != null) {
            replaced.reject(NFCTransportFailure.of("NO_SESSION", "The session ended before it started", "start"));
        }
        settle();
    }

    private boolean onModules() {
        try {
            return host.onModulesThread();
        } catch (Throwable e) {
            return false;
        }
    }

    /** Reader mode must fit the state: here when this is the modules thread, else as work for it. */
    private void settle() {
        if (onModules()) {
            reconcile();
            return;
        }
        try {
            host.runOnModules(this::reconcile);
        } catch (Throwable e) {
            // React Native is going away: teardown() does it
        }
    }

    /**
     * Modules thread. Makes reader mode and the lifecycle listener fit the session state of this moment,
     * does the rest of every session that ended (its tag, its event), answers the start that waits and
     * then the calls that wait for all of this. Every start and every end runs it (or posts it): a start
     * and an end that come close together cannot leave reader mode or the listener in the state of a
     * session that is no more.
     */
    private void reconcile() {
        synchronized (readerMonitor) {
            if (reconciling) {
                // a call from inside a pass: the pass runs again
                reconcileAgain = true;
                return;
            }
            reconciling = true;
            try {
                int passes = 0;
                do {
                    reconcileAgain = false;
                    passes += 1;
                    try {
                        pass();
                    } catch (Throwable e) {
                        // nothing may stop the modules thread
                    }
                } while (reconcileAgain && passes < MAX_PASSES);
            } finally {
                reconciling = false;
            }
        }
    }

    private void pass() {
        final int desired;
        final int flags;
        final int startId;
        final Reply start;
        final List<Ended> ends;
        final List<IsoLink> links;
        final List<Runnable> waiting;
        synchronized (lock) {
            desired = sessionActive ? sessionId : 0;
            flags = readerFlags;
            startId = pendingStartId;
            start = pendingStart;
            ends = new ArrayList<>(ended);
            ended.clear();
            links = new ArrayList<>(loose);
            loose.clear();
            waiting = new ArrayList<>(afters);
            afters.clear();
        }
        // one look for the whole pass: the Tangem module cannot start or stop its session while this
        // thread is here
        NFCTransportOtherSession other;
        try {
            other = host.otherSession();
        } catch (Throwable e) {
            other = NFCTransportOtherSession.unknown("hostThrew");
        }
        final boolean tangem = other.isTangem();

        // 1. the tags of the sessions that ended. The Tangem SDK has the card now: close() would reset
        // its connection in the middle of a Tangem command (Android 8 to 12 do not refuse a tag object of
        // an earlier discovery)
        if (!tangem) {
            for (Ended end : ends) {
                closeOffThread(end.link);
            }
            for (IsoLink link : links) {
                closeOffThread(link);
            }
        }

        // 2. the reader mode of a session that is no more
        if (readerSession != 0 && readerSession != desired) {
            quiet(() -> host.setLifecycleListener(false));
            if (!tangem) {
                // throws when the activity is gone: reader mode went with it
                quiet(host::disableReaderMode);
            }
            readerSession = 0;
        }

        // 3. the events of the sessions that ended: after reader mode, before any answer
        for (Ended end : ends) {
            if (!end.announce) {
                continue;
            }
            Map<String, Object> event = new LinkedHashMap<>();
            event.put("sessionId", end.id);
            event.put("cause", NFCTransportSessionEnd.of(end.requested, other).cause);
            event.put("error", end.failure != null ? failureMap(end.failure) : null);
            quiet(() -> host.emit("sessionEnded", event));
        }

        // 4. a start whose session ended before this ran: nothing is started
        if (start != null && startId != desired) {
            Reply stale = takePendingStart(startId);
            if (stale != null) {
                stale.reject(NFCTransportFailure.of("NO_SESSION", "The session ended before it started", "start"));
            }
        }

        // 5. reader mode for the session of now
        if (desired != 0 && readerSession != desired) {
            startReader(desired, flags, other);
        }

        // 6. the calls that wait for this
        for (Runnable work : waiting) {
            quiet(work::run);
        }
    }

    private void startReader(final int desired, int flags, NFCTransportOtherSession other) {
        NFCTransportFailure failure = null;
        try {
            if (!host.isResumed()) {
                // reader mode works only while the activity is in front
                failure = notInFront();
            } else if (other.isTangem()) {
                failure = NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "start")
                        .with("otherSessionDetail", other.detail);
            } else {
                // off, then on: a card that stayed on the phone is found again
                quiet(host::disableReaderMode);
                host.enableReaderMode(flags);
                readerSession = desired;
                // the session ends when the activity leaves the front
                host.setLifecycleListener(true);
                host.runOnModulesLater(() -> watch(desired), WATCH_MS);
                // a pause that came before the listener was there was not seen
                if (!host.isResumed()) {
                    failure = notInFront();
                }
            }
        } catch (Throwable e) {
            failure = NFCTransportFailure.of(e, "start");
        }

        // The start is taken and "is its session still there" is asked in one step: an end on another
        // thread comes before it (the start tells the end, no event) or after it (the start answered,
        // the end sends its event).
        final Reply waiting;
        final boolean alive;
        synchronized (lock) {
            if (pendingStart != null && pendingStartId == desired) {
                waiting = pendingStart;
                pendingStart = null;
                pendingStartId = 0;
            } else {
                waiting = null;
            }
            alive = sessionActive && sessionId == desired;
            if (failure != null && alive) {
                // no session: the start tells its failure. The next pass takes reader mode off again.
                detachLocked(NFCTransportSessionEnd.FAILED, failure, waiting == null);
            }
        }
        if (failure != null) {
            reconcileAgain = true;
            if (waiting != null) {
                waiting.reject(failure);
            }
        } else if (!alive) {
            // the session ended while reader mode went on: the next pass takes it off again
            reconcileAgain = true;
            if (waiting != null) {
                waiting.reject(NFCTransportFailure.of("NO_SESSION", "The session ended before it started", "start"));
            }
        } else if (waiting != null) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("sessionId", desired);
            waiting.resolve(result);
        }
    }

    private NFCTransportFailure notInFront() {
        return NFCTransportFailure.of("NO_ACTIVITY", "The app is not in front", "start")
                .with("lifecycle", host.lifecycleName());
    }

    @Nullable
    private Reply takePendingStart(int id) {
        synchronized (lock) {
            if (pendingStart == null || pendingStartId != id) {
                return null;
            }
            Reply reply = pendingStart;
            pendingStart = null;
            pendingStartId = 0;
            return reply;
        }
    }

    /**
     * Modules thread, while reader mode is on for a session of this class. The Tangem module switches its
     * own reader mode on over this one, and off at its stop, and tells nobody: without this look a session
     * of this class would stay "active" with no reader and no end. A Tangem session that starts and stops
     * between two looks is not seen: restartPolling() gives that session its reader back.
     */
    private void watch(int id) {
        try {
            synchronized (readerMonitor) {
                if (readerSession != id) {
                    return;
                }
            }
            if (host.otherSession().isTangem()) {
                end(NFCTransportSessionEnd.OTHER_SESSION, null);
                return;
            }
        } catch (Throwable e) {
            // nothing may stop the modules thread: look again later
        }
        quiet(() -> host.runOnModulesLater(() -> watch(id), WATCH_MS));
    }

    public void restartPolling(Reply answer) {
        final Reply reply = Once.of(answer);
        if (onModules()) {
            restartPollingHere(reply);
            return;
        }
        try {
            host.runOnModules(() -> restartPollingHere(reply));
        } catch (Throwable e) {
            reply.reject(NFCTransportFailure.of(e, "restartPolling"));
        }
    }

    private void restartPollingHere(Reply reply) {
        try {
            // an end from another thread can wait for this thread
            reconcile();

            final int polling;
            final int flags;
            synchronized (lock) {
                if (!sessionActive) {
                    reply.reject(NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
                    return;
                }
                polling = sessionId;
                flags = readerFlags;
            }
            if (preempted()) {
                reply.reject(NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "restartPolling"));
                return;
            }
            closeOffThread(takeTag());

            NFCTransportFailure failure = null;
            synchronized (readerMonitor) {
                if (readerSession != polling || !isCurrent(polling)) {
                    reply.reject(NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
                    return;
                }
                try {
                    // a tag that is still in the field is found again
                    host.disableReaderMode();
                    host.enableReaderMode(flags);
                } catch (Throwable e) {
                    failure = NFCTransportFailure.of(e, "restartPolling");
                }
            }
            if (failure != null) {
                // reader mode can be off now: a session without a reader is no session
                end(NFCTransportSessionEnd.FAILED, failure);
                reply.reject(failure);
                return;
            }
            reply.resolve(new LinkedHashMap<>());
        } catch (Throwable e) {
            reply.reject(NFCTransportFailure.of(e, "restartPolling"));
        }
    }

    /**
     * The one place where a session stops to exist, for every cause: endSession, the app to the
     * background, a reload, the Tangem SDK that took the reader.
     *
     * The state changes before this returns. Reader mode, the tag of the session and the sessionEnded
     * event are for the modules thread: at once when this is that thread, else as work for it.
     *
     * @param requested app, background, otherSession or failed (NFCTransportSessionEnd)
     * @return false when there was no session
     */
    public boolean end(String requested, @Nullable NFCTransportFailure failure) {
        return end(requested, failure, null);
    }

    /**
     * @param answer gets {ended} on the modules thread after reader mode fits the new state and after the
     *               sessionEnded event: JS that waits for endSession can start the Tangem flow directly
     */
    public boolean end(String requested, @Nullable NFCTransportFailure failure, @Nullable Reply answer) {
        final boolean had;
        synchronized (lock) {
            had = sessionActive;
            if (had) {
                // its start still waits for the modules thread: JS knows no session yet
                detachLocked(requested, failure, !(pendingStart != null && pendingStartId == sessionId));
            }
            if (answer != null) {
                final Reply reply = Once.of(answer);
                afters.add(() -> {
                    Map<String, Object> result = new LinkedHashMap<>();
                    result.put("ended", had);
                    reply.resolve(result);
                });
            }
        }
        if (had || answer != null) {
            settle();
        }
        return had;
    }

    /** With the state lock. The session is no more; its tag goes with its end to the modules thread. */
    private void detachLocked(String requested, @Nullable NFCTransportFailure failure, boolean announce) {
        ended.add(new Ended(sessionId, requested, failure, announce, iso));
        sessionActive = false;
        tag = null;
        iso = null;
        tagInfo = null;
        tagAvailable = false;
    }

    /** React Native takes the module away: the session ends and reader mode is made to fit on this thread. */
    public void teardown() {
        end(NFCTransportSessionEnd.APP, null);
        reconcile();
        synchronized (lock) {
            if (closer != null) {
                // a close that waits is still done
                closer.shutdown();
                closer = null;
            }
        }
    }

    /**
     * The Tangem module started its reader mode on the same activity after this session started: the tags
     * go to the Tangem SDK from then on. This session ends; the reader and the tag are left to the SDK.
     */
    private boolean preempted() {
        if (!host.otherSession().isTangem()) {
            return false;
        }
        end(NFCTransportSessionEnd.OTHER_SESSION, null);
        return true;
    }

    private boolean isCurrent(int id) {
        synchronized (lock) {
            return sessionActive && sessionId == id;
        }
    }

    /* Tag ==================================================================== */

    /** Forget the tag of the session. The caller closes the connection that this gives, outside the lock. */
    @Nullable
    private IsoLink takeTag() {
        synchronized (lock) {
            final IsoLink taken = iso;
            tag = null;
            iso = null;
            tagInfo = null;
            tagAvailable = false;
            return taken;
        }
    }

    /** Forget this tag when it is still the tag of the session (it threw: it is out of date). */
    private void dropTag(IsoLink link) {
        synchronized (lock) {
            if (iso != link) {
                return;
            }
            tag = null;
            iso = null;
            tagInfo = null;
            tagAvailable = false;
        }
    }

    /** Never with the state lock, never on the UI thread. */
    private static void closeQuietly(@Nullable IsoLink link) {
        if (link == null) {
            return;
        }
        try {
            link.close();
        } catch (Throwable e) {
            // already closed, or out of date
        }
    }

    /**
     * close() on a thread of its own: the NFC service can make it wait for an exchange that is going.
     * The caller waits for it for a short time, so that in the usual case the tag is closed before the
     * next step (reader mode off, the answer of endSession).
     */
    private void closeOffThread(@Nullable final IsoLink link) {
        if (link == null) {
            return;
        }
        try {
            final Future<?> done;
            synchronized (lock) {
                if (closer == null) {
                    // no thread while there is nothing to close
                    ThreadPoolExecutor pool = new ThreadPoolExecutor(0, 1, 5, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), work -> {
                        Thread thread = new Thread(work, "nfc-transport-close");
                        thread.setDaemon(true);
                        return thread;
                    });
                    closer = pool;
                }
                done = closer.submit(() -> closeQuietly(link));
            }
            done.get(closeWaitMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Throwable e) {
            // the close goes on without this thread, or could not start
        }
    }

    private static void quiet(Throwing work) {
        try {
            work.run();
        } catch (Throwable e) {
            // the next step does not depend on this one
        }
    }

    /**
     * A tag was found (binder thread).
     *
     * @param found    the tag object of the OS
     * @param link     its ISO-DEP connection, or null when the tag has none
     * @param describe the tag information; it asks the NFC service and can throw
     */
    public void tagDiscovered(Object found, @Nullable IsoLink link, Callable<Map<String, Object>> describe) {
        final int discovered;
        final int timeout;
        synchronized (lock) {
            if (!sessionActive) {
                return;
            }
            discovered = sessionId;
            timeout = timeoutMs;
        }
        // the reader mode of the Tangem module took the place of this one: the tag is not for this session
        if (preempted()) {
            return;
        }
        // the tag of before was found by this session: it is this session's to close
        closeQuietly(takeTag());

        Map<String, Object> info = null;
        Throwable thrown = null;
        String stage = "connect";
        try {
            if (link != null) {
                ioLock.lock();
                try {
                    link.connect();
                    link.setTimeout(timeout);
                } finally {
                    ioLock.unlock();
                }
            }
            stage = "describe";
            info = describe.call();
        } catch (Throwable e) {
            thrown = e;
        }

        final boolean current;
        synchronized (lock) {
            current = sessionActive && sessionId == discovered;
            if (!current) {
                // the session ended meanwhile: the modules thread decides (the Tangem SDK can have the card)
                if (link != null) {
                    loose.add(link);
                }
            } else if (thrown == null) {
                tag = found;
                iso = link;
                tagInfo = info;
                tagAvailable = true;
            }
        }
        if (!current) {
            settle();
            return;
        }

        Map<String, Object> event = new LinkedHashMap<>();
        event.put("sessionId", discovered);
        if (thrown != null) {
            closeQuietly(link);
            event.put("error", failureMap(NFCTransportFailure.of(thrown, stage)));
            host.emit("tagConnectFailed", event);
            return;
        }
        event.put("tag", new LinkedHashMap<>(info));
        host.emit("tagFound", event);
    }

    /* APDU ==================================================================== */

    /**
     * @param blocking the call holds the JS thread: the short time limit, for the wait for another
     *                 exchange and the exchange together
     * @return the response (data + SW1 SW2) as upper case hex, or an NFCTransportFailure
     */
    public Object exchange(@Nullable String apduHex, boolean blocking) {
        byte[] apdu = NFCTransportApdu.fromHex(apduHex);
        if (apdu == null || NFCTransportApdu.parse(apdu) == null) {
            return NFCTransportFailure.of("INVALID_APDU", "Not an ISO 7816-4 command APDU", "transceive");
        }

        final IsoLink link;
        final int limit;
        synchronized (lock) {
            if (!sessionActive) {
                return NFCTransportFailure.of("NO_SESSION", "No session", "transceive");
            }
            if (tag == null) {
                return NFCTransportFailure.of("NO_TAG", "No connected tag", "transceive");
            }
            if (iso == null) {
                return NFCTransportFailure.of("TAG_NOT_SUPPORTED", "The tag has no ISO 7816 commands", "transceive");
            }
            link = iso;
            limit = blocking ? Math.min(timeoutMs, syncTimeoutMs) : timeoutMs;
        }
        // a look-up in a map and one field read: no cost that counts next to an exchange
        if (preempted()) {
            return NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "transceive");
        }

        final long entered = host.now();
        int budget = limit;
        if (blocking) {
            // another exchange (an NDEF call, an asynchronous transceive) can be going: the wait for it
            // and the exchange together get the limit
            boolean locked = false;
            try {
                locked = ioLock.tryLock(limit, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            int waited = (int) (host.now() - entered);
            budget = limit - waited;
            if (!locked || budget < MIN_EXCHANGE_MS) {
                if (locked) {
                    ioLock.unlock();
                }
                return NFCTransportFailure.of("SYNC_TIMEOUT", "Another exchange is going", "transceive")
                        .with("waitedMs", waited)
                        .with("timeoutMs", limit)
                        .with("blocking", true);
            }
        } else {
            ioLock.lock();
        }

        final int waitedMs = (int) (host.now() - entered);
        final long started = host.now();
        try {
            // the tag can be released, or another tag found, while this waited for the lock
            synchronized (lock) {
                if (!sessionActive) {
                    return NFCTransportFailure.of("NO_SESSION", "No session", "transceive");
                }
                if (iso != link) {
                    return NFCTransportFailure.of("NO_TAG", "No connected tag", "transceive");
                }
            }
            if (!link.isConnected()) {
                // after an NDEF call
                link.connect();
            }
            link.setTimeout(budget);
            int max = link.maxTransceiveLength();
            if (apdu.length > max) {
                return NFCTransportFailure.of("APDU_TOO_LONG", "The command is longer than this phone can send", "transceive")
                        .with("length", apdu.length)
                        .with("maxTransceiveLength", max)
                        .with("extendedLengthSupported", link.extendedLengthSupported());
            }
            byte[] response = link.transceive(apdu);
            if (response == null || response.length < 2) {
                // Some phones give an empty answer, and no exception, for an exchange that got no answer in
                // its time limit (seen on a Samsung with Android 12, issue 616). The same time facts as for
                // an exception, so that JS can tell "no answer in time" from a short answer.
                return NFCTransportFailure.of(NFCTransportFailure.NATIVE_ERROR, "The tag gave no status word", "transceive")
                        .with("responseLength", response == null ? 0 : response.length)
                        .with("elapsedMs", (int) (host.now() - started))
                        .with("timeoutMs", budget)
                        .with("waitedMs", waitedMs)
                        .with("blocking", blocking);
            }
            return NFCTransportApdu.toHex(response);
        } catch (Throwable e) {
            // Android reports "no answer in time" and "the tag left the field" with the same exceptions:
            // the time the exchange took, next to its limit, lets JS tell them apart
            return NFCTransportFailure.of(e, "transceive")
                    .with("elapsedMs", (int) (host.now() - started))
                    .with("timeoutMs", budget)
                    .with("waitedMs", waitedMs)
                    .with("blocking", blocking);
        } finally {
            ioLock.unlock();
        }
    }

    /* NDEF (the Android calls are in the module; the state and the order are here) ============================== */

    /**
     * An NDEF call: waits for an exchange that is going, then asks for the session and the tag of that
     * moment, closes the ISO-DEP connection (Android has one connection to a tag at a time), runs the
     * work and opens the ISO-DEP connection again, so that the tag is "available" as before (the card has
     * lost its selected application by the NDEF call in any case). A tag that is gone stays closed.
     *
     * @return null when the work ran to its end; else the failure (the work was not run, or it threw)
     */
    @Nullable
    public NFCTransportFailure ndef(String stage, TagWork work) {
        ioLock.lock();
        try {
            final Object current;
            final IsoLink link;
            final int timeout;
            synchronized (lock) {
                if (!sessionActive) {
                    return NFCTransportFailure.of("NO_SESSION", "No session", stage);
                }
                if (tag == null) {
                    return NFCTransportFailure.of("NO_TAG", "No connected tag", stage);
                }
                current = tag;
                link = iso;
                timeout = timeoutMs;
            }
            if (preempted()) {
                return NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", stage);
            }

            if (link != null) {
                Boolean connected = connected(link);
                if (connected == null || connected) {
                    closeQuietly(link);
                }
            }
            try {
                work.run(current);
                return null;
            } catch (Throwable e) {
                return NFCTransportFailure.of(e, stage);
            } finally {
                // not for a tag that was released during the call (the end of the session, a new tag)
                final boolean still;
                synchronized (lock) {
                    still = link != null && iso == link;
                }
                if (still) {
                    try {
                        if (!link.isConnected()) {
                            link.connect();
                            link.setTimeout(timeout);
                        }
                    } catch (Throwable e) {
                        // the tag is gone: the next exchange and the status say so
                    }
                }
            }
        } finally {
            ioLock.unlock();
        }
    }

    /* Results ==================================================================== */

    /** The form of an error inside an event or a synchronous result: the three keys of a promise rejection. */
    public static Map<String, Object> failureMap(NFCTransportFailure failure) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("code", failure.code);
        map.put("message", failure.message);
        map.put("userInfo", new LinkedHashMap<>(failure.facts));
        return map;
    }
}
