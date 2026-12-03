package libs.nfc;

import android.app.Activity;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.nfc.tech.NfcA;
import android.nfc.tech.TagTechnology;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.NativeModule;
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

import java.lang.ref.WeakReference;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * NFC for JS: one reader mode session, command APDUs (ISO 7816-4, IsoDep) and NDEF.
 * See docs/nfc-transport.md.
 *
 * This class is the Android side only: it turns the calls of JS into calls of {@link NFCTransportCore},
 * which has the session state and every rule, and it gives the core the Android parts
 * ({@link NFCTransportCore.Host}). The NDEF calls are here, because they are Android classes from end to
 * end; the core runs each of them and catches everything.
 *
 * React Native makes this object when JS first asks for the module (NFCTransportPackage). It has no
 * constants and no initialize(): nothing runs before the first JS call. The lifecycle listener and the
 * look at the Tangem state exist only while a session is open.
 *
 * Threads: React Native calls the asynchronous methods on the native modules thread, and reader mode
 * changes there only. The UI thread (the lifecycle listener) changes the session state and makes no call
 * into the NFC service.
 */
public class NFCTransportModule extends ReactContextBaseJavaModule
        implements NfcAdapter.ReaderCallback, LifecycleEventListener, NFCTransportCore.Host {
    static final String NAME = "NFCTransportModule";

    private static final String EVENT = "NFCTransportEvent";

    private final NFCTransportCore core = new NFCTransportCore(this);
    private final Object executorLock = new Object();
    @Nullable
    private ExecutorService io;
    // the activity that reader mode was switched on for
    private volatile WeakReference<Activity> readerActivity = new WeakReference<>(null);

    NFCTransportModule(ReactApplicationContext reactContext) {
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
            // React Native calls this on the native modules thread: reader mode is made to fit here
            core.teardown();
        } catch (Throwable e) {
            // the session state is "ended" in any case: end() changes it first
        }
        synchronized (executorLock) {
            if (io != null) {
                io.shutdown();
                io = null;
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

    /* NFCTransportCore.Host ==================================================================== */

    /**
     * The Tangem module of this React instance, read without a compile-time link to it.
     * The look-up is by module name: React Native's look-up by class needs a @ReactModule annotation,
     * which the Tangem module does not have. It does not make the Tangem module: React Native made it
     * with the app (its package is not a lazy one).
     */
    @Override
    public NFCTransportOtherSession otherSession() {
        try {
            Class.forName(NFCTransportOtherSession.TANGEM_MODULE_CLASS);
        } catch (Throwable e) {
            // this binary has no Tangem module
            return NFCTransportOtherSession.of(null);
        }
        try {
            ReactApplicationContext context = getReactApplicationContext();
            if (!context.hasActiveReactInstance()) {
                return NFCTransportOtherSession.unknown("noReactInstance");
            }
            NativeModule module =
                    context.getCatalystInstance().getNativeModule(NFCTransportOtherSession.TANGEM_MODULE_NAME);
            return NFCTransportOtherSession.of(module);
        } catch (Throwable e) {
            // an Error too: React Native's assertions throw AssertionError
            return NFCTransportOtherSession.unknown("moduleNotReadable: " + e.getClass().getName() + ": " + e.getMessage());
        }
    }

    /**
     * The thread that React Native calls every asynchronous module method on, one after the other: the
     * methods of this module and startSession / stopSession of the Tangem module.
     */
    @Override
    public boolean onModulesThread() {
        return getReactApplicationContext().isOnNativeModulesQueueThread();
    }

    @Override
    public void runOnModules(Runnable work) {
        getReactApplicationContext().runOnNativeModulesQueueThread(work);
    }

    @Override
    public void runOnModulesLater(final Runnable work, long delayMs) {
        // the UI thread is the timer only
        UiThreadUtil.runOnUiThread(() -> {
            try {
                runOnModules(work);
            } catch (Throwable e) {
                // the React instance is no more
            }
        }, delayMs);
    }

    @Override
    public boolean isResumed() {
        return getReactApplicationContext().getLifecycleState() == LifecycleState.RESUMED;
    }

    @Override
    public String lifecycleName() {
        return getReactApplicationContext().getLifecycleState().name();
    }

    @Override
    public void enableReaderMode(int flags) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
        Activity activity = getCurrentActivity();
        if (adapter == null || activity == null) {
            throw new IllegalStateException(adapter == null ? "no NFC adapter" : "no activity");
        }
        adapter.enableReaderMode(activity, this, flags, null);
        readerActivity = new WeakReference<>(activity);
    }

    @Override
    public void disableReaderMode() {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
        Activity activity = readerActivity.get();
        if (activity == null) {
            activity = getCurrentActivity();
        }
        if (adapter != null && activity != null) {
            adapter.disableReaderMode(activity);
        }
    }

    @Override
    public void setLifecycleListener(boolean on) {
        if (on) {
            getReactApplicationContext().addLifecycleEventListener(this);
        } else {
            getReactApplicationContext().removeLifecycleEventListener(this);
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

    @Override
    public long now() {
        return SystemClock.elapsedRealtime();
    }

    /* Status ==================================================================== */

    @ReactMethod
    public void getStatus(Promise promise) {
        try {
            NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
            promise.resolve(toWritable(core.status(adapter != null, adapter != null && isEnabled(adapter))));
        } catch (Throwable e) {
            reject(promise, NFCTransportFailure.of(e, "status"));
        }
    }

    private static boolean isEnabled(NfcAdapter adapter) {
        try {
            return adapter.isEnabled();
        } catch (Throwable e) {
            return false;
        }
    }

    /* Session ==================================================================== */

    @ReactMethod
    public void startSession(ReadableMap options, Promise promise) {
        // no exception may leave a method that JS calls: in a Release build that ends the app
        try {
            start(options, promise);
        } catch (Throwable e) {
            reject(promise, NFCTransportFailure.of(e, "start"));
        }
    }

    private void start(ReadableMap options, Promise promise) {
        int flags = 0;
        if (options != null && options.hasKey("poll") && options.getType("poll") == ReadableType.Array) {
            ReadableArray poll = options.getArray("poll");
            for (int i = 0; poll != null && i < poll.size(); i++) {
                String name = poll.getType(i) == ReadableType.String ? poll.getString(i) : "";
                if ("iso14443".equals(name)) {
                    flags |= NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B;
                } else if ("iso15693".equals(name)) {
                    flags |= NfcAdapter.FLAG_READER_NFC_V;
                } else if ("iso18092".equals(name)) {
                    flags |= NfcAdapter.FLAG_READER_NFC_F;
                } else {
                    reject(promise, NFCTransportFailure.of("INVALID_OPTIONS", "poll is not valid", "start"));
                    return;
                }
            }
        }
        if (flags == 0) {
            flags = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B;
        }
        // without `ndef` the OS must not send its NDEF commands to the tag before the app gets it
        if (!flag(options, "ndef")) {
            flags |= NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
        }
        if (!flag(options, "platformSounds")) {
            flags |= NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS;
        }

        synchronized (executorLock) {
            if (io == null) {
                io = Executors.newSingleThreadExecutor();
            }
        }

        core.start(
                flags,
                number(options, "timeoutMs", NFCTransportCore.DEFAULT_TIMEOUT_MS),
                number(options, "syncTimeoutMs", NFCTransportCore.DEFAULT_SYNC_TIMEOUT_MS),
                () -> {
                    NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
                    if (adapter == null) {
                        return NFCTransportFailure.of("NOT_SUPPORTED", "This device has no NFC", "start");
                    }
                    if (!isEnabled(adapter)) {
                        return NFCTransportFailure.of("NOT_ENABLED", "NFC is switched off", "start");
                    }
                    if (getCurrentActivity() == null) {
                        return NFCTransportFailure.of("NO_ACTIVITY", "The app has no activity", "start");
                    }
                    return null;
                },
                reply(promise));
    }

    private static boolean flag(@Nullable ReadableMap options, String key) {
        return options != null && options.hasKey(key) && options.getType(key) == ReadableType.Boolean
                && options.getBoolean(key);
    }

    private static int number(@Nullable ReadableMap options, String key, int fallback) {
        if (options != null && options.hasKey(key) && options.getType(key) == ReadableType.Number) {
            double value = options.getDouble(key);
            return value > Integer.MAX_VALUE ? Integer.MAX_VALUE : (int) value;
        }
        return fallback;
    }

    @ReactMethod
    public void setMessage(String text, Promise promise) {
        // Android has no system sheet
        promise.resolve(false);
    }

    @ReactMethod
    public void restartPolling(Promise promise) {
        try {
            core.restartPolling(reply(promise));
        } catch (Throwable e) {
            reject(promise, NFCTransportFailure.of(e, "restartPolling"));
        }
    }

    @ReactMethod
    public void endSession(ReadableMap options, Promise promise) {
        try {
            // the answer {ended} comes after reader mode is off (or left to the Tangem SDK) and after the
            // sessionEnded event
            core.end(NFCTransportSessionEnd.APP, null, reply(promise));
        } catch (Throwable e) {
            reject(promise, NFCTransportFailure.of(e, "endSession"));
        }
    }

    /* LifecycleEventListener (only while a session is open) ==================================================== */

    @Override
    public void onHostResume() {
    }

    @Override
    public void onHostPause() {
        endQuietly(NFCTransportSessionEnd.BACKGROUND);
    }

    @Override
    public void onHostDestroy() {
        endQuietly(NFCTransportSessionEnd.BACKGROUND);
    }

    /**
     * UI thread: nothing may be thrown there, and nothing may wait there. end() changes the state and
     * gives reader mode and the tag to the native modules thread.
     */
    private void endQuietly(String cause) {
        try {
            core.end(cause, null);
        } catch (Throwable e) {
            // the session state is "ended" in any case: end() changes it first
        }
    }

    /* NfcAdapter.ReaderCallback (binder thread) ==================================================== */

    @Override
    public void onTagDiscovered(final Tag found) {
        try {
            final IsoDep iso = IsoDep.get(found);
            core.tagDiscovered(found, iso != null ? new IsoDepLink(iso) : null, () -> describe(found, iso));
        } catch (Throwable e) {
            // nothing of a tag may stop the binder thread
        }
    }

    /** android.nfc.tech.IsoDep as the core sees it. */
    private static final class IsoDepLink implements NFCTransportCore.IsoLink {
        private final IsoDep iso;

        IsoDepLink(IsoDep iso) {
            this.iso = iso;
        }

        @Override
        public boolean isConnected() {
            return iso.isConnected();
        }

        @Override
        public void connect() throws Exception {
            iso.connect();
        }

        @Override
        public void close() throws Exception {
            iso.close();
        }

        @Override
        public void setTimeout(int ms) {
            iso.setTimeout(ms);
        }

        @Override
        public int maxTransceiveLength() {
            return iso.getMaxTransceiveLength();
        }

        @Override
        public boolean extendedLengthSupported() {
            return iso.isExtendedLengthApduSupported();
        }

        @Override
        public byte[] transceive(byte[] apdu) throws Exception {
            return iso.transceive(apdu);
        }
    }

    /** The tag information. Asks the NFC service: can throw for a tag that is out of date. */
    private static Map<String, Object> describe(Tag found, @Nullable IsoDep iso) {
        Map<String, Object> info = new LinkedHashMap<>();
        String[] techList = found.getTechList();
        StringBuilder techs = new StringBuilder();
        for (String tech : techList) {
            if (techs.length() > 0) {
                techs.append(',');
            }
            techs.append(tech.substring(tech.lastIndexOf('.') + 1));
        }

        info.put("type", NFCTransportApdu.tagType(techList));
        String family = NFCTransportApdu.mifareFamily(techList);
        if (family != null) {
            info.put("family", family);
        }
        info.put("uid", NFCTransportApdu.toHex(found.getId()));
        // Type A: historical bytes of the ATS. Type B: higher layer response of the ATTRIB answer.
        info.put("historicalBytes", iso != null ? NFCTransportApdu.toHex(iso.getHistoricalBytes()) : null);
        info.put("applicationData", iso != null ? NFCTransportApdu.toHex(iso.getHiLayerResponse()) : null);
        info.put("selectedAid", null);
        info.put("techs", techs.toString());

        NfcA nfcA = NfcA.get(found);
        if (nfcA != null) {
            info.put("atqa", NFCTransportApdu.toHex(nfcA.getAtqa()));
            info.put("sak", (int) nfcA.getSak());
        }
        if (iso != null) {
            info.put("maxTransceiveLength", iso.getMaxTransceiveLength());
            info.put("extendedLengthSupported", iso.isExtendedLengthApduSupported());
        }
        return info;
    }

    /* APDU ==================================================================== */

    @ReactMethod
    public void transceive(final String apdu, final Promise promise) {
        runIo(promise, "transceive", true, () -> {
            Object result = core.exchange(apdu, false);
            if (result instanceof NFCTransportFailure) {
                reject(promise, (NFCTransportFailure) result);
            } else {
                WritableMap map = Arguments.createMap();
                map.putString("response", (String) result);
                promise.resolve(map);
            }
        });
    }

    /**
     * Blocking form of transceive: runs on the JS thread, which waits for the tag.
     * For protocol code written for a synchronous transport. Its time limit is syncTimeoutMs (10 seconds
     * at most), for the wait for another exchange and the exchange together.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap transceiveSync(String apdu) {
        WritableMap map = Arguments.createMap();
        try {
            Object result = core.exchange(apdu, true);
            if (result instanceof NFCTransportFailure) {
                map.putMap("error", toWritable(NFCTransportCore.failureMap((NFCTransportFailure) result)));
            } else {
                map.putString("response", (String) result);
            }
        } catch (Throwable e) {
            map.putMap("error", toWritable(NFCTransportCore.failureMap(NFCTransportFailure.of(e, "transceive"))));
        }
        return map;
    }

    /**
     * Work with the tag, off the JS thread. Nothing that the work throws leaves it: the promise gets the
     * failure.
     *
     * @param inlineWithoutSession no session was ever started (no executor): run the work here, it gives
     *                             the failure and nothing goes to a tag
     */
    private void runIo(final Promise promise, final String stage, boolean inlineWithoutSession, final Runnable work) {
        final Runnable guarded = () -> {
            try {
                work.run();
            } catch (Throwable e) {
                reject(promise, NFCTransportFailure.of(e, stage));
            }
        };
        final ExecutorService executor;
        synchronized (executorLock) {
            executor = io;
        }
        if (executor == null) {
            if (inlineWithoutSession) {
                guarded.run();
            } else {
                reject(promise, NFCTransportFailure.of("NO_SESSION", "No session", stage));
            }
            return;
        }
        try {
            executor.execute(guarded);
        } catch (Throwable e) {
            reject(promise, NFCTransportFailure.of(e, stage));
        }
    }

    /* NDEF ====================================================================
     * NFCTransportCore.ndef() has the order: the wait for an exchange that is going, the session and the
     * tag of the moment after that wait, the ISO-DEP connection closed for the call and opened after it.
     * What the work throws comes back as the failure. */

    @ReactMethod
    public void ndefRead(final Promise promise) {
        runIo(promise, "ndefRead", false, () -> {
            NFCTransportFailure failure = core.ndef("ndefRead", (current) -> {
                WritableMap result = Arguments.createMap();
                Ndef ndef = Ndef.get((Tag) current);
                if (ndef == null) {
                    // a tag that can be formatted has NDEF and no message; any other tag has no NDEF
                    boolean formatable = NdefFormatable.get((Tag) current) != null;
                    result.putString("status", formatable ? "readWrite" : "notSupported");
                    result.putBoolean("formatable", formatable);
                    result.putInt("capacity", 0);
                    result.putArray("records", Arguments.createArray());
                    promise.resolve(result);
                    return;
                }

                try {
                    ndef.connect();
                    NdefMessage message = ndef.getNdefMessage();
                    WritableArray records = Arguments.createArray();
                    if (message != null) {
                        for (NdefRecord record : message.getRecords()) {
                            WritableMap item = Arguments.createMap();
                            item.putInt("tnf", record.getTnf());
                            item.putString("type", NFCTransportApdu.toHex(record.getType()));
                            item.putString("id", NFCTransportApdu.toHex(record.getId()));
                            item.putString("payload", NFCTransportApdu.toHex(record.getPayload()));
                            records.pushMap(item);
                        }
                    }
                    result.putString("status", ndef.isWritable() ? "readWrite" : "readOnly");
                    result.putInt("capacity", ndef.getMaxSize());
                    result.putString("ndefType", ndef.getType());
                    result.putArray("records", records);
                    promise.resolve(result);
                } finally {
                    closeQuietly(ndef);
                }
            });
            if (failure != null) {
                reject(promise, failure);
            }
        });
    }

    @ReactMethod
    public void ndefWrite(final ReadableArray records, final Promise promise) {
        final NdefMessage message;
        try {
            message = toMessage(records);
        } catch (Throwable e) {
            reject(promise, NFCTransportFailure.of("INVALID_NDEF", "The NDEF records are not valid", "ndefWrite")
                    .with("exception", e.getClass().getName())
                    .with("message", e.getMessage() != null ? e.getMessage() : ""));
            return;
        }

        runIo(promise, "ndefWrite", false, () -> {
            NFCTransportFailure failure = core.ndef("ndefWrite", (current) -> {
                Ndef ndef = Ndef.get((Tag) current);
                if (ndef != null) {
                    try {
                        ndef.connect();
                        if (!ndef.isWritable()) {
                            reject(promise, NFCTransportFailure.of("NDEF_READ_ONLY", "The tag cannot be written", "ndefWrite"));
                            return;
                        }
                        int size = message.getByteArrayLength();
                        if (size > ndef.getMaxSize()) {
                            reject(promise, NFCTransportFailure.of("NDEF_TOO_LARGE", "The message does not fit on the tag", "ndefWrite")
                                    .with("length", size)
                                    .with("capacity", ndef.getMaxSize()));
                            return;
                        }
                        ndef.writeNdefMessage(message);
                        promise.resolve(Arguments.createMap());
                    } finally {
                        closeQuietly(ndef);
                    }
                    return;
                }

                NdefFormatable formatable = NdefFormatable.get((Tag) current);
                if (formatable == null) {
                    reject(promise, NFCTransportFailure.of("TAG_NOT_SUPPORTED", "The tag has no NDEF", "ndefWrite"));
                    return;
                }
                try {
                    formatable.connect();
                    formatable.format(message);
                    promise.resolve(Arguments.createMap());
                } finally {
                    closeQuietly(formatable);
                }
            });
            // the session or the tag was not there after the wait for another exchange, or the tag threw
            if (failure != null) {
                reject(promise, failure);
            }
        });
    }

    private static void closeQuietly(TagTechnology tech) {
        try {
            tech.close();
        } catch (Throwable e) {
            // already closed, or out of date
        }
    }

    private static NdefMessage toMessage(@Nullable ReadableArray records) {
        if (records == null || records.size() == 0) {
            throw new IllegalArgumentException("no records");
        }
        NdefRecord[] out = new NdefRecord[records.size()];
        for (int i = 0; i < out.length; i++) {
            if (records.getType(i) != ReadableType.Map) {
                throw new IllegalArgumentException("record " + i);
            }
            ReadableMap record = records.getMap(i);
            if (!record.hasKey("tnf") || record.getType("tnf") != ReadableType.Number) {
                throw new IllegalArgumentException("record " + i);
            }
            double tnf = record.getDouble("tnf");
            byte[] type = hexValue(record, "type");
            byte[] id = hexValue(record, "id");
            byte[] payload = hexValue(record, "payload");
            if (tnf != Math.rint(tnf) || type == null || id == null || payload == null
                    || !NFCTransportApdu.isNdefRecord((int) tnf, type.length, id.length, payload.length)) {
                throw new IllegalArgumentException("record " + i);
            }
            out[i] = new NdefRecord((short) tnf, type, id, payload);
        }
        return new NdefMessage(out);
    }

    /** No key or null: empty. Text: its bytes, null when it is not hex. Any other value: null. */
    @Nullable
    private static byte[] hexValue(ReadableMap record, String key) {
        if (!record.hasKey(key) || record.isNull(key)) {
            return new byte[0];
        }
        if (record.getType(key) != ReadableType.String) {
            return null;
        }
        return NFCTransportApdu.fromHex(record.getString(key));
    }

    /* Results ==================================================================== */

    private static NFCTransportCore.Reply reply(final Promise promise) {
        return new NFCTransportCore.Reply() {
            @Override
            public void resolve(Map<String, Object> value) {
                promise.resolve(toWritable(value));
            }

            @Override
            public void reject(NFCTransportFailure failure) {
                NFCTransportModule.reject(promise, failure);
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
            } else {
                map.putNull(entry.getKey());
            }
        }
        return map;
    }

    private static void reject(Promise promise, NFCTransportFailure failure) {
        promise.reject(failure.code, failure.message, toWritable(failure.facts));
    }
}
