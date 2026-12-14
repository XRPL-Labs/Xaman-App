package libs.ui;

import org.junit.Test;

import static android.view.KeyEvent.*;
import static org.junit.Assert.*;

public class PostUnlockKeysTest {
    private final PostUnlockKeys guard = new PostUnlockKeys();

    private boolean down(int code, long time) {
        return guard.consume(1, time, ACTION_DOWN, code, 0, true, false);
    }

    @Test public void absorbsOneTrailingActivationAfterTheLockDetaches() {
        for (int code : new int[]{KEYCODE_ENTER, KEYCODE_NUMPAD_ENTER, KEYCODE_SPACE}) {
            for (int delay : new int[]{150, 600, 1000}) {
                guard.arm(1, 2000);
                assertFalse(guard.consume(1, 2000, ACTION_UP, KEYCODE_6, 0, true, true));
                assertTrue(down(code, 2000 + delay));
                assertTrue(guard.consume(1, 2000 + delay, ACTION_DOWN, code, 1, true, false));
                assertTrue(guard.consume(1, 2000 + delay, ACTION_UP, code, 0, true, false));
                assertFalse(down(code, 2010 + delay));
            }
        }
    }

    @Test public void preservesNormalEnterAndActivePadControls() {
        assertFalse(down(KEYCODE_ENTER, 200));
        guard.arm(1, 2000);
        assertFalse(guard.consume(1, 2200, ACTION_DOWN, KEYCODE_ENTER, 0, true, true));
        assertFalse(guard.consume(1, 2200, ACTION_UP, KEYCODE_ENTER, 0, true, false));
        guard.arm(1, 3000);
        assertFalse(down(KEYCODE_ENTER, 4001));
    }

    @Test public void leavesNavigationShortcutsAndOtherKeyboardsAlone() {
        guard.arm(1, 2000);
        assertFalse(down(KEYCODE_TAB, 2100));
        assertFalse(down(KEYCODE_ENTER, 2150));
        guard.arm(1, 3000);
        assertFalse(guard.consume(2, 3150, ACTION_DOWN, KEYCODE_ENTER, 0, true, false));
        assertFalse(guard.consume(1, 3200, ACTION_DOWN, KEYCODE_SPACE, 0, false, false));
        assertFalse(down(KEYCODE_SPACE, 3250));
    }
}
