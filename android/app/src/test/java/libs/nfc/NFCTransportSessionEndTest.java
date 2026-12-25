package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 *
 * The cause that JS gets for the end of a session. What the end does to reader mode and to the tag is
 * decided in NFCTransportCore: NFCTransportCoreTest has those tests.
 */
public class NFCTransportSessionEndTest {
    private static class TangemLike {
        @SuppressWarnings("unused")
        private boolean sessionStarted;

        TangemLike(boolean sessionStarted) {
            this.sessionStarted = sessionStarted;
        }
    }

    private static final String[] CAUSES = {
            NFCTransportSessionEnd.APP, NFCTransportSessionEnd.BACKGROUND, NFCTransportSessionEnd.OTHER_SESSION,
            NFCTransportSessionEnd.FAILED,
    };

    @Test
    public void theTangemSdkHasTheReaderEveryEndIsBecauseOfTheOtherSession() {
        NFCTransportOtherSession tangem = NFCTransportOtherSession.of(new TangemLike(true));
        assertTrue(tangem.isTangem());
        for (String cause : CAUSES) {
            assertEquals(cause, "otherSession", NFCTransportSessionEnd.of(cause, tangem).cause);
        }
    }

    @Test
    public void noTangemSessionTheCauseStays() {
        NFCTransportOtherSession[] idle = {
                NFCTransportOtherSession.of(new TangemLike(false)),
                NFCTransportOtherSession.of(null),
                null,
        };
        for (NFCTransportOtherSession other : idle) {
            assertEquals("app", NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, other).cause);
            assertEquals("background", NFCTransportSessionEnd.of(NFCTransportSessionEnd.BACKGROUND, other).cause);
            assertEquals("failed", NFCTransportSessionEnd.of(NFCTransportSessionEnd.FAILED, other).cause);
        }
    }

    @Test
    public void anEndBecauseOfTheOtherSessionKeepsThatCause() {
        // the module saw the Tangem session at an earlier call; the state at this moment does not matter
        NFCTransportOtherSession[] any = {
                NFCTransportOtherSession.of(new TangemLike(false)),
                NFCTransportOtherSession.of(new TangemLike(true)),
                NFCTransportOtherSession.unknown("test"),
                null,
        };
        for (NFCTransportOtherSession other : any) {
            assertEquals("otherSession", NFCTransportSessionEnd.of(NFCTransportSessionEnd.OTHER_SESSION, other).cause);
        }
    }

    @Test
    public void anUnknownTangemStateKeepsTheCause() {
        // the look did not work: it is not a Tangem session
        assertEquals("app", NFCTransportSessionEnd.of(
                NFCTransportSessionEnd.APP, NFCTransportOtherSession.unknown("fieldNotFound")).cause);
    }

    @Test
    public void theCausesOfAScanThatStartsDuringASession() {
        // 1. this module has a session, no Tangem session
        TangemLike tangem = new TangemLike(false);
        assertEquals("app", NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, NFCTransportOtherSession.of(tangem)).cause);

        // 2. the Tangem flow starts (its reader mode takes the place of this one); the feature cleans up
        //    and calls endSession, or the app goes to the background
        tangem.sessionStarted = true;
        assertEquals("otherSession", NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, NFCTransportOtherSession.of(tangem)).cause);
        assertEquals("otherSession", NFCTransportSessionEnd.of(NFCTransportSessionEnd.BACKGROUND, NFCTransportOtherSession.of(tangem)).cause);

        // 3. the Tangem flow ended: the next session of this module ends with its own cause
        tangem.sessionStarted = false;
        assertEquals("app", NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, NFCTransportOtherSession.of(tangem)).cause);
    }
}
