package com.xrpllabs.xumm;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'com.xrpllabs.xumm.PendingStartQueueTest'
 * The links and notification taps that wait for the JavaScript (issue 739): what is kept at the start of an
 * activity, the order, the limits. On a device: NotificationLaunchTest (instrumented).
 */
public class PendingStartQueueTest {
    private static final String MAIN = "android.intent.action.MAIN";
    private static final String VIEW = "android.intent.action.VIEW";
    private static final String NFC = "android.nfc.action.NDEF_DISCOVERED";

    private static PendingStartQueue.Entry tap(String id) {
        return PendingStartQueue.from(MAIN, null, id, null);
    }

    private static PendingStartQueue.Entry link(String url) {
        return PendingStartQueue.from(VIEW, url, null, null);
    }

    private static String chars(int count) {
        char[] text = new char[count];
        Arrays.fill(text, 'a');
        return new String(text);
    }

    private static List<String> ids(PendingStartQueue queue) {
        List<String> ids = new ArrayList<>();
        for (PendingStartQueue.Entry entry : queue.entries()) ids.add(entry.messageId != null ? entry.messageId : entry.url);
        return ids;
    }

    /** What the saved state gives back: new objects with the same fields. */
    private static List<PendingStartQueue.Entry> saved(PendingStartQueue queue) {
        List<PendingStartQueue.Entry> copy = new ArrayList<>();
        for (PendingStartQueue.Entry entry : queue.savedEntries()) {
            copy.add(new PendingStartQueue.Entry(
                    entry.key, entry.action, entry.url, entry.messageId, entry.misses, entry.group));
        }
        return copy;
    }

    /** A queue with only what the saved state of `queue` holds (to read it with `ids`). */
    private static PendingStartQueue savedOnly(PendingStartQueue queue) {
        PendingStartQueue only = new PendingStartQueue();
        only.restore(saved(queue), true, false, null, null);
        return only;
    }

    // --- what an intent gives ---

    @Test
    public void anIntentGivesItsLinkAndItsMessageId() {
        PendingStartQueue.Entry both = PendingStartQueue.from(VIEW, "xumm://a", "0:1", null);
        assertEquals(VIEW, both.action);
        assertEquals("xumm://a", both.url);
        assertEquals("0:1", both.messageId);
        assertEquals(0, both.misses);
        assertEquals(NFC, PendingStartQueue.from(NFC, "https://xaman.app/", null, null).action);
        // the older key, when the first one holds no string
        assertEquals("0:2", PendingStartQueue.from(MAIN, null, 42, "0:2").messageId);
        // data with another action is no link: only the notification is kept
        PendingStartQueue.Entry notificationOnly = PendingStartQueue.from(MAIN, "xumm://a", "0:1", null);
        assertNull(notificationOnly.url);
        assertNull(notificationOnly.action);
        // each entry has its own key
        assertNotEquals(tap("0:1").key, tap("0:1").key);
    }

    @Test
    public void anIntentWithNothingToOpenGivesNothing() {
        assertNull(PendingStartQueue.from(MAIN, null, null, null));
        assertNull(PendingStartQueue.from(MAIN, "xumm://a", null, null));
        assertNull(PendingStartQueue.from(VIEW, null, null, null));
        assertNull(PendingStartQueue.from(MAIN, null, 42, null));
        assertNull(PendingStartQueue.from(MAIN, null, "", "0:1"));
    }

    // --- a tap on the group of the notifications of the app ---

    @Test
    public void aTapOnTheNotificationGroupWaitsAndIsReadAsEveryOtherEntry() {
        PendingStartQueue.Entry group = PendingStartQueue.groupOpened();
        assertTrue(group.group);
        assertNull(group.url);
        assertNull(group.messageId);
        assertTrue(group.valid());
        assertTrue(group.fitsSavedState());
        assertFalse(tap("0:1").group);

        // it started the task, then a notification was tapped
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(null, false, false, group, null);
        queue.add(tap("0:1"));
        assertTrue(queue.first().group);

        // after the end of the process the saved list is the truth: the first intent is not queued again
        PendingStartQueue restored = new PendingStartQueue();
        restored.restore(saved(queue), true, false, PendingStartQueue.groupOpened(), null);
        assertEquals(2, restored.entries().size());
        assertTrue(restored.first().group);
        assertEquals(group.key, restored.first().key);
        assertTrue(restored.read(group.key));
        assertEquals("0:1", restored.first().messageId);
    }

