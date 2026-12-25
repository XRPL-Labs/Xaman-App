package libs.bluetoothle;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Application;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.SparseArray;
import android.view.ViewTreeObserver;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.common.LifecycleState;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Bluetooth LE for JS: state, permission, the central role and the peripheral role.
 * See docs/bluetooth-le.md.
 *
 * This class is the Android side only: it turns the calls of JS into calls of {@link BluetoothLeCore},
 * which has the state and every rule, it gives the core the Android parts ({@link BluetoothLeCore.Host}),
 * and it brings the callbacks of the Bluetooth stack to the core.
 *
 * React Native makes this object when JS first asks for the module (BluetoothLePackage). It has no
 * constants and no initialize(): nothing runs before the first JS call. The thread of the module is made
 * at the first call. The listeners (activity, Bluetooth switch) exist only while the module has something
 * going. The permission question comes from requestPermission() only.
 *
 * Android 11 and lower: not supported. A scan gives no result there without a location permission, and
 * the app does not ask for one.
 */
@SuppressLint("MissingPermission") // the core asks Host.permission() before every call that needs one
public class BluetoothLeModule extends ReactContextBaseJavaModule implements BluetoothLeCore.Host {
    static final String NAME = "BluetoothLeModule";

    private static final String EVENT = "BluetoothLeEvent";
    // the "client characteristic configuration" descriptor: a central writes it to get notifications
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final String[] PERMISSIONS = {
            "android.permission.BLUETOOTH_SCAN",
            "android.permission.BLUETOOTH_CONNECT",
            "android.permission.BLUETOOTH_ADVERTISE",
    };

    private final BluetoothLeCore core = new BluetoothLeCore(this);

    // the thread of the core, made at the first call
    private final Object threadLock = new Object();
    @Nullable
    private HandlerThread thread;
    @Nullable
    private Handler handler;
    private boolean invalidated;

    // watch (changed on the UI thread and on the thread of the core)
    private final Object watchLock = new Object();
    private int watchGeneration;
    @Nullable
    private Application.ActivityLifecycleCallbacks activityCallbacks;
    @Nullable
    private BroadcastReceiver adapterReceiver;

    // the wait for the focus to come back after a question that Android answered with no screen
    private static final int FOCUS_BACK_MS = 250;
    // permission questions of this object (UI thread): each one has its own key in the result registry
    private int questionCounter;
    // the question that is open (UI thread)
    @Nullable
    private PermissionQuestion question;

    // central role. The devices of the scan and of the connections, with a limit (see BluetoothLeDeviceList).
    private final BluetoothLeDeviceList<BluetoothDevice> scanned =
            new BluetoothLeDeviceList<>(BluetoothLeCore.MAX_SCAN_DEVICES + BluetoothLeCore.MAX_CONNECTIONS);
    private final Map<String, BluetoothGatt> gatts = new ConcurrentHashMap<>();
    // the end of each of these client objects (see BluetoothLeHold: not before the stack knows the client)
    private final Map<String, BluetoothLeHold> gattEnds = new ConcurrentHashMap<>();
    @Nullable
    private volatile ScanCallback scanCallback;

    // peripheral role
    @Nullable
    private volatile BluetoothGattServer server;
    // the callback object of the server that is open: a callback of a server before it is not used
    @Nullable
    private volatile ServerCallback serverCallback;
    private final Map<String, BluetoothDevice> centrals = new ConcurrentHashMap<>();
    // the hold of this app on the link of each central (see holdCentral)
    private final Map<String, Hold> holds = new ConcurrentHashMap<>();
    // Only while an advertisement with holdNewConnectionsMs is on: the server callback tells each new link to
    // the core (with its device object; nothing of a new link is kept here).
    private volatile boolean watchNewLinks;
    @Nullable
    private volatile AdvertiseCallback advertiseCallback;

    BluetoothLeModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @Override
    public void invalidate() {
        try {
            // a reload: everything this module object started ends, on the thread of the core
            core.invalidate();
            // and a permission question that is open lets go of the activity (its answer has nobody to go to)
            UiThreadUtil.runOnUiThread(() -> {
                if (question != null) {
                    question.finish(false);
                }
            });
        } catch (Throwable e) {
            // nothing may leave invalidate()
        }
        synchronized (threadLock) {
            invalidated = true;
            if (handler != null && thread != null) {
                final HandlerThread ending = thread;
                handler.post(ending::quitSafely);
            }
        }
        super.invalidate();
    }

    // NativeEventEmitter asks for these two
    @ReactMethod
    public void addListener(String eventName) {
    }

    @ReactMethod
    public void removeListeners(double count) {
    }

    /* BluetoothLeCore.Host: thread ==================================================================== */

    @Override
    public boolean onThread() {
        synchronized (threadLock) {
            return thread != null && Thread.currentThread() == thread;
        }
    }

    @Override
    public void post(Runnable work) {
        synchronized (threadLock) {
            if (handler != null && handler.post(work)) {
                return;
            }
            if (!invalidated) {
                thread = new HandlerThread("XamanBluetoothLe");
                thread.start();
                handler = new Handler(thread.getLooper());
                handler.post(work);
                return;
            }
        }
        // The module is ended and its thread is gone (or never was): the core answers the call with STOPPED
        // and starts nothing.
        work.run();
    }

    @Override
    public BluetoothLeCore.Cancel postDelayed(final Runnable work, long delayMs) {
        final Handler target;
        synchronized (threadLock) {
            target = handler;
        }
        if (target == null) {
            return () -> {
            };
        }
        target.postDelayed(work, delayMs);
        return () -> target.removeCallbacks(work);
    }

    @Override
    public long now() {
        return SystemClock.elapsedRealtime();
    }

    /* BluetoothLeCore.Host: the phone ==================================================================== */

    @Nullable
    private BluetoothManager manager() {
        return (BluetoothManager) getReactApplicationContext().getSystemService(Context.BLUETOOTH_SERVICE);
    }

    @Nullable
    private BluetoothAdapter adapter() {
        BluetoothManager manager = manager();
        return manager != null ? manager.getAdapter() : null;
    }

