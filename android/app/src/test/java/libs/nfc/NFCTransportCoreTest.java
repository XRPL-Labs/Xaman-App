package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 *
 * These run the session code of the Android module itself (NFCTransportCore) with a fake host: a native
 * modules thread (the test thread, with a queue that the test steps through), a reader that writes down
 * its calls, a Tangem module that switches its reader mode on BEFORE it sets its flag (as the real one),
 * and tags that can throw or wait. Calls "from another thread" are made in two ways: by the test thread
 * while the host says "this is not the modules thread" (an exact order), and by real threads (overlap).
 * What they cannot show is the Android side of the calls (the NFC service, the real activity):
 * NFCTransportModule is the adapter for that, and it needs a phone.
 */
public class NFCTransportCoreTest {
    /* Fakes ==================================================================== */

    private static class TangemLike {
        @SuppressWarnings("unused")
        private volatile boolean sessionStarted;
    }

    private static class FakeHost implements NFCTransportCore.Host {
        final Thread modules = Thread.currentThread();
        final List<String> log;
        // the core catches what a host throws: a rule that a fake sees broken is written down here
        final List<String> violations;
        final List<Runnable> queue = new ArrayList<>();
        final List<Runnable> later = new ArrayList<>();
        final List<String> reader = new CopyOnWriteArrayList<>();
        final List<Map<String, Object>> events = new CopyOnWriteArrayList<>();
        final TangemLike tangem = new TangemLike();
        volatile boolean resumed = true;
        volatile boolean listener = false;
        volatile boolean tangemUnknown = false;
        volatile RuntimeException enableThrows;
        // runs inside enableReaderMode, after reader mode is on
        volatile Runnable onEnable;
        // false: the test thread plays another thread (UI, binder, JS)
        private boolean direct = true;
        private boolean draining = false;

        FakeHost(List<String> log, List<String> violations) {
            this.log = log;
            this.violations = violations;
        }

        @Override
        public NFCTransportOtherSession otherSession() {
            return tangemUnknown ? NFCTransportOtherSession.unknown("test") : NFCTransportOtherSession.of(tangem);
        }

        @Override
        public boolean onModulesThread() {
            return Thread.currentThread() == modules && (direct || draining);
        }

        @Override
        public synchronized void runOnModules(Runnable work) {
            queue.add(work);
        }

        @Override
        public synchronized void runOnModulesLater(Runnable work, long delayMs) {
            if (delayMs != NFCTransportCore.WATCH_MS) {
                violations.add("look after " + delayMs + " ms");
            }
            later.add(work);
        }

        @Override
        public boolean isResumed() {
            return resumed;
        }

        @Override
        public String lifecycleName() {
            return resumed ? "RESUMED" : "BEFORE_RESUME";
        }

        @Override
        public void enableReaderMode(int flags) {
            if (!onModulesThread()) {
                violations.add("enableReaderMode on another thread than the modules thread");
            }
            if (enableThrows != null) {
                throw enableThrows;
            }
            reader.add("enable:" + flags);
            log.add("reader:enable");
            Runnable hook = onEnable;
            if (hook != null) {
                hook.run();
            }
        }

        @Override
        public void disableReaderMode() {
            if (!onModulesThread()) {
                violations.add("disableReaderMode on another thread than the modules thread");
            }
            reader.add("disable");
            log.add("reader:disable");
        }

        @Override
        public void setLifecycleListener(boolean on) {
            listener = on;
        }

        @Override
        public void emit(String type, Map<String, Object> event) {
            Map<String, Object> copy = new LinkedHashMap<>(event);
            copy.put("type", type);
            events.add(copy);
            log.add("event:" + type + (event.containsKey("cause") ? ":" + event.get("cause") : ""));
        }

        @Override
        public long now() {
            return System.nanoTime() / 1000000;
        }

        /** The test thread plays another thread for this work: nothing of reader mode may run in it. */
        void off(Runnable work) {
            direct = false;
            try {
                work.run();
            } finally {
                direct = true;
            }
        }

        /** The modules thread does the work that waits, in order. */
        void runModules() {
            draining = true;
            try {
                while (true) {
                    final Runnable next;
                    synchronized (this) {
                        if (queue.isEmpty()) {
                            return;
                        }
                        next = queue.remove(0);
                    }
                    next.run();
                }
            } finally {
                draining = false;
            }
        }

        /** The time of one look at the Tangem state goes by. */
        void tick() {
            final List<Runnable> due;
            synchronized (this) {
                due = new ArrayList<>(later);
                later.clear();
            }
            draining = true;
            try {
                for (Runnable work : due) {
                    work.run();
                }
            } finally {
                draining = false;
            }
            runModules();
        }

        synchronized int looks() {
            return later.size();
        }

        /**
         * startSession of the real Tangem module, one call on the modules thread: nfcManager.onStart()
         * (reader mode on), THEN sessionStarted = true.
         *
         * @param halfWay runs between the two
         */
        void tangemStart(Runnable halfWay) {
            assertTrue(onModulesThread());
            reader.add("tangem-enable");
            log.add("reader:tangem-enable");
            if (halfWay != null) {
                halfWay.run();
            }
            tangem.sessionStarted = true;
        }

        /** stopSession of the real Tangem module: nfcManager.onStop() (reader mode off), then the flag. */
        void tangemStop() {
            assertTrue(onModulesThread());
            reader.add("tangem-disable");
            log.add("reader:tangem-disable");
            tangem.sessionStarted = false;
        }

        List<String> eventTypes() {
            List<String> out = new ArrayList<>();
            for (Map<String, Object> event : events) {
                out.add(event.get("type") + (event.containsKey("cause") ? ":" + event.get("cause") : ""));
            }
            return out;
        }

        /** The reader calls after the Tangem module switched its reader mode on. */
        List<String> readerAfterTangem() {
            List<String> all = new ArrayList<>(reader);
            int at = all.lastIndexOf("tangem-enable");
            return at < 0 ? all : all.subList(at + 1, all.size());
        }
    }

    private class FakeReply implements NFCTransportCore.Reply {
        final String name;
        volatile Map<String, Object> value;
        volatile NFCTransportFailure failure;
        volatile int calls = 0;
        volatile Runnable onResolve;

        FakeReply(String name) {
            this.name = name;
        }

        @Override
        public synchronized void resolve(Map<String, Object> v) {
            calls += 1;
            value = v;
            log.add("reply:" + name + ":resolve");
            if (onResolve != null) {
                onResolve.run();
            }
        }

        @Override
        public synchronized void reject(NFCTransportFailure f) {
            calls += 1;
            failure = f;
            log.add("reply:" + name + ":reject:" + f.code);
        }

        String code() {
            return failure != null ? failure.code : null;
        }
    }

    /** A tag. `outOfDate`: every call throws what Android 13 and later throw for a tag of an earlier discovery. */
    private class FakeLink implements NFCTransportCore.IsoLink {
        final List<String> calls = new CopyOnWriteArrayList<>();
        volatile boolean connected = false;
        volatile boolean outOfDate = false;
        volatile Exception transceiveThrows;
        volatile byte[] response = new byte[]{(byte) 0x90, 0x00};
        // the answer comes after this time (a phone that gives an empty answer at the time limit)
        volatile long answerAfterMs = 0;
        volatile int max = 65279;
        volatile int timeout = -1;
        // an exchange waits for this
        volatile CountDownLatch hold;
        // close() waits for the exchange too, as a close in the NFC service can
        volatile boolean closeWaitsForHold = false;
        volatile Runnable onConnect;
        final CountDownLatch entered = new CountDownLatch(1);

        private void check() {
            if (outOfDate) {
                throw new SecurityException("Permission Denial: Tag ( ID: 04 A1 B2 ) is out of date");
            }
        }

        @Override
        public boolean isConnected() {
            calls.add("isConnected");
            check();
            return connected;
        }

        @Override
        public void connect() {
            calls.add("connect");
            check();
            connected = true;
            Runnable hook = onConnect;
            if (hook != null) {
                hook.run();
            }
        }