    @Test
    public void theMarkOfAGroupTapCountsOnlyAloneAndNotFromTheListOfRecentApps() {
        PendingStartQueue.Entry group = PendingStartQueue.from(MAIN, null, null, null, true, false);
        assertTrue(group.group);
        assertTrue(group.valid());
        // the system gives the intent of the task again (start from the list of recent apps): not a new tap
        assertNull(PendingStartQueue.from(MAIN, null, null, null, true, true));
        // only the value that the app puts there
        assertNull(PendingStartQueue.from(MAIN, null, null, null, null, false));
        assertNull(PendingStartQueue.from(MAIN, null, null, null, false, false));
        assertNull(PendingStartQueue.from(MAIN, null, null, null, "true", false));
        assertNull(PendingStartQueue.from(MAIN, null, null, null, 1, false));
        // a message id or a link in the same intent wins, with and without the history flag (as before)
        PendingStartQueue.Entry message = PendingStartQueue.from(MAIN, null, "0:1", null, true, false);
        assertFalse(message.group);
        assertEquals("0:1", message.messageId);
        assertEquals("0:1", PendingStartQueue.from(MAIN, null, "0:1", null, true, true).messageId);
        PendingStartQueue.Entry link = PendingStartQueue.from(VIEW, "xumm://a", null, null, true, false);
        assertFalse(link.group);
        assertEquals("xumm://a", link.url);
        // no mark: the same as the method without the two arguments
        assertNull(PendingStartQueue.from(MAIN, null, null, null, null, true));
        assertEquals("0:2", PendingStartQueue.from(MAIN, null, "0:2", null, null, true).messageId);
    }

    @Test
    public void aSavedGroupEntryWithAnotherFieldIsNotTaken() {
        assertFalse(new PendingStartQueue.Entry("k", VIEW, "xumm://a", null, 0, true).valid());
        assertFalse(new PendingStartQueue.Entry("k", null, null, "0:1", 0, true).valid());
        assertFalse(new PendingStartQueue.Entry("k", null, null, null, 1, true).valid());
        assertFalse(new PendingStartQueue.Entry("", null, null, null, 0, true).valid());
        // without the mark an entry with nothing to open is not taken (as before)
        assertFalse(new PendingStartQueue.Entry("k", null, null, null, 0, false).valid());
    }

    // --- a link or a message id that is too long for the saved state ---

    private static final String LONG_LINK = "xumm://" + chars(PendingStartQueue.MAX_URL);
    private static final String LONG_ID = chars(PendingStartQueue.MAX_MESSAGE_ID + 1);

    @Test
    public void theLengthIsALimitOfTheSavedStateOnly() {
        assertTrue(link(chars(PendingStartQueue.MAX_URL)).fitsSavedState());
        assertTrue(tap(chars(PendingStartQueue.MAX_MESSAGE_ID)).fitsSavedState());
        // an intent gives its long link and its long id whole
        PendingStartQueue.Entry longLink = link(LONG_LINK);
        assertEquals(LONG_LINK, longLink.url);
        assertFalse(longLink.fitsSavedState());
        PendingStartQueue.Entry longId = tap(LONG_ID);
        assertEquals(LONG_ID, longId.messageId);
        assertFalse(longId.fitsSavedState());
        // not in parts: a good link with an id that is too long, and the reverse
        assertFalse(PendingStartQueue.from(VIEW, "xumm://a", LONG_ID, null).fitsSavedState());
        assertFalse(PendingStartQueue.from(VIEW, LONG_LINK, "0:1", null).fitsSavedState());
        // data that is no link is not kept, so its length does not count
        assertTrue(PendingStartQueue.from(MAIN, LONG_LINK, "0:1", null).fitsSavedState());
    }

