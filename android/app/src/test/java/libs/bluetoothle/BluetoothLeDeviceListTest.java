package libs.bluetoothle;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

/** JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.bluetoothle.*' */
public class BluetoothLeDeviceListTest {
    @Test
    public void aDeviceAboveTheLimitIsNotKept() {
        BluetoothLeDeviceList<String> list = new BluetoothLeDeviceList<>(3);
        assertTrue(list.put("A", "a"));
        assertTrue(list.put("B", "b"));
        assertTrue(list.put("C", "c"));
        assertFalse("a sender with a new address for each packet", list.put("D", "d"));
        assertNull(list.get("D"));
        assertEquals(3, list.size());
        // a device that is in the list gets its new object
        assertTrue(list.put("A", "a2"));
        assertEquals("a2", list.get("A"));
        assertEquals(3, list.size());
    }

    @Test
    public void aNewScanStartsWithTheDevicesInUseOnly() {
        // one scan with many addresses must not make the next scans blind
        BluetoothLeDeviceList<String> list = new BluetoothLeDeviceList<>(4);
        for (String id : Arrays.asList("A", "B", "C", "D")) {
            list.put(id, id);
        }
        assertFalse(list.put("REAL", "real"));
        list.keepOnly(Collections.singletonList("B"));
        assertEquals(1, list.size());
        assertEquals("B", list.get("B"));
        assertTrue(list.put("REAL", "real"));

        list.keepOnly(Collections.<String>emptyList());
        assertEquals(0, list.size());
    }

    @Test
    public void wasAQuestionOnTheScreen() {
        // Measured on a Samsung M21 (Android 12): "no" at once with no question: another window had the focus
        // for 0 and 24 ms. A real question: 7506 and 9008 ms (until the user answered).
        assertFalse(BluetoothLeCodec.questionWasShown(0));
        assertFalse(BluetoothLeCodec.questionWasShown(24));
        assertFalse(BluetoothLeCodec.questionWasShown(BluetoothLeCodec.QUESTION_SHOWN_MS - 1));
        assertTrue(BluetoothLeCodec.questionWasShown(BluetoothLeCodec.QUESTION_SHOWN_MS));
        assertTrue(BluetoothLeCodec.questionWasShown(7506));
    }

    @Test
    public void theUserRefusedTwoTimesAndStartsTheAppAgain() {
        // Android answers "no" at once, with no question (0 to 24 ms without the focus), and does not want an
        // explanation before or after: that is "refused for good", at the first request and at each later one
        for (long focusLostMs : new long[]{0, 24}) {
            boolean shown = BluetoothLeCodec.questionWasShown(focusLostMs);
            assertTrue(BluetoothLeCodec.permissionBlocked(false, true, false, false, shown));
        }
        // the first question ever, closed by the user without an answer (the same two "no explanation" values,
        // but a question was on the screen for seconds): Android will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, false, false, BluetoothLeCodec.questionWasShown(3000)));
    }

    @Test
    public void whichRefusalOfThePermissionIsForGood() {
        // granted, or no answer for the permissions (Android cancelled the request): never "refused for good"
        for (boolean before : new boolean[]{false, true}) {
            for (boolean after : new boolean[]{false, true}) {
                for (boolean shown : new boolean[]{false, true}) {
                    assertFalse(BluetoothLeCodec.permissionBlocked(true, true, before, after, shown));
                    assertFalse(BluetoothLeCodec.permissionBlocked(false, false, before, after, shown));
                }
            }
        }
        // the first "no" to a question on the screen: Android will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, false, true, true));
        // the question was closed without an answer (Android 11 and later): it will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, false, false, true));
        // the second "no": Android wanted an explanation before, and does not any more
        assertTrue(BluetoothLeCodec.permissionBlocked(false, true, true, false, true));
        // "no" at once, with no question on the screen: Android does not ask any more (also after a restart of the app)
        assertTrue(BluetoothLeCodec.permissionBlocked(false, true, false, false, false));
        // Android still wants an explanation: it will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, true, true, true));
    }
}