    @Nullable
    @Override
    public String unsupportedReason() {
        // Android 11 and lower: a scan needs a location permission there, which the app does not have. Nothing
        // of Bluetooth is touched there.
        if (Build.VERSION.SDK_INT < BluetoothLeCodec.MIN_SDK) {
            return BluetoothLeCodec.unsupportedReason(Build.VERSION.SDK_INT, false, false);
        }
        return BluetoothLeCodec.unsupportedReason(
                Build.VERSION.SDK_INT,
                getReactApplicationContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE),
                adapter() != null);
    }

    private boolean granted() {
        for (String permission : PERMISSIONS) {
            if (ContextCompat.checkSelfPermission(getReactApplicationContext(), permission) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return true;
    }

    private static boolean rationale(@Nullable Activity activity) {
        if (activity == null) {
            return false;
        }
        for (String permission : PERMISSIONS) {
            if (ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Android does not tell "never asked" from "refused for good". `denied`: the user said no one time (the
     * OS asks again). `notDetermined`: not granted, and requestPermission() tells the rest.
     */
    @Override
    public String permission() {
        if (granted()) {
            return "granted";
        }
        return rationale(getCurrentActivity()) ? "denied" : "notDetermined";
    }

    @Override
    public String adapterState() {
        BluetoothAdapter adapter = adapter();
        if (adapter == null) {
            return "unknown";
        }
        return adapter.isEnabled() ? "poweredOn" : "poweredOff";
    }

    @Nullable
    @Override
    public Boolean canAdvertise() {
        BluetoothAdapter adapter = adapter();
        if (adapter == null || !adapter.isEnabled()) {
            return null;
        }
        return adapter.getBluetoothLeAdvertiser() != null;
    }

    @Override
    public void requestPermission(final BluetoothLeCore.PermissionAnswer answer) {
        final Activity activity = getCurrentActivity();
        if (!(activity instanceof ComponentActivity)) {
            throw new IllegalStateException("no activity");
        }
        UiThreadUtil.runOnUiThread(() -> new PermissionQuestion((ComponentActivity) activity, answer).ask());
    }

    /**
     * One permission question, with an answer for the core in every case. All of it on the UI thread.
     *
     * The question goes through the result registry of the activity (androidx.activity), NOT through
     * PermissionAwareActivity: the activity of react-native-navigation keeps ONE permission listener for the
     * whole app. Two requests at the same time then take each other's listener: seen on a Pixel 5, a camera
     * question of React Native that was open with the Bluetooth question never got its answer. The registry
     * gives each request its own answer: this question cannot take the answer of another module, and another
     * module cannot take the answer of this one. Android answers every request, also one that it cancelled
     * (an empty answer: another question was open, the user did not see this one).
     */
    private final class PermissionQuestion implements Application.ActivityLifecycleCallbacks, ViewTreeObserver.OnWindowFocusChangeListener {
        private final ComponentActivity activity;
        private final BluetoothLeCore.PermissionAnswer answer;
        private final Handler ui = new Handler(Looper.getMainLooper());
        @Nullable
        private ActivityResultLauncher<String[]> launcher;
        private boolean before;
        // For how long another window had the focus between the request and its answer. Android starts its
        // permission screen for EVERY request (the activity is paused each time), so "paused" does not tell if
        // the user saw a question; the time without the focus does (see BluetoothLeCodec.questionWasShown).
        private long focusLostAt;
        private long focusLostMs;
        private boolean done;

        PermissionQuestion(ComponentActivity activity, BluetoothLeCore.PermissionAnswer answer) {
            this.activity = activity;
            this.answer = answer;
        }

        private boolean inFrontWithTheFocus() {
            return activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED) && activity.hasWindowFocus();
        }

        void ask() {
            // Only with the app in front and nothing of the OS over it. Another permission question that is
            // open belongs to another part of the app (an xApp page that asks for the camera, for example):
            // Android would cancel this request, and the cancelled answer would go through the one permission
            // listener of the activity, which that other part needs for the answer of the user.
            if (inFrontWithTheFocus()) {
                askNow();
                return;
            }
            // One short wait: the screen of a question that Android answered a moment ago is still closing
            // (measured: the focus is back in 0 to 24 ms). A real question of another part of the app stays.
            ui.postDelayed(() -> {
                if (inFrontWithTheFocus()) {
                    askNow();
                } else {
                    answer.notInFront();
                }
            }, FOCUS_BACK_MS);
        }

        private void askNow() {
            question = this;
            try {
                before = rationale(activity);
                activity.getApplication().registerActivityLifecycleCallbacks(this);
                activity.getWindow().getDecorView().getViewTreeObserver().addOnWindowFocusChangeListener(this);
                questionCounter += 1;
                launcher = activity.getActivityResultRegistry().register(
                        "xaman-bluetooth-le-" + System.identityHashCode(BluetoothLeModule.this) + "-" + questionCounter,
                        new ActivityResultContracts.RequestMultiplePermissions(),
                        result -> finish(result != null && !result.isEmpty()));
                launcher.launch(PERMISSIONS);
            } catch (Throwable e) {
                finish(false);
            }
        }

        /** answered: Android gave an answer for the permissions (not: it cancelled the request). */
        void finish(boolean answered) {
            if (done) {
                return;
            }
            done = true;
            if (question == this) {
                question = null;
            }
            if (focusLostAt != 0) {
                focusLostMs += SystemClock.elapsedRealtime() - focusLostAt;
                focusLostAt = 0;
            }
            try {
                activity.getApplication().unregisterActivityLifecycleCallbacks(this);
                activity.getWindow().getDecorView().getViewTreeObserver().removeOnWindowFocusChangeListener(this);
            } catch (Throwable e) {
                // the activity is going away
            }
            // After the callback of the registry is over: inside it the registry still holds the key as "launched"
            // and does not let go of its request code.
            final ActivityResultLauncher<String[]> used = launcher;
            if (used != null) {
                ui.post(() -> {
                    try {
                        used.unregister();
                    } catch (Throwable e) {
                        // the activity is going away
                    }
                });
            }
            boolean granted = granted();
            boolean after = rationale(activity);
            boolean shown = BluetoothLeCodec.questionWasShown(focusLostMs);
            answer.answer(granted, BluetoothLeCodec.permissionBlocked(granted, answered, before, after, shown), answered);
        }

        @Override
        public void onWindowFocusChanged(boolean hasFocus) {
            long now = SystemClock.elapsedRealtime();
            if (!hasFocus && focusLostAt == 0) {
                focusLostAt = now;
            } else if (hasFocus && focusLostAt != 0) {
                focusLostMs += now - focusLostAt;
                focusLostAt = 0;
            }
        }

        @Override
        public void onActivityPaused(@NonNull Activity paused) {
        }

        @Override
        public void onActivityDestroyed(@NonNull Activity destroyed) {
            // the answer of Android would go to the new activity object: the permission of now is the answer
            if (destroyed == activity) {
                finish(false);
            }
        }

        @Override
        public void onActivityResumed(@NonNull Activity a) {
        }

        @Override
        public void onActivityCreated(@NonNull Activity a, @Nullable Bundle state) {
        }

        @Override
        public void onActivityStarted(@NonNull Activity a) {
        }

        @Override
        public void onActivityStopped(@NonNull Activity a) {
        }

        @Override
        public void onActivitySaveInstanceState(@NonNull Activity a, @NonNull Bundle state) {
        }
    }

    private boolean inFront(@Nullable Activity activity) {
        if (activity instanceof LifecycleOwner) {
            // started = on the screen (a dialog of the OS over the app, as the permission question, is still "started")
            return ((LifecycleOwner) activity).getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
        }
        return activity != null && getReactApplicationContext().getLifecycleState() == LifecycleState.RESUMED;
    }

    @Override
    public void watch(final BluetoothLeCore.LifecycleAnswer answer) {
        final int mine;
        synchronized (watchLock) {
            watchGeneration += 1;
            mine = watchGeneration;
        }
        // the state of an activity is a value of the UI thread
        UiThreadUtil.runOnUiThread(() -> {
            boolean front = false;
            try {
                synchronized (watchLock) {
                    if (mine != watchGeneration) {
                        // unwatch() came first
                        answer.inFront(false);
                        return;
                    }
                    final Activity activity = getCurrentActivity();
                    front = inFront(activity);
                    Context context = getReactApplicationContext().getApplicationContext();

                    activityCallbacks = new StoppedCallbacks();
                    ((Application) context).registerActivityLifecycleCallbacks(activityCallbacks);

                    adapterReceiver = new BroadcastReceiver() {
                        @Override
                        public void onReceive(Context c, Intent intent) {
                            int state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR);
                            if (state == BluetoothAdapter.STATE_ON) {
                                core.onAdapterState("poweredOn");
                            } else if (state == BluetoothAdapter.STATE_OFF || state == BluetoothAdapter.STATE_TURNING_OFF) {
                                core.onAdapterState("poweredOff");
                            }
                        }
                    };
                    // a broadcast of the OS: no other app can send it
                    ContextCompat.registerReceiver(
                            context, adapterReceiver, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
                            ContextCompat.RECEIVER_NOT_EXPORTED);
                }
            } catch (Throwable e) {
                front = false;
            }
            answer.inFront(front);
        });
    }

    @Override
    public void unwatch() {
        synchronized (watchLock) {
            watchGeneration += 1;
            Context context = getReactApplicationContext().getApplicationContext();
            if (activityCallbacks != null) {
                ((Application) context).unregisterActivityLifecycleCallbacks(activityCallbacks);
                activityCallbacks = null;
            }
            if (adapterReceiver != null) {
                try {
                    context.unregisterReceiver(adapterReceiver);
                } catch (Throwable e) {
                    // not registered any more
                }
                adapterReceiver = null;
            }
        }
    }

    /** The activity of the app went out of sight: the module is for the foreground only. */
    private final class StoppedCallbacks implements Application.ActivityLifecycleCallbacks {
        @Override
        public void onActivityStopped(@NonNull Activity activity) {
            // a turn of the screen makes the activity again: not "to the background"
            if (!activity.isChangingConfigurations() && (getCurrentActivity() == null || activity == getCurrentActivity())) {
                core.onBackground();
            }
        }

        @Override
        public void onActivityCreated(@NonNull Activity activity, @Nullable Bundle state) {
        }

        @Override
        public void onActivityStarted(@NonNull Activity activity) {
        }

        @Override
        public void onActivityResumed(@NonNull Activity activity) {
        }

        @Override
        public void onActivityPaused(@NonNull Activity activity) {
        }

        @Override
        public void onActivitySaveInstanceState(@NonNull Activity activity, @NonNull Bundle state) {
        }

        @Override
        public void onActivityDestroyed(@NonNull Activity activity) {
        }
    }

    @Override
    public void emit(String type, Map<String, Object> event) {
        try {
            ReactApplicationContext context = getReactApplicationContext();
            if (!context.hasActiveReactInstance()) {
                return;
            }
            WritableMap body = toWritable(event);
            body.putString("type", type);
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(EVENT, body);
        } catch (Throwable e) {
            // the React instance went away between the check and the call
        }
    }

    /* Names ==================================================================== */

    private static String name(UUID uuid) {
        return uuid.toString().toUpperCase(Locale.ROOT);
    }

    private static List<String> properties(int bits) {
        List<String> out = new ArrayList<>();
        if ((bits & BluetoothGattCharacteristic.PROPERTY_READ) != 0) {
            out.add("read");
        }
        if ((bits & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0) {
            out.add("write");
        }
        if ((bits & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) {
            out.add("writeWithoutResponse");
        }
        if ((bits & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) {
            out.add("notify");
        }
        if ((bits & BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0) {
            out.add("indicate");
        }
        return out;
    }

    /* BluetoothLeCore.Host: central role ==================================================================== */

    @Override
    public void startScan(List<String> serviceUuids, final int scanId) {
        BluetoothAdapter adapter = adapter();
        BluetoothLeScanner scanner = adapter != null ? adapter.getBluetoothLeScanner() : null;
        if (scanner == null) {
            throw new IllegalStateException("no scanner");
        }
        List<ScanFilter> filters = new ArrayList<>();
        for (String uuid : serviceUuids) {
            filters.add(new ScanFilter.Builder().setServiceUuid(ParcelUuid.fromString(uuid)).build());
        }
        // the app is in front and the user waits: the fast mode
        ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();

        // Devices of a scan before this one are of no use: the address of a phone changes. And a scan with very
        // many addresses must not leave the list full for this one.
        scanned.keepOnly(gatts.keySet());
        ScanCallback callback = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                if (scanCallback != this) {
                    return;
                }
                try {
                    report(result, scanId);
                } catch (Throwable e) {
                    // nothing of an advertisement may stop the callback thread
                }
            }

            @Override
            public void onScanFailed(int errorCode) {
                if (scanCallback == this) {
                    scanCallback = null;
                    core.onScanFailed(errorCode);
                }
            }
        };
        scanCallback = callback;
        scanner.startScan(filters, settings, callback);
    }

    private void report(ScanResult result, int scanId) {
        BluetoothDevice device = result.getDevice();
        String address = device.getAddress();
        // a sender can use a new address for each packet: the list has a limit (the core counts the same way and
        // tells JS when the scan is full)
        if (!scanned.put(address, device)) {
            core.onScanListFull(scanId);
            return;
        }

        BluetoothLeCore.Advertisement advertisement = new BluetoothLeCore.Advertisement();
        ScanRecord record = result.getScanRecord();
        if (record != null) {
            advertisement.localName = record.getDeviceName();
            if (record.getServiceUuids() != null) {
                for (ParcelUuid uuid : record.getServiceUuids()) {
                    advertisement.serviceUuids.add(name(uuid.getUuid()));
                }
            }
            if (record.getServiceData() != null) {
                for (Map.Entry<ParcelUuid, byte[]> entry : record.getServiceData().entrySet()) {
                    advertisement.serviceData.put(name(entry.getKey().getUuid()), BluetoothLeCodec.toHex(entry.getValue()));
                }
            }
            SparseArray<byte[]> manufacturer = record.getManufacturerSpecificData();
            if (manufacturer != null && manufacturer.size() > 0) {
                // the form of iOS: the company number (2 bytes, low byte first), then the data
                int company = manufacturer.keyAt(0);
                byte[] data = manufacturer.valueAt(0);
                byte[] all = new byte[2 + (data != null ? data.length : 0)];
                all[0] = (byte) (company & 0xFF);
                all[1] = (byte) ((company >> 8) & 0xFF);
                if (data != null) {
                    System.arraycopy(data, 0, all, 2, data.length);
                }
                advertisement.manufacturerData = BluetoothLeCodec.toHex(all);
            }
            if (record.getTxPowerLevel() != Integer.MIN_VALUE) {
                advertisement.txPower = record.getTxPowerLevel();
            }
        }
        advertisement.connectable = result.isConnectable();
        core.onScanResult(address, advertisement, result.getRssi());
    }

    @Override
    public void forgetDevices() {
        scanned.keepOnly(gatts.keySet());
    }

    @Override
    public void stopScan() {
        ScanCallback callback = scanCallback;
        scanCallback = null;
        BluetoothAdapter adapter = adapter();
        BluetoothLeScanner scanner = adapter != null ? adapter.getBluetoothLeScanner() : null;
        if (callback != null && scanner != null) {
            scanner.stopScan(callback);
        }
    }

    @Override
    public boolean connect(final String deviceId) {
        // only a device that a scan of this module found: JS cannot make a connection to an address of its choice
        BluetoothDevice device = scanned.get(deviceId);
        if (device == null) {
            return false;
        }
        // autoConnect false: a direct connection, with the time limit of the stack. TRANSPORT_LE: without it a
        // dual mode phone can try classic Bluetooth (status 133).
        // No handler: the callbacks come on a thread of the system. GattCallback passes the work of each one to
        // the thread of the core; only the end of a client that the module let go is done on that thread of the
        // system, because it must also be done when the thread of the core ended (a reload).
        GattCallback callback = new GattCallback(deviceId);
        BluetoothGatt gatt = device.connectGatt(
                getReactApplicationContext(), false, callback, BluetoothDevice.TRANSPORT_LE,
                BluetoothDevice.PHY_LE_1M_MASK, null);
        if (gatt == null) {
            return false;
        }
        callback.end.made(client(gatt));
        gatts.put(deviceId, gatt);
        BluetoothLeHold old = gattEnds.put(deviceId, callback.end);
        if (old != null) {
            old.release();
        }
        return true;
    }

    @Override
    public void disconnect(String deviceId) {
        BluetoothGatt gatt = gatts.get(deviceId);
        if (gatt != null) {
            gatt.disconnect();
        }
    }

    @Override
    public void close(String deviceId) {
        gatts.remove(deviceId);
        BluetoothLeHold end = gattEnds.remove(deviceId);
        if (end != null) {
            // Not just close(). Before the Bluetooth service answered the registration of the client, close()
            // does nothing, and the client then CONNECTS, with no object left that ends it: a connection that
            // the module does not know (connect() and, in the same moment, stopAll(), the app to the
            // background, a reload). BluetoothLeHold ends the client now and, when the stack still tells about
            // it after that, again.
            end.release();
        }
    }

    @Override
    public boolean discoverServices(String deviceId) {
        BluetoothGatt gatt = gatts.get(deviceId);
        return gatt != null && gatt.discoverServices();
    }

    @Override
    public List<BluetoothLeCore.Service> services(String deviceId) {
        List<BluetoothLeCore.Service> out = new ArrayList<>();
        BluetoothGatt gatt = gatts.get(deviceId);
        if (gatt == null) {
            return out;
        }
        for (BluetoothGattService service : gatt.getServices()) {
            List<BluetoothLeCore.Characteristic> characteristics = new ArrayList<>();
            for (BluetoothGattCharacteristic characteristic : service.getCharacteristics()) {
                characteristics.add(new BluetoothLeCore.Characteristic(
                        name(characteristic.getUuid()), properties(characteristic.getProperties()), null));
            }
            out.add(new BluetoothLeCore.Service(name(service.getUuid()), characteristics));
        }
        return out;
    }

    @Nullable
    private static BluetoothGattCharacteristic find(@Nullable BluetoothGatt gatt, String service, String characteristic) {
        BluetoothGattService found = gatt != null ? gatt.getService(UUID.fromString(service)) : null;
        return found != null ? found.getCharacteristic(UUID.fromString(characteristic)) : null;
    }

    @Override
    public boolean read(String deviceId, String service, String characteristic) {
        BluetoothGatt gatt = gatts.get(deviceId);
        BluetoothGattCharacteristic found = find(gatt, service, characteristic);
        return found != null && gatt.readCharacteristic(found);
    }

    @SuppressWarnings("deprecation")
    @Override
    public boolean write(String deviceId, String service, String characteristic, byte[] value, boolean withResponse) {
        BluetoothGatt gatt = gatts.get(deviceId);
        BluetoothGattCharacteristic found = find(gatt, service, characteristic);
        if (found == null) {
            return false;
        }
        // WRITE_TYPE_DEFAULT: the stack sends a value that is longer than one packet as a long write
        int type = withResponse ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return gatt.writeCharacteristic(found, value, type) == BluetoothStatusCodes.SUCCESS;
        }
        found.setWriteType(type);
        found.setValue(value);
        return gatt.writeCharacteristic(found);
    }

    @SuppressWarnings("deprecation")
    @Override
    public boolean setNotify(String deviceId, String service, String characteristic, boolean enabled) {
        BluetoothGatt gatt = gatts.get(deviceId);
        BluetoothGattCharacteristic found = find(gatt, service, characteristic);
        if (found == null) {
            return false;
        }
        BluetoothGattDescriptor descriptor = found.getDescriptor(CCCD);
        if (descriptor == null || !gatt.setCharacteristicNotification(found, enabled)) {
            return false;
        }
        byte[] value = BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE;
        if (enabled) {
            boolean notify = (found.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
            value = notify ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return gatt.writeDescriptor(descriptor, value) == BluetoothStatusCodes.SUCCESS;
        }
        descriptor.setValue(value);
        return gatt.writeDescriptor(descriptor);
    }

    @Override
    public boolean requestMtu(String deviceId, int mtu) {
        BluetoothGatt gatt = gatts.get(deviceId);
        return gatt != null && gatt.requestMtu(mtu);
    }

    @Override
    public boolean readRssi(String deviceId) {
        BluetoothGatt gatt = gatts.get(deviceId);
        return gatt != null && gatt.readRemoteRssi();
    }

    /** The callbacks of one connection of the central role. They come on the thread of the core. */
    private final class GattCallback extends BluetoothGattCallback {
        private final String deviceId;
        // the end of the client object of this connection
        final BluetoothLeHold end = new BluetoothLeHold();

        GattCallback(String deviceId) {
            this.deviceId = deviceId;
        }

        /** A callback of a connection object that the module let go is not used. */
        private boolean mine(BluetoothGatt gatt) {
            return gatts.get(deviceId) == gatt;
        }

        /**
         * The callbacks come on a thread of the system (connectGatt has no handler). The work of each one goes
         * to the thread of the core, in the order of the callbacks, and looks there if the connection object
         * is still the one in use: the same as when the stack posted the callbacks to that thread itself.
         */
        private void pass(Runnable work) {
            post(work);
        }

        private String service(BluetoothGattCharacteristic characteristic) {
            return name(characteristic.getService().getUuid());
        }

        @Override
        public void onConnectionStateChange(final BluetoothGatt gatt, final int status, final int newState) {
            // HERE, not on the thread of the core: a client that the module let go and that the stack still tells
            // about is ended again (BluetoothLeHold: its first end did nothing). Only thread-safe state is used.
            try {
                end.onWord(client(gatt), newState == BluetoothProfile.STATE_DISCONNECTED);
            } catch (Throwable e) {
                // the permission went, or the Bluetooth service: the client is gone with it
            }
            pass(() -> {
                if (!mine(gatt)) {
                    return;
                }
                if (newState == BluetoothProfile.STATE_CONNECTED || newState == BluetoothProfile.STATE_DISCONNECTED) {
                    core.onConnectionState(deviceId, status, newState == BluetoothProfile.STATE_CONNECTED);
                }
            });
        }

        @Override
        public void onServicesDiscovered(final BluetoothGatt gatt, final int status) {
            pass(() -> {
                if (mine(gatt)) {
                    core.onServicesDiscovered(deviceId, status);
                }
            });
        }

        @Override
        public void onServiceChanged(@NonNull final BluetoothGatt gatt) {
            pass(() -> {
                if (mine(gatt)) {
                    core.onServicesChanged(deviceId);
                }
            });
        }

        // Android 13 and later
        @Override
        public void onCharacteristicRead(@NonNull final BluetoothGatt gatt, @NonNull BluetoothGattCharacteristic characteristic, @NonNull final byte[] value, final int status) {
            final String service = service(characteristic);
            final String uuid = name(characteristic.getUuid());
            pass(() -> {
                if (mine(gatt)) {
                    core.onCharacteristicRead(deviceId, service, uuid, value, status);
                }
            });
        }

        // Android 12
        @SuppressWarnings("deprecation")
        @Override
        public void onCharacteristicRead(final BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, final int status) {
            final String service = service(characteristic);
            final String uuid = name(characteristic.getUuid());
            // the value of now: the object of the characteristic gets the next value later
            byte[] now = characteristic.getValue();
            final byte[] value = now != null ? now.clone() : null;
            pass(() -> {
                if (mine(gatt)) {
                    core.onCharacteristicRead(deviceId, service, uuid, value, status);
                }
            });
        }

        @Override
        public void onCharacteristicWrite(final BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, final int status) {
            final String service = service(characteristic);
            final String uuid = name(characteristic.getUuid());
            pass(() -> {
                if (mine(gatt)) {
                    core.onCharacteristicWrite(deviceId, service, uuid, status);
                }
            });
        }

        // Android 13 and later
        @Override
        public void onCharacteristicChanged(@NonNull final BluetoothGatt gatt, @NonNull BluetoothGattCharacteristic characteristic, @NonNull final byte[] value) {
            final String service = service(characteristic);
            final String uuid = name(characteristic.getUuid());
            pass(() -> {
                if (mine(gatt)) {
                    core.onCharacteristicChanged(deviceId, service, uuid, value);
                }
            });
        }

        // Android 12
        @SuppressWarnings("deprecation")
        @Override
        public void onCharacteristicChanged(final BluetoothGatt gatt, BluetoothGattCharacteristic characteristic) {
            final String service = service(characteristic);
            final String uuid = name(characteristic.getUuid());
            // the value of now: the next notification writes its value into the same object
            byte[] now = characteristic.getValue();
            final byte[] value = now != null ? now.clone() : null;
            pass(() -> {
                if (mine(gatt)) {
                    core.onCharacteristicChanged(deviceId, service, uuid, value);
                }
            });
        }

        @Override
        public void onDescriptorWrite(final BluetoothGatt gatt, BluetoothGattDescriptor descriptor, final int status) {
            if (!CCCD.equals(descriptor.getUuid())) {
                return;
            }
            BluetoothGattCharacteristic characteristic = descriptor.getCharacteristic();
            final String service = service(characteristic);
            final String uuid = name(characteristic.getUuid());
            pass(() -> {
                if (mine(gatt)) {
                    core.onNotifyState(deviceId, service, uuid, status);
                }
            });
        }

        @Override
        public void onMtuChanged(final BluetoothGatt gatt, final int mtu, final int status) {
            pass(() -> {
                if (mine(gatt)) {
                    core.onMtuChanged(deviceId, mtu, status);
                }
            });
        }

        @Override
        public void onReadRemoteRssi(final BluetoothGatt gatt, final int rssi, final int status) {
            pass(() -> {
                if (mine(gatt)) {
                    core.onRssi(deviceId, rssi, status);
                }
            });
        }
    }

    /* BluetoothLeCore.Host: peripheral role ==================================================================== */

    @Override
    public void openServer() {
        BluetoothManager manager = manager();
        ServerCallback callback = new ServerCallback();
        serverCallback = callback;
        BluetoothGattServer opened = manager != null ? manager.openGattServer(getReactApplicationContext(), callback) : null;
        if (opened == null) {
            serverCallback = null;
            throw new IllegalStateException("no GATT server");
        }
        server = opened;
    }

    @Override
    public void closeServer() {
        BluetoothGattServer old = server;
        server = null;
        // a callback of this server that is on its way is not used any more
        serverCallback = null;
        List<BluetoothDevice> connected = new ArrayList<>(centrals.values());
        centrals.clear();
        for (String centralId : new ArrayList<>(holds.keySet())) {
            releaseCentral(centralId);
        }
        if (old != null) {
            // close() alone can leave the link to a central up: end each one first
            for (BluetoothDevice device : connected) {
                try {
                    old.cancelConnection(device);
                } catch (Throwable e) {
                    // the central is gone already
                }
            }
            old.close();
        }
    }

    @Override
    public boolean addService(BluetoothLeCore.Service service) {
        BluetoothGattServer target = server;
        if (target == null) {
            return false;
        }
        BluetoothGattService made = new BluetoothGattService(UUID.fromString(service.uuid), BluetoothGattService.SERVICE_TYPE_PRIMARY);
        for (BluetoothLeCore.Characteristic spec : service.characteristics) {
            int bits = 0;
            int permissions = 0;
            if (spec.properties.contains("read")) {
                bits |= BluetoothGattCharacteristic.PROPERTY_READ;
                permissions |= BluetoothGattCharacteristic.PERMISSION_READ;
            }
            if (spec.properties.contains("write")) {
                bits |= BluetoothGattCharacteristic.PROPERTY_WRITE;
                permissions |= BluetoothGattCharacteristic.PERMISSION_WRITE;
            }
            if (spec.properties.contains("writeWithoutResponse")) {
                bits |= BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE;
                permissions |= BluetoothGattCharacteristic.PERMISSION_WRITE;
            }
            boolean notifies = false;
            if (spec.properties.contains("notify")) {
                bits |= BluetoothGattCharacteristic.PROPERTY_NOTIFY;
                notifies = true;
            }
            if (spec.properties.contains("indicate")) {
                bits |= BluetoothGattCharacteristic.PROPERTY_INDICATE;
                notifies = true;
            }
            BluetoothGattCharacteristic characteristic = new BluetoothGattCharacteristic(UUID.fromString(spec.uuid), bits, permissions);
            if (notifies) {
                // a central asks for notifications with a write to this descriptor; Android does not add it itself
                characteristic.addDescriptor(new BluetoothGattDescriptor(
                        CCCD, BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
            }
            made.addCharacteristic(characteristic);
        }
        return target.addService(made);
    }

    @Override
    public void clearServices() {
        BluetoothGattServer target = server;
        if (target != null) {
            target.clearServices();
        }
    }

    @Override
    public void startAdvertising(String serviceUuid, @Nullable byte[] name) {
        BluetoothAdapter adapter = adapter();
        BluetoothLeAdvertiser advertiser = adapter != null ? adapter.getBluetoothLeAdvertiser() : null;
        if (advertiser == null) {
            throw new UnsupportedOperationException("no advertiser");
        }
        ParcelUuid uuid = ParcelUuid.fromString(serviceUuid);
        AdvertiseSettings settings = new AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .setConnectable(true)
                .setTimeout(0)
                .build();
        // Never the name of the phone (setIncludeDeviceName): that is the name the user gave the phone.
        AdvertiseData data = new AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .addServiceUuid(uuid)
                .build();
        AdvertiseData response = null;
        if (name != null) {
            // Android has no API for a local name of the app's choice: the name goes out as service data
            response = new AdvertiseData.Builder()
                    .setIncludeDeviceName(false)
                    .setIncludeTxPowerLevel(false)
                    .addServiceData(uuid, name)
                    .build();
        }
        AdvertiseCallback callback = new AdvertiseCallback() {
            @Override
            public void onStartSuccess(AdvertiseSettings settingsInEffect) {
                if (advertiseCallback == this) {
                    core.onAdvertiseStarted(0);
                }
            }

            @Override
            public void onStartFailure(int errorCode) {
                if (advertiseCallback == this) {
                    advertiseCallback = null;
                    core.onAdvertiseStarted(errorCode);
                }
            }
        };
        advertiseCallback = callback;
        if (response != null) {
            advertiser.startAdvertising(settings, data, response, callback);
        } else {
            advertiser.startAdvertising(settings, data, callback);
        }
    }

    @Override
    public void stopAdvertising() {
        AdvertiseCallback callback = advertiseCallback;
        advertiseCallback = null;
        BluetoothAdapter adapter = adapter();
        BluetoothLeAdvertiser advertiser = adapter != null ? adapter.getBluetoothLeAdvertiser() : null;
        if (callback != null && advertiser != null) {
            advertiser.stopAdvertising(callback);
        }
    }

    /**
     * A GATT client object of this app on the link that the central made: the stack then sees an app that
     * uses the link and does not end it when it is idle. No new link is made, and nothing is sent.
     *
     * NOT BluetoothGattServer.connect(device, false), the usual advice: it has no transport parameter. For
     * an iPhone as central the stack of a Pixel 5 (Android 14) tried a classic Bluetooth connection with it,
     * which ran out of time after 5 seconds and came back as "the central disconnected" while the LE link
     * was alive.
     */
    @Override
    public void holdCentral(final String centralId) {
        hold(centralId, centrals.get(centralId));
    }

    /** The same hold for a link that made no request yet (holdNewConnectionsMs): the core passes the device on. */
    @Override
    public boolean holdNewLink(String deviceId, Object link) {
        return link instanceof BluetoothDevice && hold(deviceId, (BluetoothDevice) link);
    }

    /** true: this device has a hold now (made here, or there already). */
    private boolean hold(String centralId, @Nullable BluetoothDevice device) {
        if (device == null) {
            return false;
        }
        if (holds.containsKey(centralId)) {
            return true;
        }
        Hold hold = new Hold(centralId);
        // in the list before the stack can answer: its answer takes the hold out of the list
        holds.put(centralId, hold);
        // No handler: the word of the stack comes on a thread of the system, NOT on the thread of the module.
        // A client that was let go can need that word for its end (BluetoothLeHold), and the thread of the
        // module ends at a reload (invalidate): a word that is posted to a thread that ended is dropped, and
        // the client would stay for as long as the app lives. Hold touches only state that is safe on every
        // thread.
        BluetoothGatt gatt = device.connectGatt(
                getReactApplicationContext(), false, hold, BluetoothDevice.TRANSPORT_LE, BluetoothDevice.PHY_LE_1M_MASK, null);
        if (gatt == null) {
            holds.remove(centralId, hold);
            return false;
        }
        hold.state.made(client(gatt));
        return true;
    }

    @Override
    public void releaseCentral(String centralId) {
        Hold hold = holds.remove(centralId);
        if (hold != null) {
            // not just disconnect() + close(): see BluetoothLeHold
            hold.state.release();
        }
    }

    @Override
    public void watchNewLinks(boolean on) {
        watchNewLinks = on;
    }

    private static BluetoothLeHold.Client client(final BluetoothGatt gatt) {
        return new BluetoothLeHold.Client() {
            @Override
            public void disconnect() {
                gatt.disconnect();
            }

            @Override
            public void close() {
                gatt.close();
            }
        };
    }

    /**
     * The GATT client object of one hold, and its end (BluetoothLeHold). Its callback runs on a thread of the
     * system (see hold()): only `state` (synchronized) and `holds` (a concurrent map) are used here.
     */
    private final class Hold extends BluetoothGattCallback {
        final String centralId;
        final BluetoothLeHold state = new BluetoothLeHold();

        Hold(String centralId) {
            this.centralId = centralId;
        }

        @Override
        public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
            // the link ended (the server callback tells the core), the hold could not be made, or the module
            // let go of the hold before the stack knew its client
            try {
                if (state.onState(client(gatt), newState == BluetoothProfile.STATE_DISCONNECTED)) {
                    holds.remove(centralId, this);
                }
            } catch (Throwable e) {
                // the permission went, or the Bluetooth service: the client is gone with it
                holds.remove(centralId, this);
            }
        }
    }

    @Override
    public boolean sendResponse(String centralId, int requestToken, int status, int offset, @Nullable byte[] value) {
        BluetoothGattServer target = server;
        BluetoothDevice device = centrals.get(centralId);
        return target != null && device != null && target.sendResponse(device, requestToken, status, offset, value);
    }

    @SuppressWarnings("deprecation")
    @Override
    public boolean notify(String centralId, String service, String characteristic, byte[] value, boolean confirm) {
        BluetoothGattServer target = server;
        BluetoothDevice device = centrals.get(centralId);
        if (target == null || device == null) {
            return false;
        }
        BluetoothGattService found = target.getService(UUID.fromString(service));
        BluetoothGattCharacteristic item = found != null ? found.getCharacteristic(UUID.fromString(characteristic)) : null;
        if (item == null) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return target.notifyCharacteristicChanged(device, item, confirm, value) == BluetoothStatusCodes.SUCCESS;
        }
        item.setValue(value);
        return target.notifyCharacteristicChanged(device, item, confirm);
    }

    /** The callbacks of the GATT server (binder threads): the core takes each to its own thread. */
    private final class ServerCallback extends BluetoothGattServerCallback {
        /**
         * A callback of a server that the module closed is not used: a late "service added" of the old server
         * would be taken as the answer for a service of the new one.
         */
        private boolean mine() {
            return serverCallback == this;
        }

        private String remember(BluetoothDevice device) {
            String address = device.getAddress();
            centrals.put(address, device);
            return address;
        }

        private String service(BluetoothGattCharacteristic characteristic) {
            return name(characteristic.getService().getUuid());
        }

        @Override
        public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            if (!mine()) {
                return;
            }
            // This comes for EVERY Bluetooth LE link of the phone while the server is open, also a link that this
            // phone made as a central and a link of another app. A new link is nothing for the module: a device
            // is a central of the module from its first request (remember). Only the end of a link is passed on.
            if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                core.onCentralConnection(device.getAddress(), false);
                centrals.remove(device.getAddress());
            } else if (newState == BluetoothProfile.STATE_CONNECTED && watchNewLinks) {
                // An advertisement with holdNewConnectionsMs is on: the core holds this link for a short time.
                // Still not a central, and nothing of it is kept here.
                core.onNewLink(device.getAddress(), device);
            }
        }

        @Override
        public void onServiceAdded(int status, BluetoothGattService service) {
            if (!mine()) {
                return;
            }
            core.onServiceAdded(name(service.getUuid()), status);
        }

        @Override
        public void onCharacteristicReadRequest(BluetoothDevice device, int requestId, int offset, BluetoothGattCharacteristic characteristic) {
            if (!mine()) {
                return;
            }
            core.onReadRequest(remember(device), requestId, offset, service(characteristic), name(characteristic.getUuid()));
        }

        @Override
        public void onCharacteristicWriteRequest(BluetoothDevice device, int requestId, BluetoothGattCharacteristic characteristic,
                                                 boolean preparedWrite, boolean responseNeeded, int offset, byte[] value) {
            if (!mine()) {
                return;
            }
            core.onWriteRequest(remember(device), requestId, service(characteristic), name(characteristic.getUuid()),
                    preparedWrite, responseNeeded, offset, value != null ? value.clone() : null);
        }

        @Override
        public void onExecuteWrite(BluetoothDevice device, int requestId, boolean execute) {
            if (!mine()) {
                return;
            }
            core.onExecuteWrite(remember(device), requestId, execute);
        }

        @Override
        public void onDescriptorReadRequest(BluetoothDevice device, int requestId, int offset, BluetoothGattDescriptor descriptor) {
            if (!mine()) {
                return;
            }
            if (CCCD.equals(descriptor.getUuid())) {
                String centralId = remember(device);
                BluetoothGattCharacteristic characteristic = descriptor.getCharacteristic();
                core.onSubscriptionRead(centralId, requestId, offset, service(characteristic), name(characteristic.getUuid()));
            } else {
                answerQuietly(device, requestId, BluetoothLeCodec.ATT_REQUEST_NOT_SUPPORTED, offset);
            }
        }

        @Override
        public void onDescriptorWriteRequest(BluetoothDevice device, int requestId, BluetoothGattDescriptor descriptor,
                                             boolean preparedWrite, boolean responseNeeded, int offset, byte[] value) {
            if (!mine()) {
                return;
            }
            if (CCCD.equals(descriptor.getUuid()) && !preparedWrite && offset == 0) {
                String centralId = remember(device);
                BluetoothGattCharacteristic characteristic = descriptor.getCharacteristic();
                core.onSubscriptionWrite(centralId, requestId, service(characteristic), name(characteristic.getUuid()),
                        responseNeeded, value != null ? value.clone() : null);
            } else if (responseNeeded) {
                answerQuietly(device, requestId, BluetoothLeCodec.ATT_REQUEST_NOT_SUPPORTED, offset);
            }
        }

        @Override
        public void onNotificationSent(BluetoothDevice device, int status) {
            if (!mine()) {
                return;
            }
            core.onNotificationSent(device.getAddress(), status);
        }

        @Override
        public void onMtuChanged(BluetoothDevice device, int mtu) {
            if (!mine()) {
                return;
            }
            core.onCentralMtu(device.getAddress(), mtu);
        }

        private void answerQuietly(BluetoothDevice device, int requestId, int status, int offset) {
            try {
                BluetoothGattServer target = server;
                if (target != null) {
                    target.sendResponse(device, requestId, status, offset, null);
                }
            } catch (Throwable e) {
                // the central is gone, or the permission
            }
        }
    }

    /* Methods for JS ==================================================================== */

    @ReactMethod
    public void getState(Promise promise) {
        core.getState(reply(promise));
    }

    @ReactMethod
    public void getPermissionStatus(Promise promise) {
        core.getPermissionStatus(reply(promise));
    }

    @ReactMethod
    public void requestPermission(Promise promise) {
        core.requestPermission(reply(promise));
    }

    @ReactMethod
    public void stopAll(Promise promise) {
        core.stopAll(reply(promise));
    }

    @ReactMethod
    public void startScan(ReadableMap options, Promise promise) {
        core.startScan(strings(options, "serviceUuids"), flag(options, "allowDuplicates"), number(options, "timeoutMs", 30000), reply(promise));
    }

    @ReactMethod
    public void stopScan(Promise promise) {
        core.stopScan(reply(promise));
    }

    @ReactMethod
    public void connect(String deviceId, ReadableMap options, Promise promise) {
        core.connect(text(deviceId), number(options, "timeoutMs", 15000), reply(promise));
    }

    @ReactMethod
    public void disconnect(String deviceId, Promise promise) {
        core.disconnect(text(deviceId), reply(promise));
    }

    @ReactMethod
    public void discover(String deviceId, ReadableMap options, Promise promise) {
        core.discover(text(deviceId), strings(options, "serviceUuids"), reply(promise));
    }

    @ReactMethod
    public void read(String deviceId, String service, String characteristic, Promise promise) {
        core.read(text(deviceId), text(service), text(characteristic), reply(promise));
    }

    @ReactMethod
    public void write(String deviceId, String service, String characteristic, String value, boolean withResponse, Promise promise) {
        core.write(text(deviceId), text(service), text(characteristic), text(value), withResponse, reply(promise));
    }

    @ReactMethod
    public void setNotify(String deviceId, String service, String characteristic, boolean enabled, Promise promise) {
        core.setNotify(text(deviceId), text(service), text(characteristic), enabled, reply(promise));
    }

    @ReactMethod
    public void requestMtu(String deviceId, double mtu, Promise promise) {
        core.requestMtu(text(deviceId), (int) mtu, reply(promise));
    }

    @ReactMethod
    public void readRssi(String deviceId, Promise promise) {
        core.readRssi(text(deviceId), reply(promise));
    }

    @ReactMethod
    public void addService(ReadableMap service, Promise promise) {
        BluetoothLeCore.Service parsed = null;
        try {
            parsed = toService(service);
        } catch (Throwable e) {
            // not valid: the core answers INVALID_OPTIONS
        }
        core.addService(parsed, reply(promise));
    }

    @ReactMethod
    public void removeAllServices(Promise promise) {
        core.removeAllServices(reply(promise));
    }

    @ReactMethod
    public void startAdvertising(ReadableMap options, Promise promise) {
        String uuid = options != null && options.hasKey("serviceUuid") && options.getType("serviceUuid") == ReadableType.String
                ? options.getString("serviceUuid") : "";
        // the name as bytes: JS made them (UTF-8)
        String nameHex = options != null && options.hasKey("localNameHex") && options.getType("localNameHex") == ReadableType.String
                ? options.getString("localNameHex") : null;
        // not there: off. Not a whole number of 0 to the limit: -1, which the core refuses (as JS does)
        int holdMs = 0;
        if (options != null && options.hasKey("holdNewConnectionsMs")) {
            holdMs = options.getType("holdNewConnectionsMs") == ReadableType.Number
                    ? BluetoothLeCodec.wholeNumber(options.getDouble("holdNewConnectionsMs"), BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS)
                    : -1;
        }
        core.startAdvertising(text(uuid), nameHex, holdMs, reply(promise));
    }

    @ReactMethod
    public void stopAdvertising(Promise promise) {
        core.stopAdvertising(reply(promise));
    }

    @ReactMethod
    public void respond(double requestId, double status, String value, Promise promise) {
        core.respond((int) requestId, (int) status, text(value), reply(promise));
    }

    @ReactMethod
    public void notify(String service, String characteristic, String value, @Nullable String centralId, Promise promise) {
        core.notify(text(service), text(characteristic), text(value), centralId, reply(promise));
    }

    /* Values ==================================================================== */

    private static String text(@Nullable String value) {
        return value != null ? value : "";
    }

    private static boolean flag(@Nullable ReadableMap options, String key) {
        return options != null && options.hasKey(key) && options.getType(key) == ReadableType.Boolean && options.getBoolean(key);
    }

    private static int number(@Nullable ReadableMap options, String key, int fallback) {
        if (options != null && options.hasKey(key) && options.getType(key) == ReadableType.Number) {
            double value = options.getDouble(key);
            return value > Integer.MAX_VALUE ? Integer.MAX_VALUE : (int) value;
        }
        return fallback;
    }

    /** A list of texts; a value that is not text becomes "" (the core refuses it as "not a UUID"). */
    private static List<String> strings(@Nullable ReadableMap options, String key) {
        List<String> out = new ArrayList<>();
        if (options == null || !options.hasKey(key) || options.getType(key) != ReadableType.Array) {
            return out;
        }
        ReadableArray list = options.getArray(key);
        for (int i = 0; list != null && i < list.size(); i++) {
            out.add(list.getType(i) == ReadableType.String ? list.getString(i) : "");
        }
        return out;
    }

    /** Throws when the form is not {uuid, characteristics: [{uuid, properties, value?}]}. */
    private static BluetoothLeCore.Service toService(ReadableMap service) {
        String uuid = BluetoothLeCodec.normalizeUuid(service.getString("uuid"));
        ReadableArray list = service.getArray("characteristics");
        if (uuid == null || list == null) {
            throw new IllegalArgumentException("service");
        }
        List<BluetoothLeCore.Characteristic> characteristics = new ArrayList<>();
        for (int i = 0; i < list.size(); i++) {
            ReadableMap item = list.getMap(i);
            String characteristic = BluetoothLeCodec.normalizeUuid(item.getString("uuid"));
            ReadableArray names = item.getArray("properties");
            if (characteristic == null || names == null) {
                throw new IllegalArgumentException("characteristic " + i);
            }
            List<String> properties = new ArrayList<>();
            for (int j = 0; j < names.size(); j++) {
                properties.add(names.getString(j));
            }
            byte[] value = null;
            if (item.hasKey("value") && !item.isNull("value")) {
                value = BluetoothLeCodec.fromHex(item.getString("value"));
                if (value == null) {
                    throw new IllegalArgumentException("value " + i);
                }
            }
            characteristics.add(new BluetoothLeCore.Characteristic(characteristic, properties, value));
        }
        return new BluetoothLeCore.Service(uuid, characteristics);
    }

    /* Results ==================================================================== */

    private static BluetoothLeCore.Reply reply(final Promise promise) {
        return new BluetoothLeCore.Reply() {
            @Override
            public void resolve(Map<String, Object> value) {
                promise.resolve(toWritable(value));
            }

            @Override
            public void reject(BluetoothLeFailure failure) {
                promise.reject(failure.code, failure.message, toWritable(failure.facts));
            }
        };
    }

    @SuppressWarnings("unchecked")
    private static WritableMap toWritable(Map<String, Object> values) {
        WritableMap map = Arguments.createMap();
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            Object value = entry.getValue();
            if (value instanceof String) {
                map.putString(entry.getKey(), (String) value);
            } else if (value instanceof Integer) {
                map.putInt(entry.getKey(), (Integer) value);
            } else if (value instanceof Boolean) {
                map.putBoolean(entry.getKey(), (Boolean) value);
            } else if (value instanceof Map) {
                map.putMap(entry.getKey(), toWritable((Map<String, Object>) value));
            } else if (value instanceof List) {
                map.putArray(entry.getKey(), toWritable((List<Object>) value));
            } else {
                map.putNull(entry.getKey());
            }
        }
        return map;
    }

    @SuppressWarnings("unchecked")
    private static WritableArray toWritable(List<Object> values) {
        WritableArray array = Arguments.createArray();
        for (Object value : values) {
            if (value instanceof String) {
                array.pushString((String) value);
            } else if (value instanceof Integer) {
                array.pushInt((Integer) value);
            } else if (value instanceof Boolean) {
                array.pushBoolean((Boolean) value);
            } else if (value instanceof Map) {
                array.pushMap(toWritable((Map<String, Object>) value));
            } else {
                array.pushNull();
            }
        }
        return array;
    }
}
