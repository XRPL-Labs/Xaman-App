package libs.bluetoothle;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.bluetoothle.*'
 *
 * These run the rules of the Android module itself (BluetoothLeCore) with a fake host: the thread of the
 * module (the test thread, with a queue that the test steps through), a clock that the test moves, and a
 * Bluetooth stack that writes down its calls. A call of the test is a call "from another thread" (the React
 * native modules thread, a binder thread): the host writes down a rule that is broken when the core uses
 * the stack on any thread but its own.
 * What they cannot show is the Android side (BluetoothLeModule, the adapter to android.bluetooth): that
 * needs two phones, see docs/bluetooth-le.md.
 */
public class BluetoothLeCoreTest {
    private static final String SERVICE = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";
    private static final String RX = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E";
    private static final String TX = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E";
    private static final String FIXED = "00002A00-0000-1000-8000-00805F9B34FB";
    private static final String COMMAND = "00002A01-0000-1000-8000-00805F9B34FB";
    private static final String INDICATE = "00002A02-0000-1000-8000-00805F9B34FB";

    /* Fakes ==================================================================== */

    private static final class Timer implements BluetoothLeCore.Cancel {
        final long at;
        final Runnable work;
        volatile boolean cancelled;

        Timer(long at, Runnable work) {
            this.at = at;
            this.work = work;
        }

        @Override
        public void cancel() {
            cancelled = true;
        }
    }

    private static class FakeHost implements BluetoothLeCore.Host {
        final List<Runnable> queue = new ArrayList<>();
        final List<Timer> timers = new ArrayList<>();
        final List<String> log = new CopyOnWriteArrayList<>();
        final List<String> violations = new CopyOnWriteArrayList<>();
        final List<Map<String, Object>> events = new CopyOnWriteArrayList<>();
        final List<Object[]> responses = new CopyOnWriteArrayList<>();
        private volatile Thread draining;
        long now;

        String unsupported;
        int lastScanId;
        RuntimeException unsupportedThrows;
        volatile String permission = "granted";
        volatile String adapter = "poweredOn";
        Boolean advertise = true;
        boolean inFront = true;
        int watches;
        int unwatches;
        int questions;
        BluetoothLeCore.PermissionAnswer permissionAnswer;
        BluetoothLeCore.LifecycleAnswer holdLifecycle;
        boolean holdLifecycleAnswer;

        final Set<String> known = new HashSet<>(Arrays.asList("D1", "D2"));
        final Map<String, List<BluetoothLeCore.Service>> gatt = new LinkedHashMap<>();
        // the name of a host method that throws / is not taken by the stack
        final Map<String, RuntimeException> throwing = new LinkedHashMap<>();
        final Set<String> refused = new HashSet<>();

        private void call(String name) {
            if (!onThread()) {
                violations.add(name + " on another thread than the thread of the module");
            }
            log.add(name);
            RuntimeException error = throwing.get(name.split(" ")[0]);
            if (error != null) {
                throw error;
            }
        }

        private boolean taken(String name) {
            return !refused.contains(name);
        }

        @Override
        public boolean onThread() {
            return Thread.currentThread() == draining;
        }

        @Override
        public synchronized void post(Runnable work) {
            queue.add(work);
        }

        @Override
        public synchronized BluetoothLeCore.Cancel postDelayed(Runnable work, long delayMs) {
            Timer timer = new Timer(now + delayMs, work);
            timers.add(timer);
            return timer;
        }

        @Override
        public synchronized long now() {
            return now;
        }

        /** The thread of the module does the work that waits, in order. */
        void run() {
            draining = Thread.currentThread();
            try {
                while (true) {
                    final Runnable next;
                    synchronized (this) {
                        if (queue.isEmpty()) {
                            return;
                        }
                        next = queue.remove(0);
                    }
                    next.run();
                }
            } finally {
                draining = null;
            }
        }

        /** Time goes by: the timers that are due run on the thread of the module, in the order of their time. */
        void advance(long ms) {
            run();
            long end;
            synchronized (this) {
                end = now + ms;
            }
            while (true) {
                Timer next = null;
                synchronized (this) {
                    for (Timer timer : timers) {
                        if (!timer.cancelled && timer.at <= end && (next == null || timer.at < next.at)) {
                            next = timer;
                        }
                    }
                    if (next == null) {
                        break;
                    }
                    timers.remove(next);
                    now = Math.max(now, next.at);
                }
                draining = Thread.currentThread();
                try {
                    next.work.run();
                } finally {
                    draining = null;
                }
                run();
            }
            synchronized (this) {
                now = end;
            }
        }

        synchronized int liveTimers() {
            int count = 0;
            for (Timer timer : timers) {
                if (!timer.cancelled) {
                    count += 1;
                }
            }
            return count;
        }

        int count(String entry) {
            int count = 0;
            for (String item : log) {
                if (item.equals(entry)) {
                    count += 1;
                }
            }
            return count;
        }

        /* the phone */

        @Override
        public void forgetDevices() {
            call("forgetDevices");
        }

        @Override
        public String unsupportedReason() {
            if (unsupportedThrows != null) {
                throw unsupportedThrows;
            }
            return unsupported;
        }

        @Override
        public String permission() {
            return permission;
        }

        @Override
        public String adapterState() {
            return adapter;
        }

        @Override
        public Boolean canAdvertise() {
            return advertise;
        }

        @Override
        public void requestPermission(BluetoothLeCore.PermissionAnswer answer) {
            call("requestPermission");
            questions += 1;
            permissionAnswer = answer;
        }

        @Override
        public void watch(BluetoothLeCore.LifecycleAnswer answer) {
            call("watch");
            watches += 1;
            if (holdLifecycleAnswer) {
                holdLifecycle = answer;
            } else {
                answer.inFront(inFront);
            }
        }

        @Override
        public void unwatch() {
            call("unwatch");
            unwatches += 1;
        }

        @Override
        public void emit(String type, Map<String, Object> event) {
            Map<String, Object> copy = new LinkedHashMap<>(event);
            copy.put("type", type);
            events.add(copy);
        }

        /* central role */

        @Override
        public void startScan(List<String> serviceUuids, int scanId) {
            lastScanId = scanId;
            call("startScan " + serviceUuids.size());
        }

        @Override
        public void stopScan() {
            call("stopScan");
        }

        @Override
        public boolean connect(String deviceId) {
            call("connect " + deviceId);
            return known.contains(deviceId);
        }

        @Override
        public void disconnect(String deviceId) {
            call("disconnect " + deviceId);
        }

        @Override
        public void close(String deviceId) {
            call("close " + deviceId);
        }

        @Override
        public boolean discoverServices(String deviceId) {
            call("discoverServices " + deviceId);
            return taken("discoverServices");
        }

        @Override
        public List<BluetoothLeCore.Service> services(String deviceId) {
            call("services " + deviceId);
            List<BluetoothLeCore.Service> found = gatt.get(deviceId);
            return found != null ? found : new ArrayList<BluetoothLeCore.Service>();
        }

        @Override
        public boolean read(String deviceId, String service, String characteristic) {
            call("read " + characteristic.substring(0, 8));
            return taken("read");
        }

        @Override
        public boolean write(String deviceId, String service, String characteristic, byte[] value, boolean withResponse) {
            call("write " + characteristic.substring(0, 8) + " " + value.length + " " + withResponse);
            return taken("write");
        }

        @Override
        public boolean setNotify(String deviceId, String service, String characteristic, boolean enabled) {
            call("setNotify " + characteristic.substring(0, 8) + " " + enabled);
            return taken("setNotify");
        }

        @Override
        public boolean requestMtu(String deviceId, int mtu) {
            call("requestMtu " + mtu);
            return taken("requestMtu");
        }

        @Override
        public boolean readRssi(String deviceId) {
            call("readRssi");
            return taken("readRssi");
        }

        /* peripheral role */

        @Override
        public void openServer() {
            call("openServer");
        }

        @Override
        public void closeServer() {
            call("closeServer");
        }

        @Override
        public boolean addService(BluetoothLeCore.Service service) {
            call("addService " + service.uuid.substring(0, 8));
            return taken("addService");
        }

        @Override
        public void clearServices() {
            call("clearServices");
        }

        @Override
        public void startAdvertising(String serviceUuid, byte[] name) {
            call("startAdvertising " + serviceUuid.substring(0, 8) + " " + (name != null ? new String(name) : "-"));
        }

        @Override
        public void stopAdvertising() {
            call("stopAdvertising");
        }

        @Override
        public void holdCentral(String centralId) {
            call("holdCentral " + centralId);
        }

        @Override
        public void releaseCentral(String centralId) {
            call("releaseCentral " + centralId);
        }

        @Override
        public void watchNewLinks(boolean on) {
            call("watchNewLinks " + on);
        }

        @Override
        public boolean holdNewLink(String deviceId, Object link) {
            call("holdNewLink " + deviceId);
            // the device object of the host comes back as it was given
            if (!("link of " + deviceId).equals(link)) {
                violations.add("holdNewLink " + deviceId + " with " + link);
            }
            return !refused.contains("holdNewLink");
        }

        @Override
        public boolean sendResponse(String centralId, int requestToken, int status, int offset, byte[] value) {
            call("sendResponse");
            responses.add(new Object[]{centralId, requestToken, status, offset, value});
            return true;
        }

        @Override
        public boolean notify(String centralId, String service, String characteristic, byte[] value, boolean confirm) {
            call("notify " + centralId + " " + BluetoothLeCodec.toHex(value) + " " + confirm);
            return taken("notify");
        }
    }

    /** The answer to one call: how many times it came, and what it was. */
    private static final class Call implements BluetoothLeCore.Reply {
        volatile int count;
        volatile Map<String, Object> result;
        volatile BluetoothLeFailure failure;

        @Override
        public synchronized void resolve(Map<String, Object> value) {
            count += 1;
            result = value;
        }

        @Override
        public synchronized void reject(BluetoothLeFailure error) {
            count += 1;
            failure = error;
        }

        String code() {
            return failure != null ? failure.code : null;
        }

        Object fact(String key) {
            return failure != null ? failure.facts.get(key) : null;
        }
    }

    private FakeHost host;
    private BluetoothLeCore core;
    private final List<Call> calls = new ArrayList<>();

    @Before
    public void setUp() {
        host = new FakeHost();
        core = new BluetoothLeCore(host);
        calls.clear();
        leftOpen.clear();
        expectedInternalErrors = 0;
    }

    /** Calls that a test leaves open on purpose (the stop at the end answers them). */
    private final List<Call> leftOpen = new ArrayList<>();
    /** Exceptions inside the core that a test makes on purpose. */
    private int expectedInternalErrors;

    @After
    public void everyCallGotOneAnswerAndTheStackWasUsedOnOneThread() {
        host.run();
        // a call without an answer at the end of a test is a call that would hang: only the ones a test names may
        for (int i = 0; i < calls.size(); i++) {
            if (!leftOpen.contains(calls.get(i))) {
                assertEquals("call " + i + " has no answer at the end of the test", 1, calls.get(i).count);
            }
        }
        // nothing went wrong inside the core without a trace
        Call state = new Call();
        core.getState(state);
        host.run();
        assertNotNull("getState() answers in every state of the module", state.result);
        assertEquals("exceptions inside the core", expectedInternalErrors, state.result.get("internalErrors"));
        core.stopAll(call());
        host.run();
        for (int i = 0; i < calls.size(); i++) {
            assertEquals("call " + i + " got " + calls.get(i).count + " answers", 1, calls.get(i).count);
        }
        assertEquals(Collections.emptyList(), host.violations);
    }

    /* Helpers ==================================================================== */

    private Call call() {
        Call made = new Call();
        calls.add(made);
        return made;
    }

