package libs.bluetoothle;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.bluetoothle.*'
 * The end of a hold: never before the stack knows the client (see BluetoothLeHold).
 */
public class BluetoothLeHoldTest {
    private static class FakeClient implements BluetoothLeHold.Client {
        final List<String> calls = new ArrayList<>();
        final String name;
        final List<String> all;

        FakeClient(String name, List<String> all) {
            this.name = name;
            this.all = all;
        }

        @Override
        public void disconnect() {
            calls.add("disconnect");
            all.add(name + " disconnect");
        }

        @Override
        public void close() {
            calls.add("close");
            all.add(name + " close");
        }
    }

    private final List<String> all = new ArrayList<>();
    private final FakeClient client = new FakeClient("client", all);

    /** A client whose calls do nothing before the Bluetooth service knows it, as BluetoothGatt. */
    private static class GattLike implements BluetoothLeHold.Client {
        boolean registered;
        boolean connected;
        boolean callbackSet = true;
        final List<String> worked = new ArrayList<>();

        @Override
        public void disconnect() {
            if (!registered) {
                return;
            }
            worked.add("disconnect");
            connected = false;
        }

        @Override
        public void close() {
            if (!registered) {
                return;
            }
            worked.add("close");
            registered = false;
            callbackSet = false;
        }
    }

    @Test
    public void aReleaseEndsAClientThatTheStackKnowsAtOnce() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(client);
        assertFalse("connected: the hold goes on", hold.onState(client, false));
        assertEquals(Collections.emptyList(), client.calls);

