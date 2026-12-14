package libs.ui;

import android.view.InputDevice;
import android.view.KeyEvent;

/** Translate a single hardware press. Keep layout-dependent Shift and Num Lock handling. */
final class PinPadKey {
    private static final int SHORTCUT = KeyEvent.META_CTRL_MASK | KeyEvent.META_ALT_MASK
            | KeyEvent.META_META_MASK | KeyEvent.META_FUNCTION_ON | KeyEvent.META_SYM_ON;

    static String translate(int source, int action, int repeat, int flags, int meta, int code, int unicode) {
        if ((source & InputDevice.SOURCE_KEYBOARD) != InputDevice.SOURCE_KEYBOARD
                || action != KeyEvent.ACTION_DOWN || repeat != 0
                || (flags & (KeyEvent.FLAG_CANCELED | KeyEvent.FLAG_SOFT_KEYBOARD)) != 0
                || (meta & SHORTCUT) != 0) {
            return null;
        }
        if (code == KeyEvent.KEYCODE_DEL) return "Backspace";
        return unicode >= '0' && unicode <= '9' ? String.valueOf((char) unicode) : null;
    }
}
