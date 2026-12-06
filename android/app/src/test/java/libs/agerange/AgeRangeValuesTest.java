package libs.agerange;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * JVM tests (no device, no Google Play): ./gradlew :app:testDebugUnitTest --tests 'libs.agerange.*'
 * The values of the Play Age Signals API as results for JS, and the check of the options.
 */
public class AgeRangeValuesTest {
    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> values = new HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            values.put((String) pairs[i], pairs[i + 1]);
        }
        return values;
    }

    private static void assertFailure(String code, AgeRangeOutcome outcome) {
        assertTrue(outcome.toString(), outcome.isFailure());
        assertEquals(code, outcome.errorCode);
    }

    // results for JS

    @Test
    public void sharedResultHasOnlyTheDocumentedFields() {
        assertEquals(
                map("status", "shared", "lowerBound", 18, "source", "confirmed", "sourceDetail", "TIER_D"),
                AgeRangeOutcome.shared(18, null, "confirmed", "TIER_D").toMap());
        assertEquals(
                map("status", "shared", "lowerBound", 13, "upperBound", 15, "source", "guardian"),
                AgeRangeOutcome.shared(13, 15, "guardian", null).toMap());
        assertEquals(
                map("status", "shared", "lowerBound", 0, "upperBound", 12, "source", "guardian", "sourceDetail", "TIER_B"),
                AgeRangeOutcome.shared(0, 12, "guardian", "TIER_B").toMap());
    }

    @Test
    public void otherResults() {
        assertEquals(map("status", "declined"), AgeRangeOutcome.declined().toMap());
        assertEquals(map("status", "notAvailable", "reason", "NO_STORE"), AgeRangeOutcome.notAvailable("NO_STORE").toMap());
        assertFalse(AgeRangeOutcome.declined().isFailure());
        assertTrue(AgeRangeOutcome.failure("FAILED", "x").isFailure());
        try {
            AgeRangeOutcome.failure("FAILED", "x").toMap();
            fail("a failure gave a result");
        } catch (IllegalStateException expected) {
            // a failure rejects the promise
        }
    }

    @Test
    public void theTextOfAnOutcomeHasNoAge() {
        String text = AgeRangeOutcome.shared(13, 15, "guardian", "TIER_B").toString();
        assertFalse(text, text.contains("13") || text.contains("15"));
    }

    // requestAgeSignalsAccess

    @Test
    public void accessStatus() {
        assertNull("shared: go on", AgeRangeValues.fromAccessStatus(AgeRangeValues.ACCESS_SHARED));
        assertEquals(AgeRangeOutcome.declined(), AgeRangeValues.fromAccessStatus(AgeRangeValues.ACCESS_NOT_SHARED));
        assertEquals(
                AgeRangeOutcome.notAvailable("VERIFICATION_REQUIRED"),
                AgeRangeValues.fromAccessStatus(AgeRangeValues.ACCESS_VERIFICATION_REQUIRED));
    }

    @Test
    public void anAccessStatusThatIsNotKnownIsNeverShared() {
        for (Integer status : new Integer[]{null, 0, 4, 99, -1}) {
            assertFailure("FAILED", AgeRangeValues.fromAccessStatus(status));
        }
    }

    // checkAgeSignals

    @Test
    public void ranges() {
        assertEquals(
                AgeRangeOutcome.shared(18, null, "self", "TIER_A"),
                AgeRangeValues.fromSignals(18, null, AgeRangeValues.TIER_A));
        assertEquals(
                AgeRangeOutcome.shared(13, 15, "guardian", "TIER_B"),
                AgeRangeValues.fromSignals(13, 15, AgeRangeValues.TIER_B));
        assertEquals(
                AgeRangeOutcome.shared(18, null, "confirmed", "TIER_C"),
                AgeRangeValues.fromSignals(18, null, AgeRangeValues.TIER_C));
        assertEquals(
                AgeRangeOutcome.shared(18, null, "confirmed", "TIER_D"),
                AgeRangeValues.fromSignals(18, null, AgeRangeValues.TIER_D));
        assertEquals(
                AgeRangeOutcome.shared(0, 12, "guardian", "TIER_B"),
                AgeRangeValues.fromSignals(0, 12, AgeRangeValues.TIER_B));
        assertEquals(
                AgeRangeOutcome.shared(16, 17, "unknown", null),
                AgeRangeValues.fromSignals(16, 17, null));
        assertEquals(
                AgeRangeOutcome.shared(16, 17, "unknown", null),
                AgeRangeValues.fromSignals(16, 17, 0));
        assertEquals(
                AgeRangeOutcome.shared(16, 17, "unknown", null),
                AgeRangeValues.fromSignals(16, 17, 5));
    }

    @Test
    public void aRangeWithoutLimitsIsNotShared() {
        assertEquals(AgeRangeOutcome.declined(), AgeRangeValues.fromSignals(null, null, null));
        assertEquals(AgeRangeOutcome.declined(), AgeRangeValues.fromSignals(null, null, AgeRangeValues.TIER_A));
    }

    @Test
    public void aRangeThatIsNotValidIsAFailure() {
        assertFailure("FAILED", AgeRangeValues.fromSignals(-1, null, AgeRangeValues.TIER_A));
        assertFailure("FAILED", AgeRangeValues.fromSignals(18, 151, AgeRangeValues.TIER_A));
        assertFailure("FAILED", AgeRangeValues.fromSignals(18, 12, AgeRangeValues.TIER_A));
        assertFailure("FAILED", AgeRangeValues.fromSignals(null, -3, AgeRangeValues.TIER_A));
    }

    // error codes

    @Test
    public void errorCodes() {
        assertEquals(AgeRangeOutcome.notAvailable("NO_STORE"), AgeRangeValues.fromErrorCode(AgeRangeValues.PLAY_STORE_NOT_FOUND));
        assertEquals(AgeRangeOutcome.notAvailable("NO_STORE"), AgeRangeValues.fromErrorCode(AgeRangeValues.PLAY_SERVICES_NOT_FOUND));
        assertEquals(AgeRangeOutcome.notAvailable("STORE_OUTDATED"), AgeRangeValues.fromErrorCode(AgeRangeValues.API_NOT_AVAILABLE));
        assertEquals(AgeRangeOutcome.notAvailable("STORE_OUTDATED"), AgeRangeValues.fromErrorCode(AgeRangeValues.PLAY_STORE_VERSION_OUTDATED));
        assertEquals(AgeRangeOutcome.notAvailable("STORE_OUTDATED"), AgeRangeValues.fromErrorCode(AgeRangeValues.PLAY_SERVICES_VERSION_OUTDATED));
        assertEquals(AgeRangeOutcome.notAvailable("NOT_FROM_STORE"), AgeRangeValues.fromErrorCode(AgeRangeValues.APP_NOT_OWNED));
        assertEquals(AgeRangeOutcome.notAvailable("NOT_SUPPORTED"), AgeRangeValues.fromErrorCode(AgeRangeValues.DEVICE_NOT_SUPPORTED));
        assertEquals(AgeRangeOutcome.notAvailable("SERVICE"), AgeRangeValues.fromErrorCode(AgeRangeValues.SDK_VERSION_OUTDATED));
        assertFailure("NETWORK", AgeRangeValues.fromErrorCode(AgeRangeValues.NETWORK_ERROR));
        assertFailure("FAILED", AgeRangeValues.fromErrorCode(AgeRangeValues.CANNOT_BIND_TO_SERVICE));
        assertFailure("FAILED", AgeRangeValues.fromErrorCode(AgeRangeValues.CLIENT_TRANSIENT_ERROR));
        assertFailure("FAILED", AgeRangeValues.fromErrorCode(AgeRangeValues.INTERNAL_ERROR));
    }

    @Test
    public void anErrorCodeThatIsNotKnownIsAFailure() {
        for (int code : new int[]{0, 1, -12, -99, -101, Integer.MIN_VALUE}) {
            assertFailure("FAILED", AgeRangeValues.fromErrorCode(code));
        }
    }

    // Google Play services on the device

    @Test
    public void playServicesMissing() {
        assertFalse("SUCCESS", AgeRangeValues.playServicesMissing(0));
        assertTrue("SERVICE_MISSING", AgeRangeValues.playServicesMissing(1));
        assertFalse("SERVICE_VERSION_UPDATE_REQUIRED", AgeRangeValues.playServicesMissing(2));
        assertTrue("SERVICE_DISABLED", AgeRangeValues.playServicesMissing(3));
        assertTrue("SERVICE_INVALID", AgeRangeValues.playServicesMissing(9));
        assertFalse("SERVICE_UPDATING", AgeRangeValues.playServicesMissing(18));
    }

    // options

    @Test
    public void validAges() {
        assertNull(AgeRangeValues.gates(null));
        assertEquals(Collections.singletonList(18), AgeRangeValues.gates(Collections.singletonList(18.0)));
        assertEquals(Collections.singletonList(2), AgeRangeValues.gates(Collections.singletonList(2.0)));
        assertEquals(Arrays.asList(13, 16, 18), AgeRangeValues.gates(Arrays.asList(13.0, 16.0, 18.0)));
        assertEquals(Arrays.asList(16, 18), AgeRangeValues.gates(Arrays.asList(16, 18)));
    }

    @Test
    public void agesThatAreRefused() {
        List<List<?>> bad = Arrays.asList(
                Collections.emptyList(),
                Arrays.asList(10.0, 12.0, 14.0, 16.0),
                Collections.singletonList(1.0),
                Collections.singletonList(19.0),
                Collections.singletonList(17.5),
                Collections.singletonList("18"),
                Collections.singletonList(true),
                Collections.singletonList(null),
                Collections.singletonList(Double.NaN),
                Collections.singletonList(Double.POSITIVE_INFINITY),
                Arrays.asList(18.0, 16.0),
                Arrays.asList(16.0, 16.0),
                Arrays.asList(16.0, 17.0));
        for (List<?> values : bad) {
            try {
                AgeRangeValues.gates(values);
                fail("accepted: " + values);
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("ageGates"));
            }
        }
    }
}
