package libs.nfc;

import androidx.annotation.Nullable;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A failure as JS gets it: a value of the module (code), a text, and the facts of the OS.
 * For an exception JS makes the stable value from the class name (and the stage), so that the mapping
 * can change with an OTA update.
 * JVM tests: android/app/src/test/java/libs/nfc/NFCTransportFailureTest.java
 */
public final class NFCTransportFailure {
    public static final String NATIVE_ERROR = "NATIVE_ERROR";

    public final String code;
    public final String message;
    /** String, Integer or Boolean values only */
    public final Map<String, Object> facts;

    private NFCTransportFailure(String code, String message, String stage) {
        this.code = code;
        this.message = message;
        this.facts = new LinkedHashMap<>();
        this.facts.put("platform", "android");
        this.facts.put("stage", stage);
    }

    public static NFCTransportFailure of(String code, String message, String stage) {
        return new NFCTransportFailure(code, message, stage);
    }

    public static NFCTransportFailure of(Throwable error, String stage) {
        String text = error.getMessage() != null ? error.getMessage() : "";
        NFCTransportFailure failure = new NFCTransportFailure(NATIVE_ERROR, text, stage);
        failure.facts.put("exception", error.getClass().getName());
        failure.facts.put("message", text);
        Throwable cause = error.getCause();
        if (cause != null && cause != error) {
            failure.facts.put("cause", cause.getClass().getName());
            failure.facts.put("causeMessage", cause.getMessage() != null ? cause.getMessage() : "");
        }
        return failure;
    }

    public NFCTransportFailure with(String key, @Nullable Object value) {
        if (value instanceof String || value instanceof Integer || value instanceof Boolean) {
            facts.put(key, value);
        }
        return this;
    }
}
