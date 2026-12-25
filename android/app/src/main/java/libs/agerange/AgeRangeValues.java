package libs.agerange;

import java.util.ArrayList;
import java.util.List;

/**
 * The values of the Play Age Signals API as outcomes, and the check of the options.
 * Plain Java with the numbers of the API (library 0.0.6), so the JVM tests need no Google Play class.
 * AgeRangeFlowTest checks these numbers against the constants of the library.
 */
public final class AgeRangeValues {
    private AgeRangeValues() {
    }

    // AgeSignalsStatus
    public static final int ACCESS_SHARED = 1;
    public static final int ACCESS_NOT_SHARED = 2;
    public static final int ACCESS_VERIFICATION_REQUIRED = 3;

    // AgeRangeSource
    public static final int TIER_A = 1;
    public static final int TIER_B = 2;
    public static final int TIER_C = 3;
    public static final int TIER_D = 4;

    // AgeSignalsErrorCode
    public static final int API_NOT_AVAILABLE = -1;
    public static final int PLAY_STORE_NOT_FOUND = -2;
    public static final int NETWORK_ERROR = -3;
    public static final int PLAY_SERVICES_NOT_FOUND = -4;
    public static final int CANNOT_BIND_TO_SERVICE = -5;
    public static final int PLAY_STORE_VERSION_OUTDATED = -6;
    public static final int PLAY_SERVICES_VERSION_OUTDATED = -7;
    public static final int CLIENT_TRANSIENT_ERROR = -8;
    public static final int APP_NOT_OWNED = -9;
    public static final int SDK_VERSION_OUTDATED = -10;
    public static final int DEVICE_NOT_SUPPORTED = -11;
    public static final int INTERNAL_ERROR = -100;

    public static final int MAX_GATES = 3;
    public static final int MIN_GATE = 2;
    public static final int MAX_GATE = 18;
    public static final int MIN_GATE_DISTANCE = 2;
    // the highest age a store can give as a limit of a range
    private static final int MAX_AGE = 150;

    /**
     * The answer to "may the app have the age range" (requestAgeSignalsAccess).
     * null: shared, go on and read the range. All other answers end the request.
     */
    public static AgeRangeOutcome fromAccessStatus(Integer status) {
        if (status == null) {
            return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED, "Google Play gave no sharing status");
        }
        switch (status) {
            case ACCESS_SHARED:
                return null;
            case ACCESS_NOT_SHARED:
                return AgeRangeOutcome.declined();
            case ACCESS_VERIFICATION_REQUIRED:
                return AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_VERIFICATION_REQUIRED);
            default:
                // a value of a newer Play Store must never count as "shared"
                return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED,
                        "Google Play gave a sharing status that is not known: " + status);
        }
    }

    /** The range (checkAgeSignals). Both limits null: Google Play did not share a range. */
    public static AgeRangeOutcome fromSignals(Integer ageLower, Integer ageUpper, Integer ageRangeSource) {
        if (ageLower == null && ageUpper == null) {
            return AgeRangeOutcome.declined();
        }
        if (!isAge(ageLower) || !isAge(ageUpper) || (ageLower != null && ageUpper != null && ageLower > ageUpper)) {
            return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED, "Google Play gave a range that is not valid");
        }
        return AgeRangeOutcome.shared(ageLower, ageUpper, sourceOf(ageRangeSource), sourceDetailOf(ageRangeSource));
    }

    private static boolean isAge(Integer value) {
        return value == null || (value >= 0 && value <= MAX_AGE);
    }

    /** Who gave the age. TIER_C and TIER_D: Google checked it. */
    public static String sourceOf(Integer ageRangeSource) {
        if (ageRangeSource == null) {
            return AgeRangeOutcome.SOURCE_UNKNOWN;
        }
        switch (ageRangeSource) {
            case TIER_A:
                return AgeRangeOutcome.SOURCE_SELF;
            case TIER_B:
                return AgeRangeOutcome.SOURCE_GUARDIAN;
            case TIER_C:
            case TIER_D:
                return AgeRangeOutcome.SOURCE_CONFIRMED;
            default:
                return AgeRangeOutcome.SOURCE_UNKNOWN;
        }
    }

    public static String sourceDetailOf(Integer ageRangeSource) {
        if (ageRangeSource == null) {
            return null;
        }
        switch (ageRangeSource) {
            case TIER_A:
                return "TIER_A";
            case TIER_B:
                return "TIER_B";
            case TIER_C:
                return "TIER_C";
            case TIER_D:
                return "TIER_D";
            default:
                return null;
        }
    }

    /** An error code of the API (AgeSignalsException.getErrorCode()). */
    public static AgeRangeOutcome fromErrorCode(int code) {
        switch (code) {
            case PLAY_STORE_NOT_FOUND:
            case PLAY_SERVICES_NOT_FOUND:
                return AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_NO_STORE);
            case API_NOT_AVAILABLE:
            case PLAY_STORE_VERSION_OUTDATED:
            case PLAY_SERVICES_VERSION_OUTDATED:
                return AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_STORE_OUTDATED);
            case APP_NOT_OWNED:
                return AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_NOT_FROM_STORE);
            case DEVICE_NOT_SUPPORTED:
                return AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_NOT_SUPPORTED);
            case SDK_VERSION_OUTDATED:
                // Google switched this library version off: only a newer app binary can ask again
                return AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_SERVICE);
            case NETWORK_ERROR:
                return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_NETWORK, "No network (Play Age Signals " + code + ")");
            default:
                // CANNOT_BIND_TO_SERVICE, CLIENT_TRANSIENT_ERROR, INTERNAL_ERROR and codes of a newer Play Store
                return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED, "Play Age Signals error " + code);
        }
    }

    /**
     * The answer of GoogleApiAvailability.isGooglePlayServicesAvailable (a ConnectionResult code): Google Play
     * services is not on the device (1 SERVICE_MISSING), is switched off (3 SERVICE_DISABLED) or is not the real
     * one (9 SERVICE_INVALID). "Too old" (2) and all other codes are not "missing": the request goes to Google
     * Play, which gives its own answer.
     */
    public static boolean playServicesMissing(int connectionResult) {
        return connectionResult == 1 || connectionResult == 3 || connectionResult == 9;
    }

    /**
     * The ages of the request, as the React Native bridge gives them (numbers are Double). Android does not send
     * them to Google Play: the check is here so that both platforms refuse the same options.
     * null: no ages given. Throws IllegalArgumentException with a text for JS.
     */
    public static List<Integer> gates(List<?> values) {
        if (values == null) {
            return null;
        }
        if (values.isEmpty() || values.size() > MAX_GATES) {
            throw new IllegalArgumentException("ageGates must have 1 to " + MAX_GATES + " ages");
        }
        List<Integer> gates = new ArrayList<>();
        for (Object value : values) {
            if (!(value instanceof Number)) {
                throw new IllegalArgumentException(
                        "ageGates: each age must be a whole number from " + MIN_GATE + " to " + MAX_GATE);
            }
            double number = ((Number) value).doubleValue();
            if (number != Math.rint(number) || number < MIN_GATE || number > MAX_GATE) {
                throw new IllegalArgumentException(
                        "ageGates: each age must be a whole number from " + MIN_GATE + " to " + MAX_GATE);
            }
            int gate = (int) number;
            if (!gates.isEmpty() && gate - gates.get(gates.size() - 1) < MIN_GATE_DISTANCE) {
                throw new IllegalArgumentException(
                        "ageGates: lowest first, " + MIN_GATE_DISTANCE + " years or more apart");
            }
            gates.add(gate);
        }
        return gates;
    }
}