        @Override
        public void close() throws Exception {
            if (closeOffThreadOnly && Thread.currentThread() == host.modules) {
                violations.add("close() on the thread of the test (the modules thread, the UI thread)");
            }
            calls.add("close");
            log.add("tag:close");
            check();
            CountDownLatch waitFor = hold;
            if (closeWaitsForHold && waitFor != null) {
                waitFor.await(10, TimeUnit.SECONDS);
            }
            connected = false;
        }

        @Override
        public void setTimeout(int ms) {
            calls.add("setTimeout");
            check();
            timeout = ms;
        }

        @Override
        public int maxTransceiveLength() {
            check();
            return max;
        }

        @Override
        public boolean extendedLengthSupported() {
            check();
            return true;
        }

        @Override
        public byte[] transceive(byte[] apdu) throws Exception {
            calls.add("transceive");
            check();
            entered.countDown();
            CountDownLatch waitFor = hold;
            if (waitFor != null) {
                waitFor.await(10, TimeUnit.SECONDS);
            }
            if (transceiveThrows != null) {
                throw transceiveThrows;
            }
            long pause = answerAfterMs;
            if (pause > 0) {
                Thread.sleep(pause);
            }
            return response;
        }
    }

    private static final String SELECT = "00A4040008A000000812010208";
    private static final int FLAGS = 387;
    // long: a close is done before the core goes on, so the order in the log is exact
    private static final long CLOSE_WAIT = 10000;

    private List<String> log;
    private List<String> violations;
    private FakeHost host;
    private NFCTransportCore core;
    // a close of the end of a session or of restartPolling must come from the core's own thread
    private volatile boolean closeOffThreadOnly;

    @Before
    public void setUp() {
        log = new CopyOnWriteArrayList<>();
        if (violations == null) {
            violations = new CopyOnWriteArrayList<>();
        }
        host = new FakeHost(log, violations);
        core = new NFCTransportCore(host, CLOSE_WAIT);
        closeOffThreadOnly = false;
    }

    @After
    public void noRuleWasBroken() {
        assertTrue(violations.toString(), violations.isEmpty());
    }

    private FakeReply start() {
        return start(10000, 3000);
    }

    private FakeReply start(int timeout, int syncTimeout) {
        FakeReply reply = new FakeReply("start");
        core.start(FLAGS, timeout, syncTimeout, () -> null, reply);
        return reply;
    }

    /** A tag is found (binder thread). */
    private FakeLink tag() {
        final FakeLink link = new FakeLink();
        host.off(() -> core.tagDiscovered(new Object(), link, () -> info("iso7816")));
        return link;
    }

