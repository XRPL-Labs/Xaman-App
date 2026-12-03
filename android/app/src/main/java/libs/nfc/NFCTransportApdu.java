package libs.nfc;

import androidx.annotation.Nullable;

/**
 * The parts of the NFC transport that need no Android class: hex and the structure of an ISO 7816-4
 * command APDU. The same rules as parseApdu in src/common/libs/nfcTransport.ts and NFCTransportApdu
 * in ios/Xaman/Libs/Common/NFCTransport/NFCTransportCodec.swift.
 * JVM tests: android/app/src/test/java/libs/nfc/NFCTransportApduTest.java
 */
public final class NFCTransportApdu {
    public static final int MAX_BYTES = 4 + 3 + 65535 + 2;

    private static final char[] DIGITS = "0123456789ABCDEF".toCharArray();

    /** 1, 2S, 3S, 4S, 2E, 3E, 4E */
    public final String kind;
    /** number of command data bytes */
    public final int lc;
    /** expected response length; -1 = no Le field */
    public final int le;

    private NFCTransportApdu(String kind, int lc, int le) {
        this.kind = kind;
        this.lc = lc;
        this.le = le;
    }

    public boolean isExtended() {
        return kind.endsWith("E");
    }

    /** The structure of the command, or null when the bytes are not a command APDU. */
    @Nullable
    public static NFCTransportApdu parse(@Nullable byte[] bytes) {
        if (bytes == null) {
            return null;
        }
        int length = bytes.length;
        if (length < 4 || length > MAX_BYTES) {
            return null;
        }

        if (length == 4) {
            return new NFCTransportApdu("1", 0, -1);
        }
        if (length == 5) {
            int le = bytes[4] & 0xFF;
            return new NFCTransportApdu("2S", 0, le == 0 ? 256 : le);
        }

        if (bytes[4] != 0) {
            int lc = bytes[4] & 0xFF;
            if (length == 5 + lc) {
                return new NFCTransportApdu("3S", lc, -1);
            }
            if (length == 6 + lc) {
                int le = bytes[length - 1] & 0xFF;
                return new NFCTransportApdu("4S", lc, le == 0 ? 256 : le);
            }
            return null;
        }

        // extended length: 00 + two length bytes
        if (length < 7) {
            return null;
        }
        int value = (bytes[5] & 0xFF) << 8 | (bytes[6] & 0xFF);
        if (length == 7) {
            return new NFCTransportApdu("2E", 0, value == 0 ? 65536 : value);
        }
        if (value == 0) {
            return null;
        }
        if (length == 7 + value) {
            return new NFCTransportApdu("3E", value, -1);
        }
        if (length == 9 + value) {
            int le = (bytes[length - 2] & 0xFF) << 8 | (bytes[length - 1] & 0xFF);
            return new NFCTransportApdu("4E", value, le == 0 ? 65536 : le);
        }
        return null;
    }

    /**
     * The rules for one NDEF record, the same in JS (checkedRecords) and on iOS (NFCTransportNdef):
     * type name format 0 to 5 (6 "unchanged" is for a chunk and 7 is reserved: not a record of its own);
     * format 0 (empty) has no type, id or payload; format 5 (unknown) has no type; type and id have 255
     * bytes at most.
     */
    public static boolean isNdefRecord(int tnf, int typeLength, int idLength, int payloadLength) {
        if (tnf < 0 || tnf > 5 || typeLength > 255 || idLength > 255) {
            return false;
        }
        if (tnf == 0) {
            return typeLength == 0 && idLength == 0 && payloadLength == 0;
        }
        if (tnf == 5) {
            return typeLength == 0;
        }
        return true;
    }

    /**
     * The `type` of a tag for JS, from the technologies Android found. One list of values on both
     * platforms: iso7816, mifare, iso15693, felica, unknown.
     * iso7816: the tag has ISO-DEP. (iOS gives `mifare` for a Type A ISO-DEP card that selected no
     * application of its identifier list; Android has no such list.)
     */
    public static String tagType(@Nullable String[] techList) {
        if (has(techList, "IsoDep")) return "iso7816";
        if (has(techList, "MifareClassic") || has(techList, "MifareUltralight")) return "mifare";
        if (has(techList, "NfcV")) return "iso15693";
        if (has(techList, "NfcF")) return "felica";
        return "unknown";
    }

    /** For a tag of type mifare: ultralight or classic (iOS: ultralight, plus, desfire, unknown). */
    @Nullable
    public static String mifareFamily(@Nullable String[] techList) {
        if (!"mifare".equals(tagType(techList))) return null;
        return has(techList, "MifareUltralight") ? "ultralight" : "classic";
    }

    private static boolean has(@Nullable String[] techList, String name) {
        if (techList == null) return false;
        for (String tech : techList) {
            if (tech != null && (tech.equals(name) || tech.endsWith("." + name))) return true;
        }
        return false;
    }

    /** Bytes of a hex string (upper or lower case, no separators); null when the text is not hex. */
    @Nullable
    public static byte[] fromHex(@Nullable String hex) {
        if (hex == null || hex.length() % 2 != 0) {
            return null;
        }
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int high = nibble(hex.charAt(2 * i));
            int low = nibble(hex.charAt(2 * i + 1));
            if (high < 0 || low < 0) {
                return null;
            }
            out[i] = (byte) (high << 4 | low);
        }
        return out;
    }

    /** Upper case hex; null for null. */
    @Nullable
    public static String toHex(@Nullable byte[] bytes) {
        if (bytes == null) {
            return null;
        }
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            out[2 * i] = DIGITS[(bytes[i] >> 4) & 0x0F];
            out[2 * i + 1] = DIGITS[bytes[i] & 0x0F];
        }
        return new String(out);
    }

    private static int nibble(char c) {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        return -1;
    }
}
