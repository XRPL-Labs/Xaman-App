package libs.ui;

import android.view.InputDevice;
import android.view.KeyCharacterMap;

import org.junit.Test;

import static android.view.KeyEvent.*;
import static org.junit.Assert.*;

public class PostUnlockKeysTest {
    private static final int[] ACTIVATION = {KEYCODE_ENTER, KEYCODE_NUMPAD_ENTER, KEYCODE_SPACE};
    private final PostUnlockKeys guard = new PostUnlockKeys();

    private boolean key(int device, int action, int code, long downTime, int repeats) {
        return guard.consume(InputDevice.SOURCE_KEYBOARD, 0, device, downTime, action, code, repeats, true);
    }

    private boolean down(int code, long time) {
        return key(1, ACTION_DOWN, code, time, 0);
    }

    private boolean press(int code, long time) {
        boolean consumed = down(code, time);
        assertEquals(consumed, key(1, ACTION_UP, code, time, 0));
        return consumed;
    }

    @Test public void doesNothingUntilAPadTookAHardwareKey() {
        assertFalse(press(KEYCODE_ENTER, 200));
        guard.detach(300);
        assertFalse(press(KEYCODE_SPACE, 400));
    }

    @Test public void consumesActivationWhileThePadIsOnTheScreen() {
        guard.arm(1);
        for (int code : ACTIVATION) {
            assertTrue(down(code, 2000));
            assertTrue(key(1, ACTION_DOWN, code, 2000, 1));
            assertTrue(key(1, ACTION_UP, code, 2000, 0));
            assertTrue(press(code, 90000));
        }
    }

    @Test public void consumesEveryActivationInTheGracePeriodAfterThePadWent() {
        for (int code : ACTIVATION) {
            guard.arm(1);
            assertTrue(press(code, 4990)); // Down before the detach, delivered after it.
            guard.detach(5000);
            assertTrue(press(code, 5100));
            assertTrue(press(code, 6000));
            assertFalse(press(code, 6001));
            assertFalse(press(code, 6002));
        }
    }

    @Test public void consumesTheFirstLateActivationOnce() {
        for (int code : ACTIVATION) {
            guard.arm(1);
            guard.detach(5000);
            assertTrue(press(code, 10000));
            assertFalse(press(code, 10200));
        }
    }

    @Test public void anotherKeyGivesActivationBack() {
        for (int code : new int[]{KEYCODE_TAB, KEYCODE_DPAD_DOWN, KEYCODE_ESCAPE, KEYCODE_BACK, KEYCODE_A, KEYCODE_7}) {
            guard.arm(1);
            assertFalse(press(code, 2000));
            assertFalse(press(KEYCODE_ENTER, 2100));
            guard.arm(1);
            guard.detach(3000);
            assertFalse(press(code, 3100));
            assertFalse(press(KEYCODE_ENTER, 3200));
        }
        guard.arm(1);
        assertFalse(guard.consume(InputDevice.SOURCE_KEYBOARD, 0, 1, 2000, ACTION_DOWN, KEYCODE_ENTER, 0, false));
        assertFalse(press(KEYCODE_ENTER, 2100));
        guard.arm(1);
        assertFalse(key(2, ACTION_DOWN, KEYCODE_ENTER, 2000, 0));
        assertFalse(press(KEYCODE_ENTER, 2100));
    }

    @Test public void aTouchGivesActivationBackAndAPadKeyArmsAgain() {
        guard.arm(1);
        guard.disarm();
        assertFalse(press(KEYCODE_ENTER, 2000));
        guard.arm(1);
        assertTrue(press(KEYCODE_ENTER, 2100));
        guard.detach(3000);
        guard.disarm();
        assertFalse(press(KEYCODE_SPACE, 3100));
    }

    @Test public void neverConsumesASoftwareOrVirtualKeyboard() {
        guard.arm(1);
        assertFalse(guard.consume(InputDevice.SOURCE_KEYBOARD, FLAG_SOFT_KEYBOARD, 1, 2000, ACTION_DOWN,
                KEYCODE_ENTER, 0, true));
        assertFalse(guard.consume(InputDevice.SOURCE_TOUCHSCREEN, 0, 1, 2000, ACTION_DOWN, KEYCODE_ENTER, 0, true));
        assertTrue(press(KEYCODE_ENTER, 2100)); // Those did not disarm.
        assertFalse(key(KeyCharacterMap.VIRTUAL_KEYBOARD, ACTION_DOWN, KEYCODE_ENTER, 2200, 0));
        guard.arm(KeyCharacterMap.VIRTUAL_KEYBOARD);
        assertFalse(key(KeyCharacterMap.VIRTUAL_KEYBOARD, ACTION_DOWN, KEYCODE_ENTER, 2300, 0));
    }

    @Test public void pairsRepeatsAndKeyUpWithTheConsumedDownOnly() {
        guard.arm(1);
        assertTrue(down(KEYCODE_ENTER, 2000));
        guard.disarm();
        assertFalse(key(1, ACTION_UP, KEYCODE_SPACE, 2000, 0));
        assertFalse(key(1, ACTION_UP, KEYCODE_ENTER, 1500, 0));
        assertTrue(key(1, ACTION_DOWN, KEYCODE_ENTER, 2000, 3));
        assertTrue(key(1, ACTION_UP, KEYCODE_ENTER, 2000, 0));
        assertFalse(key(1, ACTION_UP, KEYCODE_ENTER, 2000, 0));

        // A held Enter from before the first pad key was delivered: its repeats and key-up pass too.
        guard.arm(1);
        assertFalse(key(1, ACTION_DOWN, KEYCODE_ENTER, 1000, 5));
        assertFalse(key(1, ACTION_UP, KEYCODE_ENTER, 1000, 0));
        assertTrue(press(KEYCODE_ENTER, 3000));
    }

    @Test public void aPadThatComesBackIsOnTheScreenAgain() {
        guard.arm(1);
        guard.detach(2000);
        guard.attach();
        assertTrue(press(KEYCODE_ENTER, 9000));
        assertTrue(press(KEYCODE_ENTER, 9500));
    }
}
