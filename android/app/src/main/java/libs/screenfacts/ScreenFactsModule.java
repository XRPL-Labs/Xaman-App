package libs.screenfacts;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ComponentCallbacks;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.util.DisplayMetrics;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Display;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.DisplayCutout;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowMetrics;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Dynamic;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.common.LifecycleState;
import com.facebook.react.module.annotations.ReactModule;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.facebook.react.uimanager.UIManagerHelper;
import com.facebook.react.bridge.UIManager;

import com.xrpllabs.xumm.AndroidWindowLayout;

import java.lang.ref.WeakReference;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * Raw facts about the screen, the window and the device for JS: a snapshot, one change event and a
 * read-by-name function for public properties. See docs/screen-facts.md.
 *
 * React Native makes this module on the first JS call (ScreenFactsPackage). It has no constants and no
 * initialize(). It listens to the system only while JS has a listener.
 */
@ReactModule(name = ScreenFactsModule.NAME)
public class ScreenFactsModule extends ReactContextBaseJavaModule implements LifecycleEventListener {
    public static final String NAME = "ScreenFactsModule";
    static final String EVENT = "ScreenFactsChanged";

    /**
     * The roots of the read-by-name function, each with the public class of the SDK on which a name is looked
     * up. Only objects of the display, the window and its views.
     */
    static final Map<String, Class<?>> ROOTS = rootsFor(Build.VERSION.SDK_INT);

    /** The roots of an OS of this API level. */
    static Map<String, Class<?>> rootsFor(int sdk) {
        Map<String, Class<?>> roots = new LinkedHashMap<>();
        roots.put("display", Display.class);
        roots.put("displayMode", Display.Mode.class);
        if (sdk >= Build.VERSION_CODES.R) {
            roots.put("windowMetrics", WindowMetrics.class);
            roots.put("maximumWindowMetrics", WindowMetrics.class);
        }
        roots.put("configuration", Configuration.class);
        roots.put("insets", WindowInsets.class);
        if (sdk >= Build.VERSION_CODES.P) {
            roots.put("displayCutout", DisplayCutout.class);
        }
        roots.put("displayMetrics", DisplayMetrics.class);
        roots.put("window", Window.class);
        roots.put("decorView", View.class);
        return roots;
    }

    // A second look after a change: some values settle after the call that told the change.
    private static final long SETTLE_DELAY_MS = 400;
    // The least time between two looks: a layout pass of the window comes at each frame of an animation.
    private static final long MIN_CHECK_INTERVAL_MS = 100;
    // The hinge angle is a change from this many degrees.
    private static final double HINGE_STEP_DEGREES = 10.0;
    private static final long SYNC_WAIT_MS = 1000;

    // Process wide: the sequence number goes up each time a snapshot differs from the one before it. It
    // outlives a reload of the JS side.
    private static Map<String, Object> lastBuilt;
    private static long sequence;

    private final ReactApplicationContext reactContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final ScreenFactsReader reader = ScreenFactsReader.withCheck(new ScreenFactsNonSdkCheck());

    // UI thread only
    private final ScreenFactsChangeGate gate =
            new ScreenFactsChangeGate(MIN_CHECK_INTERVAL_MS, SETTLE_DELAY_MS, HINGE_STEP_DEGREES);
    private int listenerCount;
    private boolean observing;
    private boolean hingeRegistered;
    private boolean invalidated;
    private long checkNanos;
    // the hinge angle, and the layout values of the look before
    private final ScreenFactsLookState lookState = new ScreenFactsLookState();
    // a signal that is more than a layout pass of the window came since the last look
    private boolean fullLookNeeded;
    private long skippedLooks;
    private WeakReference<View> observedDecor;

