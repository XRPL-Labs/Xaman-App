package libs.ui;

import org.junit.Test;

import static android.view.InputDevice.*;
import static android.view.KeyEvent.*;
import static org.junit.Assert.*;

public class PinPadKeyTest {
    private static String press(int code, int unicode, int meta) {
        return PinPadKey.translate(SOURCE_KEYBOARD, ACTION_DOWN, 0, 0, meta, code, unicode);
    }

    @Test public void acceptsEachRowAndNumpadDigitAndBackspace() {
        for (int digit = 0; digit < 10; digit++) {
            assertEquals(String.valueOf(digit), press(KEYCODE_0 + digit, '0' + digit, 0));
            assertEquals(String.valueOf(digit), press(KEYCODE_NUMPAD_0 + digit, '0' + digit, META_NUM_LOCK_ON));
        }
        assertEquals("Backspace", press(KEYCODE_DEL, 0, 0));
    }

    @Test public void followsTheLayoutAndNumLock() {
        assertEquals("1", press(KEYCODE_1, '1', META_SHIFT_ON));
        assertNull(press(KEYCODE_1, '!', META_SHIFT_ON));
        assertNull(press(KEYCODE_1, '&', 0));
        assertNull(press(KEYCODE_NUMPAD_1, 0, 0));
    }

    @Test public void leavesNavigationAndShortcutsAlone() {
        assertNull(press(KEYCODE_TAB, '\t', 0));
        assertNull(press(KEYCODE_ENTER, '\n', 0));
        assertNull(press(KEYCODE_NUMPAD_ENTER, '\n', 0));
        assertNull(press(KEYCODE_SPACE, ' ', 0));
        assertNull(press(KEYCODE_FORWARD_DEL, 0, 0));
        assertNull(press(KEYCODE_BACK, 0, 0));
        assertNull(press(KEYCODE_DPAD_CENTER, 0, 0));
        for (int meta : new int[]{META_CTRL_ON, META_ALT_LEFT_ON, META_META_ON, META_FUNCTION_ON, META_SYM_ON}) {
            assertNull(press(KEYCODE_1, '1', meta));
            assertNull(press(KEYCODE_DEL, 0, meta));
        }
    }

    @Test public void ignoresReleasesRepeatsCancelledAndNonKeyboardEvents() {
        assertNull(PinPadKey.translate(SOURCE_KEYBOARD, ACTION_UP, 0, 0, 0, KEYCODE_1, '1'));
        assertNull(PinPadKey.translate(SOURCE_KEYBOARD, ACTION_DOWN, 1, 0, 0, KEYCODE_1, '1'));
        assertNull(PinPadKey.translate(SOURCE_KEYBOARD, ACTION_DOWN, 1, 0, 0, KEYCODE_DEL, 0));
        assertNull(PinPadKey.translate(SOURCE_KEYBOARD, ACTION_DOWN, 0, FLAG_CANCELED, 0, KEYCODE_1, '1'));
        assertNull(PinPadKey.translate(SOURCE_KEYBOARD, ACTION_DOWN, 0, FLAG_SOFT_KEYBOARD, 0, KEYCODE_1, '1'));
        assertNull(PinPadKey.translate(SOURCE_GAMEPAD, ACTION_DOWN, 0, 0, 0, KEYCODE_1, '1'));
    }
}
