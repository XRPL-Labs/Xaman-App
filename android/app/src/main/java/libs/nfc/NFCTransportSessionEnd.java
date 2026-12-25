package libs.nfc;

import androidx.annotation.Nullable;

/**
 * The cause that JS gets for the end of a session of this module.
 *
 * Android has one reader mode for each activity. When the Tangem SDK has the reader (its reader mode took
 * the place of the one of this module), the session of this module ended because of that session, whatever
 * asked for the end: the cause is "otherSession".
 *
 * What the end does to reader mode and to the tag is NOT decided here: NFCTransportCore does that in its
 * pass on the native modules thread, from one look at the Tangem state (no reader mode off and no close of
 * the tag while the Tangem SDK has the reader). Its tests are in NFCTransportCoreTest.
 * JVM tests of this class: android/app/src/test/java/libs/nfc/NFCTransportSessionEndTest.java
 */
public final class NFCTransportSessionEnd {
    public static final String APP = "app";
    public static final String BACKGROUND = "background";
    public static final String OTHER_SESSION = "otherSession";
    // reader mode did not start again (restartPolling): the event has the failure
    public static final String FAILED = "failed";

    /** The cause that JS gets with the sessionEnded event. */
    public final String cause;

    private NFCTransportSessionEnd(String cause) {
        this.cause = cause;
    }

    /**
     * @param requested why this module ends its session: app, background, otherSession or failed
     * @param other     the state of the Tangem session at this moment
     */
    public static NFCTransportSessionEnd of(String requested, @Nullable NFCTransportOtherSession other) {
        if (OTHER_SESSION.equals(requested) || (other != null && other.isTangem())) {
            return new NFCTransportSessionEnd(OTHER_SESSION);
        }
        return new NFCTransportSessionEnd(requested);
    }
}
