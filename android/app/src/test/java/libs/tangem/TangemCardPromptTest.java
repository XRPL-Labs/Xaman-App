package libs.tangem;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.tangem.RNTangemSdk.TangemCardOperations;
import com.tangem.RNTangemSdk.TangemCommandGuard;
import com.tangem.RNTangemSdk.TangemPromptWatch;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import kotlin.Unit;
import kotlin.jvm.functions.Function1;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.tangem.*'
 *
 * Issue 659: after a card command that failed, the Tangem sheet showed "Ready to scan" for ever.
 *
 * The classes under test come with patches/tangem-sdk-react-native+2.3.1.patch (TangemCardPrompt.kt). The
 * fake reader here answers a command as `NfcReader.transceiveApdu` of the Tangem SDK 3.7.2 does (read from
 * its byte code): it calls back before it returns with the answer of the card or with "tag lost", or it
 * returns with NO callback at all (every other exception of Android, for example "Transceive failed" while
 * the card is still at the phone). The session of the SDK waited for that callback with no time limit.
 *
 * What these tests cannot show: TangemGuardedReader (the adapter to the types of the SDK), the session of
 * the SDK and the phone. That needs a phone with a card.
 */
public class TangemCardPromptTest {
    private static final String CARD = "answer of the card";
    private static final String CARD_ERROR = "error of the card";
    private static final String TAG_LOST = "tag lost";
    private static final String NO_ANSWER = "no answer (the guard)";

    private enum Reader { ANSWERS, CARD_ERROR, TAG_LOST, NOTHING, THROWS, TWICE }

    private long clock = 1_000_000L;
    private final TangemPromptWatch watch = new TangemPromptWatch();
    // as TangemGuardedReader makes it: only a good answer of the card is a contact
    private final TangemCommandGuard<String> guard =
            new TangemCommandGuard<>(watch, () -> clock, CARD::equals, () -> NO_ANSWER);
    // runs inside a command, before the answer
    private Runnable during;

    /** One command to the reader of the SDK. */
    private void sdkReader(Reader reader, Function1<? super String, Unit> callback) {
        if (during != null) {
            during.run();
        }
        switch (reader) {
            case ANSWERS:
                callback.invoke(CARD);
                break;
            case CARD_ERROR:
                callback.invoke(CARD_ERROR);
                break;
            case TAG_LOST:
                callback.invoke(TAG_LOST);
                break;
            case TWICE:
                callback.invoke(CARD);
                callback.invoke(TAG_LOST);
                break;
            case THROWS:
                throw new IllegalStateException("the reader throws");
            default:
                // NOTHING: it returns with no callback
                break;
        }
    }

    /** The answers that the session of the SDK gets for one command through the guard. */
    private List<String> send(Reader reader) {
        List<String> answers = new ArrayList<>();
        guard.run(
                answer -> {
                    answers.add(answer);
                    return Unit.INSTANCE;
                },
                callback -> {
                    sdkReader(reader, callback);
                    return Unit.INSTANCE;
                });
        return answers;
    }

    /* A command always gets one answer ============================================ */

    @Test
    public void theFaultOfTheIssueTheSdkReaderGivesNoAnswerAtAll() {
        // without the guard: this is what the session of the SDK waited for, for ever
        List<String> answers = new ArrayList<>();
        sdkReader(Reader.NOTHING, answer -> {
            answers.add(answer);
            return Unit.INSTANCE;
        });
        assertEquals(Collections.emptyList(), answers);
    }

    @Test
    public void aCommandWithNoAnswerGetsTheAnswerOfTheGuard() {
        assertEquals(Collections.singletonList(NO_ANSWER), send(Reader.NOTHING));
    }

    @Test
    public void aReaderThatThrowsIsTheSameAsNoAnswer() {
        assertEquals(Collections.singletonList(NO_ANSWER), send(Reader.THROWS));
    }