    @Test
    public void aLongLinkIsQueuedReadAndFinishedInOrderAndIsNotInTheSavedList() {
        // the app is alive: three new intents
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(null, false, false, null, null);
        assertTrue(queue.add(tap("A")));
        assertTrue(queue.add(link(LONG_LINK)));
        assertTrue(queue.add(tap(LONG_ID)));
        assertTrue(queue.add(tap("B")));
        assertEquals(Arrays.asList("A", LONG_LINK, LONG_ID, "B"), ids(queue));
        // the saved state has only the small ones, and no key: these did not come with the first intent
        List<String> small = new ArrayList<>();
        for (PendingStartQueue.Entry entry : queue.savedEntries()) small.add(entry.messageId);
        assertEquals(Arrays.asList("A", "B"), small);
        assertNull(queue.unsavedInitialKey());

        assertTrue(queue.read(queue.first().key));
        // the JavaScript gets the whole link
        assertEquals(LONG_LINK, queue.first().url);
        assertEquals("android.intent.action.VIEW", queue.first().action);
        assertTrue(queue.read(queue.first().key));
        assertEquals(LONG_ID, queue.first().messageId);
        assertTrue(queue.read(queue.first().key));
        assertEquals("B", queue.first().messageId);
        assertTrue(queue.read(queue.first().key));
        assertNull(queue.first());
    }

    @Test
    public void aLongEntryOfALaterIntentIsLostOnlyByTheEndOfTheProcess() {
        PendingStartQueue before = new PendingStartQueue();
        before.restore(null, false, false, tap("A"), null);
        assertTrue(before.read(before.first().key));
        before.add(link(LONG_LINK));
        before.add(tap("B"));
        assertNull(before.unsavedInitialKey());

        // The system ended the process. The new activity gets the first intent of the task (tap A) again:
        // A was read and is not queued again, B waits, the long link of the later intent is gone.
        PendingStartQueue after = new PendingStartQueue();
        after.restore(saved(before), true, false, tap("A"), before.unsavedInitialKey());
        assertEquals(Collections.singletonList("B"), ids(after));
    }

    @Test
    public void aLongLinkThatStartedTheAppWaitsAndComesBackAfterTheEndOfTheProcess() {
        // a cold start by the long link
        PendingStartQueue first = new PendingStartQueue();
        first.restore(null, false, false, link(LONG_LINK), null);
        assertEquals(LONG_LINK, first.first().url);
        String key = first.first().key;
        first.add(tap("B"));
        // not in the saved list, but the saved state knows that it was not read
        assertEquals(Collections.singletonList("B"), ids(savedOnly(first)));
        assertEquals(key, first.unsavedInitialKey());

        // The system ended the process before the unlock. The intent of the activity still has the link: it
        // waits again, first in line, with the same key.
        PendingStartQueue second = new PendingStartQueue();
        second.restore(saved(first), true, false, link(LONG_LINK), first.unsavedInitialKey());
        assertEquals(Arrays.asList(LONG_LINK, "B"), ids(second));
        assertEquals(key, second.first().key);
        // again (the app was not unlocked in the second process either)
        PendingStartQueue third = new PendingStartQueue();
        third.restore(saved(second), true, false, link(LONG_LINK), second.unsavedInitialKey());
        assertEquals(Arrays.asList(LONG_LINK, "B"), ids(third));
        assertEquals(key, third.first().key);

        // The JavaScript reads it. After that the saved state has no key: the same intent does not open again.
        assertTrue(third.read(key));
        assertNull(third.unsavedInitialKey());
        PendingStartQueue fourth = new PendingStartQueue();
        fourth.restore(saved(third), true, false, link(LONG_LINK), third.unsavedInitialKey());
        assertEquals(Collections.singletonList("B"), ids(fourth));
    }

    @Test
    public void aKeyInTheSavedStateQueuesOnlyAFirstIntentThatIsTooLong() {
        List<PendingStartQueue.Entry> none = new ArrayList<>();
        // a small first intent is in the list or was read: a key does not bring it back
        PendingStartQueue small = new PendingStartQueue();
        small.restore(none, true, false, tap("A"), "some-key");
        assertNull(small.first());
        // no key, an empty key, a key that this class did not make
        for (String key : new String[] {null, "", chars(65)}) {
            PendingStartQueue queue = new PendingStartQueue();
            queue.restore(none, true, false, link(LONG_LINK), key);
            assertNull(queue.first());
        }
        // a plain first intent
        PendingStartQueue plain = new PendingStartQueue();
        plain.restore(none, true, false, null, "some-key");
        assertNull(plain.first());
    }

