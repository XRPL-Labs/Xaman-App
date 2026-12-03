package libs.security.authentication.Passkey;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.security.authentication.Passkey.PasskeyRequestSlotTest'
 * The one open request of the passkey module: answered once, also when the module ends it, and a late answer of
 * the system never reaches JS or a newer request.
 */
public class PasskeyRequestSlotTest {
    /** Records what JS would get. */
    private static final class Recorder implements PasskeyRequestSlot.Answer {
        final List<String> answers = new ArrayList<>();

        @Override
        public void resolve(String response) {
            answers.add("resolve " + response);
        }

        @Override
        public void reject(String code, String message, Object raw, boolean byModule) {
            answers.add("reject " + code + " | " + message + " | " + raw + (byModule ? " | by the module" : ""));
        }
    }

    /** The tasks the slot plans for "after the close grace"; the test runs them when it wants. */
    private static final class Planned implements PasskeyRequestSlot.Later {
        final List<Runnable> tasks = new ArrayList<>();

        @Override
        public void run(Runnable task) {
            tasks.add(task);
        }

        void runAll() {
            for (Runnable task : new ArrayList<>(tasks)) {
                task.run();
            }
            tasks.clear();
        }
    }

    /** A system that can close its sheet (Android 14 and later): counts the asks. */
    private static final class Closer implements Runnable {
        int asked;

        @Override
        public void run() {
            asked++;
        }
    }

    @Test
    public void oneRequestAtATime() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder first = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(first);
        assertNotNull(pending);
        assertSame(pending, slot.current());
        // IN_PROGRESS for a second request while the first is open
        assertNull(slot.begin(new Recorder()));

