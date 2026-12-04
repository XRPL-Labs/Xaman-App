package libs.tangem;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.tangem.RNTangemSdk.TangemNfcSession;

import org.junit.Test;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.tangem.*'
 *
 * Issue 651: the app stopped at activity pause after a Tangem card session ("Receiver not registered",
 * NfcManager.onStop called from RNTangemSdkModule.onHostPause).
 *
 * The class under test is TangemNfcSession of the module tangem-sdk-react-native (it comes with
 * patches/tangem-sdk-react-native+2.3.1.patch): the state of the NFC manager of the Tangem SDK and the
 * one lock of the module. The fake manager here does what NfcManager 3.7.2 does (read from its byte
 * code): onStart = register the receiver, reader mode on, set the listener; onStop = unregister the
 * receiver (throws when there is none), end the reader session, reader mode off, clear the listener;
 * each of them stops at the first step that throws.
 *
 * Each case also runs on `Before`, a copy of the logic that the module had before the fix. The cases
 * must fail there: that is the proof that they find the fault.
 *
 * What these tests cannot show: the Android side (the real NfcManager, the NFC service, the activity).
 * That needs a phone with a card.
 */
public class TangemNfcSessionTest {
    /* The fake NFC manager ======================================================= */

    private static final String START_REGISTER = "onStart:registerReceiver";
    private static final String START_READER = "onStart:enableReaderMode";
    private static final String STOP_SESSION = "onStop:reader.stopSession";
    private static final String STOP_READER = "onStop:disableReaderMode";
    private static final String ONLY_SESSION = "reader.stopSession";
    private static final String ONLY_READER = "disableReaderMode";
    private static final String ONLY_LISTENER = "listener = null";
    private static final String DESTROY = "onDestroy";

    private static class FakeManager implements TangemNfcSession.Manager {
        final String name;
        // what the SDK and Android would hold
        volatile boolean receiver;
        volatile boolean readerMode;
        volatile boolean listener;
        volatile boolean destroyed;
        // rules that the caller broke, and what the manager was asked
        final List<String> broken = Collections.synchronizedList(new ArrayList<String>());
        final AtomicInteger starts = new AtomicInteger();
        final AtomicInteger stops = new AtomicInteger();
        final AtomicInteger readerSessionEnds = new AtomicInteger();
        private final AtomicInteger inside = new AtomicInteger();
        // a step that throws: at the n-th call of onStart / onStop (0 = at every call)
        volatile String throwAt;
        volatile int throwAtCall;
        // a second step that throws, at every call
        volatile String throwAlso;
        // the next onStop may find no receiver: Android took it away with a destroyed activity
        volatile boolean receiverTakenAway;
        // onStart threw before it registered the receiver: the onStop that takes the start back finds none
        private volatile boolean startFailedBeforeReceiver;
        // runs at the start of a step, on the thread of the caller
        volatile String hookAt;
        volatile Runnable hook;

        FakeManager(String name) {
            this.name = name;
        }

        private void step(String step, int call) {
            Runnable run = hook;
            if (run != null && step.equals(hookAt)) {
                run.run();
            }
            if (step.equals(throwAt) && (throwAtCall == 0 || throwAtCall == call)) {
                throw new IllegalStateException(step + " throws");
            }
            if (step.equals(throwAlso)) {
                throw new IllegalStateException(step + " throws too");
            }
        }

        private void enter(String call) {
            if (inside.incrementAndGet() != 1) {
                broken.add(call + " while another call to the manager runs");
            }
        }

        @Override
        public void start() {
            enter("onStart");
            try {
                int call = starts.incrementAndGet();
                if (listener) {
                    broken.add("onStart on a started manager");
                }
                startFailedBeforeReceiver = true;
                step(START_REGISTER, call);
                startFailedBeforeReceiver = false;
                receiver = true;
                step(START_READER, call);
                readerMode = true;
                listener = true;
            } finally {
                inside.decrementAndGet();
            }
        }

        @Override
        public void stop() {
            enter("onStop");
            try {
                int call = stops.incrementAndGet();
                boolean excused = startFailedBeforeReceiver || receiverTakenAway;
                startFailedBeforeReceiver = false;
                receiverTakenAway = false;
                if (!receiver) {
                    // the exception of the crash report
                    if (!excused) {
                        broken.add("onStop with no receiver");
                    }
                    throw new IllegalArgumentException("Receiver not registered: " + name);
                }
                receiver = false;
                step(STOP_SESSION, call);
                readerSessionEnds.incrementAndGet();
                step(STOP_READER, call);
                readerMode = false;
                listener = false;
            } finally {
                inside.decrementAndGet();
            }
        }

        @Override
        public void endReaderSession() {
            step(ONLY_SESSION, 0);
            readerSessionEnds.incrementAndGet();
        }

