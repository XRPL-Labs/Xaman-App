package libs.agerange;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;

import com.google.android.play.agesignals.AgeSignalsAccessRequest;
import com.google.android.play.agesignals.AgeSignalsAccessResult;
import com.google.android.play.agesignals.AgeSignalsException;
import com.google.android.play.agesignals.AgeSignalsResult;
import com.google.android.play.agesignals.model.AgeRangeSource;
import com.google.android.play.agesignals.model.AgeSignalsErrorCode;
import com.google.android.play.agesignals.model.AgeSignalsStatus;
import com.google.android.play.agesignals.testing.FakeAgeSignalsManager;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * JVM tests (no device, no Google Play): ./gradlew :app:testDebugUnitTest --tests 'libs.agerange.*'
 * The whole request against the FakeAgeSignalsManager of the library: shared, not shared, verification
 * necessary, and each error of each of the two steps.
 */
public class AgeRangeFlowTest {
    // the listeners run at once, on the thread of the test
    private static final Executor DIRECT = Runnable::run;

    private FakeAgeSignalsManager manager;
    private AgeSignalsAccessRequest accessRequest;
    private List<AgeRangeOutcome> outcomes;

    @Before
    public void setUp() {
        manager = new FakeAgeSignalsManager();
        accessRequest = AgeSignalsAccessRequest.builder().setActivity(new Activity()).build();
        outcomes = new ArrayList<>();
    }

    private AgeRangeOutcome run() {
        AgeRangeFlow.run(manager, accessRequest, DIRECT, outcomes::add);
        assertEquals("one outcome, one time", 1, outcomes.size());
        assertNotNull(outcomes.get(0));
        return outcomes.get(0);
    }

    private void access(int status) {
        manager.setNextAgeSignalsAccessResult(AgeSignalsAccessResult.builder().setAgeSignalsStatus(status).build());
    }

    private void accessShared() {
        access(AgeSignalsStatus.SHARED);
    }

    @Test
    public void theNumbersOfTheModuleAreThoseOfTheLibrary() {
        assertEquals(AgeSignalsStatus.SHARED, AgeRangeValues.ACCESS_SHARED);
        assertEquals(AgeSignalsStatus.NOT_SHARED, AgeRangeValues.ACCESS_NOT_SHARED);
        assertEquals(AgeSignalsStatus.VERIFICATION_REQUIRED, AgeRangeValues.ACCESS_VERIFICATION_REQUIRED);

        assertEquals(AgeRangeSource.TIER_A, AgeRangeValues.TIER_A);
        assertEquals(AgeRangeSource.TIER_B, AgeRangeValues.TIER_B);
        assertEquals(AgeRangeSource.TIER_C, AgeRangeValues.TIER_C);
        assertEquals(AgeRangeSource.TIER_D, AgeRangeValues.TIER_D);

        assertEquals(AgeSignalsErrorCode.API_NOT_AVAILABLE, AgeRangeValues.API_NOT_AVAILABLE);
        assertEquals(AgeSignalsErrorCode.PLAY_STORE_NOT_FOUND, AgeRangeValues.PLAY_STORE_NOT_FOUND);
        assertEquals(AgeSignalsErrorCode.NETWORK_ERROR, AgeRangeValues.NETWORK_ERROR);
        assertEquals(AgeSignalsErrorCode.PLAY_SERVICES_NOT_FOUND, AgeRangeValues.PLAY_SERVICES_NOT_FOUND);
        assertEquals(AgeSignalsErrorCode.CANNOT_BIND_TO_SERVICE, AgeRangeValues.CANNOT_BIND_TO_SERVICE);
        assertEquals(AgeSignalsErrorCode.PLAY_STORE_VERSION_OUTDATED, AgeRangeValues.PLAY_STORE_VERSION_OUTDATED);
        assertEquals(AgeSignalsErrorCode.PLAY_SERVICES_VERSION_OUTDATED, AgeRangeValues.PLAY_SERVICES_VERSION_OUTDATED);
        assertEquals(AgeSignalsErrorCode.CLIENT_TRANSIENT_ERROR, AgeRangeValues.CLIENT_TRANSIENT_ERROR);
        assertEquals(AgeSignalsErrorCode.APP_NOT_OWNED, AgeRangeValues.APP_NOT_OWNED);
        assertEquals(AgeSignalsErrorCode.SDK_VERSION_OUTDATED, AgeRangeValues.SDK_VERSION_OUTDATED);
        assertEquals(AgeSignalsErrorCode.DEVICE_NOT_SUPPORTED, AgeRangeValues.DEVICE_NOT_SUPPORTED);
        assertEquals(AgeSignalsErrorCode.INTERNAL_ERROR, AgeRangeValues.INTERNAL_ERROR);
    }

    @Test
    public void sharedAdultWithACheckedAge() {
        accessShared();
        manager.setNextAgeSignalsResult(
                AgeSignalsResult.builder().setAgeRangeSource(AgeRangeSource.TIER_D).setAgeLower(18).build());
        assertEquals(AgeRangeOutcome.shared(18, null, "confirmed", "TIER_D"), run());
    }

