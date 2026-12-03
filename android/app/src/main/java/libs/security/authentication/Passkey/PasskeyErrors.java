package libs.security.authentication.Passkey;

import java.util.Locale;

/**
 * The error values of the passkey module: the same strings on iOS (Passkey.swift) and in JS
 * (src/common/libs/passkey.ts).
 *
 * Plain Java, no Android classes: the test in __tests__ compiles and runs this file with javac.
 */
public final class PasskeyErrors {
    public static final String CANCELLED = "CANCELLED";
    public static final String NO_CREDENTIAL = "NO_CREDENTIAL";
    public static final String NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String NOT_CONFIGURED = "NOT_CONFIGURED";
    public static final String DOMAIN_NOT_ASSOCIATED = "DOMAIN_NOT_ASSOCIATED";
    // iOS only today: the system has not checked the association yet
    public static final String DOMAIN_CHECK_PENDING = "DOMAIN_CHECK_PENDING";
    public static final String INVALID_OPTIONS = "INVALID_OPTIONS";
    public static final String CREDENTIAL_EXCLUDED = "CREDENTIAL_EXCLUDED";
    public static final String PRF_NOT_SUPPORTED = "PRF_NOT_SUPPORTED";
    public static final String LARGE_BLOB_NOT_SUPPORTED = "LARGE_BLOB_NOT_SUPPORTED";
    public static final String IN_PROGRESS = "IN_PROGRESS";
    public static final String TIMED_OUT = "TIMED_OUT";
    public static final String FAILED = "FAILED";

    private static final String DOM_EXCEPTION = "_DOM_EXCEPTION/";

    private PasskeyErrors() {
    }

    /**
     * The error value for the type of a Credential Manager exception (CreateCredentialException.getType(),
     * GetCredentialException.getType()). A WebAuthn error comes as
     * "androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.TYPE_SECURITY_ERROR".
     */
    public static String fromType(String type) {
        if (type == null) {
            return FAILED;
        }

        int dom = type.indexOf(DOM_EXCEPTION);
        if (dom >= 0) {
            return fromDomError(type.substring(dom + DOM_EXCEPTION.length()));
        }

        if (type.endsWith(".TYPE_USER_CANCELED")) {
            return CANCELLED;
        }
        if (type.endsWith(".TYPE_NO_CREDENTIAL")) {
            return NO_CREDENTIAL;
        }
        // no passkey provider that can take the request: none enabled, no account in it, no screen lock
        if (type.endsWith(".TYPE_NO_CREATE_OPTIONS") || type.endsWith("_PROVIDER_CONFIGURATION_EXCEPTION")) {
            return NOT_CONFIGURED;
        }
        if (type.endsWith("_UNSUPPORTED_EXCEPTION")) {
            return NOT_SUPPORTED;
        }
        return FAILED;
    }

    /**
     * The error value for a Credential Manager exception: its type and its message.
     *
     * Google Play services reports a domain that it cannot match with the app in two ways: as a WebAuthn
     * SecurityError ("The incoming request cannot be validated"), and (seen with Play services 26.45 on a
     * Samsung with Android 12) as a DataError with the text "RP ID cannot be validated". Only the text tells
     * that DataError apart from one about the options.
     */
    public static String fromError(String type, String message) {
        if (type != null && message != null
                && type.contains(DOM_EXCEPTION) && type.endsWith(".TYPE_DATA_ERROR")
                && message.toLowerCase(Locale.ROOT).contains("rp id cannot be validated")) {
            return DOMAIN_NOT_ASSOCIATED;
        }
        return fromType(type);
    }

    private static String fromDomError(String domError) {
        // the provider could not match the app with the domain (Digital Asset Links)
        if (domError.endsWith(".TYPE_SECURITY_ERROR")) {
            return DOMAIN_NOT_ASSOCIATED;
        }
        // WebAuthn reports a user who closes the sheet, and a timeout, as NotAllowedError
        if (domError.endsWith(".TYPE_NOT_ALLOWED_ERROR") || domError.endsWith(".TYPE_ABORT_ERROR")) {
            return CANCELLED;
        }
        // a credential of excludeCredentials is on this device
        if (domError.endsWith(".TYPE_INVALID_STATE_ERROR")) {
            return CREDENTIAL_EXCLUDED;
        }
        if (domError.endsWith(".TYPE_NOT_SUPPORTED_ERROR")) {
            return NOT_SUPPORTED;
        }
        if (domError.endsWith(".TYPE_DATA_ERROR")
                || domError.endsWith(".TYPE_ENCODING_ERROR")
                || domError.endsWith(".TYPE_SYNTAX_ERROR")
                || domError.endsWith(".TYPE_CONSTRAINT_ERROR")) {
            return INVALID_OPTIONS;
        }
        return FAILED;
    }
}