        @Override
        public void readerModeOff() {
            step(ONLY_READER, 0);
            readerMode = false;
        }

        @Override
        public void clearListener() {
            step(ONLY_LISTENER, 0);
            listener = false;
        }

        @Override
        public void destroy() {
            step(DESTROY, 0);
            destroyed = true;
        }

        boolean on() {
            return receiver && readerMode && listener;
        }

        boolean off() {
            return !receiver && !readerMode && !listener;
        }

        String state() {
            return "receiver=" + receiver + " readerMode=" + readerMode + " listener=" + listener;
        }
    }

    /* The module, as far as it uses the manager ================================== */

    private interface Module {
        /** "ok", "ALREADY_STARTED" or "rejected: ..." */
        String startSession();

        /** "ok", "ALREADY_STOPPED" or "rejected: ..." */
        String stopSession();

        void onHostResume();

        void onHostPause();

        void onHostDestroy();

        boolean sessionStarted();
    }

    /** RNTangemSdkModule after the fix: it gives every call to TangemNfcSession. */
    private static class After implements Module {
        final TangemNfcSession session;
        // every call to the manager that threw, and the ones that the app gets a report of
        final List<String> reported = Collections.synchronizedList(new ArrayList<String>());
        final List<String> firstReports = Collections.synchronizedList(new ArrayList<String>());

        After(FakeManager manager) {
            session = new TangemNfcSession((step, ex, first) -> {
                reported.add(step);
                if (first) {
                    firstReports.add(step + " " + ex.getClass().getSimpleName());
                }
                return kotlin.Unit.INSTANCE;
            });
            session.attach(manager);
        }

        @Override
        public String startSession() {
            try {
                return session.startSession() ? "ok" : "ALREADY_STARTED";
            } catch (Exception ex) {
                return "rejected: " + ex.getMessage();
            }
        }

        @Override
        public String stopSession() {
            TangemNfcSession.Stopped stopped = session.stopSession();
            if (!stopped.wasStarted) {
                return "ALREADY_STOPPED";
            }
            return stopped.failure == null ? "ok" : "rejected: " + stopped.failure.getMessage();
        }

        @Override
        public void onHostResume() {
            session.hostResume();
        }

        @Override
        public void onHostPause() {
            session.hostPause();
        }

        @Override
        public void onHostDestroy() {
            session.hostDestroy();
        }

        @Override
        public boolean sessionStarted() {
            return session.getSessionStarted();
        }
    }

    /** RNTangemSdkModule 2.3.1 before the fix (the same lines, with the fake manager). */
    private static class Before implements Module {
        final FakeManager nfcManager;
        boolean sessionStarted;

        Before(FakeManager manager) {
            nfcManager = manager;
        }

        @Override
        public String startSession() {
            try {
                if (sessionStarted) {
                    return "ALREADY_STARTED";
                }
                nfcManager.start();
                sessionStarted = true;
                return "ok";
            } catch (Exception ex) {
                return "rejected: " + ex.getMessage();
            }
        }

        @Override
        public String stopSession() {
            try {
                if (!sessionStarted) {
                    return "ALREADY_STOPPED";
                }
                nfcManager.stop();
                sessionStarted = false;
                return "ok";
            } catch (Exception ex) {
                return "rejected: " + ex.getMessage();
            }
        }

        @Override
        public void onHostResume() {
            if (sessionStarted) {
                nfcManager.start();
            }
        }

        @Override
        public void onHostPause() {
            if (sessionStarted && nfcManager.listener) {
                nfcManager.stop();
            }
        }

        @Override
        public void onHostDestroy() {
            nfcManager.destroy();
        }

        @Override
        public boolean sessionStarted() {
            return sessionStarted;
        }
    }

    private interface Maker {
        Module make(FakeManager manager);
    }

    private static final Maker AFTER = After::new;
    private static final Maker BEFORE = Before::new;

    private interface Case {
        void run(Maker maker) throws Exception;
    }

    /** The case passes with the fix and fails on the logic before it. */
    private static void fixes(Case scenario) throws Exception {
        scenario.run(AFTER);
        Throwable failure = null;
        try {
            scenario.run(BEFORE);
        } catch (AssertionError | RuntimeException expected) {
            failure = expected;
        }
        assertNotNull("the case must fail on the logic before the fix", failure);
    }

    /* Cause 1: a step of onStop() throws after the receiver is gone ============== */