    @Test
    public void theAnswersOfTheReaderGoOnAsTheyAre() {
        assertEquals(Collections.singletonList(CARD), send(Reader.ANSWERS));
        // "tag lost" stays "tag lost": the session of the SDK then waits for the card and sends again
        assertEquals(Collections.singletonList(TAG_LOST), send(Reader.TAG_LOST));
        assertEquals(Collections.singletonList(CARD_ERROR), send(Reader.CARD_ERROR));
    }

    @Test
    public void neverTwoAnswersForOneCommand() {
        assertEquals(Collections.singletonList(CARD), send(Reader.TWICE));
    }

    @Test
    public void everyCommandGetsItsOwnAnswer() {
        List<String> all = new ArrayList<>();
        for (Reader reader : Arrays.asList(Reader.ANSWERS, Reader.NOTHING, Reader.ANSWERS, Reader.THROWS, Reader.TAG_LOST)) {
            all.addAll(send(reader));
        }
        assertEquals(Arrays.asList(CARD, NO_ANSWER, CARD, NO_ANSWER, TAG_LOST), all);
    }

    /* The time limit of a prompt ================================================== */

    private static final long LIMIT = TangemPromptWatch.LIMIT_MS;

    @Test
    public void theLimitIsOneMinuteAsOnIos() {
        assertEquals(60_000L, LIMIT);
        assertEquals(90002, TangemPromptWatch.TIMEOUT_CODE);
    }

    @Test
    public void aPromptWithNoCardEndsAfterTheLimit() {
        assertFalse("no prompt is open", watch.expired(clock + 10 * LIMIT));

        watch.sessionStarted(clock);
        assertFalse(watch.expired(clock));
        assertFalse(watch.expired(clock + LIMIT - 1));
        assertTrue(watch.expired(clock + LIMIT));
    }

    @Test
    public void everyContactWithTheCardStartsTheTimeAgain() {
        watch.sessionStarted(clock);
        clock += LIMIT - 1;
        watch.cardSeen(clock);
        assertFalse(watch.expired(clock + LIMIT - 1));

        // a command with an answer (also each poll of a security delay)
        clock += LIMIT - 1;
        send(Reader.ANSWERS);
        assertFalse(watch.expired(clock + LIMIT - 1));
        assertTrue(watch.expired(clock + LIMIT));
    }

    @Test
    public void aCommandWithNoGoodAnswerIsNoContactAfterIt() {
        for (Reader reader : Arrays.asList(Reader.TAG_LOST, Reader.NOTHING, Reader.THROWS, Reader.CARD_ERROR)) {
            watch.sessionStarted(clock);
            // the command takes 30 s: the time counts from the start of that command
            during = () -> clock += 30_000;
            send(reader);
            during = null;
            assertFalse(reader.name(), watch.expired(clock + LIMIT - 30_000 - 1));
            assertTrue(reader.name(), watch.expired(clock + LIMIT - 30_000));
            watch.sessionStopped();
        }
    }

    @Test
    public void noEndWhileACommandRuns() {
        watch.sessionStarted(clock);
        final boolean[] inside = new boolean[1];
        during = () -> {
            clock += 3 * LIMIT;
            inside[0] = watch.expired(clock);
        };
        send(Reader.ANSWERS);
        during = null;
        assertFalse("a command that takes long is not a prompt with no card", inside[0]);
        assertFalse(watch.expired(clock));
    }

    @Test
    public void noEndWhileTheSdkAsksTheUserForACode() {
        watch.sessionStarted(clock);
        watch.sessionPaused();
        clock += 10 * LIMIT;
        assertFalse(watch.expired(clock));

        watch.sessionResumed(clock);
        assertFalse(watch.expired(clock + LIMIT - 1));
        assertTrue(watch.expired(clock + LIMIT));
    }

