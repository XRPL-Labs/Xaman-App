package libs.notification;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.notification.PushMessageIdsTest'
 * The rule of PushMessagingService for a push message that is delivered a second time.
 */
public class PushMessageIdsTest {
    @Test
    public void aMessageIsNewOneTime() {
        PushMessageIds ids = new PushMessageIds(PushMessageIds.LIMIT);
        assertTrue(ids.firstTime("0:1"));
        assertFalse(ids.firstTime("0:1"));
        assertFalse(ids.firstTime("0:1"));
        assertTrue(ids.firstTime("0:2"));
        assertFalse(ids.firstTime("0:1"));
        assertFalse(ids.firstTime("0:2"));
    }

    /**
     * The service records the id before it looks if the app is in front. So the first delivery (app in front,
     * nothing shown by the service) makes the second delivery (app not in front) "not new": not shown.
     */
    @Test
    public void theFirstDeliveryCountsAlsoWhenNothingWasShownForIt() {
        PushMessageIds ids = new PushMessageIds(PushMessageIds.LIMIT);
        boolean firstDeliveryIsNew = ids.firstTime("0:in-front");
        boolean secondDeliveryIsNew = ids.firstTime("0:in-front");
        assertTrue(firstDeliveryIsNew);
        assertFalse(secondDeliveryIsNew);
    }

    @Test
    public void theListHasTheLimitOfTheMessagingSdk() {
        assertEquals(10, PushMessageIds.LIMIT);
        PushMessageIds ids = new PushMessageIds(PushMessageIds.LIMIT);
        assertTrue(ids.firstTime("0:first"));
        for (int i = 0; i < PushMessageIds.LIMIT - 1; i++) assertTrue(ids.firstTime("0:other-" + i));
        // the list is full and still has the first id
        assertFalse(ids.firstTime("0:first"));
        // one more id: the oldest one goes
        assertTrue(ids.firstTime("0:one-more"));
        assertTrue(ids.firstTime("0:first"));
        // (that put "0:first" back and took "0:other-0" out)
        assertFalse(ids.firstTime("0:one-more"));
        assertTrue(ids.firstTime("0:other-0"));
    }

    @Test
    public void aLimitBelowOneIsOne() {
        PushMessageIds ids = new PushMessageIds(0);
        assertTrue(ids.firstTime("0:1"));
        assertFalse(ids.firstTime("0:1"));
        assertTrue(ids.firstTime("0:2"));
        assertTrue(ids.firstTime("0:1"));
    }
}
