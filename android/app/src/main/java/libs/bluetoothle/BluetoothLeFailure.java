package libs.bluetoothle;

import androidx.annotation.Nullable;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A failure as JS gets it: a value of the module (code), a text, and the facts of the OS. For NATIVE_ERROR
 * JS makes the stable value from the facts (the GATT status, the scan or advertise failure number, the
 * exception class), so that the mapping can change with an OTA update.
 * The facts never hold a name, a value or a device address: the message of an exception is not passed.
 */
public final class BluetoothLeFailure {
    public static final String NATIVE_ERROR = "NATIVE_ERROR";

    public final String code;
    public final String message;
    /** String, Integer or Boolean values only */
    public final Map<String, Object> facts;

    private BluetoothLeFailure(String code, String message, String stage) {
        this.code = code;
        this.message = message;
        this.facts = new LinkedHashMap<>();
        this.facts.put("platform", "android");
        this.facts.put("stage", stage);
    }

    public static BluetoothLeFailure of(String code, String message, String stage) {
        return new BluetoothLeFailure(code, message, stage);
    }

    /** An exception: the class name only (a message of the Bluetooth stack can hold an address). */
    public static BluetoothLeFailure of(Throwable error, String stage) {
        BluetoothLeFailure failure = new BluetoothLeFailure(NATIVE_ERROR, error.getClass().getName(), stage);
        failure.facts.put("exception", error.getClass().getName());
        return failure;
    }

    /** A number of the OS: gattStatus, scanFailure, advertiseFailure. */
    public static BluetoothLeFailure ofNumber(String key, int value, String stage) {
        BluetoothLeFailure failure = new BluetoothLeFailure(NATIVE_ERROR, key + " " + value, stage);
        failure.facts.put(key, value);
        return failure;
    }

    public BluetoothLeFailure with(String key, @Nullable Object value) {
        if (value instanceof String || value instanceof Integer || value instanceof Boolean) {
            facts.put(key, value);
        }
        return this;
    }

    /** The form of an error inside an event (a promise rejection has the same three keys). */
    public Map<String, Object> toMap() {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("code", code);
        map.put("message", message);
        map.put("userInfo", new LinkedHashMap<>(facts));
        return map;
    }
}
