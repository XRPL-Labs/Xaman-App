package libs.security.authentication.Passkey;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.security.authentication.Passkey.PasskeyErrorsTest'
 * The error value for the type and the message of a Credential Manager exception. The same table runs in Jest
 * without Gradle (src/main/java/libs/security/authentication/Passkey/__tests__).
 */
public class PasskeyErrorsTest {
    private static final String CREATE = "android.credentials.CreateCredentialException.";
    private static final String GET = "android.credentials.GetCredentialException.";
    private static final String CREATE_DOM =
            "androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.";
    private static final String GET_DOM =
            "androidx.credentials.TYPE_GET_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.";

    @Test
    public void exceptionTypes() {
        assertEquals(PasskeyErrors.CANCELLED, PasskeyErrors.fromType(CREATE + "TYPE_USER_CANCELED"));
        assertEquals(PasskeyErrors.CANCELLED, PasskeyErrors.fromType(GET + "TYPE_USER_CANCELED"));
        assertEquals(PasskeyErrors.NO_CREDENTIAL, PasskeyErrors.fromType(GET + "TYPE_NO_CREDENTIAL"));
        assertEquals(PasskeyErrors.NOT_CONFIGURED, PasskeyErrors.fromType(CREATE + "TYPE_NO_CREATE_OPTIONS"));
        assertEquals(PasskeyErrors.NOT_CONFIGURED,
                PasskeyErrors.fromType("androidx.credentials.TYPE_CREATE_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION"));
        assertEquals(PasskeyErrors.NOT_CONFIGURED,
                PasskeyErrors.fromType("androidx.credentials.TYPE_GET_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION"));
        assertEquals(PasskeyErrors.NOT_SUPPORTED,
                PasskeyErrors.fromType("androidx.credentials.TYPE_CREATE_CREDENTIAL_UNSUPPORTED_EXCEPTION"));
        assertEquals(PasskeyErrors.NOT_SUPPORTED,
                PasskeyErrors.fromType("androidx.credentials.TYPE_GET_CREDENTIAL_UNSUPPORTED_EXCEPTION"));
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(CREATE + "TYPE_INTERRUPTED"));
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(GET + "TYPE_UNKNOWN"));
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(null));
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(""));
        // a type that only looks like a known one
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType("TYPE_USER_CANCELED"));
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(GET + "TYPE_USER_CANCELED_NOT"));
    }

    @Test
    public void webAuthnErrors() {
        for (String dom : new String[]{CREATE_DOM, GET_DOM}) {
            assertEquals(PasskeyErrors.DOMAIN_NOT_ASSOCIATED, PasskeyErrors.fromType(dom + "TYPE_SECURITY_ERROR"));
            assertEquals(PasskeyErrors.CANCELLED, PasskeyErrors.fromType(dom + "TYPE_NOT_ALLOWED_ERROR"));
            assertEquals(PasskeyErrors.CANCELLED, PasskeyErrors.fromType(dom + "TYPE_ABORT_ERROR"));
            assertEquals(PasskeyErrors.CREDENTIAL_EXCLUDED, PasskeyErrors.fromType(dom + "TYPE_INVALID_STATE_ERROR"));
            assertEquals(PasskeyErrors.NOT_SUPPORTED, PasskeyErrors.fromType(dom + "TYPE_NOT_SUPPORTED_ERROR"));
            assertEquals(PasskeyErrors.INVALID_OPTIONS, PasskeyErrors.fromType(dom + "TYPE_DATA_ERROR"));
            assertEquals(PasskeyErrors.INVALID_OPTIONS, PasskeyErrors.fromType(dom + "TYPE_ENCODING_ERROR"));
            assertEquals(PasskeyErrors.INVALID_OPTIONS, PasskeyErrors.fromType(dom + "TYPE_SYNTAX_ERROR"));
            assertEquals(PasskeyErrors.INVALID_OPTIONS, PasskeyErrors.fromType(dom + "TYPE_CONSTRAINT_ERROR"));
            assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(dom + "TYPE_TIMEOUT_ERROR"));
            assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromType(dom + "TYPE_UNKNOWN_ERROR"));
        }
    }

    @Test
    public void theMessageDecidesForADataErrorOnly() {
        // Google Play services 26.45, Samsung with Android 12: the domain is not associated with the app
        assertEquals(PasskeyErrors.DOMAIN_NOT_ASSOCIATED,
                PasskeyErrors.fromError(CREATE_DOM + "TYPE_DATA_ERROR", "[50152] RP ID cannot be validated."));
        assertEquals(PasskeyErrors.DOMAIN_NOT_ASSOCIATED,
                PasskeyErrors.fromError(GET_DOM + "TYPE_DATA_ERROR", "rp id CANNOT be validated"));
        assertEquals(PasskeyErrors.INVALID_OPTIONS,
                PasskeyErrors.fromError(CREATE_DOM + "TYPE_DATA_ERROR", "Invalid JSON for the request"));
        assertEquals(PasskeyErrors.INVALID_OPTIONS, PasskeyErrors.fromError(CREATE_DOM + "TYPE_DATA_ERROR", null));
        assertEquals(PasskeyErrors.CANCELLED,
                PasskeyErrors.fromError(CREATE_DOM + "TYPE_NOT_ALLOWED_ERROR", "RP ID cannot be validated"));
        assertEquals(PasskeyErrors.CANCELLED,
                PasskeyErrors.fromError(CREATE + "TYPE_USER_CANCELED", "RP ID cannot be validated"));
        assertEquals(PasskeyErrors.FAILED, PasskeyErrors.fromError(null, "RP ID cannot be validated"));
    }
}
