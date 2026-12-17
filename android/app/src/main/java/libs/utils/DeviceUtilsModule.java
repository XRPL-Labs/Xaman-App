package libs.utils;

import android.os.Build;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.module.annotations.ReactModule;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.facebook.react.uimanager.PixelUtil;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.text.DecimalFormatSymbols;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

import com.xrpllabs.xumm.LaunchActivity;
import com.xrpllabs.xumm.SafeAreaInsets;
import com.xrpllabs.xumm.AndroidWindowLayout;
import com.xrpllabs.xumm.AndroidWindowLayoutMath;

@ReactModule(name = DeviceUtilsModule.NAME)
public class DeviceUtilsModule extends ReactContextBaseJavaModule {

    protected final ReactApplicationContext reactContext;
    private volatile boolean windowStateInvalidated;
    private final AndroidWindowLayout.WindowStateListener windowStateListener = this::emitAndroidWindowState;

    public DeviceUtilsModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
        // the native record of the leaves of the front (getFrontRecord)
        FrontWatch.start(reactContext);
    }

    static final String NAME = "DeviceUtilsModule";

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @Override
    public void initialize() {
        super.initialize();
        UiThreadUtil.runOnUiThread(() -> {
            if (!windowStateInvalidated) {
                AndroidWindowLayout.addWindowStateListener(windowStateListener);
            }
        });
    }

    @Override
    public void invalidate() {
        windowStateInvalidated = true;
        UiThreadUtil.runOnUiThread(() -> AndroidWindowLayout.removeWindowStateListener(windowStateListener));
        super.invalidate();
    }

    @ReactMethod
    public void addListener(String eventName) {
        // NativeEventEmitter subscription bookkeeping is owned by JS.
    }

    @ReactMethod
    public void removeListeners(double count) {
        // NativeEventEmitter subscription bookkeeping is owned by JS.
    }

    @ReactMethod
    public void getAndroidWindowState(Promise promise) {
        UiThreadUtil.runOnUiThread(() -> {
            AndroidWindowLayout.WindowState state = windowStateInvalidated
                    ? null : AndroidWindowLayout.refreshWindowState(getCurrentActivity());
            promise.resolve(state == null ? null : Arguments.makeNativeMap(state.toMap()));
        });
    }

    private void emitAndroidWindowState(AndroidWindowLayout.WindowState state) {
        if (!windowStateInvalidated && reactContext.hasActiveReactInstance()
                && AndroidWindowLayout.currentWindowState() == state) {
            reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit("androidWindowStateChanged", Arguments.makeNativeMap(state.toMap()));
        }
    }

    /**
     * @author Kevin Kowalewski
     */
    @ReactMethod
    public void isRooted(Promise promise) {
        try {
            // The result only drives a warning (src/app.tsx). Emulator images ship with su and
            // test-keys, so emulators (development, CI, e2e) never count as rooted.
            if (isEmulator()) {
                promise.resolve(false);
                return;
            }
            // A su binary is the signal. test-keys alone is also found on unrooted vendor and
            // custom ROMs, where a warning at every start would be wrong.
            boolean isRooted = checkRootMethod2() || checkRootMethod3();
            promise.resolve(isRooted);
        } catch (Exception e) {
            promise.reject(e);
        }
    }

    @ReactMethod
    public void hideLaunchSplash() {
        LaunchActivity.hideLaunchSplashIfPresent();
    }

    @ReactMethod
    public void refreshNavigationBarBackground() {
        UiThreadUtil.runOnUiThread(LaunchActivity::refreshNavigationBarBackground);
    }

    @ReactMethod
    public void setAndroidWindowColumnWidth(double widthDp) {
        if (!AndroidWindowLayoutMath.validColumnWidth(widthDp)) {
            return;
        }
        UiThreadUtil.runOnUiThread(() -> LaunchActivity.setAndroidWindowColumnWidth(widthDp));
    }

    @ReactMethod
    public void getElapsedRealtime(Promise promise) {
        // System time in milliseconds
        long time = android.os.SystemClock.elapsedRealtime();

        // React Native bridge complains if we try to pass back a long directly
        promise.resolve(Long.toString(time / 1000));
    }

    /**
     * The identity of this run of the phone (see BootIdentity): the elapsed real time of two runs
     * can not be compared. Resolves null when the system gives none.
     */
    @ReactMethod
    public void getBootId(Promise promise) {
        promise.resolve(BootIdentity.read(getReactApplicationContext()));
    }

    /**
     * The leaves of the front that the native side saw (see FrontRecord), the elapsed real time now
     * (whole seconds) and the time the device was asleep so far (ms; also the value at the last leave).
     */
    @ReactMethod
    public void getFrontRecord(Promise promise) {
        long[] record = FrontRecord.read();
        WritableMap map = Arguments.createMap();
        long elapsed = android.os.SystemClock.elapsedRealtime();
        map.putDouble("leaves", record[0]);
        map.putDouble("lastLeaveAt", record[1]);
        map.putDouble("lastLeaveAsleep", record[2]);
        map.putDouble("now", elapsed / 1000);
        map.putDouble("asleep", FrontRecord.asleep(elapsed, android.os.SystemClock.uptimeMillis()));
        promise.resolve(map);
    }


    @ReactMethod
    public void getTimeZone(Promise promise) {
        try {
            Calendar calendar = Calendar.getInstance(TimeZone.getDefault());
            TimeZone zone = calendar.getTimeZone();
            promise.resolve(zone.getID());
        } catch (Exception e) {
            promise.reject(e);
        }
    }

    @ReactMethod
    public void getLocalSetting(Promise promise) {
        try {

            WritableMap settings = Arguments.createMap();

            Locale locale = getReactApplicationContext().getResources().getConfiguration().getLocales().get(0);

            DecimalFormatSymbols symbols = new DecimalFormatSymbols(locale);

            String languageCode = Locale.getDefault().getLanguage();

            settings.putString("locale", String.valueOf(locale));
            settings.putString("languageCode", languageCode);
            settings.putString("separator", String.valueOf(symbols.getDecimalSeparator()));
            settings.putString("delimiter", String.valueOf(symbols.getGroupingSeparator()));

            promise.resolve(settings);

        } catch (Exception e) {
            promise.reject(e);
        }
    }

    @Override
    public Map<String, Object> getConstants() {
        final Map<String, Object> constants = new HashMap<>();
        final Map<String, Object> layoutInsets = new HashMap<>();

        layoutInsets.put("top", statusBarTopDp());
        layoutInsets.put("bottom", Math.round(PixelUtil.toDIPFromPixel(SafeAreaInsets.getSafeAreaBottom())));

        final Map<String, Object> tabBarMetrics = new HashMap<>();
        // AHBottomNavigation default bar is 56dp; home-control inset is separate.
        tabBarMetrics.put("itemHeight", 56);
        tabBarMetrics.put("height", 56 + Math.round(PixelUtil.toDIPFromPixel(SafeAreaInsets.getSafeAreaBottom())));

        constants.put("osVersion", Build.VERSION.RELEASE);
        constants.put("brand", Build.BRAND);
        constants.put("model", Build.MODEL);
        constants.put("layoutInsets", layoutInsets);
        constants.put("tabBarMetrics", tabBarMetrics);
        constants.put("supportsAndroidWindowLayout", true);
        constants.put("supportsAndroidMultiWindowLayout", true);
        AndroidWindowLayout.WindowState windowState = AndroidWindowLayout.currentWindowState();
        if (windowState != null) {
            constants.put("androidWindowState", windowState.toMap());
        }

        AndroidWindowLayoutMath.PhoneBox phoneBox = AndroidWindowLayout.phoneBox(reactContext);
        if (phoneBox != null) {
            final Map<String, Object> foldLayout = new HashMap<>();
            foldLayout.put("width", phoneBox.widthDp);
            foldLayout.put("height", phoneBox.heightDp);
            constants.put("androidFoldLayout", foldLayout);
        }
        AndroidWindowLayoutMath.PhoneBox windowBox = AndroidWindowLayout.windowBox(reactContext);
        if (windowBox != null) {
            Map<String, Object> windowLayout = new HashMap<>();
            windowLayout.put("width", windowBox.widthDp);
            windowLayout.put("height", windowBox.heightDp);
            constants.put("androidWindowLayout", windowLayout);
        }

        return constants;
    }

    /**
     * Prefer the inset seeded by LaunchActivity. If React Native asked for
     * constants first, fall back to the system status bar height.
     */
    private int statusBarTopDp() {
        int px = SafeAreaInsets.getSafeAreaTop();
        if (px <= 0) {
            int id = getReactApplicationContext().getResources().getIdentifier(
                    "status_bar_height", "dimen", "android");
            if (id > 0) {
                px = getReactApplicationContext().getResources().getDimensionPixelSize(id);
            }
        }
        return Math.round(PixelUtil.toDIPFromPixel(px));
    }

    // private methods
    private static boolean isEmulator() {
        String fingerprint = String.valueOf(Build.FINGERPRINT);
        String hardware = String.valueOf(Build.HARDWARE);
        String model = String.valueOf(Build.MODEL);
        String product = String.valueOf(Build.PRODUCT);
        return fingerprint.startsWith("generic")
                || fingerprint.contains("/sdk_gphone")
                || fingerprint.contains("emulator")
                || hardware.equals("goldfish")
                || hardware.equals("ranchu")
                || model.contains("Emulator")
                || model.contains("Android SDK built for")
                || model.startsWith("sdk_gphone")
                || product.startsWith("sdk")
                || product.contains("emulator")
                || product.contains("simulator");
    }

    private static boolean checkRootMethod2() {
        String[] paths = {"/system/app/Superuser.apk", "/sbin/su", "/system/bin/su", "/system/xbin/su", "/data/local/xbin/su", "/data/local/bin/su", "/system/sd/xbin/su",
                "/system/bin/failsafe/su", "/data/local/su"};
        for (String path : paths) {
            if (new File(path).exists()) return true;
        }
        return false;
    }

    private static boolean checkRootMethod3() {
        Process process = null;
        try {
            process = Runtime.getRuntime().exec(new String[]{"/system/xbin/which", "su"});
            BufferedReader in = new BufferedReader(new InputStreamReader(process.getInputStream()));
            return in.readLine() != null;
        } catch (Throwable t) {
            return false;
        } finally {
            if (process != null) process.destroy();
        }
    }
}