        hold.release();
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
        // a second release: nothing more
        hold.release();
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
    }

    @Test
    public void aConnectionThatIsOnItsWayIsCancelledAtOnce() {
        // connect() and, later than the answer of the Bluetooth service but before the connection, stopAll():
        // the end must not wait for the connection
        GattLike gatt = new GattLike();
        BluetoothLeHold end = new BluetoothLeHold();
        end.made(gatt);
        gatt.registered = true;
        end.release();
        assertEquals(Arrays.asList("disconnect", "close"), gatt.worked);
        assertFalse("a client that was closed has no callback: no word comes", gatt.callbackSet);
    }

    @Test
    public void anEndThatDidNothingIsDoneAgainAtTheFirstWord() {
        GattLike gatt = new GattLike();
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(gatt);
        // a few milliseconds after connectGatt(): the service does not know the client, the calls do nothing
        hold.release();
        assertEquals(Collections.emptyList(), gatt.worked);
        assertTrue("the callback is still there: the word will come", gatt.callbackSet);

        // the client is registered and connects all the same; its word comes
        gatt.registered = true;
        gatt.connected = true;
        assertTrue("the hold is over", hold.onState(gatt, false));
        assertEquals("now the calls work: nothing stays connected", Arrays.asList("disconnect", "close"), gatt.worked);
        assertFalse(gatt.connected);
        assertFalse(gatt.registered);
    }

    @Test
    public void anEndThatDidNothingAndAClientThatDoesNotConnect() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(client);
        hold.release();
        client.calls.clear();
        // the link went, or the stack refused the client
        assertTrue(hold.onState(client, true));
        assertEquals("closed, and no disconnect of a client that is not connected", Arrays.asList("close"), client.calls);
    }

    @Test
    public void aHoldWhoseLinkEndsIsClosed() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(client);
        assertFalse(hold.onState(client, false));
        assertTrue(hold.onState(client, true));
        assertEquals(Arrays.asList("close"), client.calls);
        // the module lets go of it after that: nothing more
        hold.release();
        assertEquals(Arrays.asList("close"), client.calls);
    }

    @Test
    public void theWordOfTheStackCanComeBeforeConnectGattReturned() {
        BluetoothLeHold hold = new BluetoothLeHold();
        // the callback has the client object too
        assertFalse(hold.onState(client, false));
        hold.made(new FakeClient("the same client, as connectGatt returned it", all));
        hold.release();
        assertEquals(Arrays.asList("client disconnect", "client close"), all);
    }

    @Test
    public void aReleaseBeforeConnectGattReturned() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.release();
        assertEquals(Collections.emptyList(), all);
        // connectGatt() returned after it: ended then, and again at its first word
        hold.made(client);
        assertEquals(Arrays.asList("client disconnect", "client close"), all);
        assertTrue(hold.onState(client, false));
        assertEquals(Arrays.asList("client disconnect", "client close", "client disconnect", "client close"), all);
    }

    /* A connection of the central role: the core closes its client, a word of the stack does not ============ */

    @Test
    public void aConnectionOfTheCentralRoleIsNotClosedByAWordOfTheStack() {
        BluetoothLeHold end = new BluetoothLeHold();
        end.made(client);
        assertFalse(end.onWord(client, false));
        // the peer left: the core hears it and closes the client itself
        assertFalse(end.onWord(client, true));
        assertEquals(Collections.emptyList(), client.calls);
        end.release();
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
    }

    @Test
    public void aConnectionThatTheModuleLetGoBeforeTheStackKnewIt() {
        // connect() and, in the same moment, stopAll() / the app to the background / a reload
        GattLike gatt = new GattLike();
        BluetoothLeHold end = new BluetoothLeHold();
        end.made(gatt);
        end.release();
        assertEquals("close() does nothing now", Collections.emptyList(), gatt.worked);
        // the client connected to the peripheral: it is ended now, so no connection stays that nobody knows
        gatt.registered = true;
        gatt.connected = true;
        assertTrue(end.onWord(gatt, false));
        assertEquals(Arrays.asList("disconnect", "close"), gatt.worked);
        assertFalse(gatt.connected);

        // the same when the connection could not be made
        FakeClient second = new FakeClient("second", all);
        BluetoothLeHold failed = new BluetoothLeHold();
        failed.made(second);
        failed.release();
        second.calls.clear();
        assertTrue(failed.onWord(second, true));
        assertEquals(Arrays.asList("close"), second.calls);
    }

    /**
     * The release comes on the thread of the module and the first word of the stack on a thread of the system,
     * in any order and at the same moment, for a client that the service knows only from its word on: at the end
     * the client is not connected and not registered, in every order.
     */
    @Test
    public void aReleaseAndTheFirstWordOnTwoThreads() throws Exception {
        for (int round = 0; round < 2000; round++) {
            final BluetoothLeHold hold = new BluetoothLeHold();
            final boolean connects = round % 2 == 0;
            final boolean[] state = new boolean[2]; // registered, connected
            final BluetoothLeHold.Client racing = new BluetoothLeHold.Client() {
                @Override
                public void disconnect() {
                    synchronized (state) {
                        if (state[0]) {
                            state[1] = false;
                        }
                    }
                }

                @Override
                public void close() {
                    synchronized (state) {
                        if (state[0]) {
                            state[0] = false;
                            state[1] = false;
                        }
                    }
                }
            };
            hold.made(racing);
            final java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
            Thread module = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        start.await();
                    } catch (InterruptedException e) {
                        return;
                    }
                    hold.release();
                }
            });
            Thread system = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        start.await();
                    } catch (InterruptedException e) {
                        return;
                    }
                    final boolean deliver;
                    synchronized (state) {
                        // the service answers the registration and the client connects; a client that was
                        // closed after the answer gets no word
                        state[0] = true;
                        state[1] = connects;
                        deliver = true;
                    }
                    if (deliver) {
                        hold.onState(racing, !connects);
                    }
                }
            });
            module.start();
            system.start();
            start.countDown();
            module.join(10000);
            system.join(10000);
            synchronized (state) {
                assertFalse("round " + round + ": the client is still connected", state[1]);
                assertFalse("round " + round + ": the client is still registered", state[0]);
            }
        }
    }

    @Test
    public void aClientThatThrowsIsStillClosed() {
        BluetoothLeHold hold = new BluetoothLeHold();
        final List<String> calls = new ArrayList<>();
        BluetoothLeHold.Client broken = new BluetoothLeHold.Client() {
            @Override
            public void disconnect() {
                calls.add("disconnect");
                throw new SecurityException("the permission is gone");
            }

            @Override
            public void close() {
                calls.add("close");
            }
        };
        hold.made(broken);
        hold.onState(broken, false);
        try {
            hold.release();
        } catch (SecurityException expected) {
            // the caller has its own catch
        }
        assertEquals(Arrays.asList("disconnect", "close"), calls);
    }
}