        assertTrue(slot.resolve(pending, "{}"));
        assertNull(slot.current());
        assertEquals(1, first.answers.size());
        assertEquals("resolve {}", first.answers.get(0));
        // free again
        assertNotNull(slot.begin(new Recorder()));
    }

    @Test
    public void aRequestIsAnsweredOnce() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        assertTrue(slot.reject(pending, "CANCELLED", "closed", "raw"));
        assertFalse(slot.reject(pending, "FAILED", "again", null));
        assertFalse(slot.resolve(pending, "{}"));
        assertTrue(pending.isSettled());
        assertEquals(1, recorder.answers.size());
        assertEquals("reject CANCELLED | closed | raw", recorder.answers.get(0));
    }

    @Test
    public void theModuleEndsARequestTheSystemAnswers() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        Planned planned = new Planned();
        Closer closer = new Closer();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);
        pending.setCloser(closer);

        assertEquals(PasskeyRequestSlot.ENDED,
                slot.end(pending, "TIMED_OUT", "No answer within the time limit", false, planned));
        assertEquals(1, closer.asked);
        // a second ask does nothing new: the end is under way
        assertEquals(PasskeyRequestSlot.ENDED, slot.end(pending, "CANCELLED", "again", false, planned));
        assertEquals(1, closer.asked);
        assertEquals(1, planned.tasks.size());
        // the system answers with its own error: JS gets the end the module asked for, with the raw values
        assertTrue(slot.reject(pending, "CANCELLED", "android…TYPE_USER_CANCELED", "raw"));
        assertEquals("reject TIMED_OUT | No answer within the time limit | raw | by the module", recorder.answers.get(0));
        // the forced end that was planned finds a request with its answer
        planned.runAll();
        assertEquals(1, recorder.answers.size());
        assertNull(slot.current());
    }

    @Test
    public void theModuleEndsARequestTheSystemNeverAnswers() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        Planned planned = new Planned();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);
        pending.setCloser(new Closer());

        assertEquals(PasskeyRequestSlot.ENDED, slot.end(pending, "CANCELLED", "Cancelled by the app", false, planned));
        assertEquals(0, recorder.answers.size());
        // no answer of the system: the forced end after the close grace
        planned.runAll();
        assertEquals("reject CANCELLED | Cancelled by the app | null | by the module", recorder.answers.get(0));
        assertNull(slot.current());

        // the next request works, and a late answer of the old one does not reach JS or the new request
        Recorder next = new Recorder();
        PasskeyRequestSlot.Pending newer = slot.begin(next);
        assertNotNull(newer);
        assertFalse(slot.resolve(pending, "{\"late\":true}"));
        assertFalse(slot.reject(pending, "FAILED", "late", null));
        assertSame(newer, slot.current());
        assertEquals(1, recorder.answers.size());
        assertEquals(0, next.answers.size());
        assertTrue(slot.resolve(newer, "{}"));
        assertEquals("resolve {}", next.answers.get(0));
    }

    @Test
    public void aResultThatComesBeforeTheForcedEndIsKept() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        Planned planned = new Planned();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);
        pending.setCloser(new Closer());

        slot.end(pending, "CANCELLED", "Cancelled by the app", false, planned);
        // the user ended the sheet with a passkey in the same moment: the result is not thrown away
        assertTrue(slot.resolve(pending, "{\"id\":\"x\"}"));
        planned.runAll();
        assertEquals(1, recorder.answers.size());
        assertEquals("resolve {\"id\":\"x\"}", recorder.answers.get(0));
    }

    @Test
    public void nothingToEndWhenNothingIsOpen() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Planned planned = new Planned();
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.end(null, "CANCELLED", "x", true, planned));
        PasskeyRequestSlot.Pending pending = slot.begin(new Recorder());
        slot.resolve(pending, "{}");
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.end(pending, "CANCELLED", "x", true, planned));
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.end(slot.current(), "CANCELLED", "x", true, planned));
        assertEquals(0, planned.tasks.size());
    }

    // Android 9 to 13: the sheet is the one of Google Play services, the app cannot close it (no closer)
    @Test
    public void aSheetThatCannotBeClosedStaysOpenWithoutForce() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        Planned planned = new Planned();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        // JS can tell this from "nothing open"
        assertEquals(PasskeyRequestSlot.CANNOT_CLOSE, slot.end(pending, "CANCELLED", "Cancelled by the app", false, planned));
        assertEquals(PasskeyRequestSlot.CANNOT_CLOSE, slot.end(pending, "TIMED_OUT", "time", false, planned));
        assertSame(pending, slot.current());
        assertNull(pending.getEndCode());
        assertEquals(0, planned.tasks.size());
        assertEquals(0, recorder.answers.size());
        // the request is still open: the real result of the sheet reaches JS, as itself
        assertTrue(slot.reject(pending, "CANCELLED", "android…TYPE_USER_CANCELED", "raw"));
        assertEquals("reject CANCELLED | android…TYPE_USER_CANCELED | raw", recorder.answers.get(0));
    }

    @Test
    public void aSheetThatCannotBeClosedIsEndedWithForce() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        Planned planned = new Planned();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        // a request that never answers: without force it blocks every later request
        assertEquals(PasskeyRequestSlot.CANNOT_CLOSE, slot.end(pending, "CANCELLED", "Cancelled by the app", false, planned));
        assertNull(slot.begin(new Recorder()));

        assertEquals(PasskeyRequestSlot.FORCED, slot.end(pending, "CANCELLED", "Cancelled by the app", true, planned));
        // answered now, nothing planned
        assertEquals(0, planned.tasks.size());
        assertEquals("reject CANCELLED | Cancelled by the app | null | by the module", recorder.answers.get(0));
        assertNull(slot.current());
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.end(pending, "CANCELLED", "x", true, planned));

        // the slot is free; the late result of the old sheet is dropped and does not touch the new request
        Recorder next = new Recorder();
        PasskeyRequestSlot.Pending newer = slot.begin(next);
        assertNotNull(newer);
        assertFalse(slot.resolve(pending, "{\"late\":true}"));
        assertEquals(1, recorder.answers.size());
        assertEquals(0, next.answers.size());
        assertSame(newer, slot.current());
    }

    @Test
    public void aTimeLimitActsOnItsOwnRequestOnly() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Planned planned = new Planned();
        Recorder first = new Recorder();
        PasskeyRequestSlot.Pending old = slot.begin(first);
        Closer oldCloser = new Closer();
        old.setCloser(oldCloser);
        // the first request ends by itself, a second one starts
        slot.reject(old, "CANCELLED", "closed by the user", null);
        Recorder second = new Recorder();
        PasskeyRequestSlot.Pending newer = slot.begin(second);
        Closer newerCloser = new Closer();
        newer.setCloser(newerCloser);

        // the time limit of the FIRST request fires now: it does not end the second one, with or without force
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.end(old, "TIMED_OUT", "time", false, planned));
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.end(old, "TIMED_OUT", "time", true, planned));
        assertEquals(0, oldCloser.asked);
        assertEquals(0, newerCloser.asked);
        assertNull(newer.getEndCode());
        assertSame(newer, slot.current());
        assertEquals(0, second.answers.size());
        assertEquals(0, planned.tasks.size());
    }

    // the timers of a request (time limit, close grace) are stopped when the request has its answer
    @Test
    public void whatWaitsForARequestRunsOnceWhenItHasItsAnswer() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        final int[] stopped = {0, 0, 0};

        PasskeyRequestSlot.Pending resolved = slot.begin(new Recorder());
        resolved.whenSettled(() -> stopped[0]++);
        resolved.whenSettled(() -> stopped[0]++);
        assertEquals(0, stopped[0]);
        slot.resolve(resolved, "{}");
        assertEquals(2, stopped[0]);
        // a second answer does not run them again
        slot.reject(resolved, "FAILED", "late", null);
        assertEquals(2, stopped[0]);

        PasskeyRequestSlot.Pending rejected = slot.begin(new Recorder());
        rejected.whenSettled(() -> stopped[1]++);
        slot.reject(rejected, "CANCELLED", "closed", null);
        assertEquals(1, stopped[1]);

        // the forced end of a sheet that cannot be closed
        PasskeyRequestSlot.Pending forced = slot.begin(new Recorder());
        forced.whenSettled(() -> stopped[2]++);
        slot.end(forced, "TIMED_OUT", "time", true, new Planned());
        assertEquals(1, stopped[2]);
        // asked after the answer: at once
        forced.whenSettled(() -> stopped[2]++);
        assertEquals(2, stopped[2]);

        // one that fails does not stop the others, and the request still has its answer
        Recorder recorder = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);
        final int[] ran = {0};
        pending.whenSettled(() -> { throw new IllegalStateException("x"); });
        pending.whenSettled(() -> ran[0]++);
        assertTrue(slot.resolve(pending, "{}"));
        assertEquals(1, ran[0]);
        assertEquals(1, recorder.answers.size());
        assertNull(slot.current());
    }

    // a reload of JS while a request is open, where the system can close its sheet (Android 14 and later)
    @Test
    public void aRequestOfAJsSideThatIsGoneIsEndedAtOnceWhenTheSheetCanBeClosed() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder old = new Recorder();
        Closer closer = new Closer();
        PasskeyRequestSlot.Pending pending = slot.begin(old);
        pending.setCloser(closer);
        final int[] timersStopped = {0};
        pending.whenSettled(() -> timersStopped[0]++);

        assertEquals(PasskeyRequestSlot.ENDED, slot.abandon(pending, "CANCELLED", "The app reloaded"));
        assertEquals(1, closer.asked);
        assertEquals(1, timersStopped[0]);
        assertEquals("reject CANCELLED | The app reloaded | null | by the module", old.answers.get(0));
        // the new JS side can start a request at once; a late answer of the old sheet reaches nothing
        Recorder next = new Recorder();
        PasskeyRequestSlot.Pending newer = slot.begin(next);
        assertNotNull(newer);
        assertFalse(slot.reject(pending, "CANCELLED", "android…TYPE_USER_CANCELED", "raw"));
        assertFalse(slot.resolve(pending, "{\"late\":true}"));
        assertEquals(1, old.answers.size());
        assertEquals(0, next.answers.size());
        assertSame(newer, slot.current());
        // again, or with nothing open
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.abandon(pending, "CANCELLED", "x"));
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.abandon(null, "CANCELLED", "x"));
    }

    // the same on Android 9 to 13: the sheet cannot be closed, so the request stays the open one
    @Test
    public void aRequestOfAJsSideThatIsGoneStaysOpenWhenTheSheetCannotBeClosed() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder old = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(old);

        assertEquals(PasskeyRequestSlot.CANNOT_CLOSE, slot.abandon(pending, "CANCELLED", "The app reloaded"));
        assertSame(pending, slot.current());
        assertNull(pending.getEndCode());
        assertEquals(0, old.answers.size());
        // no second sheet over the first: the new JS side gets IN_PROGRESS
        assertNull(slot.begin(new Recorder()));
        // it can end the request with force ...
        assertEquals(PasskeyRequestSlot.FORCED, slot.end(slot.current(), "CANCELLED", "Cancelled by the app", true, new Planned()));
        assertNotNull(slot.begin(new Recorder()));
    }

    // ... or the sheet ends by itself and frees the slot
    @Test
    public void theSheetOfAJsSideThatIsGoneFreesTheSlotWhenItEnds() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder old = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(old);
        slot.abandon(pending, "CANCELLED", "The app reloaded");
        assertTrue(slot.reject(pending, "CANCELLED", "android…TYPE_USER_CANCELED", "raw"));
        assertNull(slot.current());
        assertNotNull(slot.begin(new Recorder()));
    }

    // a reload of JS: the old module instance ends only the request that it started
    @Test
    public void aModuleInstanceEndsOnlyItsOwnRequestAfterAReload() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Object oldModule = new Object();
        Object newModule = new Object();
        Recorder oldAnswers = new Recorder();
        Closer oldCloser = new Closer();
        PasskeyRequestSlot.Pending old = slot.begin(oldAnswers, oldModule);
        old.setCloser(oldCloser);
        assertSame(old, slot.currentOf(oldModule));
        assertNull(slot.currentOf(newModule));
        assertNull(slot.currentOf(null));

        assertEquals(PasskeyRequestSlot.ENDED, slot.abandon(slot.currentOf(oldModule), "CANCELLED", "The app reloaded"));
        assertEquals(1, oldCloser.asked);
        assertEquals(1, oldAnswers.answers.size());

        // the new JS side starts a request; the old instance is torn down late, or again
        Recorder nextAnswers = new Recorder();
        Closer nextCloser = new Closer();
        PasskeyRequestSlot.Pending next = slot.begin(nextAnswers, newModule);
        next.setCloser(nextCloser);
        assertNull(slot.currentOf(oldModule));
        assertEquals(PasskeyRequestSlot.NOTHING_OPEN, slot.abandon(slot.currentOf(oldModule), "CANCELLED", "The app reloaded"));
        assertEquals(0, nextCloser.asked);
        assertNull(next.getEndCode());
        assertFalse(next.isSettled());
        assertSame(next, slot.current());
        assertSame(next, slot.currentOf(newModule));
        assertEquals(0, nextAnswers.answers.size());

        // a request without a module instance belongs to nobody
        slot.resolve(next, "{}");
        PasskeyRequestSlot.Pending plain = slot.begin(new Recorder());
        assertNull(slot.currentOf(oldModule));
        assertNull(slot.currentOf(null));
        assertSame(plain, slot.current());
    }

    @Test
    public void theTimeLimitIsKeptInsideSafeValues() {
        // no limit
        assertEquals(0, PasskeyRequestSlot.timeLimit(0));
        assertEquals(0, PasskeyRequestSlot.timeLimit(-5));
        assertEquals(0, PasskeyRequestSlot.timeLimit(Double.NaN));
        // a small value is a limit, not "no limit"
        assertEquals(1, PasskeyRequestSlot.timeLimit(0.2));
        assertEquals(1, PasskeyRequestSlot.timeLimit(0.5));
        assertEquals(1, PasskeyRequestSlot.timeLimit(1.4));
        assertEquals(6000, PasskeyRequestSlot.timeLimit(6000));
        // a very large value cannot overflow "now + limit" of the timer
        assertEquals(PasskeyRequestSlot.MAX_TIME_LIMIT_MS, PasskeyRequestSlot.timeLimit(9.2e18));
        assertEquals(PasskeyRequestSlot.MAX_TIME_LIMIT_MS, PasskeyRequestSlot.timeLimit(Double.POSITIVE_INFINITY));
        assertEquals(PasskeyRequestSlot.MAX_TIME_LIMIT_MS, PasskeyRequestSlot.timeLimit(Double.MAX_VALUE));
        assertTrue(Long.MAX_VALUE - PasskeyRequestSlot.MAX_TIME_LIMIT_MS > 1L << 62);
    }
}
