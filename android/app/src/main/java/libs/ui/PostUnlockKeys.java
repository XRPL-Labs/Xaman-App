package libs.ui;

import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.View;

import java.lang.ref.WeakReference;

/**
 * Unlock submits automatically. Enter just after the last digit must not activate
 * whatever Android focuses when the lock disappears. One instance per activity.
 */
public final class PostUnlockKeys {
    public interface Host {
        PostUnlockKeys postUnlockKeys();
    }

    private static final long GRACE_MS = 1000;
    private WeakReference<View> lockPad;
    private int keyboard;
    private long lastDigit = -1;
    private int consumedKey = KeyEvent.KEYCODE_UNKNOWN;
    private long consumedDownTime;

    void onDigit(View pad, KeyEvent event) {
        lockPad = new WeakReference<>(pad);
        arm(event.getDeviceId(), event.getEventTime());
    }

    void arm(int device, long when) {
        keyboard = device;
        lastDigit = when;
    }

    public boolean consume(KeyEvent event) {
        if (lastDigit < 0 && consumedKey == KeyEvent.KEYCODE_UNKNOWN) return false;
        if (!event.isFromSource(InputDevice.SOURCE_KEYBOARD)
                || (event.getFlags() & KeyEvent.FLAG_SOFT_KEYBOARD) != 0) return false;
        View pad = lockPad == null ? null : lockPad.get();
        return consume(event.getDeviceId(), event.getDownTime(), event.getAction(), event.getKeyCode(),
                event.getRepeatCount(), event.hasNoModifiers(), pad != null && pad.isAttachedToWindow());
    }

    boolean consume(int device, long downTime, int action, int code, int repeats, boolean plain, boolean attached) {
        if (device != keyboard) return false;

        // Pair repeats and key-up with the original down, even past the deadline.
        if (consumedKey != KeyEvent.KEYCODE_UNKNOWN && code == consumedKey && downTime == consumedDownTime) {
            if (action == KeyEvent.ACTION_UP) consumedKey = KeyEvent.KEYCODE_UNKNOWN;
            return true;
        }
        if (action != KeyEvent.ACTION_DOWN || repeats != 0) return false;

        // Navigation or any other deliberate key cancels the grace period.
        long elapsed = downTime - lastDigit;
        boolean recent = lastDigit >= 0 && elapsed >= 0 && elapsed <= GRACE_MS;
        lastDigit = -1;
        if (!recent || attached || !plain || (code != KeyEvent.KEYCODE_ENTER
                && code != KeyEvent.KEYCODE_NUMPAD_ENTER && code != KeyEvent.KEYCODE_SPACE)) return false;
        consumedKey = code;
        consumedDownTime = downTime;
        return true;
    }
}
