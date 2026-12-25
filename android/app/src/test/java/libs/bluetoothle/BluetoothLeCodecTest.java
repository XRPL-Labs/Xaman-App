package libs.bluetoothle;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.bluetoothle.*'
 * The same values are checked in ios/XamanTests/BluetoothLeTest.swift and in
 * src/common/libs/__tests__/bluetoothLe.test.ts.
 */
public class BluetoothLeCodecTest {
    private static final String SERVICE = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";

    private static BluetoothLeCodec.Part part(int offset, byte... value) {
        return new BluetoothLeCodec.Part(SERVICE, SERVICE, offset, value);
    }

    @Test
    public void whichPhonesHaveBluetoothLeForTheApp() {
        // Android 8 to 11 (API 26 to 30): not supported, with or without a radio
        for (int sdk = 26; sdk <= 30; sdk++) {
            assertEquals("API " + sdk, "osVersion", BluetoothLeCodec.unsupportedReason(sdk, true, true));
            assertEquals("API " + sdk, "osVersion", BluetoothLeCodec.unsupportedReason(sdk, false, false));
        }
        // Android 12 and later
        for (int sdk = 31; sdk <= 37; sdk++) {
            assertNull("API " + sdk, BluetoothLeCodec.unsupportedReason(sdk, true, true));
            assertEquals("API " + sdk, "noHardware", BluetoothLeCodec.unsupportedReason(sdk, false, true));
            assertEquals("API " + sdk, "noHardware", BluetoothLeCodec.unsupportedReason(sdk, true, false));
            assertEquals("API " + sdk, "noHardware", BluetoothLeCodec.unsupportedReason(sdk, false, false));
        }
    }

    @Test
    public void anOptionThatIsAWholeNumber() {
        assertEquals(0, BluetoothLeCodec.wholeNumber(0, 10000));
        assertEquals(1, BluetoothLeCodec.wholeNumber(1, 10000));
        assertEquals(10000, BluetoothLeCodec.wholeNumber(10000, 10000));
        // what Number.isInteger and the range check of the wrapper refuse
        for (double bad : new double[]{-1, -0.5, 0.5, 1.9, 9999.999, 10001, 1e12, Double.NaN,
                Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, Double.MAX_VALUE}) {
            assertEquals(String.valueOf(bad), -1, BluetoothLeCodec.wholeNumber(bad, 10000));
        }
    }

    @Test
    public void hex() {
        assertArrayEquals(new byte[]{0x0A, 0x0B}, BluetoothLeCodec.fromHex("0a0B"));
        assertArrayEquals(new byte[0], BluetoothLeCodec.fromHex(""));
        assertNull(BluetoothLeCodec.fromHex("0"));
        assertNull(BluetoothLeCodec.fromHex("0g"));
        assertNull(BluetoothLeCodec.fromHex(null));
        assertEquals("00FF1A", BluetoothLeCodec.toHex(new byte[]{0x00, (byte) 0xFF, 0x1A}));
        assertEquals("", BluetoothLeCodec.toHex(null));
    }

    @Test
    public void aUuidHasOneForm() {
        assertEquals("0000180D-0000-1000-8000-00805F9B34FB", BluetoothLeCodec.normalizeUuid("180d"));
        assertEquals("12345678-0000-1000-8000-00805F9B34FB", BluetoothLeCodec.normalizeUuid("12345678"));
        assertEquals(SERVICE, BluetoothLeCodec.normalizeUuid(SERVICE.toLowerCase()));
        for (String bad : Arrays.asList("", "180", "180G", "6E400001B5A3F393E0A9E50E24DCCA9E", SERVICE + "0", " 180D")) {
            assertNull(bad, BluetoothLeCodec.normalizeUuid(bad));
        }
        assertNull(BluetoothLeCodec.normalizeUuid(null));
    }

    @Test
    public void thePartsOfALongWrite() {
        assertArrayEquals(new byte[]{1, 2, 3}, BluetoothLeCodec.assemble(Arrays.asList(part(2, (byte) 3), part(0, (byte) 1, (byte) 2))));
        assertNull("a gap at the start", BluetoothLeCodec.assemble(Collections.singletonList(part(1, (byte) 1))));
        assertNull("a gap", BluetoothLeCodec.assemble(Arrays.asList(part(0, (byte) 1), part(2, (byte) 1))));
        assertNull("longer than the limit", BluetoothLeCodec.assemble(Arrays.asList(part(0, new byte[512]), part(512, (byte) 1))));
        assertEquals(512, BluetoothLeCodec.assemble(Collections.singletonList(part(0, new byte[512]))).length);
        assertArrayEquals(new byte[0], BluetoothLeCodec.assemble(Collections.<BluetoothLeCodec.Part>emptyList()));
    }

    @Test
    public void thePartOfAValueForALongRead() {
        assertArrayEquals(new byte[]{2, 3}, BluetoothLeCodec.slice(new byte[]{1, 2, 3}, 1));
        assertArrayEquals(new byte[0], BluetoothLeCodec.slice(new byte[]{1, 2, 3}, 3));
        assertNull(BluetoothLeCodec.slice(new byte[]{1, 2, 3}, 4));
        assertNull(BluetoothLeCodec.slice(new byte[]{1, 2, 3}, -1));
    }

    @Test
    public void theAnswersJsMayGive() {
        for (int status : new int[]{0x00, 0x02, 0x03, 0x06, 0x07, 0x0D, 0x0E}) {
            assertTrue(BluetoothLeCodec.isResponseStatus(status));
        }
        assertFalse(BluetoothLeCodec.isResponseStatus(0x01));
        assertFalse(BluetoothLeCodec.isResponseStatus(0x99));
        assertFalse(BluetoothLeCodec.isResponseStatus(-1));
    }

    @Test
    public void aFailureHasNoTextOfTheStack() {
        BluetoothLeFailure failure = BluetoothLeFailure.of(new SecurityException("Need BLUETOOTH_CONNECT for AA:BB:CC:DD:EE:FF"), "connect");
        assertEquals("NATIVE_ERROR", failure.code);
        assertEquals("java.lang.SecurityException", failure.facts.get("exception"));
        assertEquals("connect", failure.facts.get("stage"));
        assertEquals("android", failure.facts.get("platform"));
        assertFalse(failure.toMap().toString().contains("AA:BB"));

        BluetoothLeFailure number = BluetoothLeFailure.ofNumber("gattStatus", 133, "connect").with("maxLength", 20).with("list", Arrays.asList(1));
        assertEquals(133, number.facts.get("gattStatus"));
        assertEquals(20, number.facts.get("maxLength"));
        assertFalse("only text, numbers and booleans", number.facts.containsKey("list"));
    }
}
