package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import org.junit.Test;

import java.io.IOException;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 * JS makes the stable error value from these facts (src/common/libs/nfcTransport.ts).
 */
public class NFCTransportFailureTest {
    @Test
    public void aValueOfTheModule() {
        NFCTransportFailure failure = NFCTransportFailure.of("NO_TAG", "No connected tag", "transceive");
        assertEquals("NO_TAG", failure.code);
        assertEquals("No connected tag", failure.message);
        assertEquals("android", failure.facts.get("platform"));
        assertEquals("transceive", failure.facts.get("stage"));
        assertFalse(failure.facts.containsKey("exception"));
    }

    @Test
    public void anExceptionGivesItsClassAndMessage() {
        NFCTransportFailure failure = NFCTransportFailure.of(new IOException("Transceive failed"), "transceive");
        assertEquals("NATIVE_ERROR", failure.code);
        assertEquals("Transceive failed", failure.message);
        assertEquals("android", failure.facts.get("platform"));
        assertEquals("transceive", failure.facts.get("stage"));
        assertEquals("java.io.IOException", failure.facts.get("exception"));
        assertEquals("Transceive failed", failure.facts.get("message"));
        assertFalse(failure.facts.containsKey("cause"));
    }

    @Test
    public void anExceptionWithoutMessageAndWithCause() {
        NFCTransportFailure failure = NFCTransportFailure.of(
                new IllegalStateException(null, new SecurityException("Tag is out of date")), "connect");
        assertEquals("", failure.message);
        assertEquals("java.lang.IllegalStateException", failure.facts.get("exception"));
        assertEquals("", failure.facts.get("message"));
        assertEquals("java.lang.SecurityException", failure.facts.get("cause"));
        assertEquals("Tag is out of date", failure.facts.get("causeMessage"));
    }

    @Test
    public void moreFacts() {
        NFCTransportFailure failure = NFCTransportFailure.of("APDU_TOO_LONG", "too long", "transceive")
                .with("length", 300)
                .with("maxTransceiveLength", 261)
                .with("extendedLengthSupported", false)
                .with("ignored", new Object())
                .with("alsoIgnored", null);
        assertEquals(300, failure.facts.get("length"));
        assertEquals(261, failure.facts.get("maxTransceiveLength"));
        assertEquals(false, failure.facts.get("extendedLengthSupported"));
        assertFalse(failure.facts.containsKey("ignored"));
        assertNull(failure.facts.get("alsoIgnored"));
    }
}
