package libs.utils;

import android.os.SystemClock;

import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.ReactApplicationContext;

/**
 * Writes the leaves of the front into FrontRecord. It listens to the same event that makes React
 * Native's AppState "background" (the pause of the host activity), so the record counts exactly the
 * leaves that JS gets as events. A resume and the end of the activity do not count.
 */
public final class FrontWatch implements LifecycleEventListener {
    /** The two clocks of the device (a test gives its own). */
    interface Clocks {
        long elapsedRealtime();

        long uptimeMillis();
    }

    static final Clocks DEVICE = new Clocks() {
        @Override
        public long elapsedRealtime() {
            return SystemClock.elapsedRealtime();
        }

        @Override
        public long uptimeMillis() {
            return SystemClock.uptimeMillis();
        }
    };

    private final Clocks clocks;

    FrontWatch(Clocks clocks) {
        this.clocks = clocks;
    }

    public static void start(ReactApplicationContext context) {
        context.addLifecycleEventListener(new FrontWatch(DEVICE));
    }

    @Override
    public void onHostPause() {
        long elapsed = clocks.elapsedRealtime();
        FrontRecord.leave(elapsed / 1000, FrontRecord.asleep(elapsed, clocks.uptimeMillis()));
    }

    @Override
    public void onHostResume() {
    }

    @Override
    public void onHostDestroy() {
    }
}
