package com.xrpllabs.xumm;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'com.xrpllabs.xumm.StartIntentTest'
 * The behaviour on a device (issue 728): the system ends the process and keeps the task, then a tap on a
 * notification starts the app again; after the unlock the review of that sign request opens.
 */
public class StartIntentTest {
    @Test
    public void anIntentBeforeReactNativeIsUpIsKeptForTheStart() {
        // the activity was made again for a task the system kept: React Native has no context yet
        assertTrue(StartIntent.keepForStart(true, false));
    }

    @Test
    public void anIntentThatReactNativeDeliversIsNotKept() {
        // the app is alive: the JavaScript gets the intent as an event, and must not read it again at a start
        assertFalse(StartIntent.keepForStart(true, true));
    }

    @Test
    public void aPlainStartIsNeverKept() {
        // the launcher or the recents list: nothing to open, and the activity can hold an intent that the
        // JavaScript did not read yet (a tap on a notification, the app not unlocked after it)
        assertFalse(StartIntent.keepForStart(false, false));
        assertFalse(StartIntent.keepForStart(false, true));
    }

    private static final String MAIN = "android.intent.action.MAIN";

    @Test
    public void aNotificationIsAMessageIdThatIsANonEmptyString() {
        assertTrue(StartIntent.carriesSomethingToOpen(MAIN, false, "0:1796516596453373%3618826236188262", null));
        // the older key, when the first one is not there (or is not a string: the library reads it as "not there")
        assertTrue(StartIntent.carriesSomethingToOpen(MAIN, false, null, "0:17965"));
        assertTrue(StartIntent.carriesSomethingToOpen(MAIN, false, 42, "0:17965"));
        // not a string, or empty: the library reads no notification from it
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, false, 42, null));
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, false, null, 42L));
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, false, "", null));
        // an empty string in the first key wins over the second key (the library does not look further)
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, false, "", "0:17965"));
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, false, null, ""));
    }

    @Test
    public void aLinkIsDataWithTheActionsThatReactNativeReads() {
        assertTrue(StartIntent.carriesSomethingToOpen("android.intent.action.VIEW", true, null, null));
        assertTrue(StartIntent.carriesSomethingToOpen("android.nfc.action.NDEF_DISCOVERED", true, null, null));
        // data with another action is not read as a link
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, true, null, null));
        assertFalse(StartIntent.carriesSomethingToOpen("android.nfc.action.TECH_DISCOVERED", true, null, null));
        assertFalse(StartIntent.carriesSomethingToOpen(null, true, null, null));
        // the action with no data
        assertFalse(StartIntent.carriesSomethingToOpen("android.intent.action.VIEW", false, null, null));
    }

    @Test
    public void aPlainStartCarriesNothing() {
        assertFalse(StartIntent.carriesSomethingToOpen(MAIN, false, null, null));
        assertFalse(StartIntent.carriesSomethingToOpen(null, false, null, null));
        // a link and a notification in one intent
        assertTrue(StartIntent.carriesSomethingToOpen("android.intent.action.VIEW", true, "0:1", null));
    }

    @Test
    public void aRestoredActivityForgetsAStartIntentThatWasReadBefore() {
        // the JavaScript read it in an earlier process: the same notification must not open a second time
        assertTrue(StartIntent.oldOnRestore(true, true));
    }

    @Test
    public void aRestoredActivityKeepsAStartIntentThatWasNotReadYet() {
        // the app was never unlocked after the tap: the request is still to be opened
        assertFalse(StartIntent.oldOnRestore(true, false));
    }

    @Test
    public void aNewActivityKeepsItsStartIntent() {
        assertFalse(StartIntent.oldOnRestore(false, false));
        assertFalse(StartIntent.oldOnRestore(false, true));
    }

    @Test
    public void theReadMarkIsForOneActivityAndComesBackFromItsSavedState() {
        StartIntent.startOfActivity(false);
        assertFalse(StartIntent.wasRead());
        StartIntent.markRead();
        assertTrue(StartIntent.wasRead());
        // the activity is made again after the end of the process: its saved state has the mark
        StartIntent.startOfActivity(true);
        assertTrue(StartIntent.wasRead());
        // a new task: nothing was read
        StartIntent.startOfActivity(false);
        assertFalse(StartIntent.wasRead());
    }
}