    private List<String> types() {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> event : host.events) {
            out.add((String) event.get("type"));
        }
        return out;
    }

    private Map<String, Object> last(String type) {
        Map<String, Object> found = null;
        for (Map<String, Object> event : host.events) {
            if (type.equals(event.get("type"))) {
                found = event;
            }
        }
        return found;
    }

    private int countOf(String type) {
        return Collections.frequency(types(), type);
    }

    private static BluetoothLeCore.Characteristic characteristic(String uuid, byte[] value, String... properties) {
        return new BluetoothLeCore.Characteristic(uuid, Arrays.asList(properties), value);
    }

    private static List<String> uuids(String... values) {
        return Arrays.asList(values);
    }

    /** A connection to D1 with the service discovered. */
    private void connectAndDiscover() {
        host.gatt.put("D1", Collections.singletonList(new BluetoothLeCore.Service(SERVICE, Arrays.asList(
                characteristic(RX, null, "write", "writeWithoutResponse"),
                characteristic(TX, null, "read", "notify")))));
        Call connect = call();
        core.connect("D1", 15000, connect);
        host.run();
        core.onConnectionState("D1", 0, true);
        host.run();
        assertEquals(23, connect.result.get("mtu"));

        Call discover = call();
        core.discover("D1", Collections.<String>emptyList(), discover);
        host.run();
        core.onServicesDiscovered("D1", 0);
        host.run();
        assertNotNull(discover.result);
    }

    /** A service with a characteristic that JS answers, one with a fixed value, and three more. */
    private void addTestService() {
        Call add = call();
        core.addService(new BluetoothLeCore.Service(SERVICE, Arrays.asList(
                characteristic(RX, null, "read", "write"),
                characteristic(FIXED, new byte[]{1, 2, 3, 4, 5}, "read"),
                characteristic(TX, null, "notify"),
                characteristic(COMMAND, null, "writeWithoutResponse"),
                characteristic(INDICATE, null, "indicate"))), add);
        host.run();
        core.onServiceAdded(SERVICE, 0);
        host.run();
        assertNotNull(add.result);
    }

    private void subscribe(String centralId, String characteristic) {
        core.onCentralConnection(centralId, true);
        core.onSubscriptionWrite(centralId, 1, SERVICE, characteristic, true, new byte[]{1, 0});
        host.run();
    }

    private static int status(Object[] response) {
        return (Integer) response[2];
    }

    private Object[] lastResponse() {
        return host.responses.get(host.responses.size() - 1);
    }

    /* Dormant ==================================================================== */

    @Test
    public void nothingRunsBeforeACallNeedsIt() {
        assertTrue(host.log.isEmpty());
        assertEquals(0, host.liveTimers());

        // the questions about the state and the permission start nothing and ask the user nothing
        host.permission = "notDetermined";
        Call state = call();
        Call permission = call();
        core.getState(state);
        core.getPermissionStatus(permission);
        host.run();
        assertEquals(true, state.result.get("supported"));
        assertEquals("notDetermined", state.result.get("permission"));
        assertEquals(true, state.result.get("poweredOn"));
        assertEquals(true, state.result.get("canAdvertise"));
        assertEquals("notDetermined", permission.result.get("status"));
        assertTrue(host.log.isEmpty());
        assertEquals(0, host.watches);
        assertTrue(host.events.isEmpty());
    }

    /* Permission ==================================================================== */

    @Test
    public void aCallWithoutThePermissionStartsNothing() {
        host.permission = "notDetermined";
        Call scan = call();
        Call add = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        core.addService(new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null, "read"))), add);
        host.run();
        assertEquals("PERMISSION_REQUIRED", scan.code());
        assertEquals("PERMISSION_REQUIRED", add.code());

        host.permission = "denied";
        Call connect = call();
        core.connect("D1", 15000, connect);
        host.run();
        assertEquals("PERMISSION_DENIED", connect.code());
        assertTrue(host.log.isEmpty());
        assertEquals(0, host.questions);
    }

    @Test
    public void requestPermissionShowsOneQuestionForAllCallsThatWait() {
        host.permission = "notDetermined";
        Call first = call();
        Call second = call();
        core.requestPermission(first);
        core.requestPermission(second);
        host.run();
        assertEquals(1, host.questions);
        assertEquals(0, first.count);

        host.permission = "granted";
        host.permissionAnswer.answer(true, false, true);
        host.run();
        assertEquals("granted", first.result.get("status"));
        assertEquals(false, first.result.get("blocked"));
        assertEquals("granted", second.result.get("status"));

        // with the permission given there is no question
        Call again = call();
        core.requestPermission(again);
        host.run();
        assertEquals("granted", again.result.get("status"));
        assertEquals(1, host.questions);
    }

    @Test
    public void aRefusalIsAStatus() {
        host.permission = "notDetermined";
        Call request = call();
        core.requestPermission(request);
        host.run();
        host.permissionAnswer.answer(false, true, true);
        host.run();
        assertEquals("denied", request.result.get("status"));
        assertEquals(true, request.result.get("blocked"));

        // Android itself still says "not granted" and no more: the module knows that the user was asked
        Call status = call();
        Call state = call();
        Call scan = call();
        core.getPermissionStatus(status);
        core.getState(state);
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        assertEquals("denied", status.result.get("status"));
        assertEquals("denied", state.result.get("permission"));
        assertEquals("PERMISSION_DENIED", scan.code());

        // the user gives the permission in the settings of the phone
        host.permission = "granted";
        Call later = call();
        core.getPermissionStatus(later);
        host.run();
        assertEquals("granted", later.result.get("status"));
    }

    @Test
    public void theQuestionCannotBeShown() {
        host.permission = "notDetermined";
        host.throwing.put("requestPermission", new IllegalStateException("no activity"));
        Call request = call();
        core.requestPermission(request);
        host.run();
        assertEquals("NATIVE_ERROR", request.code());
        assertEquals("java.lang.IllegalStateException", request.fact("exception"));
        assertNull("the text of an exception is not passed", request.fact("message"));

        // the next call asks again
        host.throwing.clear();
        Call again = call();
        core.requestPermission(again);
        host.run();
        assertEquals(1, host.questions);
        host.permissionAnswer.answer(false, false, true);
        host.run();
        assertEquals("denied", again.result.get("status"));
    }

    @Test
    public void notSupported() {
        host.unsupported = "osVersion";
        Call state = call();
        Call request = call();
        Call scan = call();
        Call advertise = call();
        core.getState(state);
        core.requestPermission(request);
        core.startScan(uuids(SERVICE), false, 30000, scan);
        core.startAdvertising(SERVICE, null, 0, advertise);
        host.run();
        assertEquals(false, state.result.get("supported"));
        assertEquals("osVersion", state.result.get("unsupportedReason"));
        assertEquals("notSupported", state.result.get("permission"));
        assertEquals("notSupported", request.result.get("status"));
        assertEquals("NOT_SUPPORTED", scan.code());
        assertEquals("osVersion", scan.fact("reason"));
        assertEquals("NOT_SUPPORTED", advertise.code());
        assertTrue(host.log.isEmpty());
    }

    /** Every call other than getState(), getPermissionStatus() and requestPermission(), with valid input. */
    private Map<String, Call> everyOtherCall() {
        Map<String, Call> made = new LinkedHashMap<>();
        String[] names = {"startScan", "stopScan", "connect", "disconnect", "discover", "read", "write", "setNotify",
                "requestMtu", "readRssi", "addService", "removeAllServices", "startAdvertising", "stopAdvertising",
                "respond", "notify", "stopAll"};
        for (String name : names) {
            made.put(name, call());
        }
        core.startScan(uuids(SERVICE), false, 30000, made.get("startScan"));
        core.stopScan(made.get("stopScan"));
        core.connect("D1", 15000, made.get("connect"));
        core.disconnect("D1", made.get("disconnect"));
        core.discover("D1", Collections.<String>emptyList(), made.get("discover"));
        core.read("D1", SERVICE, RX, made.get("read"));
        core.write("D1", SERVICE, RX, "00", true, made.get("write"));
        core.setNotify("D1", SERVICE, TX, true, made.get("setNotify"));
        core.requestMtu("D1", 517, made.get("requestMtu"));
        core.readRssi("D1", made.get("readRssi"));
        core.addService(new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null, "read"))), made.get("addService"));
        core.removeAllServices(made.get("removeAllServices"));
        core.startAdvertising(SERVICE, null, 0, made.get("startAdvertising"));
        core.stopAdvertising(made.get("stopAdvertising"));
        core.respond(1, 0, "", made.get("respond"));
        core.notify(SERVICE, TX, "00", null, made.get("notify"));
        core.stopAll(made.get("stopAll"));
        host.run();
        return made;
    }

    /** The public methods of the class that take a Reply are the calls of JS: the list above must have them all. */
    @Test
    public void theListOfEveryOtherCallIsComplete() {
        Set<String> expected = new HashSet<>(Arrays.asList("getState", "getPermissionStatus", "requestPermission"));
        expected.addAll(everyOtherCall().keySet());
        Set<String> found = new HashSet<>();
        for (java.lang.reflect.Method method : BluetoothLeCore.class.getDeclaredMethods()) {
            if (java.lang.reflect.Modifier.isPublic(method.getModifiers())
                    && Arrays.asList(method.getParameterTypes()).contains(BluetoothLeCore.Reply.class)) {
                found.add(method.getName());
            }
        }
        assertEquals(expected, found);
    }

    private static final List<String> STOP_CALLS = Arrays.asList("stopScan", "disconnect", "removeAllServices", "stopAdvertising", "stopAll");

    /** A stop call with the gate closed: "nothing was going", never an error. */
    private static void assertNothingWasGoing(String name, Call call) {
        assertEquals(name, 1, call.count);
        assertNull(name, call.failure);
        assertNotNull(name, call.result);
        if (call.result.containsKey("stopped")) {
            assertEquals(name, false, call.result.get("stopped"));
        }
        if (call.result.containsKey("disconnected")) {
            assertEquals(name, false, call.result.get("disconnected"));
        }
    }

    private void assertNothingStarted() {
        assertEquals("no call to the Bluetooth stack", Collections.emptyList(), host.log);
        assertEquals("no permission question", 0, host.questions);
        assertEquals("no look at the app state", 0, host.watches);
        assertTrue("no event", host.events.isEmpty());
        assertTrue("no timer", host.timers.isEmpty());
    }

    @Test
    public void onAPhoneWithoutSupportEveryCallSaysSoWithTheReasonAndStartsNothing() {
        // osVersion: Android 8 to 11. noHardware: no Bluetooth LE radio.
        for (String reason : new String[]{"osVersion", "noHardware"}) {
            setUp();
            host.unsupported = reason;
            // the permission and the radio do not matter then
            for (String permission : new String[]{"granted", "notDetermined", "denied"}) {
                host.permission = permission;
                for (Map.Entry<String, Call> made : everyOtherCall().entrySet()) {
                    String name = reason + " / " + permission + " / " + made.getKey();
                    if (STOP_CALLS.contains(made.getKey())) {
                        assertNothingWasGoing(name, made.getValue());
                        continue;
                    }
                    assertEquals(name, 1, made.getValue().count);
                    assertEquals(name, "NOT_SUPPORTED", made.getValue().code());
                    assertEquals(name, reason, made.getValue().fact("reason"));
                    assertEquals(name, "android", made.getValue().fact("platform"));
                }
            }
            Call state = call();
            Call status = call();
            Call request = call();
            core.getState(state);
            core.getPermissionStatus(status);
            core.requestPermission(request);
            host.run();
            assertEquals(false, state.result.get("supported"));
            assertEquals(reason, state.result.get("unsupportedReason"));
            assertEquals("unsupported", state.result.get("adapterState"));
            assertEquals("notSupported", status.result.get("status"));
            assertEquals("notSupported", request.result.get("status"));
            assertEquals(true, request.result.get("blocked"));
            assertNothingStarted();
        }
    }

    @Test
    public void aPhoneThatGivesNoAnswerAboutItsBluetoothIsNotSupported() {
        host.unsupportedThrows = new IllegalStateException("no service");
        for (Map.Entry<String, Call> made : everyOtherCall().entrySet()) {
            if (STOP_CALLS.contains(made.getKey())) {
                assertNothingWasGoing(made.getKey(), made.getValue());
                continue;
            }
            assertEquals(made.getKey(), "NOT_SUPPORTED", made.getValue().code());
            assertEquals(made.getKey(), "noHardware", made.getValue().fact("reason"));
        }
        Call state = call();
        core.getState(state);
        host.run();
        assertEquals(false, state.result.get("supported"));
        assertEquals("noHardware", state.result.get("unsupportedReason"));
        assertNothingStarted();
    }

    @Test
    public void withoutThePermissionEveryCallIsRefusedAndStartsNothing() {
        // never asked (or asked in an earlier life of the app): PERMISSION_REQUIRED
        host.permission = "notDetermined";
        for (Map.Entry<String, Call> made : everyOtherCall().entrySet()) {
            if (STOP_CALLS.contains(made.getKey())) {
                assertNothingWasGoing(made.getKey(), made.getValue());
                continue;
            }
            assertEquals(made.getKey(), 1, made.getValue().count);
            assertEquals(made.getKey(), "PERMISSION_REQUIRED", made.getValue().code());
        }
        assertNothingStarted();

        // the user said no to the question of this module: PERMISSION_DENIED
        Call request = call();
        core.requestPermission(request);
        host.run();
        assertEquals(1, host.questions);
        host.permissionAnswer.answer(false, false, true);
        host.run();
        assertEquals("denied", request.result.get("status"));
        for (Map.Entry<String, Call> made : everyOtherCall().entrySet()) {
            if (STOP_CALLS.contains(made.getKey())) {
                assertNothingWasGoing(made.getKey(), made.getValue());
                continue;
            }
            assertEquals(made.getKey(), 1, made.getValue().count);
            assertEquals(made.getKey(), "PERMISSION_DENIED", made.getValue().code());
        }
        assertEquals("the question of requestPermission() and no call to the Bluetooth stack",
                Collections.singletonList("requestPermission"), host.log);
        assertEquals("one question only", 1, host.questions);
        assertEquals(0, host.watches);
        assertTrue(host.events.isEmpty());
    }

    @Test
    public void withThePermissionTheGateLetsEveryCallThrough() {
        Map<String, Call> made = everyOtherCall();
        List<String> gate = Arrays.asList("NOT_SUPPORTED", "PERMISSION_REQUIRED", "PERMISSION_DENIED");
        for (Map.Entry<String, Call> call : made.entrySet()) {
            assertEquals(call.getKey(), 1, call.getValue().count);
            assertFalse(call.getKey() + ": " + call.getValue().code(), gate.contains(call.getValue().code()));
        }
        // the calls for a connection that is not there say so
        for (String name : new String[]{"discover", "read", "write", "setNotify", "requestMtu", "readRssi"}) {
            assertEquals(name, "NOT_CONNECTED", made.get(name).code());
        }
        assertEquals("NOT_FOUND", made.get("respond").code());
        assertNotNull(made.get("stopAll").result);
    }

    /* State ==================================================================== */

    @Test
    public void bluetoothOffAtTheStart() {
        host.adapter = "poweredOff";
        Call scan = call();
        Call state = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        core.getState(state);
        host.run();
        assertEquals("POWERED_OFF", scan.code());
        assertEquals(false, state.result.get("poweredOn"));
        assertTrue(host.log.isEmpty());
    }

    @Test
    public void theAppNotInFront() {
        host.inFront = false;
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        assertEquals("STOPPED", scan.code());
        assertEquals("background", scan.fact("reason"));
        assertEquals(Arrays.asList("watch", "unwatch"), host.log);
    }

    @Test
    public void callsThatComeDuringTheLookAtTheAppStateWaitForIt() {
        host.holdLifecycleAnswer = true;
        Call scan = call();
        Call connect = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        core.connect("D1", 15000, connect);
        host.run();
        assertEquals(1, host.watches);
        assertEquals(0, scan.count);
        host.holdLifecycle.inFront(true);
        host.run();
        assertNotNull(scan.result);
        assertEquals(1, host.count("connect D1"));
        // the connect waits for the stack, with its time limit
        leftOpen.add(connect);
    }

    /* Scan ==================================================================== */

    @Test
    public void scanOptions() {
        for (List<String> bad : Arrays.asList(Collections.<String>emptyList(), uuids("x"), uuids(SERVICE, ""))) {
            Call scan = call();
            core.startScan(bad, false, 30000, scan);
            host.run();
            assertEquals("INVALID_OPTIONS", scan.code());
        }
        assertTrue(host.log.isEmpty());
    }

    @Test
    public void scanResultsAndTheRepeatRules() {
        Call scan = call();
        core.startScan(uuids(SERVICE.toLowerCase()), false, 30000, scan);
        host.run();
        assertEquals(1, scan.result.get("scanId"));
        Call busy = call();
        core.startScan(uuids(SERVICE), false, 30000, busy);
        host.run();
        assertEquals("BUSY", busy.code());

        BluetoothLeCore.Advertisement advertisement = new BluetoothLeCore.Advertisement();
        advertisement.serviceUuids.add(SERVICE);
        core.onScanResult("D1", advertisement, -50);
        // Android reports the same device again and again
        core.onScanResult("D1", advertisement, -51);
        host.run();
        assertEquals(1, countOf("scanResult"));

        // the scan response came: more data, a new result
        BluetoothLeCore.Advertisement more = new BluetoothLeCore.Advertisement();
        more.serviceUuids.add(SERVICE);
        more.serviceData.put(SERVICE, "58616D616E2D32");
        core.onScanResult("D1", more, -52);
        host.run();
        assertEquals(2, countOf("scanResult"));
        Map<String, Object> result = last("scanResult");
        assertEquals("D1", result.get("deviceId"));
        assertNull(result.get("localName"));
        assertEquals("58616D616E2D32", ((Map<?, ?>) result.get("serviceData")).get(SERVICE));
        assertEquals(-52, result.get("rssi"));

        Call stop = call();
        core.stopScan(stop);
        host.run();
        assertEquals(true, stop.result.get("stopped"));
        assertEquals("stopped", last("scanStopped").get("reason"));
        assertEquals(1, host.count("stopScan"));

        // a late result of the stack after the stop is not an event
        core.onScanResult("D2", more, -40);
        host.run();
        assertEquals(2, countOf("scanResult"));
    }

    @Test
    public void scanWithDuplicatesHasARateLimit() {
        core.startScan(uuids(SERVICE), true, 30000, call());
        host.run();
        BluetoothLeCore.Advertisement advertisement = new BluetoothLeCore.Advertisement();
        // the first two events of a device are free (the advertisement, then its scan response)
        core.onScanResult("D1", advertisement, -50);
        core.onScanResult("D1", advertisement, -51);
        core.onScanResult("D1", advertisement, -52);
        core.onScanResult("D1", advertisement, -53);
        host.run();
        assertEquals(BluetoothLeCore.SCAN_FIRST_EVENTS, countOf("scanResult"));
        host.advance(BluetoothLeCore.DUPLICATE_INTERVAL_MS);
        core.onScanResult("D1", advertisement, -54);
        core.onScanResult("D1", advertisement, -55);
        host.run();
        assertEquals(BluetoothLeCore.SCAN_FIRST_EVENTS + 1, countOf("scanResult"));
    }

    @Test
    public void aDeviceThatChangesItsDataWithEachPacketDoesNotGiveAnEventForEachPacket() {
        for (boolean duplicates : new boolean[]{false, true}) {
            setUp();
            core.startScan(uuids(SERVICE), duplicates, 30000, call());
            host.run();
            for (int i = 0; i < 100; i++) {
                BluetoothLeCore.Advertisement advertisement = new BluetoothLeCore.Advertisement();
                advertisement.manufacturerData = BluetoothLeCodec.toHex(new byte[]{(byte) i});
                core.onScanResult("D1", advertisement, -50);
            }
            host.run();
            assertEquals("allowDuplicates " + duplicates, BluetoothLeCore.SCAN_FIRST_EVENTS, countOf("scanResult"));

            // after the interval the device gives one event, with the data of then
            host.advance(BluetoothLeCore.DUPLICATE_INTERVAL_MS);
            BluetoothLeCore.Advertisement later = new BluetoothLeCore.Advertisement();
            later.manufacturerData = "FF";
            core.onScanResult("D1", later, -50);
            core.onScanResult("D1", new BluetoothLeCore.Advertisement(), -50);
            host.run();
            assertEquals(BluetoothLeCore.SCAN_FIRST_EVENTS + 1, countOf("scanResult"));
            assertEquals("FF", last("scanResult").get("manufacturerData"));
        }
    }

    @Test
    public void aScanHasALimitOnTheNumberOfDevicesAndTellsJs() {
        // a sender with a new address for each packet
        core.startScan(uuids(SERVICE), true, 30000, call());
        host.run();
        for (int i = 0; i < BluetoothLeCore.MAX_SCAN_DEVICES + 500; i++) {
            if (i % 100 == 0) {
                host.advance(1000);
            }
            core.onScanResult("X" + i, new BluetoothLeCore.Advertisement(), -50);
        }
        host.run();
        assertEquals(BluetoothLeCore.MAX_SCAN_DEVICES, countOf("scanResult"));
        // JS is told, one time: a device that starts now gives no event in this scan
        assertEquals(1, countOf("scanFull"));
        assertEquals(1, last("scanFull").get("scanId"));
        assertEquals(BluetoothLeCore.MAX_SCAN_DEVICES, last("scanFull").get("maxDevices"));
        // a device from before the limit still reports
        host.advance(1000);
        core.onScanResult("X0", new BluetoothLeCore.Advertisement(), -40);
        host.run();
        assertEquals(BluetoothLeCore.MAX_SCAN_DEVICES + 1, countOf("scanResult"));

        // the next scan starts from zero
        core.stopScan(call());
        core.startScan(uuids(SERVICE), false, 30000, call());
        host.run();
        host.events.clear();
        core.onScanResult("NEW", new BluetoothLeCore.Advertisement(), -50);
        host.run();
        assertEquals(1, countOf("scanResult"));
        assertEquals(0, countOf("scanFull"));
    }

    @Test
    public void theHostCanTellThatItsListOfDevicesIsFull() {
        core.onScanListFull(1);
        host.run();
        assertEquals("no scan: nothing", 0, countOf("scanFull"));
        core.startScan(uuids(SERVICE), false, 30000, call());
        host.run();
        assertEquals("the host gets the id of the scan", 1, host.lastScanId);
        core.onScanListFull(1);
        core.onScanListFull(1);
        host.run();
        assertEquals(1, countOf("scanFull"));

        // a late call of the scan before must not mark the next scan as full
        core.stopScan(call());
        core.startScan(uuids(SERVICE), false, 30000, call());
        host.run();
        host.events.clear();
        core.onScanListFull(1);
        host.run();
        assertEquals(0, countOf("scanFull"));
        core.onScanListFull(2);
        host.run();
        assertEquals(1, countOf("scanFull"));
        assertEquals(2, last("scanFull").get("scanId"));
    }

    @Test
    public void allDevicesOfAScanTogetherHaveALimitInASecond() {
        core.startScan(uuids(SERVICE), true, 30000, call());
        host.run();
        // 250 devices that each keep to their own limit
        for (int i = 0; i < 250; i++) {
            core.onScanResult("X" + i, new BluetoothLeCore.Advertisement(), -50);
        }
        host.run();
        assertEquals(BluetoothLeCore.MAX_SCAN_EVENTS_PER_SECOND, countOf("scanResult"));
        // a device that was dropped is not lost: it reports in the next second
        host.advance(1000);
        core.onScanResult("X249", new BluetoothLeCore.Advertisement(), -50);
        host.run();
        assertEquals(BluetoothLeCore.MAX_SCAN_EVENTS_PER_SECOND + 1, countOf("scanResult"));
        assertEquals("X249", last("scanResult").get("deviceId"));
    }

    @Test
    public void aScanEndsAtItsTimeLimit() {
        core.startScan(uuids(SERVICE), false, 2000, call());
        host.run();
        host.advance(1999);
        assertNull(last("scanStopped"));
        host.advance(1);
        assertEquals("timeout", last("scanStopped").get("reason"));
        Call stop = call();
        core.stopScan(stop);
        host.run();
        assertEquals(false, stop.result.get("stopped"));
    }

    @Test
    public void theStackReportsAFailedScanAfterTheStart() {
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        assertNotNull(scan.result);
        // SCAN_FAILED_SCANNING_TOO_FREQUENTLY
        core.onScanFailed(6);
        host.run();
        Map<String, Object> stopped = last("scanStopped");
        assertEquals("failed", stopped.get("reason"));
        Map<?, ?> facts = (Map<?, ?>) ((Map<?, ?>) stopped.get("error")).get("userInfo");
        assertEquals(6, facts.get("scanFailure"));
        assertEquals("scan", facts.get("stage"));

        // a new scan can start
        Call again = call();
        core.startScan(uuids(SERVICE), false, 30000, again);
        host.run();
        assertEquals(2, again.result.get("scanId"));
    }

    @Test
    public void theStackThrowsAtTheScanStart() {
        host.throwing.put("startScan", new SecurityException("Need android.permission.BLUETOOTH_SCAN for AA:BB:CC:DD:EE:FF"));
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        assertEquals("NATIVE_ERROR", scan.code());
        assertEquals("java.lang.SecurityException", scan.fact("exception"));
        assertFalse("no address in a failure", scan.failure.message.contains("AA:BB") || scan.failure.facts.toString().contains("AA:BB"));
        assertNull(last("scanStopped"));
    }

    /* Connection ==================================================================== */

    @Test
    public void connectAndDisconnect() {
        connectAndDiscover();
        assertEquals("connected", last("connectionState").get("state"));

        // a second connect to a connected device answers at once
        Call again = call();
        core.connect("D1", 15000, again);
        host.run();
        assertEquals("D1", again.result.get("deviceId"));
        assertEquals(1, host.count("connect D1"));

        Call disconnect = call();
        core.disconnect("D1", disconnect);
        host.run();
        assertEquals("the answer comes when the stack reported the end", 0, disconnect.count);
        assertEquals(1, host.count("disconnect D1"));
        assertEquals("close() comes after the stack reported the end", 0, host.count("close D1"));

        core.onConnectionState("D1", 0, false);
        host.run();
        assertEquals(true, disconnect.result.get("disconnected"));
        assertEquals("local", last("connectionState").get("reason"));
        assertEquals(1, host.count("close D1"));

        Call none = call();
        core.disconnect("D1", none);
        host.run();
        assertEquals(false, none.result.get("disconnected"));
    }

    @Test
    public void disconnectDoesNotWaitForEverForTheStack() {
        connectAndDiscover();
        Call disconnect = call();
        core.disconnect("D1", disconnect);
        host.run();
        host.advance(BluetoothLeCore.DISCONNECT_TIMEOUT_MS);
        assertEquals(true, disconnect.result.get("disconnected"));
        assertEquals("disconnected", last("connectionState").get("state"));
        assertEquals(1, host.count("close D1"));
    }

    @Test
    public void status133AtAConnectIsAFailureWithTheNumberAndTheObjectIsClosed() {
        Call unknown = call();
        core.connect("D9", 15000, unknown);
        host.run();
        assertEquals("NOT_FOUND", unknown.code());

        Call connect = call();
        core.connect("D1", 15000, connect);
        host.run();
        Call busy = call();
        core.connect("D1", 15000, busy);
        host.run();
        assertEquals("BUSY", busy.code());

        core.onConnectionState("D1", 133, false);
        host.run();
        assertEquals("NATIVE_ERROR", connect.code());
        assertEquals(133, connect.fact("gattStatus"));
        assertEquals("connect", connect.fact("stage"));
        assertEquals(1, host.count("close D1"));
        assertNull("a connection that was never made has no event", last("connectionState"));

        // no hidden retry: JS decides
        assertEquals(1, host.count("connect D1"));
    }

    @Test
    public void connectHasATimeLimitAndALateConnectionIsNotUsed() {
        Call connect = call();
        core.connect("D1", 5000, connect);
        host.run();
        host.advance(5000);
        assertEquals("TIMEOUT", connect.code());
        assertEquals(1, host.count("disconnect D1"));
        assertEquals(1, host.count("close D1"));

        core.onConnectionState("D1", 0, true);
        host.run();
        assertNull(last("connectionState"));
    }

    @Test
    public void disconnectDuringAConnect() {
        Call connect = call();
        core.connect("D1", 15000, connect);
        host.run();
        Call disconnect = call();
        core.disconnect("D1", disconnect);
        host.run();
        assertEquals("DISCONNECTED", connect.code());
        assertEquals(true, disconnect.result.get("disconnected"));
        assertEquals(1, host.count("close D1"));
        assertNull(last("connectionState"));
    }

    @Test
    public void thePeerGoesAwayInTheMiddleOfAnExchange() {
        connectAndDiscover();
        Call read = call();
        Call write = call();
        core.read("D1", SERVICE, TX, read);
        core.write("D1", SERVICE, RX, "00", true, write);
        host.run();
        // GATT_CONN_TERMINATE_PEER_USER
        core.onConnectionState("D1", 19, false);
        host.run();

        assertEquals("DISCONNECTED", read.code());
        assertEquals(19, read.fact("gattStatus"));
        assertEquals("the call that waited behind it too", "DISCONNECTED", write.code());
        Map<String, Object> event = last("connectionState");
        assertEquals("remote", event.get("reason"));
        assertEquals(19, ((Map<?, ?>) ((Map<?, ?>) event.get("error")).get("userInfo")).get("gattStatus"));
        assertEquals(1, host.count("close D1"));

        Call after = call();
        core.read("D1", SERVICE, TX, after);
        host.run();
        assertEquals("NOT_CONNECTED", after.code());
    }

    /* Operations ==================================================================== */

    @Test
    public void oneOperationAtATimeInTheOrderOfTheCalls() {
        connectAndDiscover();
        host.log.clear();
        Call first = call();
        Call second = call();
        Call rssi = call();
        core.read("D1", SERVICE, TX, first);
        core.write("D1", SERVICE, RX, "0102", true, second);
        core.readRssi("D1", rssi);
        host.run();
        assertEquals("Android drops a second operation: it waits for the answer to the first", Collections.singletonList("read 6E400003"), host.log);

        core.onCharacteristicRead("D1", SERVICE, TX, new byte[]{(byte) 0xAB}, 0);
        host.run();
        assertEquals("AB", first.result.get("value"));
        assertEquals(Arrays.asList("read 6E400003", "write 6E400002 2 true"), host.log);

        // GATT_WRITE_NOT_PERMITTED
        core.onCharacteristicWrite("D1", SERVICE, RX, 3);
        host.run();
        assertEquals("NATIVE_ERROR", second.code());
        assertEquals(3, second.fact("gattStatus"));
        assertEquals("write", second.fact("stage"));

        core.onRssi("D1", -61, 0);
        host.run();
        assertEquals(-61, rssi.result.get("rssi"));
    }

    @Test
    public void anOperationWithoutAnswerEndsTheConnection() {
        connectAndDiscover();
        Call stuck = call();
        Call next = call();
        core.read("D1", SERVICE, TX, stuck);
        core.readRssi("D1", next);
        host.run();
        host.log.clear();
        // a read can be many packets: its limit is the long one
        host.advance(BluetoothLeCore.OPERATION_TIMEOUT_MS);
        assertEquals(0, stuck.count);
        host.advance(BluetoothLeCore.LONG_OPERATION_TIMEOUT_MS - BluetoothLeCore.OPERATION_TIMEOUT_MS);
        assertEquals("TIMEOUT", stuck.code());
        // The stack does not say for which call an answer is. The next operation is NOT started: the link ends.
        assertEquals(0, host.count("readRssi D1"));
        assertEquals(Arrays.asList("disconnect D1", "close D1"), host.log);
        assertEquals("DISCONNECTED", next.code());
        assertEquals("timeout", next.fact("reason"));
        assertEquals("disconnected", last("connectionState").get("state"));
        assertEquals("timeout", last("connectionState").get("reason"));

        // the late answers find nothing
        core.onCharacteristicRead("D1", SERVICE, TX, new byte[]{1}, 0);
        core.onRssi("D1", -40, 0);
        core.onConnectionState("D1", 0, false);
        host.run();
        assertEquals(1, stuck.count);
        assertEquals(1, next.count);
        assertEquals("connected, then disconnected", 2, countOf("connectionState"));
    }

    @Test
    public void aLateAnswerIsNeverTheAnswerOfTheNextCallOfTheSameKind() {
        // write(X, A) gets no answer, JS sends write(X, B): the late answer of A must not be the answer of B
        connectAndDiscover();
        Call a = call();
        core.write("D1", SERVICE, RX, "0A", true, a);
        host.run();
        host.advance(BluetoothLeCore.OPERATION_TIMEOUT_MS);
        assertEquals("TIMEOUT", a.code());

        Call b = call();
        core.write("D1", SERVICE, RX, "0B", true, b);
        host.run();
        assertEquals("the connection is gone: B is not sent on it", "NOT_CONNECTED", b.code());
        core.onCharacteristicWrite("D1", SERVICE, RX, 0);
        host.run();
        assertEquals(1, b.count);
        assertEquals(1, host.count("write 6E400002 1 true"));
    }

    @Test
    public void theStackDoesNotTakeACallOrThrows() {
        connectAndDiscover();
        host.refused.add("read");
        host.throwing.put("readRssi", new IllegalStateException("dead"));
        Call refused = call();
        Call thrown = call();
        Call fine = call();
        core.read("D1", SERVICE, TX, refused);
        core.readRssi("D1", thrown);
        core.write("D1", SERVICE, RX, "00", true, fine);
        host.run();
        assertEquals("FAILED", refused.code());
        assertEquals("NATIVE_ERROR", thrown.code());
        assertEquals("java.lang.IllegalStateException", thrown.fact("exception"));
        // the queue is not stuck behind them
        core.onCharacteristicWrite("D1", SERVICE, RX, 0);
        host.run();
        assertNotNull(fine.result);
    }

    @Test
    public void characteristicsMustBeDiscoveredFirst() {
        core.connect("D1", 15000, call());
        host.run();
        core.onConnectionState("D1", 0, true);
        host.run();
        Call read = call();
        Call notConnected = call();
        Call badUuid = call();
        core.read("D1", SERVICE, TX, read);
        core.read("D2", SERVICE, TX, notConnected);
        core.read("D1", "x", TX, badUuid);
        host.run();
        assertEquals("NOT_FOUND", read.code());
        assertEquals("NOT_CONNECTED", notConnected.code());
        assertEquals("INVALID_VALUE", badUuid.code());
        assertEquals(0, host.count("read 6E400003"));
    }

    @Test
    public void discoverGivesTheServicesThatWereAskedFor() {
        connectAndDiscover();
        Call some = call();
        core.discover("D1", uuids("180D"), some);
        host.run();
        core.onServicesDiscovered("D1", 0);
        host.run();
        assertEquals(0, ((List<?>) some.result.get("services")).size());

        Call all = call();
        core.discover("D1", uuids(SERVICE.toLowerCase()), all);
        host.run();
        core.onServicesDiscovered("D1", 0);
        host.run();
        List<?> services = (List<?>) all.result.get("services");
        assertEquals(1, services.size());
        Map<?, ?> service = (Map<?, ?>) services.get(0);
        assertEquals(SERVICE, service.get("uuid"));
        assertEquals(2, ((List<?>) service.get("characteristics")).size());

        Call failed = call();
        core.discover("D1", Collections.<String>emptyList(), failed);
        host.run();
        core.onServicesDiscovered("D1", 129);
        host.run();
        assertEquals(129, failed.fact("gattStatus"));
    }

    @Test
    public void aWriteWithoutResponseIsOnePacketOfTheMtu() {
        connectAndDiscover();
        // MTU 23: 20 bytes
        Call tooLong = call();
        core.write("D1", SERVICE, RX, repeat("00", 21), false, tooLong);
        host.run();
        assertEquals("VALUE_TOO_LONG", tooLong.code());
        assertEquals(20, tooLong.fact("maxLength"));
        assertEquals("Android would cut the value without a word: it is not sent", 0, host.count("write 6E400002 21 false"));

        Call mtu = call();
        core.requestMtu("D1", 517, mtu);
        host.run();
        assertEquals(1, host.count("requestMtu 517"));
        core.onMtuChanged("D1", 247, 0);
        host.run();
        assertEquals(247, mtu.result.get("mtu"));

        Call fits = call();
        core.write("D1", SERVICE, RX, repeat("00", 244), false, fits);
        host.run();
        // Android reports a write without response too, when the stack took it
        core.onCharacteristicWrite("D1", SERVICE, RX, 0);
        host.run();
        assertNotNull(fits.result);

        // with response: up to 512 bytes (the stack sends a long write)
        Call notHex = call();
        Call over = call();
        Call longest = call();
        core.write("D1", SERVICE, RX, "zz", true, notHex);
        core.write("D1", SERVICE, RX, repeat("00", 513), true, over);
        core.write("D1", SERVICE, RX, repeat("00", 512), true, longest);
        host.run();
        assertEquals("INVALID_VALUE", notHex.code());
        assertEquals("VALUE_TOO_LONG", over.code());
        assertEquals(1, host.count("write 6E400002 512 true"));
        core.onCharacteristicWrite("D1", SERVICE, RX, 0);
        host.run();
        assertNotNull(longest.result);
    }

    @Test
    public void thePeerAsksForAnotherMtu() {
        connectAndDiscover();
        core.onMtuChanged("D1", 185, 0);
        host.run();
        Call again = call();
        core.connect("D1", 15000, again);
        host.run();
        assertEquals(185, again.result.get("mtu"));
    }

    @Test
    public void notificationsComeOnlyAfterSubscribe() {
        connectAndDiscover();
        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{1});
        host.run();
        assertNull("not subscribed", last("valueChanged"));

        Call subscribe = call();
        core.setNotify("D1", SERVICE, TX, true, subscribe);
        host.run();
        assertEquals(1, host.count("setNotify 6E400003 true"));
        core.onNotifyState("D1", SERVICE, TX, 0);
        host.run();
        assertNotNull(subscribe.result);

        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{2, 3});
        host.run();
        assertEquals("0203", last("valueChanged").get("value"));

        Call unsubscribe = call();
        core.setNotify("D1", SERVICE, TX, false, unsubscribe);
        host.run();
        core.onNotifyState("D1", SERVICE, TX, 0);
        host.run();
        host.events.clear();
        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{4});
        host.run();
        assertNull(last("valueChanged"));

        // the peer refuses the subscription
        Call refused = call();
        core.setNotify("D1", SERVICE, TX, true, refused);
        host.run();
        core.onNotifyState("D1", SERVICE, TX, 6);
        host.run();
        assertEquals(6, refused.fact("gattStatus"));
        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{5});
        host.run();
        assertNull(last("valueChanged"));
    }

    @Test
    public void thePeerChangesItsServices() {
        connectAndDiscover();
        core.setNotify("D1", SERVICE, TX, true, call());
        host.run();
        core.onNotifyState("D1", SERVICE, TX, 0);
        host.run();

        // also what a central sees when only the app of the peer ends: the link stays, the services go
        core.onServicesChanged("D1");
        core.onServicesChanged("D2");
        host.run();
        assertEquals(1, countOf("servicesChanged"));
        assertEquals("D1", last("servicesChanged").get("deviceId"));

        Call read = call();
        core.read("D1", SERVICE, TX, read);
        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{1});
        host.run();
        assertEquals("NOT_FOUND", read.code());
        assertNull("the subscription went with the services", last("valueChanged"));

        // discover again, and the characteristic can be used again
        Call discover = call();
        core.discover("D1", Collections.<String>emptyList(), discover);
        host.run();
        core.onServicesDiscovered("D1", 0);
        host.run();
        Call again = call();
        core.read("D1", SERVICE, TX, again);
        host.run();
        core.onCharacteristicRead("D1", SERVICE, TX, new byte[]{7}, 0);
        host.run();
        assertEquals("07", again.result.get("value"));
    }

    /* Peripheral role ==================================================================== */

    @Test
    public void serviceRulesAndOneAddAtATime() {
        List<BluetoothLeCore.Service> bad = Arrays.asList(
                null,
                new BluetoothLeCore.Service("x", Collections.singletonList(characteristic(RX, null, "read"))),
                new BluetoothLeCore.Service(SERVICE, Collections.<BluetoothLeCore.Characteristic>emptyList()),
                new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null))),
                new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null, "fly"))),
                new BluetoothLeCore.Service(SERVICE, Arrays.asList(characteristic(RX, null, "read"), characteristic(RX, null, "write"))),
                new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, new byte[]{0}, "write"))));
        for (BluetoothLeCore.Service service : bad) {
            Call add = call();
            core.addService(service, add);
            host.run();
            assertEquals("INVALID_OPTIONS", add.code());
        }
        assertTrue(host.log.isEmpty());

        // two services: Android takes the second one after the first is added
        Call first = call();
        Call second = call();
        Call twice = call();
        String other = "0000180D-0000-1000-8000-00805F9B34FB";
        core.addService(new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null, "read"))), first);
        core.addService(new BluetoothLeCore.Service(other, Collections.singletonList(characteristic(RX, null, "read"))), second);
        core.addService(new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null, "read"))), twice);
        host.run();
        assertEquals("BUSY", twice.code());
        assertEquals(1, host.count("openServer"));
        assertEquals(1, host.count("addService 6E400001"));
        assertEquals(0, host.count("addService 0000180D"));

        core.onServiceAdded(SERVICE, 0);
        host.run();
        assertNotNull(first.result);
        assertEquals(1, host.count("addService 0000180D"));
        // the stack refuses the second one
        core.onServiceAdded(other, 133);
        host.run();
        assertEquals(133, second.fact("gattStatus"));

        Call state = call();
        core.getState(state);
        host.run();
        assertEquals(Collections.singletonList(SERVICE), state.result.get("services"));
    }

    @Test
    public void aFixedValueIsAnsweredWithoutJs() {
        addTestService();
        core.onReadRequest("C1", 1, 0, SERVICE, FIXED);
        core.onReadRequest("C1", 2, 3, SERVICE, FIXED);
        core.onReadRequest("C1", 3, 5, SERVICE, FIXED);
        core.onReadRequest("C1", 4, 6, SERVICE, FIXED);
        host.run();
        assertNull(last("readRequest"));
        assertEquals(4, host.responses.size());
        assertEquals("0102030405", BluetoothLeCodec.toHex((byte[]) host.responses.get(0)[4]));
        assertEquals("0405", BluetoothLeCodec.toHex((byte[]) host.responses.get(1)[4]));
        assertEquals(3, host.responses.get(1)[3]);
        assertEquals("", BluetoothLeCodec.toHex((byte[]) host.responses.get(2)[4]));
        assertEquals(BluetoothLeCodec.ATT_INVALID_OFFSET, status(host.responses.get(3)));

        // a characteristic that cannot be read, and one that is not there
        core.onReadRequest("C1", 5, 0, SERVICE, TX);
        core.onReadRequest("C1", 6, 0, SERVICE, "0000FFFF-0000-1000-8000-00805F9B34FB");
        host.run();
        assertEquals(0x02, status(host.responses.get(4)));
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(host.responses.get(5)));
    }

    @Test
    public void aReadGoesToJsOneTimeAndALongReadUsesTheSameValue() {
        addTestService();
        core.onReadRequest("C1", 11, 0, SERVICE, RX);
        host.run();
        Map<String, Object> request = last("readRequest");
        int requestId = (Integer) request.get("requestId");
        assertEquals("C1", request.get("centralId"));
        assertTrue(host.responses.isEmpty());

        Call respond = call();
        core.respond(requestId, 0, repeat("AB", 300), respond);
        host.run();
        assertNotNull(respond.result);
        assertEquals(11, lastResponse()[1]);
        assertEquals(300, ((byte[]) lastResponse()[4]).length);

        // the next parts of the same read: no second question to JS
        host.events.clear();
        core.onReadRequest("C1", 12, 22, SERVICE, RX);
        host.run();
        assertNull(last("readRequest"));
        assertEquals(278, ((byte[]) lastResponse()[4]).length);
        assertEquals(22, lastResponse()[3]);

        // a new read (offset 0) asks JS again; another central has no value yet
        core.onReadRequest("C1", 13, 0, SERVICE, RX);
        core.onReadRequest("C2", 14, 5, SERVICE, RX);
        host.run();
        assertEquals(2, countOf("readRequest"));

        Call twice = call();
        core.respond(requestId, 0, "00", twice);
        host.run();
        assertEquals("NOT_FOUND", twice.code());
    }

    @Test
    public void answerRules() {
        addTestService();
        core.onReadRequest("C1", 21, 0, SERVICE, RX);
        host.run();
        int requestId = (Integer) last("readRequest").get("requestId");

        Call badStatus = call();
        Call badValue = call();
        Call tooLong = call();
        core.respond(requestId, 0x99, "", badStatus);
        core.respond(requestId, 0, "zz", badValue);
        core.respond(requestId, 0, repeat("00", 513), tooLong);
        host.run();
        assertEquals("INVALID_OPTIONS", badStatus.code());
        assertEquals("INVALID_VALUE", badValue.code());
        assertEquals("VALUE_TOO_LONG", tooLong.code());
        assertTrue("a call that is not valid does not use up the request", host.responses.isEmpty());

        Call refuse = call();
        core.respond(requestId, 0x02, "", refuse);
        host.run();
        assertEquals(0x02, status(lastResponse()));
        assertNull(lastResponse()[4]);
    }

    @Test
    public void jsDoesNotAnswerInTime() {
        addTestService();
        core.onReadRequest("C1", 31, 0, SERVICE, RX);
        host.run();
        int requestId = (Integer) last("readRequest").get("requestId");
        host.advance(BluetoothLeCore.REQUEST_TIMEOUT_MS);
        assertEquals(31, lastResponse()[1]);
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        assertEquals(requestId, last("requestTimedOut").get("requestId"));

        Call late = call();
        core.respond(requestId, 0, "00", late);
        host.run();
        assertEquals("NOT_FOUND", late.code());
        assertEquals("the central got one answer", 1, host.responses.size());
    }

    @Test
    public void writeRequests() {
        addTestService();
        core.onWriteRequest("C1", 41, SERVICE, RX, false, true, 0, new byte[]{1, 2, 3});
        host.run();
        Map<String, Object> request = last("writeRequest");
        assertEquals("010203", request.get("value"));
        assertEquals(true, request.get("responseNeeded"));
        assertTrue(host.responses.isEmpty());
        Call respond = call();
        core.respond((Integer) request.get("requestId"), 0, "", respond);
        host.run();
        assertEquals(41, lastResponse()[1]);
        assertEquals(0, status(lastResponse()));

        // a write without response: an event, no answer
        host.events.clear();
        host.responses.clear();
        core.onWriteRequest("C1", 42, SERVICE, COMMAND, false, false, 0, new byte[]{7});
        host.run();
        assertNull(last("writeRequest").get("requestId"));
        assertEquals(false, last("writeRequest").get("responseNeeded"));
        assertTrue(host.responses.isEmpty());

        // not writable, not there, an offset without a long write
        host.events.clear();
        core.onWriteRequest("C1", 43, SERVICE, TX, false, true, 0, new byte[]{1});
        core.onWriteRequest("C1", 44, SERVICE, "0000FFFF-0000-1000-8000-00805F9B34FB", false, true, 0, new byte[]{1});
        core.onWriteRequest("C1", 45, SERVICE, RX, false, true, 4, new byte[]{1});
        host.run();
        assertNull(last("writeRequest"));
        assertEquals(0x03, status(host.responses.get(0)));
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(host.responses.get(1)));
        assertEquals(BluetoothLeCodec.ATT_INVALID_OFFSET, status(host.responses.get(2)));
    }

    @Test
    public void aLongWriteComesToJsAsOneRequestWhenTheCentralExecutesIt() {
        addTestService();
        core.onWriteRequest("C1", 51, SERVICE, RX, true, true, 0, new byte[]{1, 2});
        core.onWriteRequest("C1", 52, SERVICE, RX, true, true, 2, new byte[]{3});
        host.run();
        assertNull("nothing to JS before the execute", last("writeRequest"));
        // the protocol wants each part back
        assertEquals(2, host.responses.size());
        assertEquals("0102", BluetoothLeCodec.toHex((byte[]) host.responses.get(0)[4]));
        assertEquals(2, host.responses.get(1)[3]);

        core.onExecuteWrite("C1", 53, true);
        host.run();
        Map<String, Object> request = last("writeRequest");
        assertEquals("010203", request.get("value"));
        Call respond = call();
        core.respond((Integer) request.get("requestId"), 0x03, "", respond);
        host.run();
        assertEquals(53, lastResponse()[1]);
        assertEquals(0x03, status(lastResponse()));

        // the central gives the long write up
        host.events.clear();
        core.onWriteRequest("C1", 54, SERVICE, RX, true, true, 0, new byte[]{9});
        core.onExecuteWrite("C1", 55, false);
        host.run();
        assertNull(last("writeRequest"));
        assertEquals(0, status(lastResponse()));
        // and its parts are gone
        core.onExecuteWrite("C1", 56, true);
        host.run();
        assertNull(last("writeRequest"));

        // parts of two characteristics, parts with a gap, too many bytes
        core.onWriteRequest("C1", 57, SERVICE, RX, true, true, 0, new byte[]{1});
        core.onWriteRequest("C1", 58, SERVICE, COMMAND, true, true, 0, new byte[]{1});
        core.onExecuteWrite("C1", 59, true);
        host.run();
        assertEquals(BluetoothLeCodec.ATT_REQUEST_NOT_SUPPORTED, status(lastResponse()));
        core.onWriteRequest("C1", 60, SERVICE, RX, true, true, 1, new byte[]{1});
        core.onExecuteWrite("C1", 61, true);
        host.run();
        assertEquals(BluetoothLeCodec.ATT_INVALID_OFFSET, status(lastResponse()));
        core.onWriteRequest("C1", 62, SERVICE, RX, true, true, 0, new byte[512]);
        core.onWriteRequest("C1", 63, SERVICE, RX, true, true, 512, new byte[]{1});
        host.run();
        assertEquals(BluetoothLeCodec.ATT_INVALID_LENGTH, status(lastResponse()));
        assertNull(last("writeRequest"));
    }

    @Test
    public void subscriptionsOfACentral() {
        addTestService();
        core.onCentralConnection("C1", true);
        core.onCentralMtu("C1", 247);
        core.onSubscriptionWrite("C1", 71, SERVICE, TX, true, new byte[]{1, 0});
        host.run();
        assertEquals(true, last("centralConnection").get("connected"));
        // the server takes hold of the link, one time: without it Android ends an idle link after a second
        core.onCentralConnection("C1", true);
        host.run();
        assertEquals(1, host.count("holdCentral C1"));
        assertEquals(1, countOf("centralConnection"));
        Map<String, Object> changed = last("subscriptionChanged");
        assertEquals(true, changed.get("subscribed"));
        assertEquals(244, changed.get("maxUpdateLength"));
        assertEquals(0, status(lastResponse()));

        // the same again is not a change; the central reads its setting back
        core.onSubscriptionWrite("C1", 72, SERVICE, TX, true, new byte[]{1, 0});
        core.onSubscriptionRead("C1", 73, 0, SERVICE, TX);
        host.run();
        assertEquals(1, countOf("subscriptionChanged"));
        assertEquals("0100", BluetoothLeCodec.toHex((byte[]) lastResponse()[4]));

        // a characteristic without notifications, a value of the wrong length
        core.onSubscriptionWrite("C1", 74, SERVICE, RX, true, new byte[]{1, 0});
        host.run();
        assertEquals(0x03, status(lastResponse()));
        core.onSubscriptionWrite("C1", 75, SERVICE, TX, true, new byte[]{1});
        host.run();
        assertEquals(BluetoothLeCodec.ATT_INVALID_LENGTH, status(lastResponse()));

        // the central leaves: its subscription and its open request go with it
        core.onReadRequest("C1", 76, 0, SERVICE, RX);
        host.run();
        int requestId = (Integer) last("readRequest").get("requestId");
        core.onCentralConnection("C1", false);
        host.run();
        assertEquals(false, last("subscriptionChanged").get("subscribed"));
        assertEquals(false, last("centralConnection").get("connected"));
        assertEquals("the hold on its link is let go", 1, host.count("releaseCentral C1"));
        Call late = call();
        Call notify = call();
        core.respond(requestId, 0, "00", late);
        core.notify(SERVICE, TX, "01", null, notify);
        host.run();
        assertEquals("NOT_FOUND", late.code());
        assertEquals("NOT_SUBSCRIBED", notify.code());
        assertEquals("no timer of the request is left", 0, host.liveTimers());
    }

    @Test
    public void notificationsGoToOneCentralAtATime() {
        addTestService();
        Call nobody = call();
        core.notify(SERVICE, TX, "01", null, nobody);
        host.run();
        assertEquals("NOT_SUBSCRIBED", nobody.code());

        subscribe("C1", TX);
        subscribe("C2", TX);
        Call all = call();
        Call one = call();
        core.notify(SERVICE, TX, "0102", null, all);
        core.notify(SERVICE, TX, "03", "C2", one);
        host.run();
        assertEquals("the second central waits for the first", 1, host.count("notify C1 0102 false"));
        assertEquals(0, host.count("notify C2 0102 false"));
        assertEquals(0, all.count);

        core.onNotificationSent("C1", 0);
        host.run();
        assertEquals(1, host.count("notify C2 0102 false"));
        core.onNotificationSent("C2", 0);
        host.run();
        assertEquals(2, all.result.get("sent"));
        // then the next call, in the order of the calls
        assertEquals(1, host.count("notify C2 03 false"));
        core.onNotificationSent("C2", 0);
        host.run();
        assertEquals(1, one.result.get("sent"));

        // default MTU 23: 20 bytes
        Call tooLong = call();
        Call other = call();
        Call noSuch = call();
        core.notify(SERVICE, TX, repeat("00", 21), null, tooLong);
        core.notify(SERVICE, TX, "00", "C3", other);
        core.notify(SERVICE, RX, "00", null, noSuch);
        host.run();
        assertEquals("VALUE_TOO_LONG", tooLong.code());
        assertEquals(20, tooLong.fact("maxLength"));
        assertEquals("NOT_SUBSCRIBED", other.code());
        assertEquals("NOT_FOUND", noSuch.code());
    }

    @Test
    public void anIndicationAsksForAConfirmation() {
        addTestService();
        core.onCentralConnection("C1", true);
        core.onSubscriptionWrite("C1", 1, SERVICE, INDICATE, true, new byte[]{2, 0});
        host.run();
        Call indicate = call();
        core.notify(SERVICE, INDICATE, "05", null, indicate);
        host.run();
        assertEquals(1, host.count("notify C1 05 true"));
        core.onNotificationSent("C1", 0);
        host.run();
        assertEquals(1, indicate.result.get("sent"));
    }

    @Test
    public void aNotificationThatTheStackDoesNotConfirmEndsAtItsTimeLimit() {
        addTestService();
        subscribe("C1", TX);
        Call stuck = call();
        Call next = call();
        core.notify(SERVICE, TX, "01", null, stuck);
        core.notify(SERVICE, TX, "02", null, next);
        host.run();
        host.advance(BluetoothLeCore.NOTIFY_TIMEOUT_MS);
        assertEquals("TIMEOUT", stuck.code());
        assertEquals("the next one is not stuck behind it", 1, host.count("notify C1 02 false"));
        core.onNotificationSent("C1", 0);
        host.run();
        assertEquals(1, next.result.get("sent"));

        // the stack refuses the notification
        host.refused.add("notify");
        Call refused = call();
        core.notify(SERVICE, TX, "03", null, refused);
        host.run();
        assertEquals("FAILED", refused.code());
    }

    @Test
    public void advertising() {
        Call badName = call();
        core.startAdvertising(SERVICE, repeat("61", 14), 0, badName);
        host.run();
        assertEquals("INVALID_OPTIONS", badName.code());

        Call start = call();
        core.startAdvertising(SERVICE.toLowerCase(), "58616D616E2D32", 0, start);
        host.run();
        assertEquals("the answer comes when the stack reported the start", 0, start.count);
        assertEquals(1, host.count("startAdvertising 6E400001 Xaman-2"));
        Call busy = call();
        core.startAdvertising(SERVICE, null, 0, busy);
        host.run();
        assertEquals("BUSY", busy.code());

        core.onAdvertiseStarted(0);
        host.run();
        assertNotNull(start.result);
        Call state = call();
        core.getState(state);
        host.run();
        assertEquals(true, state.result.get("advertising"));

        Call stop = call();
        core.stopAdvertising(stop);
        host.run();
        assertEquals(true, stop.result.get("stopped"));
        assertEquals("stopped", last("advertisingStopped").get("reason"));
        assertEquals(1, host.count("stopAdvertising"));

        // ADVERTISE_FAILED_DATA_TOO_LARGE
        Call refused = call();
        core.startAdvertising(SERVICE, null, 0, refused);
        host.run();
        core.onAdvertiseStarted(1);
        host.run();
        assertEquals(1, refused.fact("advertiseFailure"));
        assertEquals("advertise", refused.fact("stage"));

        Call none = call();
        core.stopAdvertising(none);
        host.run();
        assertEquals(false, none.result.get("stopped"));
        assertEquals("nothing goes: the stack is not called", 1, host.count("stopAdvertising"));
    }

    @Test
    public void aPhoneThatCannotAdvertise() {
        host.advertise = false;
        Call start = call();
        core.startAdvertising(SERVICE, null, 0, start);
        host.run();
        assertEquals("ADVERTISE_NOT_SUPPORTED", start.code());
        assertEquals(0, host.count("startAdvertising 6E400001 -"));
    }

    /* The stop rule ==================================================================== */

    /** A scan, an advertisement, a service with an open request, a connection with an open read. */
    private List<Call> startEverything() {
        connectAndDiscover();
        addTestService();
        core.startScan(uuids(SERVICE), false, 30000, call());
        core.startAdvertising(SERVICE, null, 0, call());
        host.run();
        core.onAdvertiseStarted(0);
        core.onReadRequest("C1", 91, 0, SERVICE, RX);
        subscribe("C1", TX);

        Call read = call();
        Call queued = call();
        Call notify = call();
        Call secondConnect = call();
        core.read("D1", SERVICE, TX, read);
        core.readRssi("D1", queued);
        core.notify(SERVICE, TX, "01", null, notify);
        core.connect("D2", 15000, secondConnect);
        host.run();
        host.events.clear();
        host.responses.clear();
        return Arrays.asList(read, queued, notify, secondConnect);
    }

    @Test
    public void theAppToTheBackgroundEndsEverything() {
        List<Call> open = startEverything();
        core.onBackground();
        host.run();

        for (Call call : open) {
            assertEquals("STOPPED", call.code());
            assertEquals("background", call.fact("reason"));
        }
        assertEquals(Arrays.asList("scanStopped", "connectionState", "advertisingStopped", "stopped"), types());
        assertEquals("background", last("scanStopped").get("reason"));
        assertEquals("background", last("connectionState").get("reason"));
        assertEquals("background", last("stopped").get("reason"));

        assertEquals(1, host.count("stopScan"));
        assertEquals(1, host.count("disconnect D1"));
        assertEquals(1, host.count("close D1"));
        assertEquals(1, host.count("close D2"));
        assertEquals(1, host.count("stopAdvertising"));
        assertEquals(1, host.count("clearServices"));
        assertEquals(1, host.count("closeServer"));
        assertEquals("the hold on the link of the central is let go", 1, host.count("releaseCentral C1"));
        assertEquals(1, host.unwatches);
        assertEquals("the central that waited got an answer", BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        assertEquals("no timer is left", 0, host.liveTimers());

        Call state = call();
        core.getState(state);
        host.run();
        assertEquals(false, state.result.get("scanning"));
        assertEquals(false, state.result.get("advertising"));
        assertEquals(0, ((List<?>) state.result.get("connections")).size());
        assertEquals(0, ((List<?>) state.result.get("services")).size());

        // what the stack still reports for the time before the stop changes nothing
        host.events.clear();
        core.onConnectionState("D1", 0, false);
        core.onCharacteristicRead("D1", SERVICE, TX, new byte[]{1}, 0);
        core.onReadRequest("C1", 99, 0, SERVICE, RX);
        core.onAdvertiseStarted(0);
        core.onNotificationSent("C1", 0);
        host.run();
        assertNull(last("connectionState"));
        assertNull(last("readRequest"));
    }

    @Test
    public void bluetoothOffEndsEverythingWithItsOwnValue() {
        List<Call> open = startEverything();
        host.adapter = "poweredOff";
        core.onAdapterState("poweredOff");
        host.run();
        for (Call call : open) {
            assertEquals("POWERED_OFF", call.code());
        }
        assertEquals(Arrays.asList("stateChanged", "scanStopped", "connectionState", "advertisingStopped", "stopped"), types());
        assertEquals("poweredOff", last("stopped").get("reason"));
        assertEquals(1, host.count("closeServer"));
        assertEquals(1, host.count("close D1"));
        assertEquals("no timer is left", 0, host.liveTimers());

        // Android sends "turning off" and then "off": one change
        core.onAdapterState("poweredOff");
        host.run();
        assertEquals(1, countOf("stateChanged"));
        assertEquals(1, countOf("stopped"));

        // the module keeps watching the switch: JS hears when Bluetooth is on again
        assertEquals(0, host.unwatches);
        Call off = call();
        core.startScan(uuids(SERVICE), false, 30000, off);
        host.run();
        assertEquals("POWERED_OFF", off.code());
        host.adapter = "poweredOn";
        core.onAdapterState("poweredOn");
        host.run();
        assertEquals(true, last("stateChanged").get("poweredOn"));
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        assertNotNull(scan.result);
        assertEquals("the same watch", 1, host.watches);

        // the app to the background ends that too
        core.onBackground();
        host.run();
        assertEquals(1, host.unwatches);
    }

    @Test
    public void anEndWithNothingGoingSendsNoStoppedEvent() {
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        core.stopScan(call());
        host.run();
        host.events.clear();

        // the module still watches the app: the background ends that, quietly
        core.onBackground();
        host.run();
        assertEquals(1, host.unwatches);
        assertTrue(host.events.isEmpty());

        // Bluetooth off with nothing going: the state event, no `stopped`
        core.startScan(uuids(SERVICE), false, 30000, call());
        core.stopScan(call());
        host.run();
        host.events.clear();
        host.adapter = "poweredOff";
        core.onAdapterState("poweredOff");
        host.run();
        assertEquals(Collections.singletonList("stateChanged"), types());
    }

    @Test
    public void stopAllAndANewStartAfterIt() {
        List<Call> open = startEverything();
        Call stop = call();
        core.stopAll(stop);
        host.run();
        assertNotNull(stop.result);
        for (Call call : open) {
            assertEquals("STOPPED", call.code());
        }
        List<String> seen = types();
        assertEquals("stopped", seen.get(seen.size() - 1));

        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        assertEquals(2, scan.result.get("scanId"));
        assertEquals(2, host.watches);
    }

    @Test
    public void stopAllWithNothingGoingIsQuiet() {
        Call stop = call();
        core.stopAll(stop);
        host.run();
        assertNotNull(stop.result);
        assertTrue(host.events.isEmpty());
        assertTrue(host.log.isEmpty());
    }

    @Test
    public void theDevicesOfAScanAreForgottenAtAStop() {
        core.startScan(uuids(SERVICE), false, 30000, call());
        core.stopScan(call());
        host.run();
        assertEquals("the list is of use for a connect after the scan", 0, host.count("forgetDevices"));
        core.stopAll(call());
        host.run();
        assertEquals(1, host.count("forgetDevices"));
        core.stopAll(call());
        host.run();
        assertEquals(1, host.count("forgetDevices"));
    }

    @Test
    public void theAppToTheBackgroundWithNothingGoingDoesNothing() {
        core.onBackground();
        core.onAdapterState("poweredOff");
        host.run();
        assertTrue(host.events.isEmpty());
        assertTrue(host.log.isEmpty());
    }

    @Test
    public void aReloadEndsEverythingAndSendsNoEvent() {
        List<Call> open = startEverything();
        core.invalidate();
        host.run();
        for (Call call : open) {
            assertEquals("STOPPED", call.code());
            assertEquals("reload", call.fact("reason"));
        }
        assertTrue("the JS of before the reload gets no event", host.events.isEmpty());
        assertEquals(1, host.count("closeServer"));
        assertEquals(1, host.count("close D1"));

        // a call that still comes for this module object starts nothing
        int calls = host.log.size();
        host.permission = "notDetermined";
        Call scan = call();
        Call request = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        core.requestPermission(request);
        host.run();
        assertEquals("STOPPED", scan.code());
        assertEquals("STOPPED", request.code());
        assertEquals(calls, host.log.size());
        assertEquals(0, host.questions);
    }

    @Test
    public void theStopComesDuringTheLookAtTheAppState() {
        host.holdLifecycleAnswer = true;
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        Call stop = call();
        core.stopAll(stop);
        host.run();
        assertEquals("STOPPED", scan.code());
        // the late answer of the look is not used: nothing starts, and the module does not think it watches the app
        BluetoothLeCore.LifecycleAnswer late = host.holdLifecycle;
        host.holdLifecycleAnswer = false;
        late.inFront(true);
        host.run();
        assertEquals(0, host.count("startScan 1"));
        assertEquals(1, host.unwatches);
        Call again = call();
        core.startScan(uuids(SERVICE), false, 30000, again);
        host.run();
        assertNotNull(again.result);
        assertEquals("a new start watches the app again", 2, host.watches);
    }

    @Test
    public void theQuestionIsOpenWhenTheModuleStops() {
        host.permission = "notDetermined";
        Call request = call();
        core.requestPermission(request);
        host.run();
        core.invalidate();
        host.run();
        assertEquals("the status of that moment", "notDetermined", request.result.get("status"));
        // the late answer of the OS is not used
        host.permissionAnswer.answer(true, false, true);
        host.run();
        assertEquals(1, request.count);
    }

    /* Threads ==================================================================== */

    /* Which device is a central ==================================================================== */

    @Test
    public void aLinkOfThePhoneThatMakesNoRequestIsNotACentral() {
        addTestService();
        host.log.clear();
        host.events.clear();
        // Android tells the server about every Bluetooth LE link of the phone: a watch of another app, a link
        // that this phone made as a central
        core.onCentralConnection("WATCH", true);
        core.onCentralMtu("WATCH", 247);
        host.run();
        assertTrue("no event", host.events.isEmpty());
        assertEquals("no hold and no other call", Collections.emptyList(), host.log);
        core.onCentralConnection("WATCH", false);
        host.run();
        assertTrue(host.events.isEmpty());
        assertEquals(Collections.emptyList(), host.log);
    }

    @Test
    public void aDeviceIsACentralFromItsFirstRequest() {
        addTestService();
        host.log.clear();
        host.events.clear();
        core.onCentralConnection("C1", true);
        core.onCentralMtu("C1", 185);
        host.run();
        assertNull(last("centralConnection"));

        core.onReadRequest("C1", 1, 0, SERVICE, FIXED);
        host.run();
        assertEquals(true, last("centralConnection").get("connected"));
        assertEquals("C1", last("centralConnection").get("centralId"));
        assertEquals(1, host.count("holdCentral C1"));

        core.onReadRequest("C1", 2, 0, SERVICE, FIXED);
        core.onSubscriptionWrite("C1", 3, SERVICE, TX, true, new byte[]{1, 0});
        host.run();
        assertEquals("one event and one hold for a central", 1, countOf("centralConnection"));
        assertEquals(1, host.count("holdCentral C1"));
        // the MTU that was agreed before the first request is the MTU of the central
        assertEquals(182, last("subscriptionChanged").get("maxUpdateLength"));
    }

    @Test
    public void aRequestForSomethingThatIsNotOfTheModuleMakesNoCentral() {
        addTestService();
        host.events.clear();
        host.log.clear();
        core.onReadRequest("X", 1, 0, SERVICE, "0000FFFF-0000-1000-8000-00805F9B34FB");
        core.onWriteRequest("X", 2, "0000FFFE-0000-1000-8000-00805F9B34FB", RX, false, true, 0, new byte[]{1});
        core.onExecuteWrite("X", 3, true);
        host.run();
        assertNull(last("centralConnection"));
        assertEquals(0, host.count("holdCentral X"));
    }

    @Test
    public void aCentralThatWasConnectedBeforeTheServerOpenedIsCleanedUpWhenItLeaves() {
        addTestService();
        host.events.clear();
        // no "connected" came for it: the link was there before the server
        core.onWriteRequest("OLD", 1, SERVICE, RX, true, true, 0, new byte[]{1});
        core.onSubscriptionWrite("OLD", 2, SERVICE, TX, true, new byte[]{1, 0});
        core.onReadRequest("OLD", 3, 0, SERVICE, RX);
        host.run();
        assertEquals(true, last("centralConnection").get("connected"));
        Call respond = call();
        core.respond((Integer) last("readRequest").get("requestId"), 0, "AABB", respond);
        host.run();
        assertNotNull(respond.result);

        core.onCentralConnection("OLD", false);
        host.run();
        assertEquals(false, last("centralConnection").get("connected"));
        assertEquals(false, last("subscriptionChanged").get("subscribed"));
        assertEquals(1, host.count("releaseCentral OLD"));

        // nothing of it is left: no subscription, no part of its long write, no value of its read
        Call notify = call();
        core.notify(SERVICE, TX, "01", null, notify);
        host.run();
        assertEquals("NOT_SUBSCRIBED", notify.code());
        host.events.clear();
        core.onExecuteWrite("OLD", 4, true);
        host.run();
        assertNull(last("writeRequest"));
        core.onReadRequest("OLD", 5, 1, SERVICE, RX);
        host.run();
        assertNotNull("JS is asked again", last("readRequest"));
    }

    @Test
    public void noHoldForADeviceThatTheModuleIsConnectedToAsACentral() {
        connectAndDiscover();
        addTestService();
        host.log.clear();
        core.onReadRequest("D1", 1, 0, SERVICE, FIXED);
        host.run();
        assertEquals(true, last("centralConnection").get("connected"));
        assertEquals("the connection of the central role is what holds the link", 0, host.count("holdCentral D1"));
    }

    /* The hold of a new link (holdNewConnectionsMs) ==================================================== */

    /** What the host does for a new link while the option is on: the id and its device object. */
    private void newLink(String deviceId) {
        core.onNewLink(deviceId, "link of " + deviceId);
    }

    private void advertiseWithHold(int holdMs) {
        addTestService();
        Call advertise = call();
        core.startAdvertising(SERVICE, null, holdMs, advertise);
        host.run();
        core.onAdvertiseStarted(0);
        host.run();
        assertNotNull(advertise.result);
        host.log.clear();
        host.events.clear();
    }

    @Test
    public void aNewLinkIsNothingWithoutTheOption() {
        Call advertise = call();
        addTestService();
        host.log.clear();
        core.startAdvertising(SERVICE, null, 0, advertise);
        host.run();
        core.onAdvertiseStarted(0);
        // the stack tells a link; and a word of the host about a new link that should not come without the option
        core.onCentralConnection("X", true);
        newLink("X");
        host.run();
        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        core.onCentralConnection("X", false);
        host.run();
        assertEquals("the host is not asked to tell new links, and nothing is held",
                Arrays.asList("startAdvertising 6E400001 -"), host.log);
        assertNull(last("centralConnection"));

        Call stop = call();
        core.stopAll(stop);
        host.run();
        assertEquals(0, host.count("watchNewLinks false"));
    }

    @Test
    public void theOptionHasLimits() {
        addTestService();
        for (int bad : new int[]{-1, BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS + 1, Integer.MAX_VALUE}) {
            Call refused = call();
            core.startAdvertising(SERVICE, null, bad, refused);
            host.run();
            assertEquals("holdNewConnectionsMs " + bad, "INVALID_OPTIONS", refused.code());
        }
        assertEquals(0, host.count("startAdvertising 6E400001 -"));
        assertEquals(0, host.count("watchNewLinks true"));
    }

    @Test
    public void aNewLinkIsHeldForTheTimeOfTheOption() {
        addTestService();
        host.log.clear();
        Call advertise = call();
        core.startAdvertising(SERVICE, null, 5000, advertise);
        host.run();
        assertEquals("from the start: a central can connect before the stack says that the advertisement is on",
                Arrays.asList("startAdvertising 6E400001 -", "watchNewLinks true"), host.log);
        core.onAdvertiseStarted(0);
        host.run();
        host.log.clear();

        newLink("X");
        // the stack tells a link one time; a second word changes nothing
        newLink("X");
        host.run();
        assertEquals(Arrays.asList("holdNewLink X"), host.log);
        assertNull("not a central: JS hears nothing", last("centralConnection"));

        host.advance(4999);
        assertEquals(Arrays.asList("holdNewLink X"), host.log);
        host.advance(1);
        assertEquals("no request in the time: the hold is let go", Arrays.asList("holdNewLink X", "releaseCentral X"), host.log);
        assertNull(last("centralConnection"));

        // the link ends later: nothing is left of it
        core.onCentralConnection("X", false);
        host.run();
        assertEquals(1, host.count("releaseCentral X"));
        assertTrue(host.events.isEmpty());
    }

    @Test
    public void aRequestInTheTimeMakesItACentralThatKeepsItsHold() {
        advertiseWithHold(5000);
        newLink("C1");
        host.advance(3000);
        core.onReadRequest("C1", 1, 0, SERVICE, RX);
        host.run();
        assertEquals(true, last("centralConnection").get("connected"));
        assertEquals(1, countOf("centralConnection"));

        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        assertEquals("the timer of the option is gone: the hold stays", 0, host.count("releaseCentral C1"));

        core.onCentralConnection("C1", false);
        host.run();
        assertEquals(false, last("centralConnection").get("connected"));
        assertEquals(1, host.count("releaseCentral C1"));
    }

    @Test
    public void aLinkThatEndsInTheTimeLeavesNothing() {
        advertiseWithHold(5000);
        newLink("X");
        host.advance(1000);
        core.onCentralConnection("X", false);
        host.run();
        assertEquals(Arrays.asList("holdNewLink X", "releaseCentral X"), host.log);
        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        assertEquals("its timer is gone", 1, host.count("releaseCentral X"));

        // it comes again: a new hold with a new time
        newLink("X");
        host.advance(4999);
        assertEquals(2, host.count("holdNewLink X"));
        assertEquals(1, host.count("releaseCentral X"));
        host.advance(1);
        assertEquals(2, host.count("releaseCentral X"));
        assertTrue(host.events.isEmpty());
    }

    @Test
    public void notMoreNewLinksAtTheSameTimeThanTheLimit() {
        advertiseWithHold(5000);
        for (int i = 0; i < BluetoothLeCore.MAX_EARLY_HOLDS; i++) {
            newLink("X" + i);
        }
        host.run();
        host.log.clear();
        newLink("MORE");
        host.run();
        assertEquals("no hold, and the host is not asked", Collections.emptyList(), host.log);

        // one becomes a central: its place is free
        core.onReadRequest("X0", 1, 0, SERVICE, RX);
        newLink("NEXT");
        host.run();
        assertEquals(1, host.count("holdNewLink NEXT"));
    }

    @Test
    public void noHoldOfTheOptionForADeviceOfTheCentralRole() {
        connectAndDiscover();
        advertiseWithHold(5000);
        newLink("D1");
        host.run();
        assertEquals("the connection of the central role holds the link", Collections.emptyList(), host.log);
        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        assertEquals(0, host.count("holdNewLink D1"));
    }

    @Test
    public void theOptionEndsWithTheAdvertisement() {
        advertiseWithHold(5000);
        newLink("X");
        newLink("C1");
        core.onReadRequest("C1", 1, 0, SERVICE, RX);
        host.advance(1000);

        Call stop = call();
        core.stopAdvertising(stop);
        host.run();
        assertEquals(1, host.count("watchNewLinks false"));
        assertEquals("the hold of a link without a request goes with the advertisement", 1, host.count("releaseCentral X"));
        assertEquals("a central keeps its hold", 0, host.count("releaseCentral C1"));

        // A late word of the host about a new link (its callback read the switch a moment before): nothing. The
        // core does not ask the host for anything: the host kept nothing of the link.
        int before = host.log.size();
        newLink("LATE");
        host.run();
        assertEquals(before, host.log.size());
        core.onCentralConnection("LATE", false);
        host.run();
        assertEquals(before, host.log.size());

        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        assertEquals("no timer of the option is left", 1, host.count("releaseCentral X"));
        assertEquals(0, host.count("releaseCentral C1"));

        // an advertisement without the option after it: the host stays silent
        host.log.clear();
        core.startAdvertising(SERVICE, null, 0, call());
        host.run();
        core.onAdvertiseStarted(0);
        host.run();
        assertEquals(Arrays.asList("startAdvertising 6E400001 -"), host.log);
    }

    @Test
    public void theOptionEndsWhenTheAdvertisementDoesNotStart() {
        addTestService();
        Call refused = call();
        core.startAdvertising(SERVICE, null, 5000, refused);
        host.run();
        // a link that came before the stack answered
        newLink("X");
        host.run();
        assertEquals(1, host.count("holdNewLink X"));
        core.onAdvertiseStarted(1);
        host.run();
        assertEquals(1, refused.fact("advertiseFailure"));
        assertEquals(1, host.count("watchNewLinks true"));
        assertEquals(1, host.count("watchNewLinks false"));
        assertEquals(1, host.count("releaseCentral X"));

        // no answer of the stack at all
        Call silent = call();
        core.startAdvertising(SERVICE, null, 5000, silent);
        host.advance(BluetoothLeCore.OPERATION_TIMEOUT_MS);
        assertEquals("TIMEOUT", silent.code());
        assertEquals(2, host.count("watchNewLinks true"));
        assertEquals(2, host.count("watchNewLinks false"));
    }

    @Test
    public void aStopLetsGoOfEveryHoldOfTheOption() {
        advertiseWithHold(5000);
        newLink("X");
        newLink("C1");
        core.onReadRequest("C1", 1, 0, SERVICE, RX);
        host.run();
        host.log.clear();

        Call stop = call();
        core.stopAll(stop);
        host.run();
        assertEquals(1, host.count("watchNewLinks false"));
        assertEquals(1, host.count("releaseCentral X"));
        assertEquals(1, host.count("releaseCentral C1"));
        int calls = host.log.size();
        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        assertEquals("no timer of the option is left", calls, host.log.size());
    }

    @Test
    public void theHoldsOfTheOptionGoWhenTheServerCloses() {
        advertiseWithHold(5000);
        newLink("X");
        host.run();
        host.log.clear();

        Call remove = call();
        core.removeAllServices(remove);
        host.run();
        assertEquals(Arrays.asList("clearServices", "releaseCentral X", "closeServer"), host.log);
        // the advertisement is still on: a link that comes now has no server to use
        newLink("Y");
        host.run();
        assertEquals("no hold without a server", 0, host.count("holdNewLink Y"));
        assertEquals(0, host.count("releaseCentral Y"));
        assertTrue(host.events.isEmpty());
    }

    @Test
    public void onlyAHoldThatTheHostMadeIsCounted() {
        advertiseWithHold(5000);
        // the host has no device for it any more, or the stack gave no client
        host.refused.add("holdNewLink");
        for (int i = 0; i < BluetoothLeCore.MAX_EARLY_HOLDS; i++) {
            newLink("GONE" + i);
        }
        host.run();
        host.refused.remove("holdNewLink");
        host.log.clear();

        // no place is used: the limit is free for links that have a hold
        for (int i = 0; i < BluetoothLeCore.MAX_EARLY_HOLDS; i++) {
            newLink("X" + i);
        }
        host.run();
        assertEquals(BluetoothLeCore.MAX_EARLY_HOLDS, host.log.size());
        assertEquals(1, host.count("holdNewLink X7"));
        // and no timer and no release for a hold that was not made
        host.advance(BluetoothLeCore.MAX_HOLD_NEW_CONNECTIONS_MS);
        assertEquals(0, host.count("releaseCentral GONE0"));
        assertEquals(1, host.count("releaseCentral X0"));
    }

    @Test
    public void aLinkThatComesGoesAndComesAgainAtOnce() {
        advertiseWithHold(5000);
        // The callbacks of the stack come on another thread, three in a row, before the core ran the first
        newLink("X");
        core.onCentralConnection("X", false);
        newLink("X");
        host.run();
        assertEquals("each link gets its own hold, with its own device object",
                Arrays.asList("holdNewLink X", "releaseCentral X", "holdNewLink X"), host.log);
        host.advance(4999);
        assertEquals(1, host.count("releaseCentral X"));
        host.advance(1);
        assertEquals("the second hold has its time", 2, host.count("releaseCentral X"));

        // the same with a host that could not make the second hold: nothing is counted for it
        host.log.clear();
        newLink("Y");
        core.onCentralConnection("Y", false);
        host.run();
        host.refused.add("holdNewLink");
        newLink("Y");
        host.run();
        host.refused.remove("holdNewLink");
        newLink("Y");
        host.run();
        assertEquals("the link is not taken as held: a later word makes its hold",
                Arrays.asList("holdNewLink Y", "releaseCentral Y", "holdNewLink Y", "holdNewLink Y"), host.log);
    }

    @Test
    public void theServerClosesWhenNothingIsOffered() {
        addTestService();
        subscribe("C1", TX);
        Call advertise = call();
        core.startAdvertising(SERVICE, null, 0, advertise);
        host.run();
        core.onAdvertiseStarted(0);
        host.run();
        assertNotNull(advertise.result);
        host.log.clear();
        host.events.clear();

        Call remove = call();
        core.removeAllServices(remove);
        host.run();
        assertNotNull(remove.result);
        assertEquals(Arrays.asList("clearServices", "releaseCentral C1", "closeServer"), host.log);
        // JS hears of each subscription that ended, then of the central
        assertEquals(Arrays.asList("subscriptionChanged", "centralConnection"), types());
        assertEquals(false, last("subscriptionChanged").get("subscribed"));
        assertEquals("C1", last("subscriptionChanged").get("centralId"));
        assertEquals(false, last("centralConnection").get("connected"));

        // the advertisement goes on (it does not need the server), and a link event is nothing now
        Call state = call();
        core.getState(state);
        core.onCentralConnection("C1", false);
        core.onCentralConnection("C2", true);
        core.onReadRequest("C2", 9, 0, SERVICE, FIXED);
        host.run();
        assertEquals(true, state.result.get("advertising"));
        assertEquals(1, countOf("centralConnection"));

        Call stop = call();
        core.stopAdvertising(stop);
        host.run();
        assertEquals(true, stop.result.get("stopped"));
        assertEquals("the server was closed already", 1, host.count("closeServer"));

        // a new service opens a new server
        addTestService();
        assertEquals(1, host.count("openServer"));
    }

    @Test
    public void aServerWithNothingInItAfterAFailedAddIsClosed() {
        Call add = call();
        core.addService(new BluetoothLeCore.Service(SERVICE, Collections.singletonList(characteristic(RX, null, "read"))), add);
        host.run();
        assertEquals(1, host.count("openServer"));
        core.onServiceAdded(SERVICE, 133);
        host.run();
        assertEquals(133, add.fact("gattStatus"));
        assertEquals(1, host.count("closeServer"));
    }

    /* Limits for what a central can make the module do ============================================== */

    @Test
    public void aLongWriteHasALimitInPartsAndInTime() {
        addTestService();
        // an empty part: refused, and so is the rest of this long write, to its "execute"
        core.onWriteRequest("C1", 1, SERVICE, RX, true, true, 0, new byte[0]);
        core.onWriteRequest("C1", 2, SERVICE, RX, true, true, 0, new byte[]{1});
        host.run();
        assertEquals(BluetoothLeCodec.ATT_INVALID_LENGTH, status(lastResponse()));
        core.onExecuteWrite("C1", 3, true);
        host.run();
        assertEquals("the central is NOT told that the write was done", BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        assertNull(last("writeRequest"));

        // parts of one byte: the one after the limit is refused, and all parts are dropped
        for (int i = 0; i < BluetoothLeCore.MAX_PREPARED_PARTS; i++) {
            core.onWriteRequest("C1", 10 + i, SERVICE, RX, true, true, i, new byte[]{1});
        }
        host.run();
        assertEquals(0, status(lastResponse()));
        core.onWriteRequest("C1", 98, SERVICE, RX, true, true, BluetoothLeCore.MAX_PREPARED_PARTS, new byte[]{1});
        host.run();
        assertEquals(BluetoothLeCodec.ATT_INVALID_LENGTH, status(lastResponse()));
        core.onExecuteWrite("C1", 99, true);
        host.run();
        assertEquals(99, lastResponse()[1]);
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        assertNull(last("writeRequest"));

        // parts and no "execute": gone after the time limit, which a new part does not make longer
        int timers = host.liveTimers();
        core.onWriteRequest("C1", 101, SERVICE, RX, true, true, 0, new byte[]{1, 2});
        host.advance(BluetoothLeCore.PREPARED_TIMEOUT_MS - 1);
        core.onWriteRequest("C1", 102, SERVICE, RX, true, true, 2, new byte[]{3});
        host.advance(1);
        assertEquals(timers, host.liveTimers());
        core.onExecuteWrite("C1", 103, true);
        host.run();
        assertEquals(103, lastResponse()[1]);
        assertEquals("out of time is not \"done\"", BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        assertNull(last("writeRequest"));

        // after the end of a refused long write the central can write again, and a long write that the central
        // gives up itself ("cancel") is not an error
        core.onWriteRequest("C1", 110, SERVICE, RX, true, true, 0, new byte[]{7});
        core.onExecuteWrite("C1", 111, true);
        host.run();
        assertEquals("07", last("writeRequest").get("value"));
        Call respond = call();
        core.respond((Integer) last("writeRequest").get("requestId"), 0, "", respond);
        core.onWriteRequest("C1", 112, SERVICE, RX, true, true, 0, new byte[0]);
        core.onExecuteWrite("C1", 113, false);
        host.run();
        assertEquals(0, status(lastResponse()));
    }

    @Test
    public void manyEmptyPartsDoNotGrowAnything() {
        addTestService();
        int timers = host.liveTimers();
        for (int i = 0; i < 10000; i++) {
            core.onWriteRequest("C1", i, SERVICE, RX, true, true, 0, new byte[0]);
        }
        host.run();
        assertEquals(BluetoothLeCodec.ATT_INVALID_LENGTH, status(lastResponse()));
        assertEquals("no time limit is left: nothing is kept", timers, host.liveTimers());
        core.onExecuteWrite("C1", 10001, true);
        host.run();
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        assertNull(last("writeRequest"));
    }

    @Test
    public void twoCentralsWithLongWritesAndOneThatLeavesInTheMiddle() {
        addTestService();
        int timers = host.liveTimers();
        core.onWriteRequest("C1", 1, SERVICE, RX, true, true, 0, new byte[]{1});
        core.onWriteRequest("C2", 2, SERVICE, RX, true, true, 0, new byte[]{7, 8});
        core.onWriteRequest("C1", 3, SERVICE, RX, true, true, 1, new byte[]{2});
        host.run();
        assertEquals(timers + 2, host.liveTimers());
        core.onCentralConnection("C2", false);
        host.run();
        assertEquals("the time limit of the central that left is gone", timers + 1, host.liveTimers());

        core.onExecuteWrite("C1", 4, true);
        host.run();
        assertEquals("0102", last("writeRequest").get("value"));
        assertEquals("C1", last("writeRequest").get("centralId"));
        Call respond = call();
        core.respond((Integer) last("writeRequest").get("requestId"), 0, "", respond);
        host.run();
        host.events.clear();
        core.onExecuteWrite("C2", 5, true);
        host.run();
        assertNull(last("writeRequest"));
    }

    @Test
    public void writesWithoutResponseOfOneCentralHaveARateLimit() {
        addTestService();
        for (int i = 0; i < BluetoothLeCore.MAX_WRITE_COMMANDS_PER_SECOND + 300; i++) {
            core.onWriteRequest("C1", i, SERVICE, COMMAND, false, false, 0, new byte[]{1});
        }
        // another central has its own number
        core.onWriteRequest("C2", 1, SERVICE, COMMAND, false, false, 0, new byte[]{2});
        host.run();
        assertEquals(BluetoothLeCore.MAX_WRITE_COMMANDS_PER_SECOND + 1, countOf("writeRequest"));
        host.advance(1000);
        core.onWriteRequest("C1", 9999, SERVICE, COMMAND, false, false, 0, new byte[]{3});
        host.run();
        assertEquals(BluetoothLeCore.MAX_WRITE_COMMANDS_PER_SECOND + 2, countOf("writeRequest"));
        assertEquals("03", last("writeRequest").get("value"));
    }

    @Test
    public void theValueOfAReadIsKeptForAShortTimeOnly() {
        addTestService();
        core.onReadRequest("C1", 1, 0, SERVICE, RX);
        host.run();
        Call respond = call();
        core.respond((Integer) last("readRequest").get("requestId"), 0, BluetoothLeCodec.toHex(new byte[30]), respond);
        host.run();
        host.events.clear();
        core.onReadRequest("C1", 2, 22, SERVICE, RX);
        host.run();
        assertNull("the next part comes from the value JS gave", last("readRequest"));
        assertEquals(8, ((byte[]) lastResponse()[4]).length);

        // the time starts again with each part: a long read on a slow link stays one read for JS
        host.advance(BluetoothLeCore.READ_CACHE_MS - 1);
        core.onReadRequest("C1", 3, 24, SERVICE, RX);
        host.advance(BluetoothLeCore.READ_CACHE_MS - 1);
        core.onReadRequest("C1", 4, 26, SERVICE, RX);
        host.run();
        assertNull(last("readRequest"));
        assertEquals(4, ((byte[]) lastResponse()[4]).length);

        host.advance(BluetoothLeCore.READ_CACHE_MS);
        core.onReadRequest("C1", 5, 22, SERVICE, RX);
        host.run();
        assertNotNull("after the time JS is asked again", last("readRequest"));
        assertEquals(22, last("readRequest").get("offset"));
    }

    @Test
    public void theNumberOfKeptReadValuesHasALimit() {
        addTestService();
        for (int i = 0; i <= BluetoothLeCore.MAX_READ_CACHE; i++) {
            core.onReadRequest("C" + i, i, 0, SERVICE, RX);
            host.run();
            Call respond = call();
            core.respond((Integer) last("readRequest").get("requestId"), 0, "AABBCC", respond);
            host.run();
            assertNotNull(respond.result);
        }
        // the oldest value went when the list was full: the first central is asked again for the next part
        host.events.clear();
        core.onReadRequest("C0", 900, 1, SERVICE, RX);
        host.run();
        assertNotNull(last("readRequest"));
        // only the oldest one: a central in the middle of its read keeps its value
        host.events.clear();
        core.onReadRequest("C1", 902, 1, SERVICE, RX);
        host.run();
        assertNull(last("readRequest"));
        // the last one still has its value
        host.events.clear();
        core.onReadRequest("C" + BluetoothLeCore.MAX_READ_CACHE, 901, 1, SERVICE, RX);
        host.run();
        assertNull(last("readRequest"));
    }

    @Test
    public void theRequestAfterTheLimitOfOpenRequestsGetsAnErrorAnswer() {
        addTestService();
        // one central cannot take all the places
        for (int i = 0; i < BluetoothLeCore.MAX_OPEN_REQUESTS_PER_CENTRAL + 5; i++) {
            core.onReadRequest("GREEDY", 500 + i, 0, SERVICE, RX);
        }
        host.run();
        assertEquals(BluetoothLeCore.MAX_OPEN_REQUESTS_PER_CENTRAL, countOf("readRequest"));
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        host.advance(BluetoothLeCore.REQUEST_TIMEOUT_MS);
        host.events.clear();

        for (int i = 0; i < BluetoothLeCore.MAX_OPEN_REQUESTS; i++) {
            core.onReadRequest("C" + (i % 4), i, 0, SERVICE, RX);
        }
        host.run();
        assertEquals(BluetoothLeCore.MAX_OPEN_REQUESTS, countOf("readRequest"));
        core.onReadRequest("C9", 99, 0, SERVICE, RX);
        core.onWriteRequest("C9", 100, SERVICE, RX, false, true, 0, new byte[]{1});
        host.run();
        assertEquals(BluetoothLeCore.MAX_OPEN_REQUESTS, countOf("readRequest"));
        assertNull(last("writeRequest"));
        assertEquals(100, lastResponse()[1]);
        assertEquals(BluetoothLeCodec.ATT_UNLIKELY_ERROR, status(lastResponse()));
        // a fixed value needs no place in the list
        core.onReadRequest("C9", 101, 0, SERVICE, FIXED);
        host.run();
        assertEquals(0, status(lastResponse()));
    }

    @Test
    public void theConnectionAfterTheLimitIsRefused() {
        List<Call> made = new ArrayList<>();
        for (int i = 0; i < BluetoothLeCore.MAX_CONNECTIONS + 1; i++) {
            host.known.add("K" + i);
            Call connect = call();
            made.add(connect);
            core.connect("K" + i, 15000, connect);
        }
        host.run();
        Call last = made.get(BluetoothLeCore.MAX_CONNECTIONS);
        assertEquals("BUSY", last.code());
        assertEquals(BluetoothLeCore.MAX_CONNECTIONS, last.fact("maxConnections"));
        assertEquals(0, host.count("connect K" + BluetoothLeCore.MAX_CONNECTIONS));
        leftOpen.addAll(made);
    }

    @Test
    public void theServiceAfterTheLimitIsRefused() {
        for (int i = 0; i < BluetoothLeCore.MAX_SERVICES; i++) {
            String uuid = "0000A00" + i + "-0000-1000-8000-00805F9B34FB";
            Call add = call();
            core.addService(new BluetoothLeCore.Service(uuid, Collections.singletonList(characteristic(RX, null, "read"))), add);
            host.run();
            core.onServiceAdded(uuid, 0);
            host.run();
            assertNotNull(add.result);
        }
        Call more = call();
        core.addService(new BluetoothLeCore.Service("0000A009-0000-1000-8000-00805F9B34FB",
                Collections.singletonList(characteristic(RX, null, "read"))), more);
        host.run();
        assertEquals("BUSY", more.code());
        assertEquals(BluetoothLeCore.MAX_SERVICES, more.fact("maxServices"));
    }

    /* Round two ==================================================================== */

    @Test
    public void notificationsOfOneConnectionHaveARateLimit() {
        connectAndDiscover();
        Call subscribe = call();
        core.setNotify("D1", SERVICE, TX, true, subscribe);
        host.run();
        core.onNotifyState("D1", SERVICE, TX, 0);
        host.run();
        assertNotNull(subscribe.result);
        for (int i = 0; i < BluetoothLeCore.MAX_VALUES_PER_SECOND + 300; i++) {
            core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{(byte) i});
        }
        host.run();
        assertEquals(BluetoothLeCore.MAX_VALUES_PER_SECOND, countOf("valueChanged"));
        host.advance(1000);
        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{9});
        host.run();
        assertEquals(BluetoothLeCore.MAX_VALUES_PER_SECOND + 1, countOf("valueChanged"));
        assertEquals("09", last("valueChanged").get("value"));
    }

    @Test
    public void aSubscriptionIsWrittenWithARequestThatHasAnAnswer() {
        // a write without response to the subscription descriptor has no limit of the link: it is not used
        addTestService();
        host.events.clear();
        for (int i = 0; i < 1000; i++) {
            core.onSubscriptionWrite("C1", i, SERVICE, TX, false, new byte[]{(byte) (i % 2), 0});
        }
        host.run();
        assertEquals(0, countOf("subscriptionChanged"));
        assertEquals(0, countOf("centralConnection"));
        Call notify = call();
        core.notify(SERVICE, TX, "01", null, notify);
        host.run();
        assertEquals("NOT_SUBSCRIBED", notify.code());
    }

    @Test
    public void theTimeLimitOfAnOperationIsLongerForManyPackets() {
        connectAndDiscover();
        // one packet: 10 seconds
        Call small = call();
        core.write("D1", SERVICE, RX, "0102", true, small);
        host.run();
        host.advance(BluetoothLeCore.OPERATION_TIMEOUT_MS - 1);
        assertEquals(0, small.count);
        host.advance(1);
        assertEquals("TIMEOUT", small.code());
        assertEquals(BluetoothLeCore.OPERATION_TIMEOUT_MS, small.fact("timeoutMs"));

        // more than one packet (the MTU is 23): 30 seconds
        setUp();
        connectAndDiscover();
        Call large = call();
        core.write("D1", SERVICE, RX, BluetoothLeCodec.toHex(new byte[300]), true, large);
        host.run();
        host.advance(BluetoothLeCore.LONG_OPERATION_TIMEOUT_MS - 1);
        assertEquals("a write of 300 bytes that is only slow is not cut at 10 seconds", 0, large.count);
        core.onCharacteristicWrite("D1", SERVICE, RX, 0);
        host.run();
        assertNotNull(large.result);
    }

    @Test
    public void aDeviceThatIsAlsoACentralKeepsItsLinkWhenTheModuleDisconnectsFromIt() {
        // both roles on one radio link: this phone is connected to D1, and D1 uses the GATT server of this phone
        connectAndDiscover();
        addTestService();
        core.onReadRequest("D1", 1, 0, SERVICE, FIXED);
        host.run();
        assertEquals("no hold while the connection holds the link", 0, host.count("holdCentral D1"));
        host.log.clear();

        Call disconnect = call();
        core.disconnect("D1", disconnect);
        host.run();
        assertEquals("the hold comes before the connection lets go", Arrays.asList("holdCentral D1", "disconnect D1"), host.log);
        core.onConnectionState("D1", 0, false);
        host.run();
        assertEquals(true, disconnect.result.get("disconnected"));
        // D1 is still a central of the server
        host.events.clear();
        core.onReadRequest("D1", 2, 0, SERVICE, RX);
        host.run();
        assertNotNull(last("readRequest"));
        assertEquals(0, countOf("centralConnection"));
        // and its hold goes when it leaves
        core.onCentralConnection("D1", false);
        host.run();
        assertEquals(1, host.count("releaseCentral D1"));
    }

    @Test
    public void noHoldAtADisconnectFromADeviceThatIsNotACentral() {
        connectAndDiscover();
        addTestService();
        host.log.clear();
        Call disconnect = call();
        core.disconnect("D1", disconnect);
        host.run();
        assertEquals(Collections.singletonList("disconnect D1"), host.log);
        core.onConnectionState("D1", 0, false);
        host.run();
    }

    /* Round three ==================================================================== */

    @Test
    public void droppedNotificationsAreCountedAndJsIsToldOneTimeForEachSecond() {
        connectAndDiscover();
        Call subscribe = call();
        core.setNotify("D1", SERVICE, TX, true, subscribe);
        host.run();
        core.onNotifyState("D1", SERVICE, TX, 0);
        host.run();
        for (int i = 0; i < BluetoothLeCore.MAX_VALUES_PER_SECOND + 37; i++) {
            core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{1});
        }
        host.run();
        assertEquals("not before the second is over", 0, countOf("valuesDropped"));
        host.advance(1000);
        assertEquals(1, countOf("valuesDropped"));
        assertEquals("D1", last("valuesDropped").get("deviceId"));
        assertEquals(37, last("valuesDropped").get("count"));
        // a second with no drop: no event
        core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{2});
        host.advance(2000);
        assertEquals(1, countOf("valuesDropped"));
        // and the count starts again
        for (int i = 0; i < BluetoothLeCore.MAX_VALUES_PER_SECOND + 5; i++) {
            core.onCharacteristicChanged("D1", SERVICE, TX, new byte[]{3});
        }
        host.advance(1000);
        assertEquals(2, countOf("valuesDropped"));
        assertEquals(5, last("valuesDropped").get("count"));
    }

    @Test
    public void aQuestionThatCannotBeAskedNowIsNotAnAnswerOfTheUser() {
        // the app is not in front, or another question of the OS is over it
        host.permission = "notDetermined";
        Call first = call();
        Call second = call();
        core.requestPermission(first);
        core.requestPermission(second);
        host.run();
        host.permissionAnswer.notInFront();
        host.run();
        assertEquals("STOPPED", first.code());
        assertEquals("background", first.fact("reason"));
        assertEquals("STOPPED", second.code());
        Call status = call();
        core.getPermissionStatus(status);
        host.run();
        assertEquals("it does not count as a refusal", "notDetermined", status.result.get("status"));
        // the next call asks again
        Call again = call();
        core.requestPermission(again);
        host.run();
        assertEquals(2, host.questions);
        host.permission = "granted";
        host.permissionAnswer.answer(true, false, true);
        host.run();
        assertEquals("granted", again.result.get("status"));
    }

    @Test
    public void theHoldComesWhenTheModuleEndsItsConnectionThroughATimeOut() {
        connectAndDiscover();
        addTestService();
        core.onReadRequest("D1", 1, 0, SERVICE, FIXED);
        host.run();
        assertEquals(0, host.count("holdCentral D1"));
        Call stuck = call();
        core.readRssi("D1", stuck);
        host.run();
        host.log.clear();
        host.advance(BluetoothLeCore.OPERATION_TIMEOUT_MS);
        assertEquals("TIMEOUT", stuck.code());
        assertEquals("the hold comes before the connection is let go", Arrays.asList("holdCentral D1", "disconnect D1", "close D1"), host.log);
    }

    @Test
    public void aCentralWhoseConnectionIsNotMadeYetOrIsGoingGetsItsHold() {
        addTestService();
        // connecting: the connection of the central role holds nothing yet
        Call connect = call();
        core.connect("D1", 15000, connect);
        host.run();
        core.onReadRequest("D1", 1, 0, SERVICE, FIXED);
        host.run();
        assertEquals(1, host.count("holdCentral D1"));
        leftOpen.add(connect);

        // disconnecting: that connection is on its way out
        setUp();
        connectAndDiscover();
        addTestService();
        Call disconnect = call();
        core.disconnect("D1", disconnect);
        host.run();
        assertEquals(0, host.count("holdCentral D1"));
        core.onReadRequest("D1", 1, 0, SERVICE, FIXED);
        host.run();
        assertEquals(1, host.count("holdCentral D1"));
        core.onConnectionState("D1", 0, false);
        host.run();
    }

    /* Nothing goes wrong without a trace ==================================================================== */

    @Test
    public void anExceptionInsideTheCoreIsCountedAndEndsTheCall() {
        // a call of JS that breaks inside the core: it gets its answer at once, not at the next stop
        Call broken = call();
        core.startScan(null, false, 30000, broken);
        host.run();
        assertEquals(1, broken.count);
        assertEquals("NATIVE_ERROR", broken.code());
        assertEquals("java.lang.NullPointerException", broken.fact("exception"));
        assertEquals("scan", broken.fact("stage"));

        // a callback of the stack that breaks: counted too, and the module goes on
        core.startScan(uuids(SERVICE), false, 30000, call());
        host.run();
        core.onScanResult("D1", null, -50);
        host.run();
        Call state = call();
        core.getState(state);
        core.onScanResult("D1", new BluetoothLeCore.Advertisement(), -50);
        host.run();
        assertEquals(2, state.result.get("internalErrors"));
        assertEquals(1, countOf("scanResult"));
        expectedInternalErrors = 2;
    }

    /* The permission question always has an end ============================================================== */

    @Test
    public void aStopCallWithTheQuestionOpenDoesNotAnswerIt() {
        // (stopAll() is refused by the gate here and nothing is active, so no stop runs: the question is not
        // touched. A real stop with a question open is the next test.)
        host.permission = "notDetermined";
        Call request = call();
        core.requestPermission(request);
        host.run();
        // stopAll() and the app out of sight with the question open: nothing can be going, the question stays open
        Call stop = call();
        core.stopAll(stop);
        core.onBackground();
        host.run();
        assertNotNull(stop.result);
        assertEquals("no answer with the status of before the question", 0, request.count);

        // the user says no
        host.permissionAnswer.answer(false, false, true);
        host.run();
        assertEquals("denied", request.result.get("status"));
        Call status = call();
        core.getPermissionStatus(status);
        host.run();
        assertEquals("the refusal is known after it", "denied", status.result.get("status"));
    }

    @Test
    public void aStopOfWorkLeavesAnOpenQuestionOpen() {
        // the permission is there for the work that goes on; the question is for a later state
        Call scan = call();
        core.startScan(uuids(SERVICE), false, 30000, scan);
        host.run();
        host.permission = "notDetermined";
        Call request = call();
        core.requestPermission(request);
        host.run();
        assertEquals(1, host.questions);
        core.onAdapterState("poweredOff");
        host.run();
        assertEquals("poweredOff", last("scanStopped").get("reason"));
        assertEquals("the question is not answered by the stop", 0, request.count);
        host.permission = "granted";
        host.permissionAnswer.answer(true, false, true);
        host.run();
        assertEquals("granted", request.result.get("status"));
    }

    @Test
    public void aRequestThatAndroidCancelledIsNotARefusal() {
        host.permission = "notDetermined";
        Call request = call();
        core.requestPermission(request);
        host.run();
        // another question was open, or no question came on the screen: the user was not asked
        host.permissionAnswer.answer(false, false, false);
        host.run();
        assertEquals("notDetermined", request.result.get("status"));
        assertEquals(false, request.result.get("blocked"));

        // the next call asks again, and that answer counts
        Call again = call();
        core.requestPermission(again);
        host.run();
        assertEquals(2, host.questions);
        host.permissionAnswer.answer(false, true, true);
        host.run();
        assertEquals("denied", again.result.get("status"));
        assertEquals(true, again.result.get("blocked"));
    }

    @Test
    public void callsFromManyThreadsAtTheSameTime() throws Exception {
        connectAndDiscover();
        addTestService();
        subscribe("C1", TX);

        final int threads = 6;
        final int rounds = 150;
        final CountDownLatch start = new CountDownLatch(1);
        final CountDownLatch done = new CountDownLatch(threads);
        final AtomicBoolean running = new AtomicBoolean(true);
        final List<Call> made = new CopyOnWriteArrayList<>();
        final List<Throwable> thrown = new CopyOnWriteArrayList<>();

        for (int t = 0; t < threads; t++) {
            final int kind = t;
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        start.await();
                        for (int i = 0; i < rounds; i++) {
                            Call call = new Call();
                            made.add(call);
                            switch ((kind + i) % 6) {
                                case 0:
                                    core.read("D1", SERVICE, TX, call);
                                    core.onCharacteristicRead("D1", SERVICE, TX, new byte[]{1}, 0);
                                    break;
                                case 1:
                                    core.write("D1", SERVICE, RX, "00", true, call);
                                    core.onCharacteristicWrite("D1", SERVICE, RX, 0);
                                    break;
                                case 2:
                                    core.notify(SERVICE, TX, "01", null, call);
                                    core.onNotificationSent("C1", 0);
                                    break;
                                case 3:
                                    core.onReadRequest("C1", i, 0, SERVICE, RX);
                                    core.respond(i, 0, "00", call);
                                    break;
                                case 4:
                                    core.getState(call);
                                    core.onScanResult("D1", new BluetoothLeCore.Advertisement(), -50);
                                    break;
                                default:
                                    core.startScan(uuids(SERVICE), false, 1000, call);
                                    core.stopScan(new Call());
                                    break;
                            }
                        }
                    } catch (Throwable e) {
                        thrown.add(e);
                    } finally {
                        done.countDown();
                    }
                }
            }).start();
        }

        // the thread of the module, and its clock
        Thread module = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    while (running.get()) {
                        host.advance(50);
                    }
                    host.advance(BluetoothLeCore.LONG_OPERATION_TIMEOUT_MS + BluetoothLeCore.NOTIFY_TIMEOUT_MS);
                } catch (Throwable e) {
                    thrown.add(e);
                }
            }
        });
        module.start();
        start.countDown();
        assertTrue(done.await(60, TimeUnit.SECONDS));
        running.set(false);
        module.join(60000);

        assertEquals(Collections.emptyList(), thrown);
        assertEquals(threads * rounds, made.size());
        // Every call has its ONE answer by now, without a stop: each one ends by its result, by its error or
        // by its time limit. (The end of the test also checks that no exception was dropped inside the core.)
        host.run();
        for (int i = 0; i < made.size(); i++) {
            assertEquals("call " + i, 1, made.get(i).count);
        }
    }

    private static String repeat(String text, int times) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < times; i++) {
            out.append(text);
        }
        return out.toString();
    }
}
