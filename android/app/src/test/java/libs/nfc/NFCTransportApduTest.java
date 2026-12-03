package libs.nfc;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 * The same commands are checked in ios/XamanTests/NFCTransportTest.swift and in
 * src/common/libs/__tests__/nfcTransport.test.ts.
 */
public class NFCTransportApduTest {
    private static String repeat(String text, int count) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < count; i++) {
            out.append(text);
        }
        return out.toString();
    }

    private static void assertApdu(String hex, String kind, int lc, int le) {
        NFCTransportApdu apdu = NFCTransportApdu.parse(NFCTransportApdu.fromHex(hex));
        assertNotNull(hex, apdu);
        assertEquals(hex, kind, apdu.kind);
        assertEquals(hex, lc, apdu.lc);
        assertEquals(hex, le, apdu.le);
        assertEquals(hex, kind.endsWith("E"), apdu.isExtended());
    }

    private static void assertNoApdu(String hex) {
        assertNull(hex, NFCTransportApdu.parse(NFCTransportApdu.fromHex(hex)));
    }

    @Test
    public void shortCommands() {
        assertApdu("00A40400", "1", 0, -1);
        assertApdu("00B0000000", "2S", 0, 256);
        assertApdu("00B00000FF", "2S", 0, 255);
        assertApdu("00A4040008A000000812010208", "3S", 8, -1);
        assertApdu("00A4040008A00000081201020800", "4S", 8, 256);
        assertApdu("00A4040008A00000081201020810", "4S", 8, 16);
        assertApdu("00CA0000" + "FF" + repeat("AB", 255), "3S", 255, -1);
    }

    @Test
    public void extendedCommands() {
        assertApdu("00B00000000000", "2E", 0, 65536);
        assertApdu("00B00000000100", "2E", 0, 256);
        assertApdu("00D60000" + "000100" + repeat("AB", 256), "3E", 256, -1);
        assertApdu("00D60000" + "000100" + repeat("AB", 256) + "0000", "4E", 256, 65536);
        assertApdu("00D60000" + "000100" + repeat("AB", 256) + "0400", "4E", 256, 1024);
        assertApdu("00D60000" + "00FFFF" + repeat("AB", 65535) + "0000", "4E", 65535, 65536);
    }

    @Test
    public void commandsOfTheTangemCliUtility() {
        // frame(0xf2, 0, 0, three zero bytes) and its READ command with the default access code
        assertApdu("00F2000003000000", "3S", 3, -1);
        assertApdu("00F2000022102091B4D142823F7D20C5F08DF69122DE43F35F057A988D9619F6D3138485C9A203", "3S", 34, -1);
        // data longer than 255 bytes: extended Lc, no Le
        assertApdu("00F20000" + "00012C" + repeat("07", 300), "3E", 300, -1);
    }

    @Test
    public void notACommand() {
        assertNoApdu("");
        assertNoApdu("00");
        assertNoApdu("00A404");
        // Lc says 8, 2 bytes follow
        assertNoApdu("00A4040008A000");
        // Lc says 3, 5 bytes follow
        assertNoApdu("00A4040003AABBCCDDEE");
        // extended marker and not enough length bytes
        assertNoApdu("00A404000000");
        // extended Lc of zero with bytes after it
        assertNoApdu("00A4040000000001");
        // extended Lc says 256, 255 bytes follow
        assertNoApdu("00D60000" + "000100" + repeat("AB", 255));
        // longer than the longest extended command
        assertNoApdu("00D60000" + "00FFFF" + repeat("AB", 65535) + "000000");
        assertNull(NFCTransportApdu.parse(null));
    }

    @Test
    public void hex() {
        assertArrayEquals(new byte[]{}, NFCTransportApdu.fromHex(""));
        assertArrayEquals(new byte[]{0x00, (byte) 0xA4, 0x04, (byte) 0xFF}, NFCTransportApdu.fromHex("00a404Ff"));
        assertEquals("00A404FF", NFCTransportApdu.toHex(new byte[]{0x00, (byte) 0xA4, 0x04, (byte) 0xFF}));
        assertEquals("", NFCTransportApdu.toHex(new byte[]{}));
        assertNull(NFCTransportApdu.toHex(null));

        assertNull(NFCTransportApdu.fromHex(null));
        assertNull(NFCTransportApdu.fromHex("0"));
        assertNull(NFCTransportApdu.fromHex("0G"));
        assertNull(NFCTransportApdu.fromHex("00 A4"));
        assertNull(NFCTransportApdu.fromHex("0x00"));
    }

    @Test
    public void aLongResponseKeepsEveryByte() {
        // 300 bytes of data + status word, as IsoDep.transceive gives it
        byte[] response = new byte[302];
        for (int i = 0; i < 300; i++) {
            response[i] = (byte) i;
        }
        response[300] = (byte) 0x90;
        response[301] = 0x00;
        String hex = NFCTransportApdu.toHex(response);
        assertNotNull(hex);
        assertEquals(604, hex.length());
        assertTrue(hex.endsWith("9000"));
        assertFalse(hex.contains("g"));
        assertArrayEquals(response, NFCTransportApdu.fromHex(hex));
    }

    /** The same answers as iOS (NFCTransportTest.testNdefRecordRules) and JS (nfcTransport.test.ts). */
    @Test
    public void ndefRecordRules() {
        assertTrue(NFCTransportApdu.isNdefRecord(0, 0, 0, 0));
        assertFalse(NFCTransportApdu.isNdefRecord(0, 0, 1, 0));
        assertFalse(NFCTransportApdu.isNdefRecord(0, 1, 0, 0));
        assertFalse(NFCTransportApdu.isNdefRecord(0, 0, 0, 1));
        for (int tnf = 1; tnf <= 4; tnf++) {
            assertTrue(NFCTransportApdu.isNdefRecord(tnf, 0, 0, 0));
            assertTrue(NFCTransportApdu.isNdefRecord(tnf, 255, 255, 70000));
            assertFalse(NFCTransportApdu.isNdefRecord(tnf, 256, 0, 0));
            assertFalse(NFCTransportApdu.isNdefRecord(tnf, 0, 256, 0));
        }
        assertTrue(NFCTransportApdu.isNdefRecord(5, 0, 3, 9));
        assertFalse(NFCTransportApdu.isNdefRecord(5, 1, 0, 0));
        // "unchanged" is for a chunk, 7 is reserved: not a record of its own
        assertFalse(NFCTransportApdu.isNdefRecord(6, 0, 0, 0));
        assertFalse(NFCTransportApdu.isNdefRecord(7, 0, 0, 0));
        assertFalse(NFCTransportApdu.isNdefRecord(-1, 0, 0, 0));
        assertFalse(NFCTransportApdu.isNdefRecord(8, 0, 0, 0));
    }

    /** The same list of values as iOS: iso7816, mifare, iso15693, felica, unknown. */
    @Test
    public void tagTypeFromTheTechnologies() {
        String p = "android.nfc.tech.";
        assertEquals("iso7816", NFCTransportApdu.tagType(new String[]{p + "IsoDep", p + "NfcA"}));
        assertEquals("iso7816", NFCTransportApdu.tagType(new String[]{p + "NfcB", p + "IsoDep", p + "Ndef"}));
        // a MIFARE DESFire card has ISO-DEP
        assertEquals("iso7816", NFCTransportApdu.tagType(new String[]{p + "IsoDep", p + "NfcA", p + "NdefFormatable"}));
        assertEquals("mifare", NFCTransportApdu.tagType(new String[]{p + "NfcA", p + "MifareUltralight", p + "Ndef"}));
        assertEquals("mifare", NFCTransportApdu.tagType(new String[]{p + "NfcA", p + "MifareClassic"}));
        assertEquals("iso15693", NFCTransportApdu.tagType(new String[]{p + "NfcV", p + "Ndef"}));
        assertEquals("felica", NFCTransportApdu.tagType(new String[]{p + "NfcF"}));
        assertEquals("unknown", NFCTransportApdu.tagType(new String[]{p + "NfcA", p + "Ndef"}));
        assertEquals("unknown", NFCTransportApdu.tagType(new String[]{}));
        assertEquals("unknown", NFCTransportApdu.tagType(null));

        assertEquals("ultralight", NFCTransportApdu.mifareFamily(new String[]{p + "NfcA", p + "MifareUltralight"}));
        assertEquals("classic", NFCTransportApdu.mifareFamily(new String[]{p + "NfcA", p + "MifareClassic"}));
        assertNull(NFCTransportApdu.mifareFamily(new String[]{p + "IsoDep", p + "NfcA"}));
    }
}