    @Test
    public void noEndAfterTheSessionStopped() {
        watch.sessionStarted(clock);
        watch.sessionStopped();
        assertFalse(watch.expired(clock + 10 * LIMIT));

        // and the next prompt has its own time
        clock += 10 * LIMIT;
        watch.sessionStarted(clock);
        assertFalse(watch.expired(clock + LIMIT - 1));
        assertTrue(watch.expired(clock + LIMIT));
    }

    @Test
    public void aStopInsideACommandLeavesNoCommandOpen() {
        watch.sessionStarted(clock);
        during = watch::sessionStopped;
        assertEquals(Collections.singletonList(NO_ANSWER), send(Reader.NOTHING));
        during = null;

        watch.sessionStarted(clock);
        assertTrue("the count of running commands must be 0 again", watch.expired(clock + LIMIT));
    }

    @Test
    public void anotherLimitCanBeGiven() {
        TangemPromptWatch short5 = new TangemPromptWatch(5_000L);
        short5.sessionStarted(clock);
        assertFalse(short5.expired(clock + 4_999));
        assertTrue(short5.expired(clock + 5_000));
    }

    /* A card operation is answered one time ======================================= */

    @Test
    public void anOperationThatTheSdkAnswersIsOpenOnce() {
        TangemCardOperations<String> operations = new TangemCardOperations<>();
        assertTrue(operations.isEmpty());
        assertTrue("the first one starts the watch", operations.begin("scan"));
        assertFalse(operations.isEmpty());

        TangemCardOperations.End first = operations.end("scan");
        assertTrue(first.wasOpen);
        assertFalse(first.timedOut);
        assertTrue(first.noneLeft);

        // a second answer for the same operation (the SDK calls back twice): dropped
        TangemCardOperations.End second = operations.end("scan");
        assertFalse(second.wasOpen);
        assertFalse(second.timedOut);
        // and an answer for an operation that never began
        assertFalse(operations.end("other").wasOpen);
    }

    @Test
    public void theTimeLimitMarksTheOpenOperationOnce() {
        TangemCardOperations<String> operations = new TangemCardOperations<>();
        assertFalse("nothing waits", operations.timeLimitReached());
        operations.begin("sign");
        assertTrue(operations.timeLimitReached());
        assertFalse("the module stops the prompt one time", operations.timeLimitReached());

        // the SDK answers (it reports a close by the user): the module knows that it was the time limit
        TangemCardOperations.End end = operations.end("sign");
        assertTrue(end.wasOpen);
        assertTrue(end.timedOut);
        assertTrue(end.noneLeft);
        assertEquals(Collections.emptyList(), operations.takeUnanswered());

        // the next operation starts clean
        assertTrue(operations.begin("sign again"));
        assertFalse(operations.end("sign again").timedOut);
    }

    @Test
    public void theLastResortAnswersAndALateAnswerOfTheSdkIsDropped() {
        TangemCardOperations<String> operations = new TangemCardOperations<>();
        operations.begin("sign");
        assertEquals("no last resort before the time limit", Collections.emptyList(), operations.takeUnanswered());
        assertTrue(operations.timeLimitReached());

        // the SDK gave no answer in time: the module answers the promise itself
        assertEquals(Collections.singletonList("sign"), operations.takeUnanswered());
        assertTrue(operations.isEmpty());
        assertEquals(Collections.emptyList(), operations.takeUnanswered());

        // the answer of the SDK comes after all: the promise must not be answered a second time
        TangemCardOperations.End late = operations.end("sign");
        assertFalse(late.wasOpen);
        assertFalse(late.timedOut);
    }

    @Test
    public void twoOperationsAreKeptApart() {
        TangemCardOperations<String> operations = new TangemCardOperations<>();
        assertTrue(operations.begin("one"));
        assertFalse("the watch runs already", operations.begin("two"));
        TangemCardOperations.End one = operations.end("one");
        assertTrue(one.wasOpen);
        assertFalse(one.noneLeft);
        TangemCardOperations.End two = operations.end("two");
        assertTrue(two.wasOpen);
        assertTrue(two.noneLeft);
    }
}
