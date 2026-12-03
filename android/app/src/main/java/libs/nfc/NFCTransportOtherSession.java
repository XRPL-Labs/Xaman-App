package libs.nfc;

import androidx.annotation.Nullable;

import java.lang.reflect.Field;

/**
 * Does the Tangem SDK have the NFC reader? Its React Native module (RNTangemSdkModule) has no API for
 * this, and it is not changed for it: the answer is read from its field `sessionStarted` (true from its
 * startSession to its stopSession: in that time its reader mode is on while the app is in front).
 * The app's R8 rules keep the names of com.tangem classes. When the field is not found the answer is
 * "unknown" and the module goes on.
 * JVM tests: android/app/src/test/java/libs/nfc/NFCTransportOtherSessionTest.java
 */
public final class NFCTransportOtherSession {
    public static final String TANGEM_MODULE_NAME = "RNTangemSdk";
    public static final String TANGEM_MODULE_CLASS = "com.tangem.RNTangemSdk.RNTangemSdkModule";
    public static final String TANGEM_MODULE_FIELD = "sessionStarted";

    public static final String NONE = "none";
    public static final String TANGEM = "tangem";
    public static final String UNKNOWN = "unknown";

    /** {state, detail}: state is none, tangem or unknown; detail says where the answer comes from. */
    public final String state;
    public final String detail;

    private NFCTransportOtherSession(String state, String detail) {
        this.state = state;
        this.detail = detail;
    }

    public boolean isTangem() {
        return TANGEM.equals(state);
    }

    /** @param tangemModule the Tangem module of this React instance; null when there is none */
    public static NFCTransportOtherSession of(@Nullable Object tangemModule) {
        return of(tangemModule, TANGEM_MODULE_FIELD);
    }

    static NFCTransportOtherSession of(@Nullable Object tangemModule, String fieldName) {
        if (tangemModule == null) {
            return new NFCTransportOtherSession(NONE, "moduleNotLoaded");
        }
        try {
            Field field = tangemModule.getClass().getDeclaredField(fieldName);
            field.setAccessible(true);
            Object value = field.get(tangemModule);
            if (!(value instanceof Boolean)) {
                return new NFCTransportOtherSession(UNKNOWN, "fieldNotReadable");
            }
            return (Boolean) value
                    ? new NFCTransportOtherSession(TANGEM, "sessionStarted")
                    : new NFCTransportOtherSession(NONE, "sessionNotStarted");
        } catch (NoSuchFieldException e) {
            return new NFCTransportOtherSession(UNKNOWN, "fieldNotFound");
        } catch (Exception e) {
            return new NFCTransportOtherSession(UNKNOWN, "fieldNotReadable");
        }
    }

    public static NFCTransportOtherSession unknown(String detail) {
        return new NFCTransportOtherSession(UNKNOWN, detail);
    }
}