    @Test
    public void aStopThatThrowsAfterTheReceiverIsGoneThenPause() throws Exception {
        for (String step : Arrays.asList(STOP_SESSION, STOP_READER)) {
            fixes(maker -> {
                FakeManager manager = new FakeManager("m");
                Module module = maker.make(manager);
                assertEquals("ok", module.startSession());
                manager.throwAt = step;
                manager.throwAtCall = 1;

                // JavaScript stops the session: the manager throws part way
                assertEquals(step, "ok", module.stopSession());
                assertFalse(step, module.sessionStarted());
                assertTrue(step + ": " + manager.state(), manager.off());

                // Home: this was the crash (onStop again, "Receiver not registered")
                module.onHostPause();
                module.onHostResume();
                assertTrue(step + ": " + manager.state(), manager.off());
                assertEquals(step, Collections.emptyList(), manager.broken);
                assertEquals(step, 1, manager.stops.get());

                // and the next session works
                assertEquals(step, "ok", module.startSession());
                assertTrue(step, manager.on());
            });
        }
    }

    @Test
    public void aPauseThatThrowsPartWayDoesNotLeaveThePause() throws Exception {
        for (String step : Arrays.asList(STOP_SESSION, STOP_READER)) {
            fixes(maker -> {
                FakeManager manager = new FakeManager("m");
                Module module = maker.make(manager);
                assertEquals("ok", module.startSession());
                manager.throwAt = step;
                manager.throwAtCall = 1;

                module.onHostPause();
                assertTrue(step + ": " + manager.state(), manager.off());
                assertTrue(step, module.sessionStarted());

                module.onHostResume();
                assertTrue(step + ": " + manager.state(), manager.on());
                module.onHostPause();
                assertTrue(step, manager.off());
                assertEquals(step, Collections.emptyList(), manager.broken);
            });
        }
    }

    @Test
    public void theStepsThatAreLeftAreDoneOneByOne() {
        FakeManager manager = new FakeManager("m");
        After module = new After(manager);
        assertEquals("ok", module.startSession());
        manager.throwAt = STOP_SESSION;

        assertEquals("ok", module.stopSession());
        // onStop threw at its second step; the session end, the reader and the listener were done after it
        assertEquals(1, manager.stops.get());
        assertEquals(1, manager.readerSessionEnds.get());
        assertTrue(manager.state(), manager.off());
        assertEquals(Collections.singletonList("onStop"), module.reported);
    }

    @Test
    public void aStepThatCannotBeDoneAtAllRejectsButTheSessionIsOver() {
        for (String step : Arrays.asList(ONLY_SESSION, ONLY_READER, ONLY_LISTENER)) {
            FakeManager manager = new FakeManager("m");
            After module = new After(manager);
            assertEquals("ok", module.startSession());
            // onStop throws at its second step, and then the single step throws too
            manager.throwAt = STOP_SESSION;
            manager.throwAlso = step;

            assertEquals(step, "rejected: " + STOP_SESSION + " throws", module.stopSession());
            assertFalse(step, module.sessionStarted());
            assertFalse(step, module.session.getManagerStarted());
            assertFalse(step, manager.receiver);
            // the other single steps were still done
            if (!ONLY_READER.equals(step)) {
                assertFalse(step, manager.readerMode);
            }
            if (!ONLY_LISTENER.equals(step)) {
                assertFalse(step, manager.listener);
            }

            // no second onStop at the pause, and a new session can start
            manager.throwAt = null;
            manager.throwAlso = null;
            module.onHostPause();
            assertEquals(step, 1, manager.stops.get());
            assertEquals(step, Collections.emptyList(), manager.broken);
            assertEquals(step, "ALREADY_STOPPED", module.stopSession());
        }
    }

    @Test
    public void aStepThatThrowsIsReportedOncePerStep() {
        FakeManager manager = new FakeManager("m");
        After module = new After(manager);
        for (int round = 0; round < 3; round++) {
            assertEquals("ok", module.startSession());
            manager.throwAt = STOP_READER;
            assertEquals("ok", module.stopSession());
            manager.throwAt = null;
        }
        manager.throwAt = START_READER;
        assertEquals("rejected: " + START_READER + " throws", module.startSession());
        assertEquals("rejected: " + START_READER + " throws", module.startSession());

        assertEquals(Arrays.asList("onStop", "onStop", "onStop", "onStart", "onStart"), module.reported);
        assertEquals(
                Arrays.asList("onStop IllegalStateException", "onStart IllegalStateException"),
                module.firstReports);
    }

    @Test
    public void aReportThatThrowsChangesNothing() {
        FakeManager manager = new FakeManager("m");
        TangemNfcSession session = new TangemNfcSession((step, ex, first) -> {
            throw new IllegalStateException("the report throws");
        });
        session.attach(manager);
        assertTrue(session.startSession());
        manager.throwAt = STOP_SESSION;
        session.hostPause();
        assertTrue(manager.state(), manager.off());
        assertTrue(session.getSessionStarted());
        assertFalse(session.getManagerStarted());
    }

