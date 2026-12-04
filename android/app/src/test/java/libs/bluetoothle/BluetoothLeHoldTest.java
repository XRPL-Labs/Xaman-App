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

    @Test
    public void aReleaseAfterTheStackKnowsTheClientEndsItAtOnce() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(client);
        assertFalse("connected: the hold goes on", hold.onState(client, false));
        assertEquals(Collections.emptyList(), client.calls);

        hold.release();
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);

        // a second release, and the word of the stack about the end: nothing more
        hold.release();
        assertTrue(hold.onState(client, true));
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
    }

    @Test
    public void aReleaseBeforeTheStackKnowsTheClientWaitsForItsFirstWord() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(client);
        // a few milliseconds after connectGatt(): disconnect() and close() would do nothing now, and the client
        // would connect after them
        hold.release();
        assertEquals("nothing is called on a client that the stack does not know", Collections.emptyList(), client.calls);

        // the client is registered and connected: now it can be ended, and it is
        assertTrue("the hold is over", hold.onState(client, false));
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
        assertTrue(hold.onState(client, true));
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
    }

    @Test
    public void aReleaseBeforeAClientThatDoesNotConnect() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.made(client);
        hold.release();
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
    public void aReleaseOfAHoldThatGotNoClientDoesNothing() {
        BluetoothLeHold hold = new BluetoothLeHold();
        hold.release();
        assertEquals(Collections.emptyList(), all);
        // connectGatt() returned after it: its first word ends it
        hold.made(client);
        assertTrue(hold.onState(client, false));
        assertEquals(Arrays.asList("client disconnect", "client close"), all);
    }

    /**
     * The release comes on the thread of the module and the first word of the stack on a thread of the system,
     * in any order and at the same moment: the client is ended one time, and never before the stack knows it.
     */
    @Test
    public void aReleaseAndTheFirstWordOnTwoThreads() throws Exception {
        for (int round = 0; round < 2000; round++) {
            final BluetoothLeHold hold = new BluetoothLeHold();
            final List<String> calls = Collections.synchronizedList(new ArrayList<String>());
            final java.util.concurrent.atomic.AtomicBoolean known = new java.util.concurrent.atomic.AtomicBoolean();
            final List<String> early = Collections.synchronizedList(new ArrayList<String>());
            final BluetoothLeHold.Client racing = new BluetoothLeHold.Client() {
                @Override
                public void disconnect() {
                    if (!known.get()) {
                        early.add("disconnect before the stack knows the client");
                    }
                    calls.add("disconnect");
                }

                @Override
                public void close() {
                    if (!known.get()) {
                        early.add("close before the stack knows the client");
                    }
                    calls.add("close");
                }
            };
            hold.made(racing);
            final java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
            final boolean connected = round % 2 == 0;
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
                    // the stack knows the client from here on
                    known.set(true);
                    hold.onState(racing, !connected);
                }
            });
            module.start();
            system.start();
            start.countDown();
            module.join(10000);
            system.join(10000);
            assertEquals("round " + round, Collections.emptyList(), early);
            assertEquals("round " + round, connected ? Arrays.asList("disconnect", "close") : Arrays.asList("close"), calls);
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
