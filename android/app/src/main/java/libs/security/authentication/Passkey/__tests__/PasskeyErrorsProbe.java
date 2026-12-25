package libs.security.authentication.Passkey;

/** Prints the error value for every Credential Manager exception type (passkeyErrors.test.ts reads the lines). */
public final class PasskeyErrorsProbe {
    private static final String CREATE_DOM = "androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/";
    private static final String GET_DOM = "androidx.credentials.TYPE_GET_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/";

    private static void print(String type) {
        System.out.println(type + " -> " + PasskeyErrors.fromType(type));
    }

    private static void printError(String type, String message) {
        System.out.println(type + " + " + message + " -> " + PasskeyErrors.fromError(type, message));
    }

    public static void main(String[] args) {
        print(null);
        print("");
        print("android.credentials.CreateCredentialException.TYPE_USER_CANCELED");
        print("android.credentials.CreateCredentialException.TYPE_INTERRUPTED");
        print("android.credentials.CreateCredentialException.TYPE_NO_CREATE_OPTIONS");
        print("android.credentials.CreateCredentialException.TYPE_UNKNOWN");
        print("androidx.credentials.TYPE_CREATE_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION");
        print("androidx.credentials.TYPE_CREATE_CREDENTIAL_UNSUPPORTED_EXCEPTION");
        print("android.credentials.GetCredentialException.TYPE_USER_CANCELED");
        print("android.credentials.GetCredentialException.TYPE_INTERRUPTED");
        print("android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL");
        print("android.credentials.GetCredentialException.TYPE_UNKNOWN");
        print("androidx.credentials.TYPE_GET_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION");
        print("androidx.credentials.TYPE_GET_CREDENTIAL_UNSUPPORTED_EXCEPTION");
        for (String dom : new String[]{CREATE_DOM, GET_DOM}) {
            print(dom + "androidx.credentials.TYPE_SECURITY_ERROR");
            print(dom + "androidx.credentials.TYPE_NOT_ALLOWED_ERROR");
            print(dom + "androidx.credentials.TYPE_ABORT_ERROR");
            print(dom + "androidx.credentials.TYPE_INVALID_STATE_ERROR");
            print(dom + "androidx.credentials.TYPE_NOT_SUPPORTED_ERROR");
            print(dom + "androidx.credentials.TYPE_DATA_ERROR");
            print(dom + "androidx.credentials.TYPE_ENCODING_ERROR");
            print(dom + "androidx.credentials.TYPE_SYNTAX_ERROR");
            print(dom + "androidx.credentials.TYPE_CONSTRAINT_ERROR");
            print(dom + "androidx.credentials.TYPE_TIMEOUT_ERROR");
            print(dom + "androidx.credentials.TYPE_NETWORK_ERROR");
            print(dom + "androidx.credentials.TYPE_UNKNOWN_ERROR");
        }
        // the message decides for a DataError, and only for a DataError
        printError(CREATE_DOM + "androidx.credentials.TYPE_DATA_ERROR", "[50152] RP ID cannot be validated.");
        printError(GET_DOM + "androidx.credentials.TYPE_DATA_ERROR", "RP ID cannot be validated");
        printError(CREATE_DOM + "androidx.credentials.TYPE_DATA_ERROR", "Invalid JSON for the request");
        printError(CREATE_DOM + "androidx.credentials.TYPE_DATA_ERROR", null);
        printError(CREATE_DOM + "androidx.credentials.TYPE_SECURITY_ERROR", "The incoming request cannot be validated");
        printError(CREATE_DOM + "androidx.credentials.TYPE_NOT_ALLOWED_ERROR", "RP ID cannot be validated");
        printError("android.credentials.CreateCredentialException.TYPE_USER_CANCELED", "RP ID cannot be validated");
        printError(null, "RP ID cannot be validated");
        // a type that only looks like a known one
        print("TYPE_USER_CANCELED");
        print("android.credentials.GetCredentialException.TYPE_USER_CANCELED_NOT");
    }
}
