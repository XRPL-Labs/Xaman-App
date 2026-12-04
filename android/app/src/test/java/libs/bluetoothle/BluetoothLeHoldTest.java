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
        assertFalse(hold.waits());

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
        assertTrue(hold.waits());

        // the client is registered and connected: now it can be ended, and it is
        assertTrue("the hold is over", hold.onState(client, false));
        assertEquals(Arrays.asList("disconnect", "close"), client.calls);
        assertFalse(hold.waits());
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
