package libs.ui;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.View;

import java.lang.ref.WeakReference;

/**
 * A passcode pad submits by itself. After a hardware digit, Enter and Space must not activate the control
 * that Android focuses on the pad screen (Cancel, Back) or on the screen that follows. Any other key or a
 * touch gives Enter and Space back. One instance per activity.
 */
public final class PostUnlockKeys implements View.OnAttachStateChangeListener {
    public interface Host {
        PostUnlockKeys postUnlockKeys();
    }

    private static final long GRACE_MS = 1000;
    private WeakReference<View> pad;
    private boolean armed;
    private int keyboard;
    private long detached = -1; // Uptime of the pad detach; -1 while the pad is on the screen.
    private boolean consumedSinceDetach;
    private int consumedKey = KeyEvent.KEYCODE_UNKNOWN;
    private long consumedDownTime;

    /** A pad took a hardware digit or Backspace. */
    void onPadKey(View view, KeyEvent event) {
        View old = pad == null ? null : pad.get();
        if (old != view) {
            if (old != null) old.removeOnAttachStateChangeListener(this);
            view.addOnAttachStateChangeListener(this);
            pad = new WeakReference<>(view);
        }
        arm(event.getDeviceId());
    }

    void arm(int device) {
        keyboard = device;
        armed = true;
        attach();
    }

    /** A touch: the user chose a control. */
    public void disarm() {
        armed = false;
    }

    @Override public void onViewAttachedToWindow(View view) {
        if (pad != null && pad.get() == view) attach();
    }

    @Override public void onViewDetachedFromWindow(View view) {
        if (pad != null && pad.get() == view) detach(SystemClock.uptimeMillis());
    }

    void attach() {
        detached = -1;
        consumedSinceDetach = false;
    }

    void detach(long when) {
        if (detached < 0) detached = when;
    }

    public boolean consume(KeyEvent event) {
        if (!armed && consumedKey == KeyEvent.KEYCODE_UNKNOWN) return false;
        return consume(event.getSource(), event.getFlags(), event.getDeviceId(), event.getDownTime(),
                event.getAction(), event.getKeyCode(), event.getRepeatCount(), event.hasNoModifiers());
    }

    boolean consume(int source, int flags, int device, long downTime, int action, int code, int repeats,
            boolean plain) {
        // A software keyboard is never in the way.
        if ((source & InputDevice.SOURCE_KEYBOARD) != InputDevice.SOURCE_KEYBOARD
                || (flags & KeyEvent.FLAG_SOFT_KEYBOARD) != 0) return false;

        // Repeats and the key-up follow their consumed down, also after a disarm.
        if (consumedKey != KeyEvent.KEYCODE_UNKNOWN && code == consumedKey && downTime == consumedDownTime) {
            if (action == KeyEvent.ACTION_UP) consumedKey = KeyEvent.KEYCODE_UNKNOWN;
            return true;
        }
        if (!armed || action != KeyEvent.ACTION_DOWN || repeats != 0) return false;

        // Tab, arrows, Back, letters, another keyboard: the user navigates. A pad digit arms again.
        if (!plain || device != keyboard || device == KeyCharacterMap.VIRTUAL_KEYBOARD
                || (code != KeyEvent.KEYCODE_ENTER && code != KeyEvent.KEYCODE_NUMPAD_ENTER
                        && code != KeyEvent.KEYCODE_SPACE)) {
            armed = false;
            return false;
        }

        // Pad gone: all within the grace period, and in any case the first one, as after a touch unlock.
        if (detached >= 0) {
            boolean late = downTime - detached > GRACE_MS;
            if (late) armed = false;
            if (late && consumedSinceDetach) return false;
            consumedSinceDetach = true;
        }
        consumedKey = code;
        consumedDownTime = downTime;
        return true;
    }
}