    @Test
    public void sharedAdultWhoGaveTheAge() {
        accessShared();
        manager.setNextAgeSignalsResult(
                AgeSignalsResult.builder().setAgeRangeSource(AgeRangeSource.TIER_A).setAgeLower(18).build());
        assertEquals(AgeRangeOutcome.shared(18, null, "self", "TIER_A"), run());
    }

    @Test
    public void sharedMinorWithAGuardianGivesOnlyTheRangeAndTheSource() {
        accessShared();
        manager.setNextAgeSignalsResult(AgeSignalsResult.builder()
                .setAgeRangeSource(AgeRangeSource.TIER_B)
                .setAgeLower(13)
                .setAgeUpper(15)
                .setSignificantChangeStatus(1)
                .setSignificantChangeApprovalDate(new Date(1777939200000L))
                .setInstallId("fake_install_id_123")
                .build());
        AgeRangeOutcome outcome = run();
        assertEquals(AgeRangeOutcome.shared(13, 15, "guardian", "TIER_B"), outcome);
        // the install id and the significant change values do not go to JS
        assertEquals(
                new java.util.TreeSet<>(java.util.Arrays.asList("lowerBound", "source", "sourceDetail", "status", "upperBound")),
                new java.util.TreeSet<>(outcome.toMap().keySet()));
    }

    @Test
    public void sharedButNoRangeIsDeclined() {
        accessShared();
        manager.setNextAgeSignalsResult(AgeSignalsResult.builder().build());
        assertEquals(AgeRangeOutcome.declined(), run());
    }

    @Test
    public void notShared() {
        access(AgeSignalsStatus.NOT_SHARED);
        // a range that the fake would give must not be read
        manager.setNextAgeSignalsResult(
                AgeSignalsResult.builder().setAgeRangeSource(AgeRangeSource.TIER_A).setAgeLower(18).build());
        assertEquals(AgeRangeOutcome.declined(), run());
    }

    @Test
    public void verificationRequired() {
        access(AgeSignalsStatus.VERIFICATION_REQUIRED);
        manager.setNextAgeSignalsResult(
                AgeSignalsResult.builder().setAgeRangeSource(AgeRangeSource.TIER_A).setAgeLower(18).build());
        assertEquals(AgeRangeOutcome.notAvailable("VERIFICATION_REQUIRED"), run());
    }

    @Test
    public void anAccessStatusThatIsNotKnownIsAFailure() {
        access(AgeSignalsStatus.UNSPECIFIED);
        manager.setNextAgeSignalsResult(
                AgeSignalsResult.builder().setAgeRangeSource(AgeRangeSource.TIER_A).setAgeLower(18).build());
        AgeRangeOutcome outcome = run();
        assertTrue(outcome.isFailure());
        assertEquals("FAILED", outcome.errorCode);
    }

    @Test
    public void errorsOfTheAccessStep() {
        int[] codes = {
                AgeSignalsErrorCode.API_NOT_AVAILABLE, AgeSignalsErrorCode.PLAY_STORE_NOT_FOUND,
                AgeSignalsErrorCode.NETWORK_ERROR, AgeSignalsErrorCode.PLAY_SERVICES_NOT_FOUND,
                AgeSignalsErrorCode.CANNOT_BIND_TO_SERVICE, AgeSignalsErrorCode.PLAY_STORE_VERSION_OUTDATED,
                AgeSignalsErrorCode.PLAY_SERVICES_VERSION_OUTDATED, AgeSignalsErrorCode.CLIENT_TRANSIENT_ERROR,
                AgeSignalsErrorCode.APP_NOT_OWNED, AgeSignalsErrorCode.SDK_VERSION_OUTDATED,
                AgeSignalsErrorCode.DEVICE_NOT_SUPPORTED, AgeSignalsErrorCode.INTERNAL_ERROR,
        };
        for (int code : codes) {
            outcomes.clear();
            manager.setNextRequestAgeSignalsAccessException(new AgeSignalsException(code));
            assertEquals("code " + code, AgeRangeValues.fromErrorCode(code), run());
        }
    }

    @Test
    public void errorsOfTheReadStep() {
        int[] codes = {
                AgeSignalsErrorCode.NETWORK_ERROR, AgeSignalsErrorCode.APP_NOT_OWNED,
                AgeSignalsErrorCode.PLAY_STORE_NOT_FOUND, AgeSignalsErrorCode.INTERNAL_ERROR,
        };
        for (int code : codes) {
            outcomes.clear();
            accessShared();
            manager.setNextAgeSignalsException(new AgeSignalsException(code));
            assertEquals("code " + code, AgeRangeValues.fromErrorCode(code), run());
        }
    }

    @Test
    public void aFakeWithoutAnAnswerIsAFailureAndNotACrash() {
        // the fake gives an IllegalStateException task when no answer was set
        AgeRangeOutcome outcome = run();
        assertTrue(outcome.isFailure());
        assertEquals("FAILED", outcome.errorCode);
    }

    @Test
    public void anotherErrorGivesNoTextOfTheLibraryToJs() {
        AgeRangeOutcome outcome = AgeRangeFlow.fromThrowable(new IllegalStateException("secret detail"));
        assertTrue(outcome.isFailure());
        assertEquals("FAILED", outcome.errorCode);
        assertTrue(outcome.errorMessage, !outcome.errorMessage.contains("secret detail"));
    }
}