    /** The crash of the issue, on the logic before the fix: this is what the fix takes away. */
    @Test
    public void beforeTheFixAPauseAfterAFailedStopThrewReceiverNotRegistered() {
        FakeManager manager = new FakeManager("m");
        Module module = BEFORE.make(manager);
        assertEquals("ok", module.startSession());
        manager.throwAt = STOP_READER;
        manager.throwAtCall = 1;

        // the app ignored this answer
        assertEquals("rejected: " + STOP_READER + " throws", module.stopSession());
        assertTrue(module.sessionStarted());
        assertTrue(manager.listener);
        assertFalse(manager.receiver);

        try {
            module.onHostPause();
            fail("the logic before the fix threw here");
        } catch (IllegalArgumentException crash) {
            assertEquals("Receiver not registered: m", crash.getMessage());
        }
    }

    /* Cause 3: a stop while the app is in the background ========================= */

    @Test
    public void aStopInTheBackgroundEndsTheSession() throws Exception {
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            assertEquals("ok", module.startSession());
            module.onHostPause();
            assertTrue(manager.off());

            // a timer of JavaScript, or a screen that closes at the lock
            assertEquals("ok", module.stopSession());
            assertFalse(module.sessionStarted());
            assertEquals(Collections.emptyList(), manager.broken);
            assertEquals(1, manager.stops.get());

            // back in front: no card screen is open, so the reader stays off
            module.onHostResume();
            assertTrue(manager.state(), manager.off());

            // a new scan works at once
            assertEquals("ok", module.startSession());
            assertTrue(manager.on());
        });
    }

    @Test
    public void aStartInTheBackgroundIsNotStartedAgainAtTheResume() throws Exception {
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            module.onHostPause();
            assertEquals("ok", module.startSession());
            module.onHostResume();
            assertEquals(Collections.emptyList(), manager.broken);
            assertEquals(1, manager.starts.get());
            assertTrue(manager.on());
        });
    }

    @Test
    public void pauseAndResumeKeepTheSession() {
        FakeManager manager = new FakeManager("m");
        Module module = AFTER.make(manager);
        assertEquals("ok", module.startSession());
        for (int round = 0; round < 3; round++) {
            module.onHostPause();
            assertTrue(manager.off());
            assertTrue(module.sessionStarted());
            module.onHostResume();
            assertTrue(manager.on());
        }
        // a second resume or pause in a row changes nothing
        module.onHostResume();
        module.onHostPause();
        module.onHostPause();
        assertEquals(Collections.emptyList(), manager.broken);
        assertEquals("ok", module.stopSession());
        assertEquals("ALREADY_STOPPED", module.stopSession());
        assertTrue(manager.off());
    }

    @Test
    public void theAnswersToJavaScriptAreTheSame() {
        FakeManager manager = new FakeManager("m");
        Module module = AFTER.make(manager);
        assertEquals("ALREADY_STOPPED", module.stopSession());
        assertEquals("ok", module.startSession());
        assertEquals("ALREADY_STARTED", module.startSession());
        assertEquals("ok", module.stopSession());
        assertEquals("ALREADY_STOPPED", module.stopSession());
        assertEquals(1, manager.starts.get());
        assertEquals(1, manager.stops.get());
    }

    /* A start that throws ======================================================= */

    @Test
    public void aStartThatThrowsIsTakenBack() throws Exception {
        // the reader step is the one of a phone with NFC off (the SDK opens a dialog on the wrong thread)
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            manager.throwAt = START_READER;
            manager.throwAtCall = 1;

            assertEquals("rejected: " + START_READER + " throws", module.startSession());
            assertFalse(module.sessionStarted());
            assertTrue(manager.state(), manager.off());

            module.onHostPause();
            module.onHostResume();
            assertTrue(manager.off());

            assertEquals("ok", module.startSession());
            assertTrue(manager.on());
            assertEquals("ok", module.stopSession());
            assertTrue(manager.off());
            assertEquals(Collections.emptyList(), manager.broken);
        });
    }

    @Test
    public void aStartThatThrowsBeforeTheReceiverIsRejected() {
        FakeManager manager = new FakeManager("m");
        After module = new After(manager);
        manager.throwAt = START_REGISTER;
        manager.throwAtCall = 1;

        assertEquals("rejected: " + START_REGISTER + " throws", module.startSession());
        assertFalse(module.sessionStarted());
        assertFalse(module.session.getManagerStarted());
        assertTrue(manager.state(), manager.off());
        assertEquals("ok", module.startSession());
        assertTrue(manager.on());
    }

    @Test
    public void aResumeThatCannotStartTheReaderTriesAgainAtTheNextResume() throws Exception {
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            assertEquals("ok", module.startSession());
            module.onHostPause();
            manager.throwAt = START_READER;
            manager.throwAtCall = 2;

            module.onHostResume();
            assertTrue(module.sessionStarted());
            assertTrue(manager.state(), manager.off());

            module.onHostPause();
            module.onHostResume();
            assertTrue(manager.on());
            assertEquals(Collections.emptyList(), manager.broken);
        });
    }

    /* The activity is destroyed, a new one comes ================================== */

    @Test
    public void aDestroyStopsTheManagerFirst() {
        FakeManager manager = new FakeManager("m");
        After module = new After(manager);
        // started in the background: the pause before the destroy was earlier
        module.onHostPause();
        assertEquals("ok", module.startSession());
        assertTrue(manager.on());

        module.onHostDestroy();
        assertTrue(manager.state(), manager.off());
        assertTrue(manager.destroyed);
        assertTrue(module.sessionStarted());
        assertEquals(Collections.emptyList(), manager.broken);
    }

    @Test
    public void aDestroyThatThrowsDoesNotLeaveTheEvent() {
        FakeManager manager = new FakeManager("m");
        After module = new After(manager);
        assertEquals("ok", module.startSession());
        manager.throwAt = DESTROY;
        module.onHostDestroy();
        assertTrue(manager.off());
        assertEquals(Collections.singletonList("onDestroy"), module.reported);
    }

    @Test
    public void aNewManagerForANewActivityKeepsTheSession() {
        FakeManager first = new FakeManager("first");
        After module = new After(first);
        assertEquals("ok", module.startSession());
        module.onHostPause();
        module.onHostDestroy();

        // onHostResume of the module: initSdk() again, then the resume
        FakeManager second = new FakeManager("second");
        module.session.attach(second);
        assertTrue(second.off());
        module.onHostResume();

        assertTrue(first.off());
        assertTrue(second.on());
        assertTrue(module.sessionStarted());
        module.onHostPause();
        assertTrue(second.off());
        module.onHostResume();
        assertEquals("ok", module.stopSession());
        assertTrue(second.off());
        assertEquals(Collections.emptyList(), first.broken);
        assertEquals(Collections.emptyList(), second.broken);
        assertEquals(1, first.stops.get());
    }

    @Test
    public void aNewManagerStopsAStartedOneBeforeIt() {
        FakeManager first = new FakeManager("first");
        After module = new After(first);
        assertEquals("ok", module.startSession());
        assertTrue(first.on());

        FakeManager second = new FakeManager("second");
        module.session.attach(second);
        assertTrue(first.state(), first.off());
        assertFalse(module.session.getManagerStarted());
        assertTrue(module.sessionStarted());

        // the old activity is gone with its receiver: its onStop throws, and nothing is left on
        FakeManager third = new FakeManager("third");
        module.onHostResume();
        assertTrue(second.on());
        second.receiver = false;
        second.receiverTakenAway = true;
        module.session.attach(third);
        assertTrue(second.state(), second.off());
        module.onHostResume();
        assertTrue(third.on());
        assertEquals("ok", module.stopSession());
        assertTrue(third.off());
    }

    @Test
    public void withoutAManagerNothingThrowsInAnEvent() {
        TangemNfcSession session = new TangemNfcSession();
        assertFalse(session.hasManager());
        session.hostResume();
        session.hostPause();
        session.hostDestroy();
        try {
            session.startSession();
            fail("a start with no manager must throw (the module rejects the promise)");
        } catch (IllegalStateException expected) {
            assertEquals("nfcManager is not initialized", expected.getMessage());
        }
        assertFalse(session.getSessionStarted());
        assertFalse(session.stopSession().wasStarted);
    }

    /* Every order ================================================================ */

    private static final String[] EVENTS = {"start", "stop", "pause", "resume"};
    private static final String[][] FAULTS = {
            {null, "0"},
            {START_REGISTER, "1"}, {START_REGISTER, "2"}, {START_REGISTER, "3"},
            {START_READER, "1"}, {START_READER, "2"}, {START_READER, "3"},
            {STOP_SESSION, "1"}, {STOP_SESSION, "2"}, {STOP_SESSION, "3"},
            {STOP_READER, "1"}, {STOP_READER, "2"}, {STOP_READER, "3"},
    };

    /**
     * One run: the events in this order, one manager step that throws once. After every event the
     * manager must be in the state that the events ask for, and no rule of the manager is broken.
     *
     * @return null, or the first thing that is wrong
     */
    private static String runOrder(Maker maker, int[] order, String[] fault) {
        FakeManager manager = new FakeManager("m");
        manager.throwAt = fault[0];
        manager.throwAtCall = Integer.parseInt(fault[1]);
        Module module = maker.make(manager);
        // what must be true, kept by the test
        boolean session = false;
        boolean reader = false;
        StringBuilder done = new StringBuilder();
        for (int index : order) {
            String event = EVENTS[index];
            done.append(event).append(' ');
            String where = done + "(fault " + fault[0] + " at call " + fault[1] + "): ";
            int starts = manager.starts.get();
            try {
                switch (event) {
                    case "start": {
                        String answer = module.startSession();
                        if (session) {
                            if (!"ALREADY_STARTED".equals(answer)) return where + "answer " + answer;
                        } else if (startThrows(manager, starts)) {
                            if (!answer.startsWith("rejected")) return where + "answer " + answer;
                        } else {
                            if (!"ok".equals(answer)) return where + "answer " + answer;
                            session = true;
                            reader = true;
                        }
                        break;
                    }
                    case "stop": {
                        String answer = module.stopSession();
                        if (!session) {
                            if (!"ALREADY_STOPPED".equals(answer)) return where + "answer " + answer;
                        } else {
                            if (!"ok".equals(answer)) return where + "answer " + answer;
                            session = false;
                            reader = false;
                        }
                        break;
                    }
                    case "pause":
                        module.onHostPause();
                        reader = false;
                        break;
                    default:
                        module.onHostResume();
                        if (session && !reader) {
                            reader = !startThrows(manager, starts);
                        }
                        break;
                }
            } catch (RuntimeException ex) {
                return where + "an exception left the module: " + ex;
            }
            if (!manager.broken.isEmpty()) return where + manager.broken;
            if (module.sessionStarted() != session) return where + "sessionStarted " + !session;
            if (reader ? !manager.on() : !manager.off()) return where + manager.state();
        }
        return null;
    }

    // the next onStart is the call that the fault waits for
    private static boolean startThrows(FakeManager manager, int startsBefore) {
        String step = manager.throwAt;
        return (START_REGISTER.equals(step) || START_READER.equals(step))
                && manager.throwAtCall == startsBefore + 1;
    }

    private static int[] orderOf(int number, int length) {
        int[] order = new int[length];
        for (int at = 0; at < length; at++) {
            order[at] = number % EVENTS.length;
            number /= EVENTS.length;
        }
        return order;
    }

    @Test
    public void everyOrderOfSevenEventsWithEveryStepThatThrows() {
        int length = 7;
        int orders = (int) Math.pow(EVENTS.length, length);
        int runs = 0;
        int wrongBefore = 0;
        String firstWrongBefore = null;
        for (String[] fault : FAULTS) {
            for (int number = 0; number < orders; number++) {
                int[] order = orderOf(number, length);
                String wrong = runOrder(AFTER, order, fault);
                if (wrong != null) {
                    fail(wrong);
                }
                String before = runOrder(BEFORE, order, fault);
                if (before != null) {
                    wrongBefore++;
                    if (firstWrongBefore == null) {
                        firstWrongBefore = before;
                    }
                }
                runs++;
            }
        }
        assertEquals(FAULTS.length * orders, runs);
        // the logic before the fix goes wrong in many of them
        assertNotNull(firstWrongBefore);
        assertTrue("wrong before the fix: " + wrongBefore + " of " + runs, wrongBefore > runs / 2);
    }

    @Test
    public void theOrdersOfTheIssueGoWrongBeforeTheFix() {
        String[] none = {null, "0"};
        // start, pause, stop: the stop is refused and the session stays (cause 3)
        String cause3 = runOrder(BEFORE, new int[]{0, 2, 1, 3}, none);
        assertNotNull(cause3);
        assertTrue(cause3, cause3.startsWith("start pause stop "));
        assertTrue(cause3, cause3.endsWith("answer rejected: Receiver not registered: m"));
        assertNull(runOrder(AFTER, new int[]{0, 2, 1, 3}, none));

        // start, stop (throws after the receiver is gone), pause: the crash (cause 1)
        String cause1 = runOrder(BEFORE, new int[]{0, 1, 2}, new String[]{STOP_READER, "1"});
        assertNotNull(cause1);
        assertNull(runOrder(AFTER, new int[]{0, 1, 2}, new String[]{STOP_READER, "1"}));

        // with no pause and no fault the logic before the fix was right: the fix changes nothing there
        assertNull(runOrder(BEFORE, new int[]{0, 0, 1, 1, 0, 1}, none));
        assertNull(runOrder(AFTER, new int[]{0, 0, 1, 1, 0, 1}, none));
        assertNull(runOrder(BEFORE, new int[]{0, 2, 3, 2, 3, 1}, none));
        assertNull(runOrder(AFTER, new int[]{0, 2, 3, 2, 3, 1}, none));
    }

    /* Two threads ================================================================ */

    /** Holds the thread that runs a manager step until `open()`. */
    private static class Gate implements Runnable {
        final CountDownLatch reached = new CountDownLatch(1);
        final CountDownLatch opened = new CountDownLatch(1);

        @Override
        public void run() {
            reached.countDown();
            try {
                if (!opened.await(20, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("the gate did not open");
                }
            } catch (InterruptedException ex) {
                throw new IllegalStateException(ex);
            }
        }

        void open() {
            opened.countDown();
        }
    }

    private static Thread run(String name, AtomicReference<Throwable> thrown, Runnable work) {
        Thread thread = new Thread(() -> {
            try {
                work.run();
            } catch (Throwable ex) {
                thrown.set(ex);
            }
        }, name);
        thread.start();
        return thread;
    }

    // the other thread is done, or it waits for the lock: both mean "it is not inside the manager"
    private static void settle(Thread thread) throws InterruptedException {
        long end = System.currentTimeMillis() + 5000;
        while (System.currentTimeMillis() < end) {
            Thread.State state = thread.getState();
            if (state == Thread.State.BLOCKED || state == Thread.State.TERMINATED) {
                return;
            }
            Thread.sleep(2);
        }
    }

    /**
     * Cause 2, the stack of the crash report: JavaScript stops the session on the modules thread, and in
     * the middle of that onStop (the receiver is gone, the listener is still set) the activity pauses.
     */
    @Test
    public void aPauseInTheMiddleOfAStopFromJavaScript() throws Exception {
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            assertEquals("ok", module.startSession());
            Gate gate = new Gate();
            manager.hookAt = STOP_READER;
            manager.hook = gate;

            AtomicReference<Throwable> modulesThrown = new AtomicReference<>();
            AtomicReference<Throwable> uiThrown = new AtomicReference<>();
            AtomicReference<String> answer = new AtomicReference<>();
            Thread modules = run("modules", modulesThrown, () -> answer.set(module.stopSession()));
            assertTrue(gate.reached.await(10, TimeUnit.SECONDS));
            manager.hook = null;

            Thread ui = run("ui", uiThrown, module::onHostPause);
            settle(ui);
            gate.open();
            modules.join(10000);
            ui.join(10000);

            assertNull("an exception left onHostPause: " + uiThrown.get(), uiThrown.get());
            assertNull(modulesThrown.get());
            assertEquals("ok", answer.get());
            assertEquals(Collections.emptyList(), manager.broken);
            assertEquals(1, manager.stops.get());
            assertFalse(module.sessionStarted());
            assertTrue(manager.state(), manager.off());
        });
    }

    /** The other order: the pause is in the middle of its onStop when JavaScript stops the session. */
    @Test
    public void aStopFromJavaScriptInTheMiddleOfAPause() throws Exception {
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            assertEquals("ok", module.startSession());
            Gate gate = new Gate();
            manager.hookAt = STOP_READER;
            manager.hook = gate;

            AtomicReference<Throwable> modulesThrown = new AtomicReference<>();
            AtomicReference<Throwable> uiThrown = new AtomicReference<>();
            AtomicReference<String> answer = new AtomicReference<>();
            Thread ui = run("ui", uiThrown, module::onHostPause);
            assertTrue(gate.reached.await(10, TimeUnit.SECONDS));
            manager.hook = null;

            Thread modules = run("modules", modulesThrown, () -> answer.set(module.stopSession()));
            settle(modules);
            gate.open();
            ui.join(10000);
            modules.join(10000);

            assertNull(uiThrown.get());
            assertNull(modulesThrown.get());
            assertEquals("ok", answer.get());
            assertEquals(Collections.emptyList(), manager.broken);
            assertEquals(1, manager.stops.get());
            assertFalse(module.sessionStarted());

            // back in front: the session is over, the reader stays off
            module.onHostResume();
            assertTrue(manager.state(), manager.off());
        });
    }

    /** The activity comes back in the middle of a stop from JavaScript. */
    @Test
    public void aResumeInTheMiddleOfAStopFromJavaScript() throws Exception {
        fixes(maker -> {
            FakeManager manager = new FakeManager("m");
            Module module = maker.make(manager);
            assertEquals("ok", module.startSession());
            module.onHostPause();
            module.onHostResume();
            Gate gate = new Gate();
            manager.hookAt = STOP_READER;
            manager.hook = gate;

            AtomicReference<Throwable> modulesThrown = new AtomicReference<>();
            AtomicReference<Throwable> uiThrown = new AtomicReference<>();
            AtomicReference<String> answer = new AtomicReference<>();
            Thread modules = run("modules", modulesThrown, () -> answer.set(module.stopSession()));
            assertTrue(gate.reached.await(10, TimeUnit.SECONDS));
            manager.hook = null;

            // a second resume event (React Native sends one to a listener that is added late)
            Thread ui = run("ui", uiThrown, module::onHostResume);
            settle(ui);
            gate.open();
            modules.join(10000);
            ui.join(10000);

            assertNull(uiThrown.get());
            assertNull(modulesThrown.get());
            assertEquals("ok", answer.get());
            assertEquals(Collections.emptyList(), manager.broken);
            assertFalse(module.sessionStarted());
            assertTrue(manager.state(), manager.off());
        });
    }

    /** JavaScript stops the session in the middle of the onStart of a resume: the reader does not stay on. */
    @Test
    public void aStopFromJavaScriptInTheMiddleOfAResume() throws Exception {
        FakeManager manager = new FakeManager("m");
        Module module = AFTER.make(manager);
        assertEquals("ok", module.startSession());
        module.onHostPause();
        Gate gate = new Gate();
        manager.hookAt = START_READER;
        manager.hook = gate;

        AtomicReference<Throwable> modulesThrown = new AtomicReference<>();
        AtomicReference<Throwable> uiThrown = new AtomicReference<>();
        AtomicReference<String> answer = new AtomicReference<>();
        Thread ui = run("ui", uiThrown, module::onHostResume);
        assertTrue(gate.reached.await(10, TimeUnit.SECONDS));
        manager.hook = null;
        Thread modules = run("modules", modulesThrown, () -> answer.set(module.stopSession()));
        settle(modules);
        gate.open();
        ui.join(10000);
        modules.join(10000);

        assertNull(uiThrown.get());
        assertNull(modulesThrown.get());
        assertEquals("ok", answer.get());
        assertEquals(Collections.emptyList(), manager.broken);
        assertFalse(module.sessionStarted());
        assertTrue(manager.state(), manager.off());
    }

    /**
     * Real overlap: one thread plays JavaScript (start, stop), one the activity (pause, resume), with a
     * manager whose steps give the other thread time and throw now and then. The manager sees no two
     * calls at one time, no onStop without a receiver and no onStart on a started manager; at the end
     * a stop leaves everything off.
     */
    @Test
    public void twoThreadsWithAManagerThatThrowsNowAndThen() throws Exception {
        for (long each = 1; each <= 6; each++) {
            final long seed = each;
            FakeManager manager = new FakeManager("m");
            Random faults = new Random(seed);
            String[] steps = {START_READER, STOP_SESSION, STOP_READER};
            Module module = AFTER.make(manager);
            // gives the other thread time, and now and then makes a step throw
            Runnable giveWay = () -> {
                Thread.yield();
                synchronized (faults) {
                    int next = faults.nextInt(40);
                    manager.throwAt = next < steps.length ? steps[next] : null;
                    manager.throwAtCall = 0;
                }
            };
            manager.hookAt = STOP_READER;
            manager.hook = giveWay;

            AtomicReference<Throwable> modulesThrown = new AtomicReference<>();
            AtomicReference<Throwable> uiThrown = new AtomicReference<>();
            CountDownLatch go = new CountDownLatch(1);
            final int rounds = 20000;
            Thread modules = run("modules", modulesThrown, () -> {
                await(go);
                Random random = new Random(seed * 31);
                for (int round = 0; round < rounds; round++) {
                    if (random.nextBoolean()) {
                        module.startSession();
                    } else {
                        String answer = module.stopSession();
                        if (!"ok".equals(answer) && !"ALREADY_STOPPED".equals(answer)) {
                            throw new AssertionError("stop: " + answer);
                        }
                    }
                    giveWay.run();
                }
            });
            Thread ui = run("ui", uiThrown, () -> {
                await(go);
                Random random = new Random(seed * 17);
                for (int round = 0; round < rounds; round++) {
                    module.onHostPause();
                    if (random.nextInt(4) == 0) {
                        Thread.yield();
                    }
                    module.onHostResume();
                }
            });
            go.countDown();
            modules.join(60000);
            ui.join(60000);
            assertFalse(modules.isAlive());
            assertFalse(ui.isAlive());

            assertNull("seed " + seed + ": " + uiThrown.get(), uiThrown.get());
            assertNull("seed " + seed + ": " + modulesThrown.get(), modulesThrown.get());
            assertEquals("seed " + seed, Collections.emptyList(), manager.broken);

            manager.hook = null;
            manager.throwAt = null;
            module.stopSession();
            assertFalse(module.sessionStarted());
            assertTrue("seed " + seed + ": " + manager.state(), manager.off());
            assertEquals("ok", module.startSession());
            assertTrue("seed " + seed + ": " + manager.state(), manager.on());
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /* The real module ============================================================ */

    /**
     * The module of this build has the state class and still has the field that the NFC transport module
     * of the app reads by its name (libs.nfc.NFCTransportOtherSession).
     */
    @Test
    public void theRealModuleUsesTheSessionState() throws Exception {
        Class<?> module = Class.forName(
                "com.tangem.RNTangemSdk.RNTangemSdkModule", false, getClass().getClassLoader());
        Field session = module.getDeclaredField("session");
        assertEquals(TangemNfcSession.class, session.getType());
        Field flag = module.getDeclaredField("sessionStarted");
        assertEquals(boolean.class, flag.getType());
    }
}
