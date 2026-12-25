package libs.bluetoothle;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bluetooth LE for JS: the rules. State and permission, the central role (scan, connect, discover, read,
 * write, notifications, MTU) and the peripheral role (advertise, a GATT server, answers, notifications).
 * Plain Java, no Android class: BluetoothLeModule gives it the Android parts through {@link Host}, and the
 * JVM tests give it a fake (android/app/src/test/java/libs/bluetoothle/BluetoothLeCoreTest.java).
 * See docs/bluetooth-le.md. The iOS module has the same rules in BluetoothLe.swift.
 *
 * Rules that this class keeps:
 * - One object for each React Native module object: a reload ends the old one and cannot touch what the
 *   new JS started.
 * - All state lives on ONE thread, the thread of the host ({@link Host#post}). Every call of JS and every
 *   callback of the Bluetooth stack (binder threads, the main thread) comes to that thread first.
 * - Every call of JS is in `pendings` from its first moment until it gets its ONE answer. stop() answers
 *   all that are open.
 * - One GATT operation at a time for each connection, each with a time limit. Android drops a second
 *   operation that starts before the first has its callback.
 * - A call into the host can throw at any time (a SecurityException when the permission is gone, a
 *   DeadObjectException when the Bluetooth service restarts). No such exception leaves this class: it
 *   becomes the failure of the call.
 * - Foreground only: the app in the background, Bluetooth off, a reload and stopAll() end everything.
 * - The permission question comes from requestPermission() only.
 */
public final class BluetoothLeCore {
    public static final int MAX_CONNECTIONS = 8;
    public static final int MAX_SERVICES = 4;
    public static final int MAX_OPEN_REQUESTS = 32;
    /** And of one central: one central cannot take all the places. */
    public static final int MAX_OPEN_REQUESTS_PER_CENTRAL = 8;
    public static final int OPERATION_TIMEOUT_MS = 10000;
    /** A read (its length is not known before) and a write of more than one packet: they can take many packets. */
    public static final int LONG_OPERATION_TIMEOUT_MS = 30000;
    public static final int DISCONNECT_TIMEOUT_MS = 2000;
    public static final int REQUEST_TIMEOUT_MS = 3000;
    public static final int NOTIFY_TIMEOUT_MS = 5000;
    public static final int DUPLICATE_INTERVAL_MS = 250;
    /** The first events of one device in a scan that have no rate limit (the advertisement, then its scan response). */
    public static final int SCAN_FIRST_EVENTS = 2;
    /** Devices of one scan. A device above this number gives no event (its address can be one of many of one sender). */
    public static final int MAX_SCAN_DEVICES = 256;
    /** Parts of one long write of a central. */
    public static final int MAX_PREPARED_PARTS = 64;
    /** A central has this long from the first part of a long write to its "execute". */
    public static final int PREPARED_TIMEOUT_MS = 10000;
    /**
     * The value JS gave for a read is used for the next parts of that read (offset above 0) for this long after
     * the last part.
     */
    public static final int READ_CACHE_MS = 5000;
    public static final int MAX_READ_CACHE = 64;
    /** Writes without response of one central that go to JS in one second; more are dropped (they have no answer). */
    public static final int MAX_WRITE_COMMANDS_PER_SECOND = 200;
    /** Scan events of all devices together that go to JS in one second; more are dropped. */
    public static final int MAX_SCAN_EVENTS_PER_SECOND = 200;
    /** Notifications of one connection that go to JS in one second; more are dropped (they have no answer). */
    public static final int MAX_VALUES_PER_SECOND = 200;
    /** MTU values kept for links that made no request yet. */
    private static final int MAX_LINK_MTUS = 32;
    public static final int DEFAULT_MTU = 23;
    /** The longest name in an advertisement: 31 bytes - 2 (header) - 16 (a 128 bit service UUID) = 13. */
    public static final int MAX_LOCAL_NAME_BYTES = 13;
    /** startAdvertising, holdNewConnectionsMs: the longest time that a new link is held before its first request. */
    public static final int MAX_HOLD_NEW_CONNECTIONS_MS = 10000;
    /** New links that are held at the same time before their first request. */
    public static final int MAX_EARLY_HOLDS = 8;

    /* Types ==================================================================== */

    public interface Cancel {
        void cancel();
    }

    /** The answer to one call of JS. Exactly one of the two is called, one time. */
    public interface Reply {
        void resolve(Map<String, Object> value);

        void reject(BluetoothLeFailure failure);
    }

    public interface LifecycleAnswer {
        void inFront(boolean inFront);
    }

    public interface PermissionAnswer {
        /**
         * blocked: the OS does not ask any more. asked: the user saw a question or Android gave an answer for
         * the permissions (false: the request was cancelled, or no question came).
         */
        void answer(boolean granted, boolean blocked, boolean asked);

        /**
         * The question was not asked: the app is not in front, or something of the OS is over it (another
         * permission question, for example).
         */
        void notInFront();
    }

    public static final class Characteristic {
        public final String uuid;
        /** read, write, writeWithoutResponse, notify, indicate */
        public final List<String> properties;
        /** A fixed value: reads are answered without JS. */
        @Nullable
        public final byte[] value;

        public Characteristic(String uuid, List<String> properties, @Nullable byte[] value) {
            this.uuid = uuid;
            this.properties = properties;
            this.value = value;
        }
    }

    public static final class Service {
        public final String uuid;
        public final List<Characteristic> characteristics;

        public Service(String uuid, List<Characteristic> characteristics) {
            this.uuid = uuid;
            this.characteristics = characteristics;
        }

        @Nullable
        Characteristic find(String characteristic) {
            for (Characteristic item : characteristics) {
                if (item.uuid.equals(characteristic)) {
                    return item;
                }
            }
            return null;
        }
    }

    public static final class Advertisement {
        @Nullable
        public String localName;
        public List<String> serviceUuids = new ArrayList<>();
        /** service UUID to hex */
        public Map<String, String> serviceData = new LinkedHashMap<>();
        @Nullable
        public String manufacturerData;
        @Nullable
        public Integer txPower;
        @Nullable
        public Boolean connectable;

        String signature() {
            return localName + "|" + serviceUuids + "|" + serviceData + "|" + manufacturerData + "|" + txPower + "|" + connectable;
        }
    }

    /**
     * The Android parts. Every method is called on the thread of the host, and every method can throw.
     * A method that returns boolean gives false when the device, service or characteristic is not there, or
     * when the stack did not take the call.
     */
    public interface Host {
        /* the thread of all state */
        boolean onThread();

        void post(Runnable work);

        Cancel postDelayed(Runnable work, long delayMs);

        /** Milliseconds of a clock that only goes forward. */
        long now();

        /* the phone */

        /** null = this phone has Bluetooth LE for the app. Else: osVersion, noHardware. */
        @Nullable
        String unsupportedReason();

        /** granted, denied, notDetermined. Never shows the question. */
        String permission();

        /** poweredOn, poweredOff, unknown */
        String adapterState();

        /** null = not known (Bluetooth is off) */
        @Nullable
        Boolean canAdvertise();

        /**
         * Shows the permission question of the OS. The answer can come on any thread, and it MUST come, one time,
         * in every case (also when the question did not come on the screen): the calls of JS wait for it.
         */
        void requestPermission(PermissionAnswer answer) throws Exception;

        /**
         * Starts to watch the app (the activity goes out of sight: {@link #onBackground()}) and the radio
         * ({@link #onAdapterState(String)}). The answer, on any thread: the app is in front now.
         */
        void watch(LifecycleAnswer answer) throws Exception;

        void unwatch();

        void emit(String type, Map<String, Object> event);

        /* central role */
        /** scanId: the host gives it back with onScanListFull, so that a late call of an old scan is not used. */
        void startScan(List<String> serviceUuids, int scanId) throws Exception;

        void stopScan() throws Exception;

        /** The devices of the scans are of no use any more (not the devices of a connection). */
        void forgetDevices();

        /** false: the device is not one that a scan of this module found. */
        boolean connect(String deviceId) throws Exception;

        /** Asks for the end of the connection; onConnectionState comes. */
        void disconnect(String deviceId) throws Exception;

        /** Lets go of the connection object. No callback after this. */
        void close(String deviceId) throws Exception;

        boolean discoverServices(String deviceId) throws Exception;

        List<Service> services(String deviceId) throws Exception;

        boolean read(String deviceId, String service, String characteristic) throws Exception;

        boolean write(String deviceId, String service, String characteristic, byte[] value, boolean withResponse) throws Exception;

        boolean setNotify(String deviceId, String service, String characteristic, boolean enabled) throws Exception;

        boolean requestMtu(String deviceId, int mtu) throws Exception;

        boolean readRssi(String deviceId) throws Exception;

        /* peripheral role */
        void openServer() throws Exception;

        void closeServer() throws Exception;

        boolean addService(Service service) throws Exception;

        void clearServices() throws Exception;

        /** name: the bytes that go out as service data of the service UUID (scan response); null = none */
        void startAdvertising(String serviceUuid, @Nullable byte[] name) throws Exception;

        void stopAdvertising() throws Exception;

        /**
         * The module takes hold of the link to a central that connected. Without it the Bluetooth stack of
         * Android ends a link that only a GATT server uses after about 1 second without traffic (seen on a
         * Pixel 5 with Android 14: "l2c_link_timeout All channels closed").
         */
        void holdCentral(String centralId) throws Exception;

        /** Lets go of that hold: the central left, the time of a new link is over, or the module ends. */
        void releaseCentral(String centralId) throws Exception;

        /**
         * on: the host tells every new Bluetooth LE link to onNewLink(id, link). Only while an advertisement
         * with holdNewConnectionsMs is on. off (the normal state): the host says nothing about a new link.
         * The host keeps nothing of a new link in both states.
         */
        void watchNewLinks(boolean on) throws Exception;

        /**
         * The same hold as holdCentral, for a link that made no request yet. link: what the host gave to
         * onNewLink (its device object); the core does not keep it. false: no hold was made (the core then
         * counts none). true: this device has a hold now.
         */
        boolean holdNewLink(String deviceId, Object link) throws Exception;

        boolean sendResponse(String centralId, int requestToken, int status, int offset, @Nullable byte[] value) throws Exception;

        /** onNotificationSent comes after it. confirm = an indication. */
        boolean notify(String centralId, String service, String characteristic, byte[] value, boolean confirm) throws Exception;
    }

    private static final class Pending {
        final String stage;
        final Reply reply;
        @Nullable
        Cancel timer;

        Pending(String stage, Reply reply) {
            this.stage = stage;
            this.reply = reply;
        }
    }

    private static final class Waiter {
        final int id;
        final Runnable then;

        Waiter(int id, Runnable then) {
            this.id = id;
            this.then = then;
        }
    }

    private static final class Scan {
        final int scanId;
        final boolean allowDuplicates;
        @Nullable
        Cancel timer;
        // at most MAX_SCAN_DEVICES keys in each
        final Map<String, String> signatures = new LinkedHashMap<>();
        final Map<String, Long> times = new LinkedHashMap<>();
        final Map<String, Integer> counts = new LinkedHashMap<>();
        /** JS was told that the list of devices is full. */
        boolean full;
        long windowStart;
        int windowCount;

        Scan(int scanId, boolean allowDuplicates) {
            this.scanId = scanId;
            this.allowDuplicates = allowDuplicates;
        }
    }

    private static final int OP_DISCOVER = 1;
    private static final int OP_READ = 2;
    private static final int OP_WRITE = 3;
    private static final int OP_NOTIFY = 4;
    private static final int OP_MTU = 5;
    private static final int OP_RSSI = 6;

    private static final class Operation {
        final int id;
        final int kind;
        String service = "";
        String characteristic = "";
        List<String> serviceUuids = Collections.emptyList();
        byte[] value = new byte[0];
        boolean flag;
        int mtu;

        Operation(int id, int kind) {
            this.id = id;
            this.kind = kind;
        }
    }

    private static final int CONNECTING = 1;
    private static final int CONNECTED = 2;
    private static final int DISCONNECTING = 3;

    private static final class Connection {
        int state = CONNECTING;
        int connectId;
        final List<Integer> disconnectIds = new ArrayList<>();
        @Nullable
        Cancel disconnectTimer;
        int mtu = DEFAULT_MTU;
        final Map<String, Service> services = new LinkedHashMap<>();
        final List<Operation> waiting = new ArrayList<>();
        @Nullable
        Operation current;
        final Set<String> subscribed = new HashSet<>();
        long valueWindowStart;
        int valueWindowCount;
        int valuesDropped;
    }

    private static final class OpenRequest {
        final String centralId;
        final int token;
        final boolean isRead;
        final String cacheKey;
        final int offset;
        @Nullable
        Cancel timer;

        OpenRequest(String centralId, int token, boolean isRead, String cacheKey, int offset) {
            this.centralId = centralId;
            this.token = token;
            this.isRead = isRead;
            this.cacheKey = cacheKey;
            this.offset = offset;
        }
    }

    private static final class CachedRead {
        final byte[] value;
        final long at;

        CachedRead(byte[] value, long at) {
            this.value = value;
            this.at = at;
        }
    }

    private static final class PreparedWrite {
        final List<BluetoothLeCodec.Part> parts = new ArrayList<>();
        int bytes;
        @Nullable
        Cancel timer;
    }

    private static final class NotifyJob {
        final int id;
        final String service;
        final String characteristic;
        final byte[] value;
        final boolean confirm;
        final List<String> targets;
        int sent;
        boolean started;
        @Nullable
        String waitingFor;

        NotifyJob(int id, String service, String characteristic, byte[] value, boolean confirm, List<String> targets) {
            this.id = id;
            this.service = service;
            this.characteristic = characteristic;
            this.value = value;
            this.confirm = confirm;
            this.targets = targets;
        }
    }

    /* State (only on the thread of the host) ==================================================================== */

    private final Host host;
    private boolean ended;
    private boolean active;
    private boolean activating;
    private final List<Waiter> activationWaiters = new ArrayList<>();
    /** Goes up at every stop(): an answer that was on its way for the time before the stop is not used. */
    private int generation;

    private final Map<Integer, Pending> pendings = new LinkedHashMap<>();
    private int pendingCounter;
    private final List<Integer> permissionWaiters = new ArrayList<>();
    private boolean permissionAsked;
    private boolean permissionBlocked;
    /** The host has a permission question open: its answer always comes (see Host.requestPermission). */
    private boolean questionGoing;
    @Nullable
    private String lastAdapterState;

    // central role
    @Nullable
    private Scan scan;
    private int scanCounter;
    /** A scan ran since the last stop: the host has a list of devices. */
    private boolean scanStarted;
    private final Map<String, Connection> connections = new LinkedHashMap<>();

    // peripheral role
    private boolean serverOpen;
    private final Map<String, Service> services = new LinkedHashMap<>();
    private final List<Object[]> serviceAdds = new ArrayList<>(); // {Integer id, Service}
    private boolean addGoing;
    private boolean advertising;
    private int advertiseId;
    /** holdNewConnectionsMs of the advertisement that is on or on its way; 0 = no hold before the first request */
    private int holdNewMs;
    /** New links with a hold that have made no request yet, each with the timer that ends the hold. */
    private final Map<String, Cancel> earlyHolds = new LinkedHashMap<>();
    private final Map<Integer, OpenRequest> requests = new LinkedHashMap<>();
    private int requestCounter;
    private final Map<String, CachedRead> readCache = new LinkedHashMap<>();
    private final Map<String, PreparedWrite> prepared = new LinkedHashMap<>();
    /**
     * Centrals whose long write was dropped (a limit, or its time): their "execute" gets an error, not "done".
     * 64 at most, gone with the central.
     */
    private final Set<String> droppedWrites = new java.util.LinkedHashSet<>();
    /** central to {start of its second, writes without response in it} */
    private final Map<String, long[]> writeCommands = new LinkedHashMap<>();
    /** Exceptions that the module caught inside itself. A number for diagnosis: getState() gives it. */
    private int internalErrors;
    /** service|characteristic to the centrals that listen */
    private final Map<String, Set<String>> subscriptions = new LinkedHashMap<>();
    private final Map<String, Integer> centralMtu = new LinkedHashMap<>();
    private final Set<String> centrals = new HashSet<>();
    private final List<NotifyJob> notifyJobs = new ArrayList<>();

    public BluetoothLeCore(Host host) {
        this.host = host;
    }

    /* Thread ==================================================================== */

    /** Everything of this class runs through here: on the thread of the host, and nothing is thrown. */
    private void run(final Runnable work) {
        final Runnable guarded = new Runnable() {
            @Override
            public void run() {
                int before = pendingCounter;
                try {
                    work.run();
                } catch (Throwable e) {
                    // Nothing may leave this class: a callback of the Bluetooth stack or a call of JS must not
                    // end the app. But it is not lost: it is counted (getState() gives the number), and a call
                    // of JS that this piece of work opened gets its answer now, not at the next stop.
                    internalErrors += 1;
                    for (Integer id : new ArrayList<>(pendings.keySet())) {
                        if (id > before) {
                            fail(id, e);
                        }
                    }
                }
            }
        };
        if (host.onThread()) {
            guarded.run();
        } else {
            try {
                host.post(guarded);
            } catch (Throwable e) {
                // the thread is gone (the module was ended)
            }
        }
    }

    private void emit(String type, Map<String, Object> body) {
        if (ended) {
            return;
        }
        try {
            host.emit(type, body);
        } catch (Throwable e) {
            // the React instance went away
        }
    }

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i + 1 < pairs.length; i += 2) {
            out.put((String) pairs[i], pairs[i + 1]);
        }
        return out;
    }

    /* Calls that wait for their answer ==================================================================== */

    private int open(String stage, Reply reply) {
        pendingCounter += 1;
        pendings.put(pendingCounter, new Pending(stage, reply));
        return pendingCounter;
    }

    private boolean isOpen(int id) {
        return pendings.containsKey(id);
    }

    @Nullable
    private Pending take(int id) {
        Pending pending = pendings.remove(id);
        if (pending != null && pending.timer != null) {
            pending.timer.cancel();
        }
        return pending;
    }

    /** The answer. A call that has its answer already gets nothing more. */
    private void settle(int id, Map<String, Object> result) {
        Pending pending = take(id);
        if (pending != null) {
            try {
                pending.reply.resolve(result);
            } catch (Throwable e) {
                // the React instance went away
            }
        }
    }

    private void fail(int id, BluetoothLeFailure failure) {
        Pending pending = take(id);
        if (pending != null) {
            try {
                pending.reply.reject(failure);
            } catch (Throwable e) {
                // the React instance went away
            }
        }
    }

    private void fail(int id, String code, String message) {
        Pending pending = pendings.get(id);
        if (pending != null) {
            fail(id, BluetoothLeFailure.of(code, message, pending.stage));
        }
    }

    private void fail(int id, Throwable error) {
        Pending pending = pendings.get(id);
        if (pending != null) {
            fail(id, BluetoothLeFailure.of(error, pending.stage));
        }
    }

    private void failNumber(int id, String key, int value) {
        Pending pending = pendings.get(id);
        if (pending != null) {
            fail(id, BluetoothLeFailure.ofNumber(key, value, pending.stage));
        }
    }

    /** A time limit for a call: after it the call fails with TIMEOUT and `cleanUp` runs. */
    private void limit(final int id, final int ms, @Nullable final Runnable cleanUp) {
        final Pending pending = pendings.get(id);
        if (pending == null) {
            return;
        }
        if (pending.timer != null) {
            pending.timer.cancel();
        }
        pending.timer = host.postDelayed(new Runnable() {
            @Override
            public void run() {
                BluetoothLeCore.this.run(new Runnable() {
                    @Override
                    public void run() {
                        if (pendings.get(id) != pending) {
                            return;
                        }
                        fail(id, BluetoothLeFailure.of("TIMEOUT", "No answer in time", pending.stage).with("timeoutMs", ms));
                        if (cleanUp != null) {
                            cleanUp.run();
                        }
                    }
                });
            }
        }, ms);
    }

    private Cancel later(final Runnable work, long ms) {
        return host.postDelayed(new Runnable() {
            @Override
            public void run() {
                BluetoothLeCore.this.run(work);
            }
        }, ms);
    }

    private static void cancel(@Nullable Cancel timer) {
        if (timer != null) {
            timer.cancel();
        }
    }

    /* The start of a call ==================================================================== */

    /**
     * The gate of EVERY call other than getState(), getPermissionStatus() and requestPermission(): null when the
     * call can go on. It asks the host for two facts and starts nothing: no adapter call, no receiver, no question.
     */
    @Nullable
    private BluetoothLeFailure refusal(String stage) {
        if (ended) {
            return BluetoothLeFailure.of("STOPPED", "The module is not in use any more", stage).with("reason", "reload");
        }
        String reason;
        String permission;
        try {
            reason = host.unsupportedReason();
            permission = reason == null ? permission() : null;
        } catch (Throwable e) {
            // no answer of the OS: the same as getState()
            reason = "noHardware";
            permission = null;
        }
        if (reason != null) {
            return BluetoothLeFailure.of("NOT_SUPPORTED", "No Bluetooth LE for the app", stage).with("reason", reason);
        }
        if ("granted".equals(permission)) {
            return null;
        }
        return "denied".equals(permission)
                ? BluetoothLeFailure.of("PERMISSION_DENIED", "The app has no Bluetooth permission", stage)
                : BluetoothLeFailure.of("PERMISSION_REQUIRED", "Call requestPermission() first", stage);
    }

    /**
     * For the calls that only stop something (stopScan, stopAdvertising, removeAllServices, disconnect, stopAll):
     * true when the gate is closed. Nothing of the module can be going then, so such a call answers "nothing was
     * going" (`result`) and touches nothing. A clean-up never needs a catch for "there was nothing to stop".
     */
    private boolean nothingCanRun(Reply reply, Map<String, Object> result) {
        if (refusal("") == null) {
            return false;
        }
        try {
            reply.resolve(result);
        } catch (Throwable e) {
            // the React instance went away
        }
        return true;
    }

    /**
     * For a call that uses something that must be there (read, write, respond, notify, ...): true when the gate
     * refused it. The answer went out then.
     */
    private boolean refused(String stage, Reply reply) {
        BluetoothLeFailure refusal = refusal(stage);
        if (refusal == null) {
            return false;
        }
        try {
            reply.reject(refusal);
        } catch (Throwable e) {
            // the React instance went away
        }
        return true;
    }

    /**
     * What every call that uses the radio needs first: the module lives, the phone has Bluetooth LE, the user
     * gave the permission, Bluetooth is on, and the app is in front.
     */
    private void activate(final int id, final Runnable then) {
        BluetoothLeFailure refusal = refusal(stageOf(id));
        if (refusal != null) {
            fail(id, refusal);
            return;
        }
        if (!"poweredOn".equals(host.adapterState())) {
            fail(id, "POWERED_OFF", "Bluetooth is off");
            return;
        }
        lastAdapterState = "poweredOn";
        if (active) {
            then.run();
            return;
        }

        activationWaiters.add(new Waiter(id, then));
        if (activating) {
            return;
        }
        activating = true;
        final int started = generation;
        try {
            host.watch(new LifecycleAnswer() {
                @Override
                public void inFront(final boolean inFront) {
                    BluetoothLeCore.this.run(new Runnable() {
                        @Override
                        public void run() {
                            // a stop() in between has answered the calls that waited
                            if (generation != started || !activating) {
                                return;
                            }
                            activating = false;
                            List<Waiter> waiters = new ArrayList<>(activationWaiters);
                            activationWaiters.clear();
                            if (!inFront) {
                                host.unwatch();
                                for (Waiter waiter : waiters) {
                                    fail(waiter.id, BluetoothLeFailure.of("STOPPED", "The app is not in front", stageOf(waiter.id))
                                            .with("reason", "background"));
                                }
                                return;
                            }
                            active = true;
                            for (Waiter waiter : waiters) {
                                if (isOpen(waiter.id) && generation == started) {
                                    waiter.then.run();
                                }
                            }
                        }
                    });
                }
            });
        } catch (Throwable e) {
            activating = false;
            List<Waiter> waiters = new ArrayList<>(activationWaiters);
            activationWaiters.clear();
            for (Waiter waiter : waiters) {
                fail(waiter.id, e);
            }
        }
    }

    private String stageOf(int id) {
        Pending pending = pendings.get(id);
        return pending != null ? pending.stage : "";
    }

    /* Stop ==================================================================== */

    private void stop(String reason) {
        stop(reason, false);
    }

    /**
     * The one place where everything of the module ends. Every open call gets its answer here.
     * keepWatching (the user switched Bluetooth off): the look at the app and at the Bluetooth switch stays, so
     * that JS gets `stateChanged` when Bluetooth is on again. It goes with the next full stop (the app to the
     * background, stopAll, a reload).
     */
    private void stop(String reason, boolean keepWatching) {
        boolean hadWork = scan != null || !connections.isEmpty() || advertising || advertiseId != 0 || serverOpen;
        if (!keepWatching) {
            generation += 1;
        }

        // A permission question that is open stays open: the user answers it, and its answer says what the
        // user did (an answer made here would be the status of before the question). Only for a reload the
        // calls get the status of now: their JS goes away.
        if ("reload".equals(reason)) {
            answerPermission();
        }

        if (scan != null) {
            Scan old = scan;
            scan = null;
            cancel(old.timer);
            try {
                host.stopScan();
            } catch (Throwable e) {
                // Bluetooth is off, or the permission is gone: the scan is over
            }
            emit("scanStopped", map("scanId", old.scanId, "reason", reason, "error", null));
        }

        for (Map.Entry<String, Connection> entry : new ArrayList<>(connections.entrySet())) {
            Connection connection = entry.getValue();
            cancel(connection.disconnectTimer);
            release(entry.getKey());
            if (connection.state != CONNECTING) {
                emit("connectionState", map("deviceId", entry.getKey(), "state", "disconnected", "reason", reason, "error", null));
            }
        }
        connections.clear();
        if (scanStarted) {
            scanStarted = false;
            try {
                host.forgetDevices();
            } catch (Throwable e) {
                // the list goes with the module
            }
        }

        for (OpenRequest request : requests.values()) {
            cancel(request.timer);
            respond(request.centralId, request.token, BluetoothLeCodec.ATT_UNLIKELY_ERROR, 0, null);
        }
        requests.clear();
        if (advertising || advertiseId != 0) {
            try {
                host.stopAdvertising();
            } catch (Throwable e) {
                // the advertisement is over with the radio
            }
            if (advertising) {
                emit("advertisingStopped", map("reason", reason, "error", null));
            }
        }
        advertising = false;
        advertiseId = 0;
        holdNewLinks(0);
        if (serverOpen) {
            for (String centralId : centrals) {
                try {
                    host.releaseCentral(centralId);
                } catch (Throwable e) {
                    // closeServer() ends the link
                }
            }
            try {
                host.clearServices();
            } catch (Throwable e) {
                // closeServer() follows
            }
            try {
                host.closeServer();
            } catch (Throwable e) {
                // the Bluetooth service is gone
            }
        }
        serverOpen = false;
        addGoing = false;
        services.clear();
        serviceAdds.clear();
        subscriptions.clear();
        readCache.clear();
        for (PreparedWrite write : prepared.values()) {
            cancel(write.timer);
        }
        prepared.clear();
        droppedWrites.clear();
        centralMtu.clear();
        writeCommands.clear();
        centrals.clear();
        notifyJobs.clear();

        String code = "STOPPED";
        String message = "The module stopped everything";
        if ("poweredOff".equals(reason)) {
            code = "POWERED_OFF";
            message = "Bluetooth is off";
        }
        for (Integer id : new ArrayList<>(pendings.keySet())) {
            if (!permissionWaiters.contains(id)) {
                fail(id, BluetoothLeFailure.of(code, message, stageOf(id)).with("reason", reason));
            }
        }
        activationWaiters.clear();

        if (!keepWatching) {
            if (active || activating) {
                try {
                    host.unwatch();
                } catch (Throwable e) {
                    // nothing to watch any more
                }
            }
            active = false;
            activating = false;
        }

        // only when something ended: a call that found Bluetooth off is not "everything stopped"
        if (hadWork) {
            emit("stopped", map("reason", reason));
        }
    }

    /** disconnect() and close() of a connection that the module gives up. */
    private void release(String deviceId) {
        try {
            host.disconnect(deviceId);
        } catch (Throwable e) {
            // close() follows
        }
        try {
            host.close(deviceId);
        } catch (Throwable e) {
            // the Bluetooth service is gone
        }
    }

    public void stopAll(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (nothingCanRun(reply, map())) {
                    return;
                }
                stop("stopAll");
                reply.resolve(map());
            }
        });
    }

    /** The React Native module object goes away (reload). No event goes to the JS that is going away. */
    public void invalidate() {
        run(new Runnable() {
            @Override
            public void run() {
                ended = true;
                stop("reload");
            }
        });
    }

    /** The activity went out of sight. */
    public void onBackground() {
        run(new Runnable() {
            @Override
            public void run() {
                if (active || activating) {
                    stop("background");
                }
            }
        });
    }

    /** poweredOn, poweredOff. Comes only while the host watches. */
    public void onAdapterState(final String state) {
        run(new Runnable() {
            @Override
            public void run() {
                // Android sends "turning off" and "off": one change
                if ((!active && !activating) || state.equals(lastAdapterState)) {
                    return;
                }
                lastAdapterState = state;
                emit("stateChanged", map("adapterState", state, "poweredOn", "poweredOn".equals(state)));
                if (!"poweredOn".equals(state)) {
                    stop("poweredOff", true);
                }
            }
        });
    }

    /* State and permission ==================================================================== */

    /** Never fails and never shows the question. */
    public void getState(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                Map<String, Object> state = new LinkedHashMap<>();
                try {
                    String reason = host.unsupportedReason();
                    boolean supported = reason == null;
                    String adapterState = supported ? host.adapterState() : "unsupported";
                    state.put("supported", supported);
                    state.put("unsupportedReason", reason);
                    state.put("permission", supported ? permission() : "notSupported");
                    state.put("poweredOn", "unknown".equals(adapterState) || !supported ? null : "poweredOn".equals(adapterState));
                    state.put("adapterState", adapterState);
                    state.put("canAdvertise", supported ? host.canAdvertise() : null);
                } catch (Throwable e) {
                    state.put("supported", false);
                    state.put("unsupportedReason", "noHardware");
                    state.put("permission", "notSupported");
                    state.put("poweredOn", null);
                    state.put("adapterState", "unknown");
                    state.put("canAdvertise", null);
                }
                state.put("internalErrors", internalErrors);
                state.put("scanning", scan != null);
                state.put("advertising", advertising);
                List<String> connected = new ArrayList<>();
                for (Map.Entry<String, Connection> entry : connections.entrySet()) {
                    if (entry.getValue().state == CONNECTED) {
                        connected.add(entry.getKey());
                    }
                }
                state.put("connections", connected);
                state.put("services", new ArrayList<>(services.keySet()));
                reply.resolve(state);
            }
        });
    }

    public void getPermissionStatus(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                String status = "notSupported";
                try {
                    status = host.unsupportedReason() == null ? permission() : "notSupported";
                } catch (Throwable e) {
                    // no answer of the OS: not supported
                }
                reply.resolve(map("status", status));
            }
        });
    }

    /**
     * granted, denied, notDetermined. Android does not tell "never asked" from "refused": after an answer to the
     * question in the life of this object, "not granted" is "denied".
     */
    private String permission() {
        String status = host.permission();
        return !"granted".equals(status) && permissionAsked ? "denied" : status;
    }

    private Map<String, Object> permissionResult() {
        String status = permission();
        return map("status", status, "blocked", !"granted".equals(status) && permissionBlocked);
    }

    private void answerPermission() {
        List<Integer> waiting = new ArrayList<>(permissionWaiters);
        permissionWaiters.clear();
        for (Integer id : waiting) {
            Map<String, Object> result;
            try {
                result = permissionResult();
            } catch (Throwable e) {
                fail(id, e);
                continue;
            }
            settle(id, result);
        }
    }

    /** The ONE call that can show the permission question of the OS. */
    public void requestPermission(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                final int id = open("permission", reply);
                try {
                    if (ended) {
                        fail(id, BluetoothLeFailure.of("STOPPED", "The module is not in use any more", "permission").with("reason", "reload"));
                        return;
                    }
                    if (host.unsupportedReason() != null) {
                        settle(id, map("status", "notSupported", "blocked", true));
                        return;
                    }
                    if ("granted".equals(host.permission())) {
                        settle(id, map("status", "granted", "blocked", false));
                        return;
                    }
                    permissionWaiters.add(id);
                    if (questionGoing) {
                        // the question is on the screen: one answer for all
                        return;
                    }
                    questionGoing = true;
                    host.requestPermission(new PermissionAnswer() {
                        @Override
                        public void answer(final boolean granted, final boolean blocked, final boolean asked) {
                            BluetoothLeCore.this.run(new Runnable() {
                                @Override
                                public void run() {
                                    // The answer is a fact about the phone, not a piece of work of the module:
                                    // it is used also when the module stopped everything in the meantime.
                                    questionGoing = false;
                                    permissionAsked = permissionAsked || asked;
                                    permissionBlocked = !granted && blocked;
                                    answerPermission();
                                }
                            });
                        }

                        @Override
                        public void notInFront() {
                            BluetoothLeCore.this.run(new Runnable() {
                                @Override
                                public void run() {
                                    // the same answer as every call that needs the app in front
                                    questionGoing = false;
                                    List<Integer> waiting = new ArrayList<>(permissionWaiters);
                                    permissionWaiters.clear();
                                    for (Integer waiter : waiting) {
                                        fail(waiter, BluetoothLeFailure.of("STOPPED", "The app is not in front", "permission")
                                                .with("reason", "background"));
                                    }
                                }
                            });
                        }
                    });
                } catch (Throwable e) {
                    questionGoing = false;
                    permissionWaiters.remove((Integer) id);
                    fail(id, e);
                }
            }
        });
    }

    /* Central role: scan ==================================================================== */

    public void startScan(final List<String> serviceUuids, final boolean allowDuplicates, final int timeoutMs, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                final int id = open("scan", reply);
                final List<String> uuids = new ArrayList<>();
                for (String uuid : serviceUuids) {
                    String normal = BluetoothLeCodec.normalizeUuid(uuid);
                    if (normal == null) {
                        fail(id, "INVALID_OPTIONS", "serviceUuids is a list of 1 to 8 UUIDs");
                        return;
                    }
                    uuids.add(normal);
                }
                if (uuids.isEmpty() || uuids.size() > 8) {
                    fail(id, "INVALID_OPTIONS", "serviceUuids is a list of 1 to 8 UUIDs");
                    return;
                }
                final int limitMs = Math.max(1000, Math.min(300000, timeoutMs));

                activate(id, new Runnable() {
                    @Override
                    public void run() {
                        if (scan != null) {
                            fail(id, "BUSY", "A scan is going");
                            return;
                        }
                        try {
                            host.startScan(uuids, scanCounter + 1);
                        } catch (Throwable e) {
                            fail(id, e);
                            return;
                        }
                        scanStarted = true;
                        scanCounter += 1;
                        final Scan started = new Scan(scanCounter, allowDuplicates);
                        scan = started;
                        started.timer = later(new Runnable() {
                            @Override
                            public void run() {
                                if (scan == started) {
                                    endScan("timeout", null);
                                }
                            }
                        }, limitMs);
                        settle(id, map("scanId", started.scanId));
                    }
                });
            }
        });
    }

    private void endScan(String reason, @Nullable BluetoothLeFailure failure) {
        if (scan == null) {
            return;
        }
        Scan old = scan;
        scan = null;
        cancel(old.timer);
        try {
            host.stopScan();
        } catch (Throwable e) {
            // Bluetooth is off, or the permission is gone: the scan is over
        }
        emit("scanStopped", map("scanId", old.scanId, "reason", reason, "error", failure != null ? failure.toMap() : null));
    }

    public void stopScan(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (nothingCanRun(reply, map("stopped", false))) {
                    return;
                }
                boolean going = scan != null;
                endScan("stopped", null);
                reply.resolve(map("stopped", going));
            }
        });
    }

    /** The stack could not start the scan (Android reports it after startScan() returned). */
    public void onScanFailed(final int errorCode) {
        run(new Runnable() {
            @Override
            public void run() {
                endScan("failed", BluetoothLeFailure.ofNumber("scanFailure", errorCode, "scan"));
            }
        });
    }

    private void scanIsFull() {
        if (scan != null && !scan.full) {
            scan.full = true;
            emit("scanFull", map("scanId", scan.scanId, "maxDevices", MAX_SCAN_DEVICES));
        }
    }

    /**
     * The host has no place for one more device of the scan (its list has the same limit, see scanIsFull).
     * scanId: the scan that the host means. The call comes from another thread: the scan of this moment can be
     * a newer one, which is not full.
     */
    public void onScanListFull(final int scanId) {
        run(new Runnable() {
            @Override
            public void run() {
                if (scan != null && scan.scanId == scanId) {
                    scanIsFull();
                }
            }
        });
    }

    public void onScanResult(final String deviceId, final Advertisement advertisement, final int rssi) {
        run(new Runnable() {
            @Override
            public void run() {
                if (scan == null) {
                    return;
                }
                long now = host.now();
                String signature = advertisement.signature();
                String before = scan.signatures.get(deviceId);
                if (before == null) {
                    // A sender can use a new address for each packet: the number of devices of a scan has a limit.
                    // JS is told one time: a device that starts to advertise now gives no event in THIS scan, and
                    // only a new scan finds it.
                    if (scan.signatures.size() >= MAX_SCAN_DEVICES) {
                        scanIsFull();
                        return;
                    }
                } else {
                    // Android reports a device again and again. Without allowDuplicates only a report with
                    // other data (the scan response came) goes to JS.
                    if (before.equals(signature) && !scan.allowDuplicates) {
                        return;
                    }
                    // One event of a device in DUPLICATE_INTERVAL_MS, also when its data changes with each
                    // packet. The first events of a device are free: the scan response comes right after the
                    // advertisement.
                    Integer count = scan.counts.get(deviceId);
                    Long at = scan.times.get(deviceId);
                    if (count != null && count >= SCAN_FIRST_EVENTS && at != null && now - at < DUPLICATE_INTERVAL_MS) {
                        // not written down: the next report after the interval goes out with the data of then
                        return;
                    }
                }
                // and all devices together: many devices that each keep to their own limit
                if (now - scan.windowStart >= 1000) {
                    scan.windowStart = now;
                    scan.windowCount = 0;
                }
                if (scan.windowCount >= MAX_SCAN_EVENTS_PER_SECOND) {
                    return;
                }
                scan.windowCount += 1;
                Integer sent = scan.counts.get(deviceId);
                scan.counts.put(deviceId, sent == null ? 1 : Math.min(sent + 1, SCAN_FIRST_EVENTS));
                scan.signatures.put(deviceId, signature);
                scan.times.put(deviceId, now);
                emit("scanResult", map(
                        "scanId", scan.scanId,
                        "deviceId", deviceId,
                        "localName", advertisement.localName,
                        "serviceUuids", new ArrayList<>(advertisement.serviceUuids),
                        "serviceData", new LinkedHashMap<String, Object>(advertisement.serviceData),
                        "manufacturerData", advertisement.manufacturerData,
                        "rssi", rssi,
                        "txPower", advertisement.txPower,
                        "connectable", advertisement.connectable));
            }
        });
    }

    /* Central role: connection ==================================================================== */

    public void connect(final String deviceId, final int timeoutMs, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                final int id = open("connect", reply);
                final int limitMs = Math.max(1000, Math.min(60000, timeoutMs));
                activate(id, new Runnable() {
                    @Override
                    public void run() {
                        Connection existing = connections.get(deviceId);
                        if (existing != null) {
                            if (existing.state == CONNECTED) {
                                settle(id, map("deviceId", deviceId, "mtu", existing.mtu));
                            } else {
                                fail(id, "BUSY", "A connect or a disconnect of this device is going");
                            }
                            return;
                        }
                        if (connections.size() >= MAX_CONNECTIONS) {
                            fail(id, BluetoothLeFailure.of("BUSY", "Too many connections", "connect").with("maxConnections", MAX_CONNECTIONS));
                            return;
                        }
                        try {
                            if (!host.connect(deviceId)) {
                                fail(id, "NOT_FOUND", "The device is not known: scan first");
                                return;
                            }
                        } catch (Throwable e) {
                            fail(id, e);
                            return;
                        }
                        final Connection connection = new Connection();
                        connection.connectId = id;
                        connections.put(deviceId, connection);
                        limit(id, limitMs, new Runnable() {
                            @Override
                            public void run() {
                                if (connections.get(deviceId) == connection) {
                                    connections.remove(deviceId);
                                    release(deviceId);
                                }
                            }
                        });
                    }
                });
            }
        });
    }

    /**
     * The state of a connection of the central role changed (BluetoothGattCallback.onConnectionStateChange).
     * status: the GATT status (0 = success; Android gives 133 and others for a connection that failed or broke).
     */
    public void onConnectionState(final String deviceId, final int status, final boolean connected) {
        run(new Runnable() {
            @Override
            public void run() {
                Connection connection = connections.get(deviceId);
                if (connection == null) {
                    // a connect that was given up: its object is closed already
                    return;
                }
                if (connected && status == 0) {
                    if (connection.state != CONNECTING) {
                        return;
                    }
                    connection.state = CONNECTED;
                    emit("connectionState", map("deviceId", deviceId, "state", "connected", "reason", null, "error", null));
                    settle(connection.connectId, map("deviceId", deviceId, "mtu", connection.mtu));
                    return;
                }

                // The connection is over, or it was never made. Android wants close() after every end, or the
                // phone runs out of connection objects.
                connections.remove(deviceId);
                cancel(connection.disconnectTimer);
                try {
                    host.close(deviceId);
                } catch (Throwable e) {
                    // the Bluetooth service is gone
                }

                if (connection.state == CONNECTING) {
                    if (status != 0) {
                        fail(connection.connectId, BluetoothLeFailure.ofNumber("gattStatus", status, "connect"));
                    } else {
                        fail(connection.connectId, "CONNECT_FAILED", "The connection could not be made");
                    }
                    return;
                }

                boolean local = connection.state == DISCONNECTING;
                BluetoothLeFailure failure = !local && status != 0 ? BluetoothLeFailure.ofNumber("gattStatus", status, "connection") : null;
                failOperations(connection, failure);
                emit("connectionState", map(
                        "deviceId", deviceId, "state", "disconnected", "reason", local ? "local" : "remote",
                        "error", failure != null ? failure.toMap() : null));
                for (Integer id : connection.disconnectIds) {
                    settle(id, map("disconnected", true));
                }
            }
        });
    }

    private void failOperations(Connection connection, @Nullable BluetoothLeFailure cause) {
        List<Operation> all = new ArrayList<>();
        if (connection.current != null) {
            all.add(connection.current);
        }
        all.addAll(connection.waiting);
        connection.current = null;
        connection.waiting.clear();
        for (Operation operation : all) {
            BluetoothLeFailure failure = BluetoothLeFailure.of("DISCONNECTED", "The connection ended", stageOf(operation.id));
            if (cause != null) {
                failure.with("gattStatus", cause.facts.get("gattStatus"));
            }
            fail(operation.id, failure);
        }
    }

    public void disconnect(final String deviceId, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (nothingCanRun(reply, map("disconnected", false))) {
                    return;
                }
                final int id = open("disconnect", reply);
                final Connection connection = connections.get(deviceId);
                if (connection == null) {
                    settle(id, map("disconnected", false));
                    return;
                }
                if (connection.state == CONNECTING) {
                    // never connected: no event
                    connections.remove(deviceId);
                    release(deviceId);
                    fail(connection.connectId, "DISCONNECTED", "disconnect() during the connect");
                    settle(id, map("disconnected", true));
                    return;
                }
                connection.disconnectIds.add(id);
                if (connection.state != CONNECTED) {
                    return;
                }
                connection.state = DISCONNECTING;
                failOperations(connection, null);
                // The same device can be a central of the GATT server of this module, on the same radio link.
                // It had no hold while this connection held the link (knowCentral); it gets one now, so that
                // the link stays for the server after this connection lets go of it.
                if (centrals.contains(deviceId)) {
                    try {
                        host.holdCentral(deviceId);
                    } catch (Throwable e) {
                        // the link is going
                    }
                }
                try {
                    host.disconnect(deviceId);
                } catch (Throwable e) {
                    // the time limit below ends it
                }
                // the stack reports the end; do not let JS wait for ever when it does not
                connection.disconnectTimer = later(new Runnable() {
                    @Override
                    public void run() {
                        if (connections.get(deviceId) == connection) {
                            onConnectionState(deviceId, 0, false);
                        }
                    }
                }, DISCONNECT_TIMEOUT_MS);
            }
        });
    }

    /* Central role: one operation at a time for each connection ==================================================== */

    private void enqueue(String deviceId, Operation operation) {
        Connection connection = connections.get(deviceId);
        if (connection == null || connection.state != CONNECTED) {
            fail(operation.id, "NOT_CONNECTED", "No connection to this device");
            return;
        }
        connection.waiting.add(operation);
        pump(deviceId);
    }

    private void pump(final String deviceId) {
        final Connection connection = connections.get(deviceId);
        if (connection == null || connection.state != CONNECTED) {
            return;
        }
        while (connection.current == null && !connection.waiting.isEmpty()) {
            final Operation operation = connection.waiting.remove(0);
            if (!isOpen(operation.id)) {
                continue;
            }
            connection.current = operation;
            boolean manyPackets = operation.kind == OP_READ
                    || (operation.kind == OP_WRITE && operation.flag && operation.value.length > connection.mtu - 3);
            limit(operation.id, manyPackets ? LONG_OPERATION_TIMEOUT_MS : OPERATION_TIMEOUT_MS, new Runnable() {
                @Override
                public void run() {
                    endAfterTimeout(deviceId, connection);
                }
            });
            start(deviceId, connection, operation);
        }
    }

    /**
     * The stack gave no answer for an operation. Its answer can still come, and the stack does not say for which
     * call an answer is: with the next operation started, a late answer would be taken as the answer of that
     * one, and every answer after it would be one behind. So the connection ends here (close() makes sure that
     * no answer of it comes any more), and JS is told.
     */
    private void endAfterTimeout(String deviceId, Connection connection) {
        if (connections.get(deviceId) != connection) {
            return;
        }
        connections.remove(deviceId);
        cancel(connection.disconnectTimer);
        // the device can be a central of the GATT server on the same radio link: the link stays for that
        if (centrals.contains(deviceId)) {
            try {
                host.holdCentral(deviceId);
            } catch (Throwable e) {
                // the link is going
            }
        }
        release(deviceId);
        connection.current = null;
        List<Operation> waiting = new ArrayList<>(connection.waiting);
        connection.waiting.clear();
        for (Operation operation : waiting) {
            fail(operation.id, BluetoothLeFailure.of("DISCONNECTED", "The connection ended", stageOf(operation.id)).with("reason", "timeout"));
        }
        emit("connectionState", map("deviceId", deviceId, "state", "disconnected", "reason", "timeout", "error", null));
        for (Integer id : connection.disconnectIds) {
            settle(id, map("disconnected", true));
        }
    }

    /** The operation has its answer: the next one can go. */
    private void finish(String deviceId, Operation operation) {
        Connection connection = connections.get(deviceId);
        if (connection != null && connection.current == operation) {
            connection.current = null;
            pump(deviceId);
        }
    }

    private static boolean knows(Connection connection, Operation operation) {
        Service service = connection.services.get(operation.service);
        return service != null && service.find(operation.characteristic) != null;
    }

    private void start(String deviceId, Connection connection, Operation operation) {
        boolean taken;
        try {
            switch (operation.kind) {
                case OP_DISCOVER:
                    taken = host.discoverServices(deviceId);
                    break;
                case OP_RSSI:
                    taken = host.readRssi(deviceId);
                    break;
                case OP_MTU:
                    taken = host.requestMtu(deviceId, operation.mtu);
                    break;
                case OP_READ:
                    taken = knows(connection, operation) && host.read(deviceId, operation.service, operation.characteristic);
                    break;
                case OP_NOTIFY:
                    taken = knows(connection, operation)
                            && host.setNotify(deviceId, operation.service, operation.characteristic, operation.flag);
                    break;
                case OP_WRITE:
                    if (!operation.flag && operation.value.length > connection.mtu - 3) {
                        // Android cuts a longer value without a word
                        fail(operation.id, BluetoothLeFailure.of("VALUE_TOO_LONG", "A write without response is one packet", "write")
                                .with("maxLength", connection.mtu - 3));
                        finish(deviceId, operation);
                        return;
                    }
                    taken = knows(connection, operation)
                            && host.write(deviceId, operation.service, operation.characteristic, operation.value, operation.flag);
                    break;
                default:
                    taken = false;
            }
        } catch (Throwable e) {
            fail(operation.id, e);
            finish(deviceId, operation);
            return;
        }
        if (!taken) {
            boolean generic = operation.kind == OP_DISCOVER || operation.kind == OP_RSSI || operation.kind == OP_MTU;
            if (generic) {
                fail(operation.id, "FAILED", "The Bluetooth stack did not take the call");
            } else if (!knows(connection, operation)) {
                fail(operation.id, "NOT_FOUND", "The service or characteristic is not known: discover first");
            } else {
                fail(operation.id, "FAILED", "The Bluetooth stack did not take the call");
            }
            finish(deviceId, operation);
        }
    }

    /**
     * The operation of this moment when it is of this kind (and for this characteristic). An operation that ran
     * out of time ended its connection (endAfterTimeout): its late answer finds no connection here.
     */
    @Nullable
    private Operation current(String deviceId, int kind, @Nullable String service, @Nullable String characteristic) {
        Connection connection = connections.get(deviceId);
        if (connection == null || connection.current == null) {
            return null;
        }
        Operation operation = connection.current;
        if (operation.kind != kind || !isOpen(operation.id)) {
            return null;
        }
        if (service != null && characteristic != null
                && (!operation.service.equals(service) || !operation.characteristic.equals(characteristic))) {
            return null;
        }
        return operation;
    }

    private void done(String deviceId, Operation operation, int status, Map<String, Object> result) {
        if (status == 0) {
            settle(operation.id, result);
        } else {
            failNumber(operation.id, "gattStatus", status);
        }
        finish(deviceId, operation);
    }

    public void onServicesDiscovered(final String deviceId, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                Connection connection = connections.get(deviceId);
                Operation operation = current(deviceId, OP_DISCOVER, null, null);
                if (connection == null || operation == null) {
                    return;
                }
                if (status != 0) {
                    done(deviceId, operation, status, map());
                    return;
                }
                List<Service> found;
                try {
                    found = host.services(deviceId);
                } catch (Throwable e) {
                    fail(operation.id, e);
                    finish(deviceId, operation);
                    return;
                }
                List<Object> body = new ArrayList<>();
                connection.services.clear();
                for (Service service : found) {
                    connection.services.put(service.uuid, service);
                    if (!operation.serviceUuids.isEmpty() && !operation.serviceUuids.contains(service.uuid)) {
                        continue;
                    }
                    List<Object> characteristics = new ArrayList<>();
                    for (Characteristic characteristic : service.characteristics) {
                        characteristics.add(map("uuid", characteristic.uuid, "properties", new ArrayList<>(characteristic.properties)));
                    }
                    body.add(map("uuid", service.uuid, "characteristics", characteristics));
                }
                done(deviceId, operation, 0, map("services", body));
            }
        });
    }

    /** The peer changed its services (BluetoothGattCallback.onServiceChanged, Android 12 and later). */
    public void onServicesChanged(final String deviceId) {
        run(new Runnable() {
            @Override
            public void run() {
                Connection connection = connections.get(deviceId);
                if (connection != null && connection.state == CONNECTED) {
                    // what was discovered is of no use: JS must discover again
                    connection.services.clear();
                    connection.subscribed.clear();
                    emit("servicesChanged", map("deviceId", deviceId));
                }
            }
        });
    }

    public void onCharacteristicRead(final String deviceId, final String service, final String characteristic, @Nullable final byte[] value, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                Operation operation = current(deviceId, OP_READ, service, characteristic);
                if (operation != null) {
                    done(deviceId, operation, status, map("value", BluetoothLeCodec.toHex(value)));
                }
            }
        });
    }

    public void onCharacteristicWrite(final String deviceId, final String service, final String characteristic, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                Operation operation = current(deviceId, OP_WRITE, service, characteristic);
                if (operation != null) {
                    done(deviceId, operation, status, map());
                }
            }
        });
    }

    /** A notification or an indication. */
    public void onCharacteristicChanged(final String deviceId, final String service, final String characteristic, @Nullable final byte[] value) {
        run(new Runnable() {
            @Override
            public void run() {
                Connection connection = connections.get(deviceId);
                if (connection == null || !connection.subscribed.contains(service + "|" + characteristic)) {
                    return;
                }
                // A peer can send notifications as fast as the radio goes. Above the limit they are dropped,
                // which the protocol allows (a notification has no answer).
                long now = host.now();
                if (now - connection.valueWindowStart >= 1000) {
                    connection.valueWindowStart = now;
                    connection.valueWindowCount = 0;
                }
                if (connection.valueWindowCount >= MAX_VALUES_PER_SECOND) {
                    // JS is told, one time for each second in which values were dropped: what it has can be old
                    // (the last value of a burst), or a value in several notifications can have a hole.
                    connection.valuesDropped += 1;
                    if (connection.valuesDropped == 1) {
                        final Connection dropping = connection;
                        later(new Runnable() {
                            @Override
                            public void run() {
                                if (connections.get(deviceId) == dropping && dropping.valuesDropped > 0) {
                                    emit("valuesDropped", map("deviceId", deviceId, "count", dropping.valuesDropped));
                                    dropping.valuesDropped = 0;
                                }
                            }
                        }, 1000 - (now - connection.valueWindowStart));
                    }
                    return;
                }
                connection.valueWindowCount += 1;
                emit("valueChanged", map(
                        "deviceId", deviceId, "service", service, "characteristic", characteristic,
                        "value", BluetoothLeCodec.toHex(value)));
            }
        });
    }

    /** The write of the "client characteristic configuration" of setNotify has its answer. */
    public void onNotifyState(final String deviceId, final String service, final String characteristic, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                Connection connection = connections.get(deviceId);
                Operation operation = current(deviceId, OP_NOTIFY, service, characteristic);
                if (connection == null || operation == null) {
                    return;
                }
                if (status == 0) {
                    String key = service + "|" + characteristic;
                    if (operation.flag) {
                        connection.subscribed.add(key);
                    } else {
                        connection.subscribed.remove(key);
                    }
                }
                done(deviceId, operation, status, map());
            }
        });
    }

    public void onMtuChanged(final String deviceId, final int mtu, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                Connection connection = connections.get(deviceId);
                if (connection == null) {
                    return;
                }
                if (status == 0) {
                    // the peer can ask for another MTU too: the value is for the connection
                    connection.mtu = mtu;
                }
                Operation operation = current(deviceId, OP_MTU, null, null);
                if (operation != null) {
                    done(deviceId, operation, status, map("mtu", connection.mtu));
                }
            }
        });
    }

    public void onRssi(final String deviceId, final int rssi, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                Operation operation = current(deviceId, OP_RSSI, null, null);
                if (operation != null) {
                    done(deviceId, operation, status, map("rssi", rssi));
                }
            }
        });
    }

    public void discover(final String deviceId, final List<String> serviceUuids, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("discover", reply)) {
                    return;
                }
                int id = open("discover", reply);
                Operation operation = new Operation(id, OP_DISCOVER);
                List<String> uuids = new ArrayList<>();
                for (String uuid : serviceUuids) {
                    String normal = BluetoothLeCodec.normalizeUuid(uuid);
                    if (normal == null) {
                        fail(id, "INVALID_VALUE", "serviceUuids is a list of UUIDs");
                        return;
                    }
                    uuids.add(normal);
                }
                operation.serviceUuids = uuids;
                enqueue(deviceId, operation);
            }
        });
    }

    @Nullable
    private Operation characteristicOperation(int id, int kind, String service, String characteristic) {
        String serviceUuid = BluetoothLeCodec.normalizeUuid(service);
        String characteristicUuid = BluetoothLeCodec.normalizeUuid(characteristic);
        if (serviceUuid == null || characteristicUuid == null) {
            fail(id, "INVALID_VALUE", "Not a UUID");
            return null;
        }
        Operation operation = new Operation(id, kind);
        operation.service = serviceUuid;
        operation.characteristic = characteristicUuid;
        return operation;
    }

    public void read(final String deviceId, final String service, final String characteristic, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("read", reply)) {
                    return;
                }
                Operation operation = characteristicOperation(open("read", reply), OP_READ, service, characteristic);
                if (operation != null) {
                    enqueue(deviceId, operation);
                }
            }
        });
    }

    public void write(final String deviceId, final String service, final String characteristic, final String valueHex, final boolean withResponse, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("write", reply)) {
                    return;
                }
                int id = open("write", reply);
                byte[] value = BluetoothLeCodec.fromHex(valueHex);
                if (value == null) {
                    fail(id, "INVALID_VALUE", "The value is not hex");
                    return;
                }
                if (value.length > BluetoothLeCodec.MAX_VALUE_BYTES) {
                    fail(id, BluetoothLeFailure.of("VALUE_TOO_LONG", "The value is too long", "write")
                            .with("maxLength", BluetoothLeCodec.MAX_VALUE_BYTES));
                    return;
                }
                Operation operation = characteristicOperation(id, OP_WRITE, service, characteristic);
                if (operation != null) {
                    operation.value = value;
                    operation.flag = withResponse;
                    enqueue(deviceId, operation);
                }
            }
        });
    }

    public void setNotify(final String deviceId, final String service, final String characteristic, final boolean enabled, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("subscribe", reply)) {
                    return;
                }
                Operation operation = characteristicOperation(open("subscribe", reply), OP_NOTIFY, service, characteristic);
                if (operation != null) {
                    operation.flag = enabled;
                    enqueue(deviceId, operation);
                }
            }
        });
    }

    public void requestMtu(final String deviceId, final int mtu, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("mtu", reply)) {
                    return;
                }
                Operation operation = new Operation(open("mtu", reply), OP_MTU);
                operation.mtu = Math.max(23, Math.min(517, mtu));
                enqueue(deviceId, operation);
            }
        });
    }

    public void readRssi(final String deviceId, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("rssi", reply)) {
                    return;
                }
                enqueue(deviceId, new Operation(open("rssi", reply), OP_RSSI));
            }
        });
    }

    /* Peripheral role: services and advertisement ==================================================== */

    private static final List<String> PROPERTIES = Arrays.asList("read", "write", "writeWithoutResponse", "notify", "indicate");

    private static boolean isValid(Service service) {
        if (BluetoothLeCodec.normalizeUuid(service.uuid) == null || service.characteristics.isEmpty() || service.characteristics.size() > 16) {
            return false;
        }
        Set<String> seen = new HashSet<>();
        for (Characteristic characteristic : service.characteristics) {
            if (BluetoothLeCodec.normalizeUuid(characteristic.uuid) == null || !seen.add(characteristic.uuid)
                    || characteristic.properties.isEmpty() || !PROPERTIES.containsAll(characteristic.properties)) {
                return false;
            }
            if (characteristic.value != null
                    && (characteristic.value.length > BluetoothLeCodec.MAX_VALUE_BYTES || !characteristic.properties.contains("read"))) {
                return false;
            }
        }
        return true;
    }

    /** service: UUIDs in the 128 bit upper case form (BluetoothLeModule makes them so); null = not valid */
    public void addService(@Nullable final Service service, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                final int id = open("addService", reply);
                if (service == null || !isValid(service)) {
                    fail(id, "INVALID_OPTIONS", "The service is not valid");
                    return;
                }
                activate(id, new Runnable() {
                    @Override
                    public void run() {
                        boolean adding = false;
                        for (Object[] waiting : serviceAdds) {
                            adding = adding || ((Service) waiting[1]).uuid.equals(service.uuid);
                        }
                        if (services.containsKey(service.uuid) || adding) {
                            fail(id, "BUSY", "A service with this UUID is there already");
                            return;
                        }
                        if (services.size() + serviceAdds.size() >= MAX_SERVICES) {
                            fail(id, BluetoothLeFailure.of("BUSY", "Too many services", "addService").with("maxServices", MAX_SERVICES));
                            return;
                        }
                        if (!serverOpen) {
                            try {
                                host.openServer();
                            } catch (Throwable e) {
                                fail(id, e);
                                return;
                            }
                            serverOpen = true;
                        }
                        serviceAdds.add(new Object[]{id, service});
                        pumpAdds();
                    }
                });
            }
        });
    }

    /** Android takes one addService at a time: the next one goes after onServiceAdded. */
    private void pumpAdds() {
        pumpAddsOnly();
        // an add that failed can leave a server with nothing in it
        closeServerWhenNothingIsOffered();
    }

    private void pumpAddsOnly() {
        while (!addGoing && !serviceAdds.isEmpty()) {
            final Object[] first = serviceAdds.get(0);
            final int id = (Integer) first[0];
            if (!isOpen(id)) {
                serviceAdds.remove(0);
                continue;
            }
            boolean taken;
            try {
                taken = host.addService((Service) first[1]);
            } catch (Throwable e) {
                serviceAdds.remove(0);
                fail(id, e);
                continue;
            }
            if (!taken) {
                serviceAdds.remove(0);
                fail(id, "FAILED", "The Bluetooth stack did not take the service");
                continue;
            }
            addGoing = true;
            limit(id, OPERATION_TIMEOUT_MS, new Runnable() {
                @Override
                public void run() {
                    if (!serviceAdds.isEmpty() && serviceAdds.get(0) == first) {
                        serviceAdds.remove(0);
                        addGoing = false;
                        pumpAdds();
                    }
                }
            });
        }
    }

    public void onServiceAdded(final String uuid, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                if (!addGoing || serviceAdds.isEmpty()) {
                    return;
                }
                Object[] first = serviceAdds.get(0);
                Service service = (Service) first[1];
                if (!service.uuid.equals(uuid)) {
                    return;
                }
                serviceAdds.remove(0);
                addGoing = false;
                int id = (Integer) first[0];
                if (status != 0) {
                    failNumber(id, "gattStatus", status);
                } else if (isOpen(id)) {
                    services.put(uuid, service);
                    settle(id, map());
                }
                pumpAdds();
            }
        });
    }

    public void removeAllServices(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (nothingCanRun(reply, map())) {
                    return;
                }
                for (OpenRequest request : requests.values()) {
                    cancel(request.timer);
                    respond(request.centralId, request.token, BluetoothLeCodec.ATT_UNLIKELY_ERROR, 0, null);
                }
                requests.clear();
                for (Object[] waiting : new ArrayList<>(serviceAdds)) {
                    fail((Integer) waiting[0], BluetoothLeFailure.of("STOPPED", "The services were removed", "addService")
                            .with("reason", "removeAllServices"));
                }
                for (NotifyJob job : new ArrayList<>(notifyJobs)) {
                    fail(job.id, "NOT_SUBSCRIBED", "The services were removed");
                }
                serviceAdds.clear();
                addGoing = false;
                notifyJobs.clear();
                services.clear();
                readCache.clear();
                for (String centralId : new ArrayList<>(prepared.keySet())) {
                    dropPrepared(centralId);
                }
                droppedWrites.clear();
                if (serverOpen) {
                    try {
                        host.clearServices();
                    } catch (Throwable e) {
                        // the server is gone with the radio
                    }
                }
                // Nothing is offered any more: the server does not stay open (its callback would go on to tell
                // about every link of the phone). Each central goes with it: JS gets `subscriptionChanged` (not
                // subscribed) for what it listened to, then `centralConnection` (not connected).
                closeServerWhenNothingIsOffered();
                subscriptions.clear();
                reply.resolve(map());
            }
        });
    }

    /**
     * holdMs (the option holdNewConnectionsMs), 0 = off: while this advertisement is on, the module takes hold of
     * every new link at once, for holdMs at most. A link that made a request in that time is a central and
     * keeps its hold; a link that made none loses it, at the end of the time or with the advertisement. See
     * holdNewLink.
     */
    public void startAdvertising(final String serviceUuid, @Nullable final String nameHex, final int holdMs, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                final int id = open("advertise", reply);
                final String uuid = BluetoothLeCodec.normalizeUuid(serviceUuid);
                final byte[] name = nameHex != null ? BluetoothLeCodec.fromHex(nameHex) : null;
                if (uuid == null || (nameHex != null && (name == null || name.length == 0 || name.length > MAX_LOCAL_NAME_BYTES))) {
                    fail(id, "INVALID_OPTIONS", "serviceUuid is a UUID, localName is text of 1 to 13 bytes");
                    return;
                }
                if (holdMs < 0 || holdMs > MAX_HOLD_NEW_CONNECTIONS_MS) {
                    fail(id, "INVALID_OPTIONS", "holdNewConnectionsMs is 0 to " + MAX_HOLD_NEW_CONNECTIONS_MS);
                    return;
                }
                activate(id, new Runnable() {
                    @Override
                    public void run() {
                        if (advertising || advertiseId != 0) {
                            fail(id, "BUSY", "An advertisement is going");
                            return;
                        }
                        try {
                            if (Boolean.FALSE.equals(host.canAdvertise())) {
                                fail(id, "ADVERTISE_NOT_SUPPORTED", "This phone cannot advertise");
                                return;
                            }
                            host.startAdvertising(uuid, name);
                        } catch (Throwable e) {
                            fail(id, e);
                            return;
                        }
                        advertiseId = id;
                        // from now: a central can connect before the stack says "started"
                        holdNewLinks(holdMs);
                        limit(id, OPERATION_TIMEOUT_MS, new Runnable() {
                            @Override
                            public void run() {
                                if (advertiseId == id) {
                                    advertiseId = 0;
                                    holdNewLinks(0);
                                    try {
                                        host.stopAdvertising();
                                    } catch (Throwable e) {
                                        // it never started
                                    }
                                }
                            }
                        });
                    }
                });
            }
        });
    }

    /** errorCode 0 = the advertisement is on (AdvertiseCallback.onStartSuccess); else onStartFailure. */
    public void onAdvertiseStarted(final int errorCode) {
        run(new Runnable() {
            @Override
            public void run() {
                if (advertiseId == 0) {
                    return;
                }
                int id = advertiseId;
                advertiseId = 0;
                if (errorCode != 0) {
                    holdNewLinks(0);
                    failNumber(id, "advertiseFailure", errorCode);
                    return;
                }
                advertising = true;
                settle(id, map());
            }
        });
    }

    public void stopAdvertising(final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (nothingCanRun(reply, map("stopped", false))) {
                    return;
                }
                boolean going = advertising;
                boolean starting = advertiseId != 0;
                if (starting) {
                    int id = advertiseId;
                    advertiseId = 0;
                    fail(id, BluetoothLeFailure.of("STOPPED", "stopAdvertising() during the start", "advertise").with("reason", "stopAdvertising"));
                }
                advertising = false;
                // no hold for a link that comes from now on, and the holds of links without a request go
                holdNewLinks(0);
                if (going || starting) {
                    try {
                        host.stopAdvertising();
                    } catch (Throwable e) {
                        // the advertisement is over with the radio
                    }
                }
                if (going) {
                    emit("advertisingStopped", map("reason", "stopped", "error", null));
                }
                reply.resolve(map("stopped", going));
            }
        });
    }

    /* Peripheral role: the centrals ==================================================================== */

    /**
     * A central of this module is a device that made a request to a characteristic or a descriptor of this
     * module. NOT every device with a link: the server callback of Android tells about every Bluetooth LE link
     * of the phone while a server is open (a link that this phone made as a central, a link of another app such
     * as a watch). For such a link the module reports nothing, holds nothing and keeps no state.
     */
    private void knowCentral(String centralId) {
        if (!serverOpen || !centrals.add(centralId)) {
            return;
        }
        // A link that only a GATT server uses is ended by Android after a short time without traffic: the hold
        // keeps it. Not for a device that this module is connected to as a central: that connection holds the
        // link. When that connection ends by the module (disconnect(), an operation with no answer), the hold is
        // taken then. A connection that is not made yet, or that is going, holds nothing.
        Connection own = connections.get(centralId);
        // The hold of holdNewConnectionsMs, when it has one, is its hold from now on: only its timer goes. The
        // host makes one hold for a device, also when it is asked two times.
        cancel(earlyHolds.remove(centralId));
        if (own == null || own.state != CONNECTED) {
            try {
                host.holdCentral(centralId);
            } catch (Throwable e) {
                // the central is gone again, or the permission
            }
        }
        emit("centralConnection", map("centralId", centralId, "connected", true));
    }

    /* Peripheral role: the hold of a new link (holdNewConnectionsMs) ==================================== */

    /**
     * The option of the advertisement that starts (ms > 0), or its end (0): the advertisement stopped, did not
     * start, or the module stops. At the end every hold of a link that made no request is let go.
     */
    private void holdNewLinks(int ms) {
        boolean was = holdNewMs > 0;
        holdNewMs = ms;
        if (was != ms > 0) {
            try {
                host.watchNewLinks(ms > 0);
            } catch (Throwable e) {
                // the Bluetooth service is gone
            }
        }
        if (ms <= 0) {
            dropEarlyHolds();
        }
    }

    /**
     * A new link while an advertisement with holdNewConnectionsMs is on. Android 14 ends a link that only a
     * GATT server uses 1 second after it was made; a central that makes its first request later than that
     * meets a link that is down. With the option the module holds the new link at once, for the time of the
     * option at most. NOT a central yet: no event, no state for JS. The cost, and the reason that it is an
     * option: the callback comes for every Bluetooth LE link of the phone, so this hold is also taken on a
     * link of another app (a watch) and on the link of a stranger, for that time.
     */
    private void holdNewLink(final String deviceId, final Object link) {
        if (centrals.contains(deviceId) || earlyHolds.containsKey(deviceId)) {
            return;
        }
        // not: a device that this module connects to as a central (that connection holds the link), more
        // than the limit at the same time
        if (!serverOpen || connections.containsKey(deviceId) || earlyHolds.size() >= MAX_EARLY_HOLDS) {
            return;
        }
        try {
            // only a hold that the host made is counted and gets a time
            if (!host.holdNewLink(deviceId, link)) {
                return;
            }
        } catch (Throwable e) {
            forgetNewLink(deviceId);
            return;
        }
        earlyHolds.put(deviceId, later(new Runnable() {
            @Override
            public void run() {
                // no request in the time: the link is not held any more
                if (earlyHolds.remove(deviceId) != null && !centrals.contains(deviceId)) {
                    forgetNewLink(deviceId);
                }
            }
        }, holdNewMs));
    }

    private void forgetNewLink(String deviceId) {
        try {
            host.releaseCentral(deviceId);
        } catch (Throwable e) {
            // the link is gone already
        }
    }

    private void dropEarlyHolds() {
        for (Map.Entry<String, Cancel> entry : new ArrayList<>(earlyHolds.entrySet())) {
            cancel(entry.getValue());
            if (!centrals.contains(entry.getKey())) {
                forgetNewLink(entry.getKey());
            }
        }
        earlyHolds.clear();
    }

    /** Everything the module has of a central. */
    private void forgetCentral(String centralId) {
        if (!centrals.remove(centralId)) {
            return;
        }
        // what this central left open
        for (Iterator<Map.Entry<Integer, OpenRequest>> it = requests.entrySet().iterator(); it.hasNext(); ) {
            OpenRequest request = it.next().getValue();
            if (request.centralId.equals(centralId)) {
                cancel(request.timer);
                it.remove();
            }
        }
        dropPrepared(centralId);
        droppedWrites.remove(centralId);
        centralMtu.remove(centralId);
        writeCommands.remove(centralId);
        for (Iterator<String> it = readCache.keySet().iterator(); it.hasNext(); ) {
            if (it.next().startsWith(centralId + "|")) {
                it.remove();
            }
        }
        for (Map.Entry<String, Set<String>> entry : subscriptions.entrySet()) {
            if (entry.getValue().remove(centralId)) {
                String[] key = entry.getKey().split("\\|");
                emit("subscriptionChanged", map(
                        "centralId", centralId, "service", key[0], "characteristic", key[1], "subscribed", false,
                        "maxUpdateLength", DEFAULT_MTU - 3));
            }
        }
        try {
            host.releaseCentral(centralId);
        } catch (Throwable e) {
            // the link is gone already
        }
        emit("centralConnection", map("centralId", centralId, "connected", false));
        // a notification that waited for this central goes on with the next one
        if (!notifyJobs.isEmpty() && centralId.equals(notifyJobs.get(0).waitingFor)) {
            notifyJobs.get(0).waitingFor = null;
            pumpNotify();
        }
    }

    /**
     * BluetoothGattServerCallback.onConnectionStateChange. It comes for every Bluetooth LE link of the phone. A
     * new link is nothing yet (see knowCentral); with holdNewConnectionsMs the host tells it to onNewLink. The
     * end of a link matters only for a central of this module and for a hold of onNewLink.
     */
    public void onCentralConnection(final String centralId, final boolean connected) {
        run(new Runnable() {
            @Override
            public void run() {
                if (connected) {
                    return;
                }
                Cancel early = earlyHolds.remove(centralId);
                if (early != null) {
                    cancel(early);
                    forgetNewLink(centralId);
                }
                centralMtu.remove(centralId);
                forgetCentral(centralId);
            }
        });
    }

    /**
     * A new Bluetooth LE link of the phone, told by the host only while an advertisement with
     * holdNewConnectionsMs is on (Host.watchNewLinks). After the option went off a late word is nothing: the
     * core keeps nothing of it, and the host kept nothing.
     */
    public void onNewLink(final String deviceId, final Object link) {
        run(new Runnable() {
            @Override
            public void run() {
                if (holdNewMs > 0) {
                    holdNewLink(deviceId, link);
                }
            }
        });
    }

    /**
     * The server has nothing to offer any more (no service, none on its way): it is closed, and with it the
     * links that only the server held.
     */
    private void closeServerWhenNothingIsOffered() {
        if (!serverOpen || !services.isEmpty() || !serviceAdds.isEmpty()) {
            return;
        }
        for (String centralId : new ArrayList<>(centrals)) {
            forgetCentral(centralId);
        }
        dropEarlyHolds();
        centralMtu.clear();
        writeCommands.clear();
        try {
            host.closeServer();
        } catch (Throwable e) {
            // the Bluetooth service is gone
        }
        serverOpen = false;
        addGoing = false;
    }

    public void onCentralMtu(final String centralId, final int mtu) {
        run(new Runnable() {
            @Override
            public void run() {
                // The MTU is agreed right after the link is made, before the first request: it is kept for a link
                // that is not a central yet (a number, with a limit on how many, gone with the link or the server).
                if (serverOpen && (centralMtu.containsKey(centralId) || centralMtu.size() < MAX_LINK_MTUS)) {
                    centralMtu.put(centralId, mtu);
                }
            }
        });
    }

    private int maxUpdateLength(String centralId) {
        Integer mtu = centralMtu.get(centralId);
        return (mtu != null ? mtu : DEFAULT_MTU) - 3;
    }

    /* Peripheral role: requests of a central ==================================================================== */

    @Nullable
    private Characteristic spec(String service, String characteristic) {
        Service found = services.get(service);
        return found != null ? found.find(characteristic) : null;
    }

    private void respond(String centralId, int token, int status, int offset, @Nullable byte[] value) {
        try {
            host.sendResponse(centralId, token, status, offset, value);
        } catch (Throwable e) {
            // the central is gone, or the server is closed
        }
    }

    private void answerRead(String centralId, int token, byte[] value, int offset) {
        byte[] part = BluetoothLeCodec.slice(value, offset);
        if (part != null) {
            respond(centralId, token, BluetoothLeCodec.ATT_SUCCESS, offset, part);
        } else {
            respond(centralId, token, BluetoothLeCodec.ATT_INVALID_OFFSET, offset, null);
        }
    }

    /** A request that waits for JS. 0: too many wait already (the central got an error). */
    private int openRequest(String centralId, int token, boolean isRead, String cacheKey, int offset) {
        int ofCentral = 0;
        for (OpenRequest open : requests.values()) {
            if (open.centralId.equals(centralId)) {
                ofCentral += 1;
            }
        }
        if (requests.size() >= MAX_OPEN_REQUESTS || ofCentral >= MAX_OPEN_REQUESTS_PER_CENTRAL) {
            respond(centralId, token, BluetoothLeCodec.ATT_UNLIKELY_ERROR, offset, null);
            return 0;
        }
        requestCounter += 1;
        final int requestId = requestCounter;
        final OpenRequest request = new OpenRequest(centralId, token, isRead, cacheKey, offset);
        request.timer = later(new Runnable() {
            @Override
            public void run() {
                if (requests.get(requestId) != request) {
                    return;
                }
                requests.remove(requestId);
                // JS did not answer: the central must not wait for the 30 seconds of the protocol
                respond(request.centralId, request.token, BluetoothLeCodec.ATT_UNLIKELY_ERROR, request.offset, null);
                emit("requestTimedOut", map("requestId", requestId));
            }
        }, REQUEST_TIMEOUT_MS);
        requests.put(requestId, request);
        return requestId;
    }

    public void onReadRequest(final String centralId, final int token, final int offset, final String service, final String characteristic) {
        run(new Runnable() {
            @Override
            public void run() {
                Characteristic spec = spec(service, characteristic);
                if (spec == null || !spec.properties.contains("read")) {
                    respond(centralId, token, spec == null ? BluetoothLeCodec.ATT_UNLIKELY_ERROR : 0x02, offset, null);
                    return;
                }
                knowCentral(centralId);
                if (spec.value != null) {
                    answerRead(centralId, token, spec.value, offset);
                    return;
                }
                String cacheKey = centralId + "|" + service + "|" + characteristic;
                // The next part of a long read: the value JS gave for the first part, for a short time only. After
                // that JS is asked again (it can have another answer by then).
                CachedRead cached = readCache.get(cacheKey);
                if (cached != null && host.now() - cached.at >= READ_CACHE_MS) {
                    readCache.remove(cacheKey);
                    cached = null;
                }
                if (offset > 0 && cached != null) {
                    // the time starts again with each part: a long read on a slow link is one read
                    readCache.remove(cacheKey);
                    readCache.put(cacheKey, new CachedRead(cached.value, host.now()));
                    answerRead(centralId, token, cached.value, offset);
                    return;
                }
                int requestId = openRequest(centralId, token, true, cacheKey, offset);
                if (requestId != 0) {
                    emit("readRequest", map(
                            "requestId", requestId, "centralId", centralId, "service", service,
                            "characteristic", characteristic, "offset", offset));
                }
            }
        });
    }

    private void deliverWrite(String centralId, int token, String service, String characteristic, byte[] value, boolean responseNeeded) {
        Map<String, Object> body = map(
                "centralId", centralId, "service", service, "characteristic", characteristic,
                "value", BluetoothLeCodec.toHex(value));
        if (!responseNeeded) {
            // A write without response has no answer and no end: a central can send them as fast as the radio
            // goes. Above the limit they are dropped, which the protocol allows for this kind of write.
            long now = host.now();
            long[] window = writeCommands.get(centralId);
            if (window == null || now - window[0] >= 1000) {
                window = new long[]{now, 0};
                writeCommands.put(centralId, window);
            }
            if (window[1] >= MAX_WRITE_COMMANDS_PER_SECOND) {
                return;
            }
            window[1] += 1;
            body.put("requestId", null);
            body.put("responseNeeded", false);
            emit("writeRequest", body);
            return;
        }
        int requestId = openRequest(centralId, token, false, "", 0);
        if (requestId != 0) {
            body.put("requestId", requestId);
            body.put("responseNeeded", true);
            emit("writeRequest", body);
        }
    }

    /**
     * BluetoothGattServerCallback.onCharacteristicWriteRequest. prepared = one part of a long write: the
     * value goes to JS when the central executes the write ({@link #onExecuteWrite}).
     */
    public void onWriteRequest(final String centralId, final int token, final String service, final String characteristic,
                               final boolean isPrepared, final boolean responseNeeded, final int offset, @Nullable final byte[] value) {
        run(new Runnable() {
            @Override
            public void run() {
                byte[] bytes = value != null ? value : new byte[0];
                Characteristic spec = spec(service, characteristic);
                boolean writable = spec != null && (spec.properties.contains("write") || spec.properties.contains("writeWithoutResponse"));
                if (!writable) {
                    if (responseNeeded) {
                        respond(centralId, token, spec == null ? BluetoothLeCodec.ATT_UNLIKELY_ERROR : 0x03, offset, null);
                    }
                    return;
                }
                knowCentral(centralId);

                if (isPrepared) {
                    PreparedWrite write = prepared.get(centralId);
                    // A long write has a limit in bytes, in parts and in time: a central that sends parts with no
                    // end (also empty ones) and never "execute" must not make the list grow.
                    boolean refused = bytes.length == 0
                            || offset + bytes.length > BluetoothLeCodec.MAX_VALUE_BYTES
                            || droppedWrites.contains(centralId)
                            || (write != null && (write.parts.size() >= MAX_PREPARED_PARTS
                            || write.bytes + bytes.length > BluetoothLeCodec.MAX_VALUE_BYTES));
                    if (refused) {
                        // until the central ends this long write ("execute" or "cancel"), no part of it is taken
                        refusePrepared(centralId);
                        respond(centralId, token, BluetoothLeCodec.ATT_INVALID_LENGTH, offset, null);
                        return;
                    }
                    if (write == null) {
                        final PreparedWrite made = new PreparedWrite();
                        write = made;
                        prepared.put(centralId, made);
                        made.timer = later(new Runnable() {
                            @Override
                            public void run() {
                                if (prepared.get(centralId) == made) {
                                    refusePrepared(centralId);
                                }
                            }
                        }, PREPARED_TIMEOUT_MS);
                    }
                    write.parts.add(new BluetoothLeCodec.Part(service, characteristic, offset, bytes));
                    write.bytes += bytes.length;
                    // the protocol wants the part back as the answer
                    respond(centralId, token, BluetoothLeCodec.ATT_SUCCESS, offset, bytes);
                    return;
                }

                if (offset != 0) {
                    if (responseNeeded) {
                        respond(centralId, token, BluetoothLeCodec.ATT_INVALID_OFFSET, offset, null);
                    }
                    return;
                }
                if (bytes.length > BluetoothLeCodec.MAX_VALUE_BYTES) {
                    if (responseNeeded) {
                        respond(centralId, token, BluetoothLeCodec.ATT_INVALID_LENGTH, offset, null);
                    }
                    return;
                }
                deliverWrite(centralId, token, service, characteristic, bytes, responseNeeded);
            }
        });
    }

    private void dropPrepared(String centralId) {
        PreparedWrite write = prepared.remove(centralId);
        if (write != null) {
            cancel(write.timer);
        }
    }

    /** The parts of a long write are thrown away before its "execute": the central must not hear "done" for it. */
    private void refusePrepared(String centralId) {
        dropPrepared(centralId);
        if (droppedWrites.size() >= 64) {
            Iterator<String> oldest = droppedWrites.iterator();
            oldest.next();
            oldest.remove();
        }
        droppedWrites.add(centralId);
    }

    /** BluetoothGattServerCallback.onExecuteWrite: the end of a long write. execute false = the central gave it up. */
    public void onExecuteWrite(final String centralId, final int token, final boolean execute) {
        run(new Runnable() {
            @Override
            public void run() {
                PreparedWrite write = prepared.get(centralId);
                List<BluetoothLeCodec.Part> parts = write != null ? write.parts : null;
                dropPrepared(centralId);
                boolean dropped = droppedWrites.remove(centralId);
                if (execute && dropped) {
                    // its parts were thrown away (a limit, or its time): nothing was written, and the central
                    // must know
                    respond(centralId, token, BluetoothLeCodec.ATT_UNLIKELY_ERROR, 0, null);
                    return;
                }
                if (!execute || parts == null || parts.isEmpty()) {
                    respond(centralId, token, BluetoothLeCodec.ATT_SUCCESS, 0, null);
                    return;
                }
                BluetoothLeCodec.Part first = parts.get(0);
                for (BluetoothLeCodec.Part part : parts) {
                    // one answer for all parts: only one characteristic in one long write
                    if (!part.service.equals(first.service) || !part.characteristic.equals(first.characteristic)) {
                        respond(centralId, token, BluetoothLeCodec.ATT_REQUEST_NOT_SUPPORTED, 0, null);
                        return;
                    }
                }
                byte[] value = BluetoothLeCodec.assemble(parts);
                if (value == null) {
                    respond(centralId, token, BluetoothLeCodec.ATT_INVALID_OFFSET, 0, null);
                    return;
                }
                if (spec(first.service, first.characteristic) == null) {
                    respond(centralId, token, BluetoothLeCodec.ATT_UNLIKELY_ERROR, 0, null);
                    return;
                }
                deliverWrite(centralId, token, first.service, first.characteristic, value, true);
            }
        });
    }

    /**
     * A central wrote the "client characteristic configuration" of a characteristic: it wants, or no longer
     * wants, the notifications. value: 01 00 = notifications, 02 00 = indications, 00 00 = none.
     */
    public void onSubscriptionWrite(final String centralId, final int token, final String service, final String characteristic,
                                    final boolean responseNeeded, @Nullable final byte[] value) {
        run(new Runnable() {
            @Override
            public void run() {
                Characteristic spec = spec(service, characteristic);
                boolean notifies = spec != null && (spec.properties.contains("notify") || spec.properties.contains("indicate"));
                if (!notifies || value == null || value.length != 2) {
                    if (responseNeeded) {
                        respond(centralId, token, notifies ? BluetoothLeCodec.ATT_INVALID_LENGTH : 0x03, 0, null);
                    }
                    return;
                }
                if (!responseNeeded) {
                    // This descriptor is written with a request that has an answer (Bluetooth Core): one at a
                    // time for a link. A write without response to it has no such limit and is not used.
                    return;
                }
                knowCentral(centralId);
                boolean subscribed = (value[0] & 0x03) != 0;
                String key = service + "|" + characteristic;
                Set<String> listeners = subscriptions.get(key);
                if (listeners == null) {
                    listeners = new HashSet<>();
                    subscriptions.put(key, listeners);
                }
                boolean changed = subscribed ? listeners.add(centralId) : listeners.remove(centralId);
                if (responseNeeded) {
                    respond(centralId, token, BluetoothLeCodec.ATT_SUCCESS, 0, null);
                }
                if (changed) {
                    emit("subscriptionChanged", map(
                            "centralId", centralId, "service", service, "characteristic", characteristic,
                            "subscribed", subscribed, "maxUpdateLength", maxUpdateLength(centralId)));
                }
            }
        });
    }

    /** A central reads the "client characteristic configuration". */
    public void onSubscriptionRead(final String centralId, final int token, final int offset, final String service, final String characteristic) {
        run(new Runnable() {
            @Override
            public void run() {
                Characteristic spec = spec(service, characteristic);
                Set<String> listeners = subscriptions.get(service + "|" + characteristic);
                boolean subscribed = listeners != null && listeners.contains(centralId);
                boolean indicate = spec != null && !spec.properties.contains("notify") && spec.properties.contains("indicate");
                if (spec != null) {
                    knowCentral(centralId);
                }
                byte[] value = new byte[]{(byte) (subscribed ? (indicate ? 0x02 : 0x01) : 0x00), 0x00};
                answerRead(centralId, token, value, offset);
            }
        });
    }

    public void respond(final int requestId, final int status, final String valueHex, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("respond", reply)) {
                    return;
                }
                int id = open("respond", reply);
                if (!BluetoothLeCodec.isResponseStatus(status)) {
                    fail(id, "INVALID_OPTIONS", "status is not valid");
                    return;
                }
                byte[] value = BluetoothLeCodec.fromHex(valueHex);
                if (value == null) {
                    fail(id, "INVALID_VALUE", "The value is not hex");
                    return;
                }
                if (value.length > BluetoothLeCodec.MAX_VALUE_BYTES) {
                    fail(id, BluetoothLeFailure.of("VALUE_TOO_LONG", "The value is too long", "respond")
                            .with("maxLength", BluetoothLeCodec.MAX_VALUE_BYTES));
                    return;
                }
                OpenRequest request = requests.remove(requestId);
                if (request == null) {
                    fail(id, "NOT_FOUND", "No open request with this id: answered, out of time, or stopped");
                    return;
                }
                cancel(request.timer);
                if (request.isRead && status == BluetoothLeCodec.ATT_SUCCESS) {
                    // the oldest value goes when the list is full (not all of them: other centrals are in the
                    // middle of a read)
                    readCache.remove(request.cacheKey);
                    if (readCache.size() >= MAX_READ_CACHE) {
                        Iterator<String> oldest = readCache.keySet().iterator();
                        oldest.next();
                        oldest.remove();
                    }
                    readCache.put(request.cacheKey, new CachedRead(value, host.now()));
                    answerRead(request.centralId, request.token, value, request.offset);
                } else {
                    respond(request.centralId, request.token, status, request.offset, null);
                }
                settle(id, map());
            }
        });
    }

    /* Peripheral role: notifications ==================================================================== */

    public void notify(final String service, final String characteristic, final String valueHex, @Nullable final String centralId, final Reply reply) {
        run(new Runnable() {
            @Override
            public void run() {
                if (refused("notify", reply)) {
                    return;
                }
                final int id = open("notify", reply);
                String serviceUuid = BluetoothLeCodec.normalizeUuid(service);
                String characteristicUuid = BluetoothLeCodec.normalizeUuid(characteristic);
                byte[] value = BluetoothLeCodec.fromHex(valueHex);
                if (serviceUuid == null || characteristicUuid == null || value == null) {
                    fail(id, "INVALID_VALUE", "Not a UUID, or the value is not hex");
                    return;
                }
                Characteristic spec = spec(serviceUuid, characteristicUuid);
                if (!serverOpen || spec == null || !(spec.properties.contains("notify") || spec.properties.contains("indicate"))) {
                    fail(id, "NOT_FOUND", "No characteristic of this module with notifications");
                    return;
                }
                Set<String> listeners = subscriptions.get(serviceUuid + "|" + characteristicUuid);
                List<String> targets = new ArrayList<>();
                if (listeners != null) {
                    if (centralId == null) {
                        targets.addAll(listeners);
                        Collections.sort(targets);
                    } else if (listeners.contains(centralId)) {
                        targets.add(centralId);
                    }
                }
                if (targets.isEmpty()) {
                    fail(id, "NOT_SUBSCRIBED", "No central listens to this characteristic");
                    return;
                }
                int maxLength = Integer.MAX_VALUE;
                for (String target : targets) {
                    maxLength = Math.min(maxLength, maxUpdateLength(target));
                }
                if (value.length > maxLength) {
                    fail(id, BluetoothLeFailure.of("VALUE_TOO_LONG", "A notification is one packet", "notify").with("maxLength", maxLength));
                    return;
                }

                boolean confirm = !spec.properties.contains("notify");
                notifyJobs.add(new NotifyJob(id, serviceUuid, characteristicUuid, value, confirm, targets));
                pumpNotify();
            }
        });
    }

    /** In the order of the calls, and one central at a time: Android wants onNotificationSent before the next. */
    private void pumpNotify() {
        while (!notifyJobs.isEmpty()) {
            NotifyJob job = notifyJobs.get(0);
            if (!isOpen(job.id)) {
                notifyJobs.remove(0);
                continue;
            }
            if (job.waitingFor != null) {
                return;
            }
            if (!job.started) {
                // the time limit is for the notification that is going, not for the wait behind others
                job.started = true;
                final int id = job.id;
                limit(id, NOTIFY_TIMEOUT_MS, new Runnable() {
                    @Override
                    public void run() {
                        for (Iterator<NotifyJob> it = notifyJobs.iterator(); it.hasNext(); ) {
                            if (it.next().id == id) {
                                it.remove();
                            }
                        }
                        pumpNotify();
                    }
                });
            }
            if (job.targets.isEmpty()) {
                notifyJobs.remove(0);
                if (job.sent > 0) {
                    settle(job.id, map("sent", job.sent));
                } else {
                    fail(job.id, "FAILED", "The Bluetooth stack did not take the notification");
                }
                continue;
            }
            String target = job.targets.remove(0);
            boolean taken;
            try {
                taken = host.notify(target, job.service, job.characteristic, job.value, job.confirm);
            } catch (Throwable e) {
                taken = false;
            }
            if (taken) {
                job.waitingFor = target;
                return;
            }
        }
    }

    public void onNotificationSent(final String centralId, final int status) {
        run(new Runnable() {
            @Override
            public void run() {
                if (notifyJobs.isEmpty()) {
                    return;
                }
                NotifyJob job = notifyJobs.get(0);
                if (!centralId.equals(job.waitingFor)) {
                    return;
                }
                job.waitingFor = null;
                if (status == 0) {
                    job.sent += 1;
                }
                pumpNotify();
            }
        });
    }
}