    @Test
    public void aLongFirstIntentWhoseLinkWasDeliveredDoesNotComeBack() {
        // a long link with a notification; the messaging library has no message for the id yet
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(null, false, false, PendingStartQueue.from(VIEW, LONG_LINK, "A", null), null);
        String key = queue.first().key;
        assertEquals(key, queue.unsavedInitialKey());
        queue.deferMessage(key);
        // the id waits for a next read, small enough for the saved list; the link is not read again
        assertNull(queue.unsavedInitialKey());
        assertEquals(Collections.singletonList("A"), ids(savedOnly(queue)));
        PendingStartQueue after = new PendingStartQueue();
        after.restore(saved(queue), true, false, PendingStartQueue.from(VIEW, LONG_LINK, "A", null),
                queue.unsavedInitialKey());
        assertEquals(Collections.singletonList("A"), ids(after));
        assertNull(after.first().url);
        assertEquals(key, after.first().key);
    }

    @Test
    public void theLimitOfEntriesCountsLongEntriesToo() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(null, false, false, link(LONG_LINK), null);
        for (int i = 0; i < PendingStartQueue.MAX_ENTRIES; i++) queue.add(tap("m" + i));
        // the long first entry was the oldest: it left, and the saved state does not bring it back
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        assertEquals("m0", queue.first().messageId);
        assertNull(queue.unsavedInitialKey());
    }

    // --- the start of an activity ---

    @Test
    public void aNewTaskQueuesItsFirstIntent() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(null, false, false, tap("A"), null);
        assertEquals(Collections.singletonList("A"), ids(queue));
        // (a mark without a saved state can not be: the mark lives in the saved state)
        queue.restore(null, false, true, tap("A"), null);
        assertEquals(Collections.singletonList("A"), ids(queue));
        // a plain start
        queue.restore(null, false, false, null, null);
        assertNull(queue.first());
    }

    @Test
    public void aRestoredActivityTakesTheSavedListAndNotItsFirstIntentAgain() {
        PendingStartQueue before = new PendingStartQueue();
        before.restore(null, false, false, tap("A"), null);
        assertTrue(before.read(before.first().key));
        before.add(tap("B"));
        before.add(link("xumm://c"));

        // the system ended the process: the activity comes again with the intent of tap A
        PendingStartQueue after = new PendingStartQueue();
        after.restore(saved(before), true, false, tap("A"), null);
        assertEquals(Arrays.asList("B", "xumm://c"), ids(after));
        // the keys are the same: a "finish" of the JavaScript for the head still fits
        assertEquals(before.first().key, after.first().key);

        // an empty saved list: all was read, nothing comes back
        PendingStartQueue empty = new PendingStartQueue();
        empty.restore(new ArrayList<PendingStartQueue.Entry>(), true, false, tap("A"), null);
        assertNull(empty.first());
    }

    @Test
    public void theReadMarkOfAnOlderBuildStopsTheFirstIntent() {
        // saved by a build from before the list: only the mark "the JavaScript read the start intent"
        PendingStartQueue read = new PendingStartQueue();
        read.restore(null, true, true, tap("A"), null);
        assertNull(read.first());
        // no mark: the app was never unlocked after that tap, it is still to be opened
        PendingStartQueue unread = new PendingStartQueue();
        unread.restore(null, true, false, tap("A"), null);
        assertEquals(Collections.singletonList("A"), ids(unread));
        // the list wins over the mark
        PendingStartQueue list = new PendingStartQueue();
        list.restore(saved(unread), true, true, tap("A"), null);
        assertEquals(Collections.singletonList("A"), ids(list));
    }

    @Test
    public void aSavedStateWithOtherContentIsNotTrusted() {
        List<PendingStartQueue.Entry> saved = new ArrayList<>();
        saved.add(null);
        saved.add(new PendingStartQueue.Entry(null, null, null, "no key", 0));
        saved.add(new PendingStartQueue.Entry("k1", null, null, null, 0));
        saved.add(new PendingStartQueue.Entry("k2", MAIN, "xumm://other-action", null, 0));
        saved.add(new PendingStartQueue.Entry("k3", VIEW, chars(PendingStartQueue.MAX_URL + 1), null, 0));
        saved.add(new PendingStartQueue.Entry("k4", null, null, chars(PendingStartQueue.MAX_MESSAGE_ID + 1), 0));
        saved.add(new PendingStartQueue.Entry("k5", null, null, "spent", PendingStartQueue.MAX_MESSAGE_MISSES));
        saved.add(new PendingStartQueue.Entry("k6", null, null, "negative", -1));
        saved.add(new PendingStartQueue.Entry("k7", VIEW, null, "action without a link", 0));
        saved.add(new PendingStartQueue.Entry("good", VIEW, "xumm://good", "0:1", 1));
        for (int i = 0; i < PendingStartQueue.MAX_ENTRIES + 4; i++) {
            saved.add(new PendingStartQueue.Entry("n" + i, null, null, "m" + i, 0));
        }
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(saved, true, false, null, null);
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        // the newest stay
        assertEquals("m4", queue.first().messageId);

        PendingStartQueue one = new PendingStartQueue();
        one.restore(saved.subList(0, 10), true, false, null, null);
        assertEquals(1, one.entries().size());
        assertEquals("good", one.first().key);
        assertEquals(1, one.first().misses);
    }

    // --- the order ---

    @Test
    public void entriesAreReadInTheOrderTheyCameAndOnlyTheHeadCanBeRead() {
        PendingStartQueue queue = new PendingStartQueue();
        assertFalse(queue.add(null));
        assertTrue(queue.add(tap("A")));
        assertTrue(queue.add(link("xumm://b")));
        assertTrue(queue.add(tap("C")));
        String a = queue.first().key;
        String b = queue.entries().get(1).key;
        assertFalse(queue.read(b));
        assertFalse(queue.read(null));
        assertFalse(queue.read("another key"));
        assertEquals(Arrays.asList("A", "xumm://b", "C"), ids(queue));
        assertTrue(queue.read(a));
        // a second "finish" for the same entry changes nothing
        assertFalse(queue.read(a));
        assertEquals(Arrays.asList("xumm://b", "C"), ids(queue));
        assertTrue(queue.read(b));
        assertTrue(queue.read(queue.first().key));
        assertNull(queue.first());
        assertFalse(queue.read(a));
    }

    @Test
    public void aMessageWithoutAnAnswerGoesToTheEndWithoutItsLink() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(PendingStartQueue.from(VIEW, "xumm://a", "A", null));
        queue.add(tap("B"));
        String a = queue.first().key;
        queue.deferMessage(a);
        assertEquals(Arrays.asList("B", "A"), ids(queue));
        PendingStartQueue.Entry deferred = queue.entries().get(1);
        // the same key, the link was delivered and is gone, one read without a message
        assertEquals(a, deferred.key);
        assertNull(deferred.url);
        assertNull(deferred.action);
        assertEquals(1, deferred.misses);
        // not the head: nothing changes
        queue.deferMessage(a);
        assertEquals(Arrays.asList("B", "A"), ids(queue));
        assertEquals(1, deferred.misses);
    }

    @Test
    public void aLinkWithoutAMessageIsNotPutBack() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(link("xumm://a"));
        queue.deferMessage(queue.first().key);
        assertNull(queue.first());
    }

    // --- the limits ---

    @Test
    public void oneMoreThanTheLimitDropsTheOldest() {
        PendingStartQueue queue = new PendingStartQueue();
        for (int i = 0; i < PendingStartQueue.MAX_ENTRIES; i++) assertTrue(queue.add(tap("m" + i)));
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        String oldest = queue.first().key;
        assertTrue(queue.add(tap("new")));
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        assertEquals("m1", queue.first().messageId);
        assertEquals("new", queue.entries().get(PendingStartQueue.MAX_ENTRIES - 1).messageId);
        // the JavaScript was busy with the entry that left: its "finish" changes nothing
        assertFalse(queue.read(oldest));
        queue.deferMessage(oldest);
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
    }

    @Test
    public void aMessageIdThatNeverGetsItsMessageLeavesAfterSomeReads() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(tap("lost"));
        String key = queue.first().key;
        for (int read = 1; read < PendingStartQueue.MAX_MESSAGE_MISSES; read++) {
            queue.deferMessage(key);
            assertEquals(Collections.singletonList("lost"), ids(queue));
            assertEquals(read, queue.first().misses);
        }
        queue.deferMessage(key);
        assertNull(queue.first());
    }

    @Test
    public void theCountOfReadsWithoutAMessageSurvivesTheSavedState() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(tap("lost"));
        String key = queue.first().key;
        for (int read = 1; read < PendingStartQueue.MAX_MESSAGE_MISSES; read++) {
            queue.deferMessage(key);
            PendingStartQueue next = new PendingStartQueue();
            next.restore(saved(queue), true, false, null, null);
            queue = next;
            assertEquals(read, queue.first().misses);
        }
        queue.deferMessage(key);
        assertNull(queue.first());
    }
}
