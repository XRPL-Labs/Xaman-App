package libs.agerange;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;

/**
 * What an age range request ends with: a result for JS, or an error value with a text for a log line.
 * Plain Java (no Android, no Google Play class), so the JVM tests can use it.
 *
 * The values are those of src/common/libs/ageRange.ts. Keep the two files the same.
 */
public final class AgeRangeOutcome {
    public static final String STATUS_SHARED = "shared";
    public static final String STATUS_DECLINED = "declined";
    public static final String STATUS_NOT_AVAILABLE = "notAvailable";

    public static final String SOURCE_SELF = "self";
    public static final String SOURCE_GUARDIAN = "guardian";
    public static final String SOURCE_CONFIRMED = "confirmed";
    public static final String SOURCE_UNKNOWN = "unknown";

    public static final String REASON_NO_STORE = "NO_STORE";
    public static final String REASON_STORE_OUTDATED = "STORE_OUTDATED";
    public static final String REASON_NOT_FROM_STORE = "NOT_FROM_STORE";
    public static final String REASON_NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String REASON_VERIFICATION_REQUIRED = "VERIFICATION_REQUIRED";
    public static final String REASON_SERVICE = "SERVICE";

    public static final String ERROR_INVALID_OPTIONS = "INVALID_OPTIONS";
    public static final String ERROR_IN_PROGRESS = "IN_PROGRESS";
    public static final String ERROR_NO_SCREEN = "NO_SCREEN";
    public static final String ERROR_NETWORK = "NETWORK";
    public static final String ERROR_FAILED = "FAILED";

    /** "shared", "declined", "notAvailable"; null for a failure. */
    public final String status;
    public final Integer lowerBound;
    public final Integer upperBound;
    public final String source;
    public final String sourceDetail;
    public final String reason;
    /** The error value of a failure; null for a result. */
    public final String errorCode;
    public final String errorMessage;

    private AgeRangeOutcome(String status, Integer lowerBound, Integer upperBound, String source,
                            String sourceDetail, String reason, String errorCode, String errorMessage) {
        this.status = status;
        this.lowerBound = lowerBound;
        this.upperBound = upperBound;
        this.source = source;
        this.sourceDetail = sourceDetail;
        this.reason = reason;
        this.errorCode = errorCode;
        this.errorMessage = errorMessage;
    }

    public static AgeRangeOutcome shared(Integer lowerBound, Integer upperBound, String source, String sourceDetail) {
        return new AgeRangeOutcome(STATUS_SHARED, lowerBound, upperBound, source, sourceDetail, null, null, null);
    }

    public static AgeRangeOutcome declined() {
        return new AgeRangeOutcome(STATUS_DECLINED, null, null, null, null, null, null, null);
    }

    public static AgeRangeOutcome notAvailable(String reason) {
        return new AgeRangeOutcome(STATUS_NOT_AVAILABLE, null, null, null, null, reason, null, null);
    }

    public static AgeRangeOutcome failure(String errorCode, String errorMessage) {
        return new AgeRangeOutcome(null, null, null, null, null, null, errorCode, errorMessage);
    }

    public boolean isFailure() {
        return status == null;
    }

    /** The result for JS. Only the documented fields; never for a failure. */
    public Map<String, Object> toMap() {
        if (isFailure()) {
            throw new IllegalStateException("A failure has no result");
        }
        Map<String, Object> values = new HashMap<>();
        values.put("status", status);
        if (STATUS_SHARED.equals(status)) {
            values.put("source", source);
            if (lowerBound != null) {
                values.put("lowerBound", lowerBound);
            }
            if (upperBound != null) {
                values.put("upperBound", upperBound);
            }
            if (sourceDetail != null) {
                values.put("sourceDetail", sourceDetail);
            }
        } else if (STATUS_NOT_AVAILABLE.equals(status)) {
            values.put("reason", reason);
        }
        return values;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof AgeRangeOutcome)) {
            return false;
        }
        AgeRangeOutcome that = (AgeRangeOutcome) other;
        return Objects.equals(status, that.status)
                && Objects.equals(lowerBound, that.lowerBound)
                && Objects.equals(upperBound, that.upperBound)
                && Objects.equals(source, that.source)
                && Objects.equals(sourceDetail, that.sourceDetail)
                && Objects.equals(reason, that.reason)
                && Objects.equals(errorCode, that.errorCode);
    }

    @Override
    public int hashCode() {
        return Objects.hash(status, lowerBound, upperBound, source, sourceDetail, reason, errorCode);
    }

    @Override
    public String toString() {
        // no age in the text: this can end in a test report or a log line
        return isFailure() ? "failure " + errorCode : status + (reason != null ? " " + reason : "");
    }
}