    private static Map<String, Object> info(String type) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("type", type);
        info.put("uid", "04A1B2C3D4E5F6");
        return info;
    }

    private Map<String, Object> status() {
        return core.status(true, true);
    }

    private static String code(Object result) {
        return result instanceof NFCTransportFailure ? ((NFCTransportFailure) result).code : "OK " + result;
    }

    private static String ndefCode(NFCTransportFailure failure) {
        return failure == null ? "OK" : failure.code;
    }

    private static <T> T last(List<T> list) {
        return list.get(list.size() - 1);
    }

    /** A real thread does the work; the test waits for its end. */
    private static void otherThread(final Runnable work) {
        final AtomicReference<Throwable> thrown = new AtomicReference<>();
        Thread thread = new Thread(() -> {
            try {
                work.run();
            } catch (Throwable e) {
                thrown.set(e);
            }
        });
        thread.start();
        try {
            thread.join(20000);
        } catch (InterruptedException e) {
            throw new AssertionError(e);
        }
        assertFalse("the other thread did not end", thread.isAlive());
        if (thrown.get() != null) {
            throw new AssertionError(thrown.get());
        }
    }

    private static void waitFor(String what, Callable<Boolean> condition) throws Exception {
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!condition.call()) {
            assertTrue("waited 10 s for: " + what, System.nanoTime() < until);
            Thread.sleep(2);
        }
    }

    /* Start ==================================================================== */

    @Test
    public void aStartOnTheModulesThreadSwitchesReaderModeOnAndAnswersInTheCall() {
        FakeReply reply = start();
        // off, then on: a card that stayed on the phone is found again
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertEquals(1, reply.calls);
        assertEquals(1, reply.value.get("sessionId"));
        assertEquals(true, status().get("sessionActive"));
        assertEquals(1, status().get("sessionId"));
        assertEquals("RESUMED", status().get("lifecycle"));
        assertTrue(host.events.isEmpty());
        assertEquals(1, host.looks());
    }

    @Test
    public void aStartFromAnotherThreadWaitsForTheModulesThread() {
        final FakeReply reply = new FakeReply("start");
        host.off(() -> core.start(FLAGS, 10000, 3000, () -> null, reply));
        // nothing before the modules thread ran
        assertEquals(0, reply.calls);
        assertTrue(host.reader.isEmpty());
        assertFalse(host.listener);

        host.runModules();
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertEquals(1, reply.value.get("sessionId"));
        assertEquals(1, reply.calls);
    }

    @Test
    public void aSecondStartIsRefusedAndTheDeviceIsAskedAfterTheSessionChecks() {
        start();
        FakeReply second = new FakeReply("second");
        core.start(FLAGS, 10000, 3000, () -> {
            throw new AssertionError("the device check must not run for a second session");
        }, second);
        assertEquals("SESSION_ACTIVE", second.code());

        core.end(NFCTransportSessionEnd.APP, null);
        FakeReply blocked = new FakeReply("blocked");
        core.start(FLAGS, 10000, 3000, () -> NFCTransportFailure.of("NOT_ENABLED", "NFC is switched off", "start"), blocked);
        assertEquals("NOT_ENABLED", blocked.code());
        assertEquals(false, status().get("sessionActive"));

        // a device check that throws is a failure, not a crash
        FakeReply thrown = new FakeReply("thrown");
        core.start(FLAGS, 10000, 3000, () -> {
            throw new SecurityException("x");
        }, thrown);
        assertEquals("NATIVE_ERROR", thrown.code());
        assertEquals("java.lang.SecurityException", thrown.failure.facts.get("exception"));
    }

    @Test
    public void aStartWhoseSessionEndedBeforeTheModulesThreadRanStartsNothing() {
        final FakeReply reply = new FakeReply("start");
        host.off(() -> {
            core.start(FLAGS, 10000, 3000, () -> null, reply);
            assertTrue(core.end(NFCTransportSessionEnd.APP, null));
        });
        host.runModules();

        assertEquals("NO_SESSION", reply.code());
        assertEquals(1, reply.calls);
        assertTrue(host.reader.toString(), host.reader.isEmpty());
        assertFalse(host.listener);
        // JS knows no session yet: the answer of the start tells the end, there is no event
        assertTrue(host.events.isEmpty());
        // nothing looks at the Tangem state for a session that is no more
        assertEquals(0, host.looks());

        // the next start works
        FakeReply next = start();
        assertEquals(2, next.value.get("sessionId"));
    }

    @Test
    public void aStartWhileTheAppIsNotInFrontIsRefused() {
        host.resumed = false;
        FakeReply reply = start();

        assertEquals("NO_ACTIVITY", reply.code());
        assertEquals("BEFORE_RESUME", reply.failure.facts.get("lifecycle"));
        assertTrue(host.reader.isEmpty());
        assertFalse(host.listener);
        assertEquals(false, status().get("sessionActive"));
        // a start that failed sends no sessionEnded
        assertTrue(host.events.isEmpty());

        host.resumed = true;
        FakeReply next = start();
        assertNull(next.failure);
    }

    @Test
    public void theAppLeavesTheFrontWhileReaderModeGoesOn() {
        // the pause comes on the UI thread before the lifecycle listener is there: nobody tells this class
        host.onEnable = () -> host.resumed = false;
        FakeReply reply = start();

        assertEquals("NO_ACTIVITY", reply.code());
        assertEquals(1, reply.calls);
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS, "disable"), host.reader);
        assertFalse(host.listener);
        assertTrue(host.events.isEmpty());
        assertEquals(false, status().get("sessionActive"));
    }

    @Test
    public void readerModeThatDoesNotStartIsAFailureOfTheStart() {
        host.enableThrows = new IllegalStateException("no activity");
        FakeReply reply = start();
        assertEquals("NATIVE_ERROR", reply.code());
        assertEquals("java.lang.IllegalStateException", reply.failure.facts.get("exception"));
        assertEquals(false, status().get("sessionActive"));
        assertFalse(host.listener);
        assertTrue(host.events.isEmpty());
    }

    @Test
    public void aHostThatThrowsOnTheModulesThreadIsAFailureOfTheStartNotACrash() {
        FakeHost broken = new FakeHost(log, violations) {
            @Override
            public void setLifecycleListener(boolean on) {
                throw new IllegalStateException("React Native is gone");
            }
        };
        NFCTransportCore brokenCore = new NFCTransportCore(broken, CLOSE_WAIT);
        FakeReply reply = new FakeReply("start");
        // must not throw
        brokenCore.start(FLAGS, 10000, 3000, () -> null, reply);

        assertEquals("NATIVE_ERROR", reply.code());
        assertEquals("java.lang.IllegalStateException", reply.failure.facts.get("exception"));
        assertEquals(1, reply.calls);
        assertEquals(false, brokenCore.status(true, true).get("sessionActive"));
        // reader mode that was switched on is switched off again
        assertEquals("disable", last(broken.reader));
        assertTrue(broken.events.isEmpty());
    }

    /* The end of a session ==================================================================== */

    @Test
    public void anEndWithoutATangemSessionClosesTheTagSwitchesReaderModeOffAndThenAnswers() {
        start();
        FakeLink link = tag();
        host.reader.clear();
        log.clear();
        closeOffThreadOnly = true;

        FakeReply reply = new FakeReply("end");
        assertTrue(core.end(NFCTransportSessionEnd.APP, null, reply));
        // JS has the event before the answer of endSession, and the answer after reader mode is off
        assertEquals(Arrays.asList("tag:close", "reader:disable", "event:sessionEnded:app", "reply:end:resolve"), log);
        assertEquals(true, reply.value.get("ended"));
        assertFalse(link.connected);
        assertFalse(host.listener);

        FakeReply again = new FakeReply("again");
        assertFalse(core.end(NFCTransportSessionEnd.APP, null, again));
        assertEquals(false, again.value.get("ended"));
        assertEquals(1, again.calls);
        assertEquals(Arrays.asList("disable"), host.reader);
    }

    @Test
    public void anEndFromAnotherThreadChangesTheStateAtOnceAndLeavesTheRestToTheModulesThread() {
        start();
        final FakeLink link = tag();
        host.reader.clear();
        log.clear();
        closeOffThreadOnly = true;

        // the UI thread: the app goes to the background
        final FakeReply reply = new FakeReply("end");
        host.off(() -> assertTrue(core.end(NFCTransportSessionEnd.BACKGROUND, null, reply)));
        assertEquals("NO_SESSION", code(core.exchange(SELECT, false)));
        // no reader mode call, no call into the tag, no event, no answer on that thread
        assertTrue(log.toString(), log.isEmpty());
        assertEquals(0, reply.calls);

        host.runModules();
        assertEquals(Arrays.asList("tag:close", "reader:disable", "event:sessionEnded:background", "reply:end:resolve"), log);
        assertFalse(host.listener);
        assertFalse(link.connected);
    }

    @Test
    public void endSessionAnswersAfterAnEndThatStillWaitsForTheModulesThread() {
        start();
        host.reader.clear();
        log.clear();

        host.off(() -> core.end(NFCTransportSessionEnd.BACKGROUND, null));
        // JS calls endSession: there is no session any more, and reader mode is still on
        FakeReply reply = new FakeReply("end");
        assertFalse(core.end(NFCTransportSessionEnd.APP, null, reply));
        assertEquals(Arrays.asList("reader:disable", "event:sessionEnded:background", "reply:end:resolve"), log);
        assertEquals(false, reply.value.get("ended"));

        host.runModules();
        assertEquals(3, log.size());
    }

    @Test
    public void theStatusSendsTheEventOfAnEndThatStillWaitsBeforeItAnswers() {
        start();
        log.clear();
        host.off(() -> core.end(NFCTransportSessionEnd.BACKGROUND, null));
        assertEquals(false, status().get("sessionActive"));
        assertEquals(Arrays.asList("reader:disable", "event:sessionEnded:background"), log);
    }

    @Test
    public void theTeardownEndsTheSessionInTheCall() {
        start();
        tag();
        log.clear();
        // React Native calls invalidate() on the modules thread; nothing waits for another turn of it
        core.teardown();
        assertEquals(Arrays.asList("tag:close", "reader:disable", "event:sessionEnded:app"), log);
        host.runModules();
        assertEquals(3, log.size());
        assertFalse(host.listener);
    }

    /* The Tangem SDK ==================================================================== */

    @Test
    public void noStartWhileTheTangemSdkHasTheReader() {
        host.tangemStart(null);
        host.reader.clear();
        FakeReply reply = start();
        assertEquals("OTHER_SESSION_ACTIVE", reply.code());
        assertEquals("sessionStarted", reply.failure.facts.get("otherSessionDetail"));
        host.runModules();
        assertTrue(host.reader.isEmpty());
    }

    @Test
    public void theTangemStateIsAskedAgainOnTheModulesThreadBeforeReaderModeGoesOn() {
        // a start from another thread, and the Tangem flow starts before the modules thread gets to it
        final FakeReply reply = new FakeReply("start");
        host.off(() -> core.start(FLAGS, 10000, 3000, () -> null, reply));
        host.tangemStart(null);
        host.runModules();

        assertEquals("OTHER_SESSION_ACTIVE", reply.code());
        assertEquals(1, reply.calls);
        assertEquals("reader mode must not be touched", Arrays.asList("tangem-enable"), host.reader);
        assertFalse(host.listener);
        assertTrue(host.events.isEmpty());
        host.tangemStop();
        assertEquals(false, status().get("sessionActive"));
    }

    @Test
    public void theTangemFlowStartsDirectlyAfterTheAnswerOfEndSession() {
        start();
        tag();
        host.reader.clear();
        log.clear();

        // JS: await NfcTransport.endSession(); await RNTangemSdk.startSession()
        FakeReply reply = new FakeReply("end");
        core.end(NFCTransportSessionEnd.APP, null, reply);
        assertEquals("the answer comes after reader mode is off", "reply:end:resolve", last(log));
        host.tangemStart(null);
        host.runModules();
        host.tick();
        host.tick();

        assertEquals(
                Arrays.asList("tag:close", "reader:disable", "event:sessionEnded:app", "reply:end:resolve", "reader:tangem-enable"),
                log);
        assertTrue("nothing may touch the reader mode of the Tangem prompt: " + host.reader, host.readerAfterTangem().isEmpty());
    }

    @Test
    public void anEndFromAnotherThreadAndThenTheTangemStartLeavesTheReaderToTangem() {
        start();
        FakeLink link = tag();
        host.reader.clear();
        host.events.clear();
        link.calls.clear();
        log.clear();

        // the end waits for the modules thread; the start of the Tangem module is there first
        host.off(() -> core.end(NFCTransportSessionEnd.APP, null));
        host.tangemStart(null);
        host.runModules();
        host.tick();

        assertEquals(Arrays.asList("tangem-enable"), host.reader);
        assertFalse("the tag must not be closed: " + link.calls, link.calls.contains("close"));
        assertEquals(Arrays.asList("sessionEnded:otherSession"), host.eventTypes());
        assertFalse(host.listener);
    }

    @Test
    public void noCallFromAnotherThreadTouchesReaderModeWhileTheTangemStartIsHalfWay() {
        // The real order of the Tangem module: reader mode on, THEN the flag. At the point between the
        // two the flag says "no Tangem session". Every call that can come from another thread at that
        // point (UI thread, JS thread, binder thread, the thread of the exchanges) is made there.
        final List<String> names = Arrays.asList(
                "end app", "end background", "status", "exchange", "blocking exchange", "restartPolling", "end and start", "ndef",
                "tag found", "teardown-like end with answer");
        for (final String name : names) {
            setUp();
            start();
            final FakeLink link = tag();
            host.reader.clear();
            link.calls.clear();
            final FakeReply reply = new FakeReply(name);

            host.tangemStart(() -> otherThread(() -> {
                switch (name) {
                    case "end app":
                        core.end(NFCTransportSessionEnd.APP, null);
                        break;
                    case "end background":
                        core.end(NFCTransportSessionEnd.BACKGROUND, null);
                        break;
                    case "status":
                        core.status(true, true);
                        break;
                    case "exchange":
                        core.exchange(SELECT, false);
                        break;
                    case "blocking exchange":
                        core.exchange(SELECT, true);
                        break;
                    case "restartPolling":
                        core.restartPolling(reply);
                        break;
                    case "end and start":
                        core.end(NFCTransportSessionEnd.APP, null);
                        core.start(FLAGS, 10000, 3000, () -> null, reply);
                        break;
                    case "ndef":
                        core.ndef("ndefRead", (tag) -> {
                        });
                        break;
                    case "tag found":
                        core.tagDiscovered(new Object(), new FakeLink(), () -> info("iso7816"));
                        break;
                    default:
                        core.end(NFCTransportSessionEnd.APP, null, reply);
                        break;
                }
            }));
            assertEquals(name, Arrays.asList("tangem-enable"), host.reader);

            // the modules thread goes on after the start of the Tangem module
            host.runModules();
            host.tick();
            host.tick();
            assertTrue(name + ": " + host.reader, host.readerAfterTangem().isEmpty());
            assertEquals(name, Arrays.asList("tangem-enable"), host.reader);
            // an NDEF call and a new tag close the ISO-DEP connection of the tag of this session, as always:
            // at that point the Tangem SDK has no card yet. Reader mode is the matter here.
            if (!name.equals("ndef") && !name.equals("tag found")) {
                assertFalse(name + ": the tag must not be closed: " + link.calls, link.calls.contains("close"));
            }
            assertFalse(name, host.listener);
            // the session of this module is no more, and JS was told one time
            assertEquals(name, false, status().get("sessionActive"));
            int ends = 0;
            for (String type : host.eventTypes()) {
                if (type.startsWith("sessionEnded")) {
                    ends += 1;
                }
            }
            assertEquals(name + ": " + host.eventTypes(), 1, ends);
            if (name.equals("restartPolling") || name.equals("end and start")) {
                assertEquals(name, "OTHER_SESSION_ACTIVE", reply.code());
                assertEquals(name, 1, reply.calls);
            }
        }
    }

    @Test
    public void anEndWhileTheTangemSdkHasTheReaderLeavesReaderModeAndTheTagAlone() {
        start();
        FakeLink link = tag();
        host.reader.clear();
        link.calls.clear();

        // the Tangem flow starts: its reader mode takes the place of this one. The feature cleans up.
        host.tangemStart(null);
        FakeReply reply = new FakeReply("end");
        assertTrue(core.end(NFCTransportSessionEnd.APP, null, reply));

        assertTrue("reader mode must stay on for the Tangem prompt: " + host.reader, host.readerAfterTangem().isEmpty());
        // the Tangem SDK has the card: close() would reset its connection (Android 8 to 12)
        assertFalse("the tag must not be closed: " + link.calls, link.calls.contains("close"));
        assertFalse(host.listener);
        assertEquals("sessionEnded:otherSession", last(host.eventTypes()));
        assertEquals(true, reply.value.get("ended"));
        assertEquals(false, status().get("tagConnected"));
    }

    @Test
    public void theSameForTheAppThatGoesToTheBackgroundAndForAReload() {
        for (String cause : new String[]{NFCTransportSessionEnd.BACKGROUND, NFCTransportSessionEnd.APP, "teardown"}) {
            setUp();
            start();
            FakeLink link = tag();
            host.tangemStart(null);
            if (cause.equals("teardown")) {
                core.teardown();
            } else {
                final String requested = cause;
                host.off(() -> core.end(requested, null));
                host.runModules();
            }
            assertTrue(cause, host.readerAfterTangem().isEmpty());
            assertFalse(cause, link.calls.contains("close"));
            assertEquals(cause, "sessionEnded:otherSession", last(host.eventTypes()));
        }
    }

    @Test
    public void anUnknownTangemStateSwitchesReaderModeOff() {
        start();
        host.reader.clear();
        host.tangemUnknown = true;
        core.end(NFCTransportSessionEnd.APP, null);
        assertEquals(Arrays.asList("disable"), host.reader);
    }

    @Test
    public void anOpenSessionSeesATangemSessionByItself() {
        start();
        FakeLink link = tag();
        host.reader.clear();
        link.calls.clear();

        // no Tangem session: the look goes on
        host.tick();
        host.tick();
        assertEquals(true, status().get("sessionActive"));
        assertEquals(1, host.looks());

        // the Tangem flow starts and nothing calls this module
        host.tangemStart(null);
        host.tick();
        assertEquals("sessionEnded:otherSession", last(host.eventTypes()));
        assertEquals(Arrays.asList("tangem-enable"), host.reader);
        assertFalse(link.calls.contains("close"));
        assertFalse(host.listener);

        // the Tangem flow stops (it switches reader mode off itself): no session here, and no look any more
        host.tangemStop();
        host.tick();
        assertEquals(0, host.looks());
        assertEquals(false, status().get("sessionActive"));

        // the next session of this module starts
        FakeReply next = start();
        assertNull(next.failure);
    }

    @Test
    public void theLookStopsWithTheSession() {
        start();
        core.end(NFCTransportSessionEnd.APP, null);
        host.tick();
        assertEquals(0, host.looks());
    }

    @Test
    public void aTangemSessionShorterThanOneLookIsNotSeenAndRestartPollingGivesTheReaderBack() {
        // the limit that docs/nfc-transport.md tells: the Tangem module tells nobody about its session
        start();
        host.reader.clear();
        host.tangemStart(null);
        host.tangemStop();
        host.tick();

        assertTrue(host.events.isEmpty());
        assertEquals(true, status().get("sessionActive"));
        // the session has no reader now. JS: waitForTag({ restart: true }) or restartPolling()
        FakeReply restart = new FakeReply("restart");
        core.restartPolling(restart);
        assertNotNull(restart.value);
        assertEquals(Arrays.asList("tangem-enable", "tangem-disable", "disable", "enable:" + FLAGS), host.reader);
    }

    @Test
    public void theStatusEndsTheSessionWhenTheTangemSdkTookTheReader() {
        start();
        host.reader.clear();
        host.tangemStart(null);

        Map<String, Object> status = status();
        assertEquals(false, status.get("sessionActive"));
        assertNull(status.get("sessionId"));
        assertEquals("tangem", status.get("otherSession"));
        assertEquals("sessionEnded:otherSession", host.eventTypes().get(0));
        assertTrue(host.readerAfterTangem().isEmpty());
    }

    @Test
    public void everyCallOfAPreemptedSessionEndsItWithoutTouchingTheReader() {
        start();
        FakeLink link = tag();
        host.reader.clear();
        link.calls.clear();
        host.tangemStart(null);

        assertEquals("OTHER_SESSION_ACTIVE", code(core.exchange(SELECT, false)));
        assertTrue(link.calls.toString(), link.calls.isEmpty());
        assertEquals("NO_SESSION", code(core.exchange(SELECT, true)));
        assertEquals("NO_SESSION", ndefCode(core.ndef("ndefRead", (tag) -> {
            throw new AssertionError("no NDEF call without a session");
        })));
        FakeReply restart = new FakeReply("restart");
        core.restartPolling(restart);
        assertEquals("NO_SESSION", restart.code());
        host.runModules();
        assertTrue(host.readerAfterTangem().isEmpty());
        assertTrue(link.calls.toString(), link.calls.isEmpty());

        setUp();
        start();
        tag();
        host.tangemStart(null);
        assertEquals("OTHER_SESSION_ACTIVE", ndefCode(core.ndef("ndefWrite", (tag) -> {
            throw new AssertionError("no NDEF call while the Tangem SDK has the reader");
        })));
        assertEquals("sessionEnded:otherSession", last(host.eventTypes()));
    }

    /* Start and end close together ==================================================================== */

    @Test
    public void anEndAndAStartCloseTogetherGiveReaderModeToTheNewSession() {
        start();
        host.reader.clear();

        // both before the modules thread runs
        final FakeReply second = new FakeReply("second");
        host.off(() -> {
            core.end(NFCTransportSessionEnd.APP, null);
            core.start(FLAGS, 10000, 3000, () -> null, second);
        });
        host.runModules();

        // the reader mode of session 1 off, then off-and-on for session 2
        assertEquals(Arrays.asList("disable", "disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertEquals(2, second.value.get("sessionId"));
        assertEquals(1, second.calls);
        assertEquals(Arrays.asList("sessionEnded:app"), host.eventTypes());
        assertEquals(1, host.events.get(0).get("sessionId"));
    }

    @Test
    public void aFailedStartAfterAnEndLeavesNothingOfTheEarlierSession() {
        start();
        host.reader.clear();

        final FakeReply second = new FakeReply("second");
        host.off(() -> {
            core.end(NFCTransportSessionEnd.APP, null);
            core.start(FLAGS, 10000, 3000, () -> null, second);
        });
        host.resumed = false;
        host.runModules();

        assertEquals("NO_ACTIVITY", second.code());
        assertEquals(Arrays.asList("disable"), host.reader);
        assertFalse(host.listener);
        assertEquals(false, status().get("sessionActive"));
        assertEquals(Arrays.asList("sessionEnded:app"), host.eventTypes());
    }

    @Test
    public void aStartAndAnEndAndAStartBeforeTheModulesThreadRuns() {
        final FakeReply first = new FakeReply("first");
        final FakeReply second = new FakeReply("second");
        host.off(() -> {
            core.start(FLAGS, 10000, 3000, () -> null, first);
            core.end(NFCTransportSessionEnd.APP, null);
            core.start(FLAGS, 10000, 3000, () -> null, second);
        });
        host.runModules();

        // the first start gets its answer too, one time
        assertEquals("NO_SESSION", first.code());
        assertEquals(1, first.calls);
        assertEquals(1, second.calls);
        assertEquals(2, second.value.get("sessionId"));
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertTrue(host.events.isEmpty());
    }

    /* A start and an end on two real threads ==================================================================== */

    @Test
    public void aSessionThatEndsWhileReaderModeGoesOnIsToldByItsStart() {
        // the end comes from another thread after reader mode is on and before the start answers
        host.onEnable = () -> otherThread(() -> assertTrue(core.end(NFCTransportSessionEnd.APP, null)));
        FakeReply reply = start();

        // the start must not give a session that is no more: JS would wait for a session without an end
        assertEquals("NO_SESSION", reply.code());
        assertEquals(1, reply.calls);
        assertTrue(host.eventTypes().toString(), host.events.isEmpty());
        // reader mode is off again, in the same run of the modules thread
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS, "disable"), host.reader);
        assertFalse(host.listener);

        host.onEnable = null;
        host.runModules();
        assertEquals(3, host.reader.size());
        assertEquals(false, status().get("sessionActive"));
        FakeReply next = start();
        assertEquals(2, next.value.get("sessionId"));
    }

    @Test
    public void aSessionThatEndsDirectlyAfterItsStartAnsweredSendsItsEvent() {
        final FakeReply reply = new FakeReply("start");
        reply.onResolve = () -> otherThread(() -> assertTrue(core.end(NFCTransportSessionEnd.APP, null)));
        core.start(FLAGS, 10000, 3000, () -> null, reply);

        assertEquals(1, reply.value.get("sessionId"));
        assertEquals(1, reply.calls);
        host.runModules();
        assertEquals(Arrays.asList("sessionEnded:app"), host.eventTypes());
        assertEquals(1, host.events.get(0).get("sessionId"));
        assertEquals("disable", last(host.reader));
        assertFalse(host.listener);
    }

    @Test
    public void aStartAndAnEndThatRunAtTheSameTimeAlwaysAgree() throws Exception {
        // Two real threads with no fixed order: the end comes at a point that moves from "while reader mode
        // goes on" to "after the start answered". For every order: the start answers one time; when it
        // gave a session, that session sends one sessionEnded; when it did not, there is no event; reader
        // mode and the listener are off at the end.
        int answered = 0;
        int refused = 0;
        for (int i = 0; i < 4000 && (i < 800 || answered == 0 || refused == 0); i++) {
            setUp();
            final CountDownLatch go = new CountDownLatch(1);
            final AtomicBoolean ready = new AtomicBoolean(false);
            final int mainSpin = (i % 16) * 60;
            final int enderSpin = ((i / 16) % 16) * 60;
            final NFCTransportCore running = core;
            Thread ender = new Thread(() -> {
                try {
                    go.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    return;
                }
                ready.set(true);
                spin(enderSpin);
                running.end(NFCTransportSessionEnd.APP, null);
            });
            ender.start();
            host.onEnable = () -> {
                go.countDown();
                // no sleep: both threads run from here
                long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
                while (!ready.get() && System.nanoTime() < until) {
                    Thread.yield();
                }
                spin(mainSpin);
            };
            FakeReply reply = start();
            ender.join(10000);
            assertFalse(ender.isAlive());
            host.runModules();

            assertEquals("run " + i, 1, reply.calls);
            if (reply.value != null) {
                answered += 1;
                assertEquals("run " + i, Arrays.asList("sessionEnded:app"), host.eventTypes());
                assertEquals("run " + i, reply.value.get("sessionId"), host.events.get(0).get("sessionId"));
            } else {
                refused += 1;
                assertEquals("run " + i, "NO_SESSION", reply.code());
                assertTrue("run " + i + ": " + host.eventTypes(), host.events.isEmpty());
            }
            assertEquals("run " + i, "disable", last(host.reader));
            assertFalse("run " + i, host.listener);
            assertEquals("run " + i, false, status().get("sessionActive"));
            assertEquals("run " + i, 0, core.ioLock().getHoldCount());
            assertTrue("run " + i + ": " + violations, violations.isEmpty());
        }
        System.out.println("start and end at the same time: " + answered + " starts answered, " + refused + " refused");
        // both orders were there: the test did what its name says
        assertTrue("no start was answered before the end", answered > 0);
        assertTrue("no end came before the answer of the start", refused > 0);
    }

    private static volatile long spinSink;

    /** A short time without a sleep and without a clock call. */
    private static void spin(int turns) {
        long sum = 0;
        for (int n = 0; n < turns; n++) {
            sum += n ^ (sum << 1);
        }
        spinSink = sum;
    }

    /* Tag ==================================================================== */

    @Test
    public void aTagIsConnectedAndReported() {
        start(8000, 3000);
        FakeLink link = tag();

        assertEquals(Arrays.asList("connect", "setTimeout"), link.calls);
        assertEquals(8000, link.timeout);
        assertEquals(Arrays.asList("tagFound"), host.eventTypes());
        assertEquals("iso7816", ((Map<?, ?>) host.events.get(0).get("tag")).get("type"));
        Map<String, Object> status = status();
        assertEquals(true, status.get("tagConnected"));
        assertEquals(true, status.get("tagAvailable"));
        assertEquals("04A1B2C3D4E5F6", ((Map<?, ?>) status.get("tag")).get("uid"));
    }

    @Test
    public void aTagWithoutIsoDepIsATagWithoutCommands() {
        start();
        final Object found = new Object();
        core.tagDiscovered(found, null, () -> info("mifare"));
        assertEquals(true, status().get("tagConnected"));
        assertEquals(true, status().get("tagAvailable"));
        assertEquals("TAG_NOT_SUPPORTED", code(core.exchange(SELECT, false)));
        final AtomicReference<Object> given = new AtomicReference<>();
        assertNull(core.ndef("ndefRead", given::set));
        assertTrue(given.get() == found);
    }

    @Test
    public void aTagThatThrowsWhenItIsFoundIsAnEventNotACrash() {
        start();

        FakeLink dead = new FakeLink();
        dead.outOfDate = true;
        core.tagDiscovered(new Object(), dead, () -> info("iso7816"));
        assertEquals(Arrays.asList("tagConnectFailed"), host.eventTypes());
        Map<?, ?> error = (Map<?, ?>) host.events.get(0).get("error");
        assertEquals("NATIVE_ERROR", error.get("code"));
        assertEquals("connect", ((Map<?, ?>) error.get("userInfo")).get("stage"));
        assertEquals("java.lang.SecurityException", ((Map<?, ?>) error.get("userInfo")).get("exception"));
        assertEquals(false, status().get("tagConnected"));

        // the tag information asks the NFC service too
        FakeLink link = new FakeLink();
        core.tagDiscovered(new Object(), link, () -> {
            throw new SecurityException("Tag is out of date");
        });
        assertEquals("tagConnectFailed", host.eventTypes().get(1));
        assertEquals("describe", ((Map<?, ?>) ((Map<?, ?>) host.events.get(1).get("error")).get("userInfo")).get("stage"));
        assertTrue(link.calls.contains("close"));
        assertEquals(false, status().get("tagConnected"));
    }

    @Test
    public void noTagWithoutASessionAndNoTagOfASessionThatEnded() {
        core.tagDiscovered(new Object(), new FakeLink(), () -> info("iso7816"));
        assertTrue(host.events.isEmpty());

        start();
        core.end(NFCTransportSessionEnd.APP, null);
        FakeLink late = new FakeLink();
        core.tagDiscovered(new Object(), late, () -> info("iso7816"));
        assertEquals(Arrays.asList("sessionEnded:app"), host.eventTypes());
        assertTrue(late.calls.isEmpty());
    }

    @Test
    public void aTagFoundWhileTheTangemSdkHasTheReaderIsNotTouched() {
        start();
        host.tangemStart(null);
        final FakeLink link = new FakeLink();
        host.off(() -> core.tagDiscovered(new Object(), link, () -> info("iso7816")));
        host.runModules();
        assertTrue(link.calls.toString(), link.calls.isEmpty());
        assertEquals(Arrays.asList("sessionEnded:otherSession"), host.eventTypes());
    }

    @Test
    public void aSessionThatEndsWhileATagConnectsDoesNotKeepTheTag() {
        // at each of the three points: in connect(), in the tag information, and in a tag information that throws
        for (final String point : new String[]{"connect", "describe", "describe throws"}) {
            setUp();
            start();
            log.clear();
            final FakeLink link = new FakeLink();
            if (point.equals("connect")) {
                link.onConnect = () -> core.end(NFCTransportSessionEnd.APP, null);
            }
            // the binder thread
            host.off(() -> core.tagDiscovered(new Object(), link, () -> {
                if (!point.equals("connect")) {
                    core.end(NFCTransportSessionEnd.APP, null);
                }
                if (point.equals("describe throws")) {
                    throw new SecurityException("Tag is out of date");
                }
                return info("iso7816");
            }));
            // not closed with the state lock, and not before the modules thread looked at the Tangem state
            assertFalse(point, link.calls.contains("close"));
            host.runModules();

            // no tagFound and no tagConnectFailed for a session that is no more
            assertEquals(point, Arrays.asList("sessionEnded:app"), host.eventTypes());
            assertTrue(point + ": " + link.calls, link.calls.contains("close"));
            assertEquals(point, false, status().get("tagConnected"));
            assertEquals(point, "disable", last(host.reader));
        }
    }

    @Test
    public void aSessionThatEndsForTheTangemSdkWhileATagConnectsLeavesThatTagAlone() {
        start();
        final FakeLink link = new FakeLink();
        link.onConnect = () -> core.end(NFCTransportSessionEnd.APP, null);
        host.off(() -> core.tagDiscovered(new Object(), link, () -> info("iso7816")));
        // the start of the Tangem module is on the modules thread before the rest of that end
        host.tangemStart(null);
        host.runModules();

        assertFalse("the Tangem SDK can have this card now: " + link.calls, link.calls.contains("close"));
        assertTrue(host.readerAfterTangem().isEmpty());
        assertEquals(Arrays.asList("sessionEnded:otherSession"), host.eventTypes());
    }

    /* The crash path of Android 13 and later: a tag that is out of date ============================================ */

    @Test
    public void theStatusOfATagThatIsOutOfDateDoesNotThrow() {
        start();
        FakeLink link = tag();

        // the card is taken away during an exchange: that failure is a value
        link.transceiveThrows = new IOException("Transceive failed");
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, false)));
        // the tag stays stored, and from now on the tag object throws for every call
        link.outOfDate = true;

        // JS calls waitForTag(), isSupported(), isEnabled() or the status poll: all of them are the status
        Map<String, Object> status = status();
        assertEquals(true, status.get("sessionActive"));
        assertEquals(false, status.get("tagAvailable"));
        // a tag that throws is gone: it is released
        assertEquals(false, status.get("tagConnected"));
        assertNull(status.get("tag"));
        assertEquals("NO_TAG", code(core.exchange(SELECT, false)));

        // and again, with nothing stored
        assertEquals(false, status().get("tagConnected"));
    }

    @Test
    public void everyCallWithATagThatIsOutOfDateGivesAValue() {
        start();
        FakeLink link = tag();
        link.outOfDate = true;

        Object exchange = core.exchange(SELECT, false);
        assertEquals("NATIVE_ERROR", code(exchange));
        assertEquals("java.lang.SecurityException", ((NFCTransportFailure) exchange).facts.get("exception"));
        assertEquals("transceive", ((NFCTransportFailure) exchange).facts.get("stage"));
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, true)));

        // an NDEF call closes and opens the ISO-DEP connection
        assertNull(core.ndef("ndefRead", (tag) -> {
        }));

        // restartPolling and the end of the session close it
        FakeReply restart = new FakeReply("restart");
        core.restartPolling(restart);
        assertNull(restart.failure);
        assertTrue(link.calls.contains("close"));

        FakeLink again = tag();
        again.outOfDate = true;
        assertTrue(core.end(NFCTransportSessionEnd.APP, null));
        assertEquals("sessionEnded:app", last(host.eventTypes()));
        assertTrue(again.calls.contains("close"));
    }

    @Test
    public void aNewTagAfterATagThatIsOutOfDate() {
        start();
        FakeLink old = tag();
        old.outOfDate = true;
        FakeLink next = tag();
        assertEquals(true, status().get("tagAvailable"));
        assertTrue(code(core.exchange(SELECT, false)).startsWith("OK "));
        assertTrue(next.calls.contains("transceive"));
    }

    /* Exchange ==================================================================== */

    @Test
    public void anExchangeGivesDataAndStatusWordAsHex() {
        start(7000, 3000);
        FakeLink link = tag();
        byte[] response = new byte[302];
        response[300] = (byte) 0x90;
        link.response = response;

        Object result = core.exchange(SELECT, false);
        assertTrue(result instanceof String);
        assertEquals(604, ((String) result).length());
        assertTrue(((String) result).endsWith("9000"));
        // the long time limit for the asynchronous call
        assertEquals(7000, link.timeout);
    }

    @Test
    public void theChecksOfAnExchangeInTheirOrder() {
        assertEquals("INVALID_APDU", code(core.exchange("00A404", false)));
        assertEquals("INVALID_APDU", code(core.exchange(null, true)));
        assertEquals("NO_SESSION", code(core.exchange(SELECT, false)));
        start();
        assertEquals("INVALID_APDU", code(core.exchange("zz", false)));
        assertEquals("NO_TAG", code(core.exchange(SELECT, false)));

        FakeLink link = tag();
        link.max = 12;
        Object tooLong = core.exchange(SELECT, false);
        assertEquals("APDU_TOO_LONG", code(tooLong));
        assertEquals(13, ((NFCTransportFailure) tooLong).facts.get("length"));
        assertEquals(12, ((NFCTransportFailure) tooLong).facts.get("maxTransceiveLength"));
        assertFalse(link.calls.contains("transceive"));

        link.max = 65279;
        link.response = new byte[]{0x6A};
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, false)));
        link.response = null;
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, false)));
    }

    @Test
    public void aFailedExchangeTellsTheTimeItTookAndItsLimit() {
        start(5000, 2000);
        FakeLink link = tag();
        link.transceiveThrows = new IOException("Transceive failed");

        NFCTransportFailure async = (NFCTransportFailure) core.exchange(SELECT, false);
        assertEquals("java.io.IOException", async.facts.get("exception"));
        assertEquals(5000, async.facts.get("timeoutMs"));
        assertEquals(false, async.facts.get("blocking"));
        assertTrue(((Integer) async.facts.get("elapsedMs")) < 1000);

        NFCTransportFailure blocking = (NFCTransportFailure) core.exchange(SELECT, true);
        assertEquals(true, blocking.facts.get("blocking"));
        // the short limit, less what the wait took
        int limit = (Integer) blocking.facts.get("timeoutMs");
        assertTrue("limit " + limit, limit <= 2000 && limit > 1800);
        assertTrue(link.timeout <= 2000 && link.timeout > 1800);

        // the tag stays the tag of the session: JS decides what the failure means
        assertEquals(true, status().get("tagConnected"));
    }

    /**
     * Issue 616: a Samsung with Android 12 gives an empty answer, and no exception, for an exchange that got no
     * answer in its time limit. That failure has the same time facts as an exception.
     */
    @Test
    public void anEmptyAnswerTellsTheTimeItTookAndItsLimit() {
        start(300, 200);
        FakeLink link = tag();
        link.answerAfterMs = 320;

        link.response = new byte[0];
        NFCTransportFailure async = (NFCTransportFailure) core.exchange(SELECT, false);
        assertEquals("NATIVE_ERROR", async.code);
        assertNull(async.facts.get("exception"));
        assertEquals(0, async.facts.get("responseLength"));
        assertEquals(300, async.facts.get("timeoutMs"));
        assertEquals(false, async.facts.get("blocking"));
        assertTrue(async.facts.get("waitedMs") instanceof Integer);
        int took = (Integer) async.facts.get("elapsedMs");
        assertTrue("took " + took, took >= 300 && took < 3000);

        // no answer at all (null) and one byte: the same facts
        link.response = null;
        NFCTransportFailure none = (NFCTransportFailure) core.exchange(SELECT, false);
        assertEquals(0, none.facts.get("responseLength"));
        assertEquals(300, none.facts.get("timeoutMs"));
        assertTrue(((Integer) none.facts.get("elapsedMs")) >= 300);

        link.answerAfterMs = 0;
        link.response = new byte[]{0x6A};
        NFCTransportFailure oneByte = (NFCTransportFailure) core.exchange(SELECT, false);
        assertEquals(1, oneByte.facts.get("responseLength"));
        assertEquals(300, oneByte.facts.get("timeoutMs"));
        // an answer that came at once: far below the limit
        assertTrue(((Integer) oneByte.facts.get("elapsedMs")) < 150);

        // the blocking call: its own (shorter) limit, less what the wait took
        link.answerAfterMs = 220;
        link.response = new byte[0];
        NFCTransportFailure blocking = (NFCTransportFailure) core.exchange(SELECT, true);
        assertEquals("NATIVE_ERROR", blocking.code);
        assertEquals(true, blocking.facts.get("blocking"));
        int limit = (Integer) blocking.facts.get("timeoutMs");
        assertTrue("limit " + limit, limit <= 200 && limit > 100);
        assertTrue(((Integer) blocking.facts.get("elapsedMs")) >= 200);

        // the tag stays the tag of the session, and the next exchange is a normal one
        assertEquals(true, status().get("tagConnected"));
        link.answerAfterMs = 0;
        link.response = new byte[]{(byte) 0x90, 0x00};
        assertTrue(code(core.exchange(SELECT, false)).startsWith("OK "));
    }

    @Test
    public void theBlockingCallDoesNotWaitLongerThanItsLimitForAnotherExchange() throws Exception {
        start(60000, 300);
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);

        // an asynchronous exchange holds the tag
        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));

        long started = System.nanoTime();
        Object blocked = core.exchange(SELECT, true);
        long took = (System.nanoTime() - started) / 1000000;

        assertEquals("SYNC_TIMEOUT", code(blocked));
        assertEquals(300, ((NFCTransportFailure) blocked).facts.get("timeoutMs"));
        assertTrue("waited " + took + " ms", took >= 280 && took < 3000);

        link.hold.countDown();
        busy.join(10000);
        assertTrue(code(first.get()).startsWith("OK "));
    }

    @Test
    public void theBlockingCallGivesTheExchangeOnlyTheTimeThatIsLeft() throws Exception {
        start(60000, 2000);
        final FakeLink link = tag();
        final CountDownLatch hold = new CountDownLatch(1);
        link.hold = hold;

        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));
        // the first exchange ends after 400 ms
        new Thread(() -> {
            try {
                Thread.sleep(400);
            } catch (InterruptedException e) {
                // the test ends
            }
            hold.countDown();
        }).start();

        Object second = core.exchange(SELECT, true);
        busy.join(10000);
        assertTrue(code(second), code(second).startsWith("OK "));
        // 2000 for the wait and the exchange together: about 1600 were left for the exchange
        assertTrue("timeout " + link.timeout, link.timeout <= 1650 && link.timeout >= 500);
    }

    @Test
    public void anExchangeThatWaitedDoesNotOpenATagThatWasReleasedMeanwhile() throws Exception {
        start(60000, 3000);
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);

        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));

        // a second exchange has the tag in its hand and waits for the first
        final AtomicReference<Object> second = new AtomicReference<>();
        Thread waiting = new Thread(() -> second.set(core.exchange(SELECT, false)));
        waiting.start();
        waitFor("the second exchange waits for the first", () -> core.ioLock().hasQueuedThreads());

        // polling starts again: the tag is released and closed
        FakeReply restart = new FakeReply("restart");
        core.restartPolling(restart);
        assertNotNull(restart.value);
        link.calls.clear();
        link.transceiveThrows = new IOException("closed");
        link.hold.countDown();
        busy.join(10000);
        waiting.join(10000);

        assertEquals("NO_TAG", code(second.get()));
        assertFalse("a released tag must not be connected again: " + link.calls, link.calls.contains("connect"));
        assertFalse(link.calls.contains("transceive"));
    }

    /* No call that can wait for an exchange on the UI thread or the modules thread ================================ */

    @Test
    public void theStatusDuringAnExchangeDoesNotAskTheTag() throws Exception {
        start(60000, 3000);
        final FakeLink link = tag();
        assertEquals(true, status().get("tagAvailable"));
        assertTrue("with no exchange the tag is asked", link.calls.contains("isConnected"));

        link.hold = new CountDownLatch(1);
        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));
        link.calls.clear();

        Map<String, Object> during = status();
        // the last answer of the tag
        assertEquals(true, during.get("tagAvailable"));
        assertEquals(true, during.get("tagConnected"));
        assertEquals(true, during.get("sessionActive"));
        assertFalse("the NFC service must not be asked during an exchange: " + link.calls, link.calls.contains("isConnected"));

        link.hold.countDown();
        busy.join(10000);
        assertTrue(code(first.get()).startsWith("OK "));
        assertEquals(true, status().get("tagAvailable"));
        assertTrue(link.calls.contains("isConnected"));
    }

    @Test
    public void anEndOnTheUiThreadDuringAnExchangeMakesNoCallAndDoesNotWait() throws Exception {
        start(60000, 3000);
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);
        // the NFC service makes close() wait for the exchange
        link.closeWaitsForHold = true;
        closeOffThreadOnly = true;
        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));
        link.calls.clear();
        host.reader.clear();

        // Home during an exchange without an answer: onHostPause on the UI thread
        long started = System.nanoTime();
        host.off(() -> core.end(NFCTransportSessionEnd.BACKGROUND, null));
        long took = (System.nanoTime() - started) / 1000000;
        // the core of this test would wait 10 seconds for a close
        assertTrue("the UI thread waited " + took + " ms", took < 3000);
        assertTrue("no call into the tag on the UI thread: " + link.calls, link.calls.isEmpty());
        assertTrue(host.reader.isEmpty());

        link.hold.countDown();
        busy.join(10000);
        host.runModules();
        assertEquals(Arrays.asList("disable"), host.reader);
        assertEquals("sessionEnded:background", last(host.eventTypes()));
        waitFor("the close of the tag", () -> link.calls.contains("close"));
    }

    @Test
    public void endSessionDuringAnExchangeWaitsForTheCloseForAShortTimeOnly() throws Exception {
        core = new NFCTransportCore(host, 300);
        start(60000, 3000);
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);
        link.closeWaitsForHold = true;
        closeOffThreadOnly = true;
        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));
        host.reader.clear();

        // the modules thread: every module call of the app waits for it
        FakeReply reply = new FakeReply("end");
        long started = System.nanoTime();
        core.end(NFCTransportSessionEnd.APP, null, reply);
        long took = (System.nanoTime() - started) / 1000000;
        assertTrue("endSession took " + took + " ms", took >= 280 && took < 5000);
        assertEquals(true, reply.value.get("ended"));
        assertEquals(Arrays.asList("disable"), host.reader);
        assertEquals("sessionEnded:app", last(host.eventTypes()));

        // the status and a new start do not wait for that close either
        started = System.nanoTime();
        assertEquals(false, status().get("sessionActive"));
        FakeReply next = start();
        assertNotNull(next.value);
        took = (System.nanoTime() - started) / 1000000;
        assertTrue("the status and the start took " + took + " ms", took < 3000);

        link.hold.countDown();
        busy.join(10000);
        waitFor("the close of the tag ends", () -> !link.connected);
    }

    /* Polling ==================================================================== */

    @Test
    public void restartPollingClosesTheTagAndSwitchesReaderModeOffAndOn() {
        start();
        FakeLink link = tag();
        host.reader.clear();
        log.clear();
        closeOffThreadOnly = true;

        FakeReply reply = new FakeReply("restart");
        core.restartPolling(reply);
        assertEquals(Arrays.asList("tag:close", "reader:disable", "reader:enable", "reply:restart:resolve"), log);
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertEquals(false, status().get("tagConnected"));
        assertNotNull(reply.value);
        assertTrue(host.listener);
        assertFalse(link.connected);
    }

    @Test
    public void restartPollingFromAnotherThreadRunsOnTheModulesThread() {
        start();
        host.reader.clear();
        final FakeReply reply = new FakeReply("restart");
        host.off(() -> core.restartPolling(reply));
        assertEquals(0, reply.calls);
        assertTrue(host.reader.isEmpty());
        host.runModules();
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertNotNull(reply.value);
    }

    @Test
    public void restartPollingOfASessionThatEndedTouchesNothing() {
        FakeReply none = new FakeReply("none");
        core.restartPolling(none);
        assertEquals("NO_SESSION", none.code());

        start();
        host.reader.clear();
        final FakeReply reply = new FakeReply("restart");
        host.off(() -> core.restartPolling(reply));
        core.end(NFCTransportSessionEnd.APP, null);
        host.runModules();
        assertEquals("NO_SESSION", reply.code());
        // only the "off" of the end
        assertEquals(Arrays.asList("disable"), host.reader);
    }

    @Test
    public void restartPollingWhenTheTangemSdkTookTheReaderOnTheWayToTheModulesThread() {
        start();
        host.reader.clear();
        final FakeReply reply = new FakeReply("restart");
        host.off(() -> core.restartPolling(reply));
        host.tangemStart(null);
        host.runModules();
        assertEquals("OTHER_SESSION_ACTIVE", reply.code());
        assertTrue(host.reader.toString(), host.readerAfterTangem().isEmpty());
        assertEquals("sessionEnded:otherSession", last(host.eventTypes()));
    }

    @Test
    public void restartPollingWhenReaderModeDoesNotComeBackEndsTheSession() {
        start();
        tag();
        host.reader.clear();
        log.clear();
        host.enableThrows = new IllegalStateException("no activity");

        FakeReply reply = new FakeReply("restart");
        core.restartPolling(reply);

        // reader mode is off: a session without a reader is no session. The event has the failure.
        assertEquals("NATIVE_ERROR", reply.code());
        assertEquals("restartPolling", reply.failure.facts.get("stage"));
        assertEquals(1, reply.calls);
        assertEquals(Arrays.asList("tag:close", "reader:disable", "reader:disable", "event:sessionEnded:failed", "reply:restart:reject:NATIVE_ERROR"), log);
        Map<?, ?> error = (Map<?, ?>) last(host.events).get("error");
        assertEquals("NATIVE_ERROR", error.get("code"));
        assertEquals("java.lang.IllegalStateException", ((Map<?, ?>) error.get("userInfo")).get("exception"));
        assertEquals(false, status().get("sessionActive"));
        assertFalse(host.listener);
        host.tick();
        assertEquals(0, host.looks());

        host.enableThrows = null;
        FakeReply next = start();
        assertEquals(2, next.value.get("sessionId"));
    }

    /* NDEF ==================================================================== */

    @Test
    public void anNdefCallHasTheTagWithoutItsIsoDepConnectionAndGivesItBack() {
        start(9000, 3000);
        final FakeLink link = tag();
        link.calls.clear();

        final AtomicBoolean ran = new AtomicBoolean(false);
        assertNull(core.ndef("ndefRead", (tag) -> {
            // Android has one connection to a tag at a time
            assertFalse(link.connected);
            assertTrue(core.ioLock().isHeldByCurrentThread());
            ran.set(true);
        }));
        assertTrue(ran.get());
        assertTrue(link.connected);
        assertEquals(9000, link.timeout);
        assertFalse(core.ioLock().isLocked());
        // as on iOS: the next waitForTag gives this tag at once
        assertEquals(true, status().get("tagAvailable"));
        assertTrue(code(core.exchange(SELECT, false)).startsWith("OK "));
    }

    @Test
    public void aTagThatLeftDuringAnNdefCallIsNotAvailable() {
        start();
        final FakeLink link = tag();
        assertNull(core.ndef("ndefRead", (tag) -> link.outOfDate = true));
        assertEquals(false, status().get("tagAvailable"));
    }

    @Test
    public void theChecksOfAnNdefCall() {
        TagWorkCount work = new TagWorkCount();
        assertEquals("NO_SESSION", ndefCode(core.ndef("ndefRead", work)));
        start();
        NFCTransportFailure none = core.ndef("ndefWrite", work);
        assertEquals("NO_TAG", ndefCode(none));
        assertEquals("ndefWrite", none.facts.get("stage"));
        assertEquals(0, work.runs);

        FakeLink link = tag();
        // what the work throws is the failure of the call, and the ISO-DEP connection comes back
        NFCTransportFailure thrown = core.ndef("ndefWrite", (tag) -> {
            throw new IOException("Tag was lost");
        });
        assertEquals("NATIVE_ERROR", ndefCode(thrown));
        assertEquals("java.io.IOException", thrown.facts.get("exception"));
        assertEquals("ndefWrite", thrown.facts.get("stage"));
        assertTrue(link.connected);
        assertFalse(core.ioLock().isLocked());
    }

    private static class TagWorkCount implements NFCTransportCore.TagWork {
        int runs = 0;

        @Override
        public void run(Object tag) {
            runs += 1;
        }
    }

    @Test
    public void anNdefCallThatWaitedForAnExchangeAsksForTheSessionAgain() throws Exception {
        start(60000, 3000);
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);
        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(10, TimeUnit.SECONDS));

        final TagWorkCount work = new TagWorkCount();
        final AtomicReference<String> result = new AtomicReference<>();
        Thread ndef = new Thread(() -> result.set(ndefCode(core.ndef("ndefRead", work))));
        ndef.start();
        waitFor("the NDEF call waits for the exchange", () -> core.ioLock().hasQueuedThreads());

        // the session ends while the NDEF call waits
        core.end(NFCTransportSessionEnd.APP, null);
        link.calls.clear();
        link.hold.countDown();
        busy.join(10000);
        ndef.join(10000);

        assertEquals("NO_SESSION", result.get());
        assertEquals(0, work.runs);
        assertFalse("the tag of a session that ended must not be opened: " + link.calls, link.calls.contains("connect"));
    }

    @Test
    public void anNdefCallDoesNotOpenATagThatWasReleasedDuringTheCall() {
        start();
        final FakeLink link = tag();
        assertNull(core.ndef("ndefRead", (tag) -> {
            // polling starts again during the NDEF call: the tag is released
            link.calls.clear();
            core.restartPolling(new FakeReply("restart"));
        }));
        assertFalse("a released tag must not be connected again: " + link.calls, link.calls.contains("connect"));
        assertEquals(false, status().get("tagConnected"));
    }
}
