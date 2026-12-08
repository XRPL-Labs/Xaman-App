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

}