    private final ViewTreeObserver.OnGlobalLayoutListener layoutListener = this::layoutSignal;
    private final View.OnLayoutChangeListener layoutChangeListener =
            (view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> layoutSignal();
    private final AndroidWindowLayout.WindowStateListener windowStateListener = state -> postCheck();
    private final ComponentCallbacks componentCallbacks = new ComponentCallbacks() {
        @Override
        public void onConfigurationChanged(@NonNull Configuration configuration) {
            postCheck();
        }

        @Override
        public void onLowMemory() {
            // not a screen fact
        }
    };
    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayAdded(int displayId) {
            ScreenFactsSnapshot.forgetDisplays();
            postCheck();
        }

        @Override
        public void onDisplayRemoved(int displayId) {
            ScreenFactsSnapshot.forgetDisplays();
            postCheck();
        }

        @Override
        public void onDisplayChanged(int displayId) {
            ScreenFactsSnapshot.forgetDisplays();
            postCheck();
        }
    };
    private final SensorEventListener hingeListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            if (event != null && event.values != null && event.values.length > 0) {
                float angle = event.values[0];
                mainHandler.post(() -> {
                    lookState.sensorValue(angle);
                    scheduleCheck();
                });
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {
            // not used
        }
    };
    private final BroadcastReceiver powerReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            postCheck();
        }
    };
    private Object thermalListener;

    public ScreenFactsModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @Override
    public void invalidate() {
        UiThreadUtil.runOnUiThread(() -> {
            invalidated = true;
            listenerCount = 0;
            gate.setListening(false);
            detach();
        });
        super.invalidate();
    }

    // ---- observers ----

    private void postCheck() {
        mainHandler.post(this::scheduleCheck);
    }

    private void attach() {
        if (observing || invalidated) {
            return;
        }
        observing = true;
        ScreenFactsSnapshot.forgetDisplays();
        reactContext.addLifecycleEventListener(this);
        reactContext.registerComponentCallbacks(componentCallbacks);
        AndroidWindowLayout.addWindowStateListener(windowStateListener);
        DisplayManager displays = (DisplayManager) reactContext.getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) {
            displays.registerDisplayListener(displayListener, mainHandler);
        }
        if (reactContext.getLifecycleState() == LifecycleState.RESUMED) {
            listenToHinge(true);
        }
        try {
            ContextCompat.registerReceiver(reactContext, powerReceiver,
                    new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (RuntimeException ignored) {
            // the power save state is then only read with the other changes
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            PowerManager power = (PowerManager) reactContext.getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                PowerManager.OnThermalStatusChangedListener listener = status -> postCheck();
                thermalListener = listener;
                power.addThermalStatusListener(listener);
            }
        }
        observeDecor();
    }

    private void detach() {
        if (!observing) {
            return;
        }
        observing = false;
        reactContext.removeLifecycleEventListener(this);
        reactContext.unregisterComponentCallbacks(componentCallbacks);
        AndroidWindowLayout.removeWindowStateListener(windowStateListener);
        DisplayManager displays = (DisplayManager) reactContext.getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) {
            displays.unregisterDisplayListener(displayListener);
        }
        listenToHinge(false);
        ScreenFactsSnapshot.forgetDisplays();
        try {
            reactContext.unregisterReceiver(powerReceiver);
        } catch (RuntimeException ignored) {
            // it was not registered
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && thermalListener != null) {
            PowerManager power = (PowerManager) reactContext.getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                power.removeThermalStatusListener((PowerManager.OnThermalStatusChangedListener) thermalListener);
            }
            thermalListener = null;
        }
        unobserveDecor();
    }

    /**
     * The hinge sensor of a fold phone (API 30). The module listens to it only while JS listens and the app is in
     * front: a sensor that stays registered keeps the sensor hub of the phone at work.
     */
    private void listenToHinge(boolean listen) {
        if (listen == hingeRegistered) {
            return;
        }
        SensorManager sensors = (SensorManager) reactContext.getSystemService(Context.SENSOR_SERVICE);
        if (sensors == null) {
            return;
        }
        if (!listen) {
            hingeRegistered = false;
            sensors.unregisterListener(hingeListener);
            // the angle is a fact only while the sensor tells it: a snapshot after this has no angle
            lookState.setSensorOn(false);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Sensor hinge = sensors.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE);
            if (hinge != null) {
                hingeRegistered = sensors.registerListener(hingeListener, hinge, SensorManager.SENSOR_DELAY_NORMAL);
                lookState.setSensorOn(hingeRegistered);
            }
        }
    }

    /** Listens to the layout of the window of the current activity. Adds nothing to the window. */
    private void observeDecor() {
        Activity activity = getCurrentActivity();
        Window window = activity == null ? null : activity.getWindow();
        View decor = window == null ? null : window.peekDecorView();
        View observed = observedDecor == null ? null : observedDecor.get();
        if (decor == observed) {
            return;
        }
        unobserveDecor();
        if (decor == null) {
            return;
        }
        decor.getViewTreeObserver().addOnGlobalLayoutListener(layoutListener);
        decor.addOnLayoutChangeListener(layoutChangeListener);
        observedDecor = new WeakReference<>(decor);
    }

    private void unobserveDecor() {
        View observed = observedDecor == null ? null : observedDecor.get();
        observedDecor = null;
        lookState.forgetLayout();
        if (observed != null) {
            ViewTreeObserver observer = observed.getViewTreeObserver();
            if (observer.isAlive()) {
                observer.removeOnGlobalLayoutListener(layoutListener);
            }
            observed.removeOnLayoutChangeListener(layoutChangeListener);
        }
    }

    @Override
    public void onHostResume() {
        if (observing) {
            // the app can have another activity now
            observeDecor();
            listenToHinge(true);
            if (hingeRegistered) {
                // the angle was forgotten at the pause; the sensor tells it again a moment after it starts: look
                // after that, so that the look does not tell "no angle" first
                mainHandler.postDelayed(this::scheduleCheck, 300);
            } else {
                scheduleCheck();
            }
        }
    }

    @Override
    public void onHostPause() {
        // the app is not in front: no sensor work
        listenToHinge(false);
    }

    @Override
    public void onHostDestroy() {
        if (observing) {
            unobserveDecor();
        }
    }

    // ---- snapshot, change event ----

    private Map<String, Object> buildSnapshot() {
        Map<String, Object> snapshot = ScreenFactsSnapshot.build(reactContext, getCurrentActivity(), lookState.hingeAngle(), observing);
        synchronized (ScreenFactsModule.class) {
            if (lastBuilt == null
                    || !ScreenFactsChangeGate.changedGroups(lastBuilt, snapshot, HINGE_STEP_DEGREES).isEmpty()) {
                lastBuilt = new HashMap<>(snapshot);
                sequence += 1;
            }
            snapshot.put("seq", (double) sequence);
        }
        return snapshot;
    }

    /**
     * Many signals come for one change (a layout pass of the window comes at each frame of an animation, and at
     * each key the user types). They are taken together: one look, at least MIN_CHECK_INTERVAL_MS after the look
     * before it, and one more after the values have settled (ScreenFactsChangeGate). UI thread.
     *
     * A look builds the whole snapshot. A look that only layout passes asked for first compares what a layout pass
     * can change (the place and size of the window, its insets, the configuration) with the look before: when
     * these are the same, no snapshot is built.
     */
    private void scheduleCheck() {
        scheduleLook(true);
    }

    /** A layout pass of the window. */
    private void layoutSignal() {
        scheduleLook(false);
    }

    private void scheduleLook(boolean full) {
        if (invalidated) {
            return;
        }
        if (full) {
            fullLookNeeded = true;
        }
        long wait = gate.signalAt(SystemClock.uptimeMillis());
        if (wait < 0) {
            return;
        }
        mainHandler.postDelayed(() -> {
            long now = SystemClock.uptimeMillis();
            // always asked: it keeps the values of this look for the next one
            boolean layoutIsSame = layoutIsSame();
            if (!fullLookNeeded && layoutIsSame) {
                gate.skipCheckAt(now);
                skippedLooks += 1;
                return;
            }
            fullLookNeeded = false;
            if (gate.beginCheckAt(now)) {
                check();
                if (gate.planSettle()) {
                    mainHandler.postDelayed(() -> {
                        if (gate.beginSettleCheckAt(SystemClock.uptimeMillis())) {
                            layoutIsSame();
                            check();
                        }
                    }, gate.settleDelayMs());
                }
            }
        }, wait);
    }

    /** The cheap part of a look: are the place and size of the window, its insets and the configuration those of the look before? */
    private boolean layoutIsSame() {
        try {
            Activity activity = getCurrentActivity();
            Window window = activity == null ? null : activity.getWindow();
            View decor = window == null ? null : window.peekDecorView();
            if (decor == null) {
                lookState.forgetLayout();
                return false;
            }
            int[] location = new int[2];
            decor.getLocationOnScreen(location);
            // the configuration object of the resources is changed in place: compare with a copy
            Configuration configuration = new Configuration(activity.getResources().getConfiguration());
            return lookState.layoutIsSame(decor, location[0], location[1], decor.getWidth(), decor.getHeight(),
                    decor.getRootWindowInsets(), configuration);
        } catch (RuntimeException error) {
            lookState.forgetLayout();
            return false;
        }
    }

    /** One look. An error here gives no event; it never reaches the app. */
    private void check() {
        if (invalidated || !reactContext.hasActiveReactInstance()) {
            return;
        }
        long started = System.nanoTime();
        try {
            if (observing) {
                observeDecor();
            }
            Map<String, Object> event = gate.eventFor(buildSnapshot());
            if (event != null) {
                reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                        .emit(EVENT, Arguments.makeNativeMap(event));
            }
        } catch (RuntimeException error) {
            // no event for this look
        }
        checkNanos += System.nanoTime() - started;
    }

    // ---- JS API ----

    @ReactMethod
    public void addListener(String eventName) {
        UiThreadUtil.runOnUiThread(() -> {
            if (invalidated) {
                return;
            }
            listenerCount += 1;
            gate.setListening(true);
            attach();
            // the first listener gets the snapshot of now (also after a reload of the JS side, and when a
            // listener comes again after the last one went)
            scheduleCheck();
        });
    }

    @ReactMethod
    public void removeListeners(double count) {
        UiThreadUtil.runOnUiThread(() -> {
            listenerCount = Math.max(0, listenerCount - (int) count);
            if (listenerCount == 0) {
                gate.setListening(false);
                detach();
            }
        });
    }

    @ReactMethod
    public void getSnapshot(Promise promise) {
        UiThreadUtil.runOnUiThread(() -> {
            try {
                promise.resolve(Arguments.makeNativeMap(buildSnapshot()));
            } catch (RuntimeException error) {
                promise.reject("SNAPSHOT_FAILED", error.getClass().getSimpleName());
            }
        });
    }

    /**
     * The snapshot as the answer of the call itself: for code that runs while the JS bundle loads. The JS
     * thread waits for the UI thread here, one second at most; null when there is no answer in that time.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap getSnapshotSync() {
        try {
            if (UiThreadUtil.isOnUiThread()) {
                return Arguments.makeNativeMap(buildSnapshot());
            }
            FutureTask<Map<String, Object>> task = new FutureTask<>(this::buildSnapshot);
            mainHandler.post(task);
            return Arguments.makeNativeMap(task.get(SYNC_WAIT_MS, TimeUnit.MILLISECONDS));
        } catch (Exception error) {
            return null;
        }
    }

    @ReactMethod
    public void getRoots(Promise promise) {
        WritableArray roots = Arguments.createArray();
        for (String root : ROOTS.keySet()) {
            roots.pushString(root);
        }
        promise.resolve(roots);
    }

    /** The object of a root now; null when the root has no object now. UI thread. */
    private Object objectForRoot(String root) {
        Activity activity = getCurrentActivity();
        Window window = activity == null ? null : activity.getWindow();
        View decor = window == null ? null : window.peekDecorView();
        Context themed = activity != null ? activity : reactContext;
        Display display = null;
        if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                display = activity.getDisplay();
            } catch (RuntimeException ignored) {
                display = null;
            }
        }
        if (display == null) {
            DisplayManager displays = (DisplayManager) reactContext.getSystemService(Context.DISPLAY_SERVICE);
            display = displays == null ? null : displays.getDisplay(Display.DEFAULT_DISPLAY);
        }
        switch (root) {
            case "display":
                return display;
            case "displayMode":
                return display == null ? null : display.getMode();
            case "windowMetrics":
                return activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        ? activity.getWindowManager().getCurrentWindowMetrics() : null;
            case "maximumWindowMetrics":
                return activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        ? activity.getWindowManager().getMaximumWindowMetrics() : null;
            case "configuration":
                return themed.getResources().getConfiguration();
            case "insets":
                return decor == null ? null : decor.getRootWindowInsets();
            case "displayCutout":
                return decor == null || decor.getRootWindowInsets() == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P
                        ? null : decor.getRootWindowInsets().getDisplayCutout();
            case "displayMetrics":
                return themed.getResources().getDisplayMetrics();
            case "window":
                return window;
            case "decorView":
                return decor;
            default:
                return null;
        }
    }

    /**
     * One public property of one of the roots, by its name. Always resolves: {available, value, type} or
     * {available: false, reason}.
     */
    @ReactMethod
    public void read(Dynamic root, Dynamic name, Promise promise) {
        Object rootValue = root != null && root.getType() == ReadableType.String ? root.asString() : null;
        Object nameValue = name != null && name.getType() == ReadableType.String ? name.asString() : null;
        if (root != null) {
            root.recycle();
        }
        if (name != null) {
            name.recycle();
        }
        final Object propertyName = nameValue;
        if (!(rootValue instanceof String) || !ROOTS.containsKey(rootValue)) {
            Map<String, Object> refused = new HashMap<>();
            refused.put("available", false);
            refused.put("reason", ScreenFactsReader.REASON_UNKNOWN_ROOT);
            promise.resolve(Arguments.makeNativeMap(refused));
            return;
        }
        final String rootName = (String) rootValue;
        if (ScreenFactsReader.isDenied(rootName, propertyName)) {
            Map<String, Object> refused = new HashMap<>();
            refused.put("available", false);
            refused.put("reason", ScreenFactsReader.REASON_NOT_ALLOWED);
            promise.resolve(Arguments.makeNativeMap(refused));
            return;
        }
        UiThreadUtil.runOnUiThread(() -> {
            Map<String, Object> result;
            try {
                // The name is checked first: a name that is not valid is refused as such, with or without an
                // object. The member is looked up on the public class of the root, not on the class of the object.
                result = reader.read(objectForRoot(rootName), ROOTS.get(rootName), propertyName);
            } catch (RuntimeException error) {
                result = new HashMap<>();
                result.put("available", false);
                result.put("reason", ScreenFactsReader.REASON_EXCEPTION);
            }
            promise.resolve(Arguments.makeNativeMap(result));
        });
    }

    /** iOS has rules that JS can give values for. Android has none of them: nothing is stored. */
    @ReactMethod
    public void getLayoutRules(Promise promise) {
        WritableMap result = Arguments.createMap();
        result.putBoolean("supported", false);
        result.putMap("stored", Arguments.createMap());
        promise.resolve(result);
    }

    @ReactMethod
    public void setLayoutRules(Dynamic rules, Promise promise) {
        if (rules != null) {
            rules.recycle();
        }
        getLayoutRules(promise);
    }

    /**
     * One view of the app, by its React tag: its rectangle in the window and on the screen, and the part of
     * each side that the safe area covers. {found: false} when there is no such view.
     */
    @ReactMethod
    public void measureView(Dynamic reactTag, Promise promise) {
        Double tag = reactTag != null && reactTag.getType() == ReadableType.Number ? reactTag.asDouble() : null;
        if (reactTag != null) {
            reactTag.recycle();
        }
        UiThreadUtil.runOnUiThread(() -> {
            View view = null;
            try {
                if (tag != null && tag > 0 && tag == Math.floor(tag) && tag <= Integer.MAX_VALUE) {
                    UIManager manager = UIManagerHelper.getUIManagerForReactTag(reactContext, tag.intValue());
                    view = manager == null ? null : manager.resolveView(tag.intValue());
                }
            } catch (RuntimeException error) {
                view = null;
            }
            try {
                promise.resolve(Arguments.makeNativeMap(ScreenFactsSnapshot.measure(view)));
            } catch (RuntimeException error) {
                Map<String, Object> none = new HashMap<>();
                none.put("found", false);
                promise.resolve(Arguments.makeNativeMap(none));
            }
        });
    }

    /** How much work the change event was: the signals of the system, the looks, the events, the time of the looks. */
    @ReactMethod
    public void getStats(Promise promise) {
        UiThreadUtil.runOnUiThread(() -> {
            WritableMap stats = Arguments.createMap();
            stats.putDouble("signals", gate.signals());
            stats.putDouble("checks", gate.checks());
            // looks that needed no snapshot: only layout passes asked, and the window was the same
            stats.putDouble("skippedLooks", skippedLooks);
            stats.putDouble("events", gate.events());
            stats.putDouble("checkMilliseconds", Math.round(checkNanos / 1e6));
            stats.putBoolean("listening", gate.isListening());
            stats.putBoolean("observing", observing);
            stats.putBoolean("hingeSensorRegistered", hingeRegistered);
            promise.resolve(stats);
        });
    }
}
