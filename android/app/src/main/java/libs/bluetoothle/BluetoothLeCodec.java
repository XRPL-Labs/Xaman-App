package libs.bluetoothle;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * The parts of the Bluetooth LE module that need no radio: hex, UUIDs, the rules for a value.
 * The same rules are in src/common/libs/bluetoothLe.ts and in ios/Xaman/Libs/Common/BluetoothLE/BluetoothLeCodec.swift.
 * JVM tests: android/app/src/test/java/libs/bluetoothle/BluetoothLeCodecTest.java
 */
public final class BluetoothLeCodec {
    public static final String BASE_UUID_TAIL = "-0000-1000-8000-00805F9B34FB";
    /** The longest value of one characteristic (ATT). */
    public static final int MAX_VALUE_BYTES = 512;

    /* ATT error codes the module sends to a central */
    public static final int ATT_SUCCESS = 0x00;
    public static final int ATT_REQUEST_NOT_SUPPORTED = 0x06;
    public static final int ATT_INVALID_OFFSET = 0x07;
    public static final int ATT_INVALID_LENGTH = 0x0D;
    public static final int ATT_UNLIKELY_ERROR = 0x0E;

    private static final char[] DIGITS = "0123456789ABCDEF".toCharArray();

    private BluetoothLeCodec() {
    }

    /** What JS may give to respond(). */
    /** The first Android version with Bluetooth LE for the app: Android 12 (API 31). */
    public static final int MIN_SDK = 31;

    /**
     * Why a phone has no Bluetooth LE for the app; null when it has.
     * osVersion: Android 11 and lower. A scan gives no result there without a location permission, and the app
     * does not ask for one. noHardware: no Bluetooth LE radio.
     */
    @Nullable
    public static String unsupportedReason(int sdk, boolean hasLowEnergy, boolean hasAdapter) {
        if (sdk < MIN_SDK) {
            return "osVersion";
        }
        return hasLowEnergy && hasAdapter ? null : "noHardware";
    }

    /**
     * Is a refusal of the permission "for good" (Android does not ask again)? Android has no API for it.
     *
     * answered: Android gave an answer for the permissions (false: it cancelled the request, the user was not
     * asked). rationaleBefore / rationaleAfter: Android wanted the app to explain the permission (it does after
     * the first "no"). shown: a question took the screen. For good = the second "no" (an explanation was wanted
     * before, and is not any more), or a "no" with no question on the screen.
     */
    /**
     * Did the user see a permission question? Android starts its permission screen for every request, also when
     * it answers "no" at once with no question: the window of the app then loses the focus for a moment, or not
     * at all. With a real question another window has the focus until the user answers.
     */
    public static boolean questionWasShown(long focusLostMs) {
        return focusLostMs >= QUESTION_SHOWN_MS;
    }

    /** See questionWasShown. Measured on real phones: docs/bluetooth-le.md, "Check on two phones". */
    public static final int QUESTION_SHOWN_MS = 400;

    public static boolean permissionBlocked(boolean granted, boolean answered, boolean rationaleBefore, boolean rationaleAfter, boolean shown) {
        return !granted && answered && !rationaleAfter && (rationaleBefore || !shown);
    }

    /**
     * An option that is a whole number of 0 to max: the number, or -1 for everything else (a part of a number,
     * a negative number, a number above max, "not a number", infinite). The same rule as Number.isInteger and
     * the range check in bluetoothLe.ts.
     */
    public static int wholeNumber(double value, int max) {
        // "not a number" is not equal to itself, and an infinite value is out of the range
        if (value != Math.rint(value) || value < 0 || value > max) {
            return -1;
        }
        return (int) value;
    }

    public static boolean isResponseStatus(int status) {
        return status == 0x00 || status == 0x02 || status == 0x03 || status == 0x06 || status == 0x07
                || status == 0x0D || status == 0x0E;
    }

    /** Upper case hex. null gives "". */
    public static String toHex(@Nullable byte[] bytes) {
        if (bytes == null) {
            return "";
        }
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            out[i * 2] = DIGITS[(bytes[i] >> 4) & 0x0F];
            out[i * 2 + 1] = DIGITS[bytes[i] & 0x0F];
        }
        return new String(out);
    }

    /** Bytes of a hex string (upper or lower case, no separators). null when the text is not hex. */
    @Nullable
    public static byte[] fromHex(@Nullable String hex) {
        if (hex == null || hex.length() % 2 != 0) {
            return null;
        }
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int high = nibble(hex.charAt(i * 2));
            int low = nibble(hex.charAt(i * 2 + 1));
            if (high < 0 || low < 0) {
                return null;
            }
            out[i] = (byte) (high << 4 | low);
        }
        return out;
    }

    private static int nibble(char c) {
        if (c >= '0' && c <= '9') {
            return c - '0';
        }
        if (c >= 'A' && c <= 'F') {
            return c - 'A' + 10;
        }
        if (c >= 'a' && c <= 'f') {
            return c - 'a' + 10;
        }
        return -1;
    }

    /** The 128 bit form, upper case, of a 16 bit, 32 bit or 128 bit UUID. null when the text is not a UUID. */
    @Nullable
    public static String normalizeUuid(@Nullable String text) {
        if (text == null) {
            return null;
        }
        int length = text.length();
        if (length == 4 || length == 8) {
            for (int i = 0; i < length; i++) {
                if (nibble(text.charAt(i)) < 0) {
                    return null;
                }
            }
            return (length == 4 ? "0000" : "") + text.toUpperCase(Locale.ROOT) + BASE_UUID_TAIL;
        }
        if (length != 36) {
            return null;
        }
        for (int i = 0; i < length; i++) {
            boolean dash = i == 8 || i == 13 || i == 18 || i == 23;
            char c = text.charAt(i);
            if (dash ? c != '-' : nibble(c) < 0) {
                return null;
            }
        }
        return text.toUpperCase(Locale.ROOT);
    }

    /** One part of a write: a long write comes as parts with offsets. */
    public static final class Part {
        public final String service;
        public final String characteristic;
        public final int offset;
        public final byte[] value;

        public Part(String service, String characteristic, int offset, @Nullable byte[] value) {
            this.service = service;
            this.characteristic = characteristic;
            this.offset = offset;
            this.value = value != null ? value : new byte[0];
        }
    }

    /**
     * One value from the parts of a write. null when the parts do not make one value from offset 0 without a
     * gap, or when it is longer than the limit.
     */
    @Nullable
    public static byte[] assemble(List<Part> parts) {
        List<Part> sorted = new ArrayList<>(parts);
        Collections.sort(sorted, new Comparator<Part>() {
            @Override
            public int compare(Part a, Part b) {
                return Integer.compare(a.offset, b.offset);
            }
        });
        byte[] out = new byte[0];
        for (Part part : sorted) {
            if (part.offset != out.length || out.length + part.value.length > MAX_VALUE_BYTES) {
                return null;
            }
            byte[] next = new byte[out.length + part.value.length];
            System.arraycopy(out, 0, next, 0, out.length);
            System.arraycopy(part.value, 0, next, out.length, part.value.length);
            out = next;
        }
        return out;
    }

    /** The part of a value from an offset (a long read). null when the offset is past the end. */
    @Nullable
    public static byte[] slice(byte[] value, int offset) {
        if (offset < 0 || offset > value.length) {
            return null;
        }
        byte[] out = new byte[value.length - offset];
        System.arraycopy(value, offset, out, 0, out.length);
        return out;
    }
}
