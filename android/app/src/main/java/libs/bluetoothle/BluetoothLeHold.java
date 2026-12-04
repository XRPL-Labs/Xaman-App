package libs.bluetoothle;

import androidx.annotation.Nullable;

/**
 * The end of one hold of the module on a link (BluetoothLeModule.holdCentral): a GATT client object of the app.
 *
 * Why this is not just disconnect() + close(): BluetoothGatt registers its client with the Bluetooth service
 * after connectGatt() returned, and connects when the service answered. Before that answer disconnect() and
 * close() do nothing (Android 12, 13 and 14: "if (mService == null || mClientIf == 0) return"), and the client
 * then connects all the same, with no object left that ends it: a hold for as long as the app lives. The module
 * lets go of a hold a few milliseconds after it was made in normal use (a link that came and went; the end of
 * an advertisement right after a new link).
 *
 * So a hold is ended only when the stack told its state one time or more (onConnectionStateChange: the client
 * is registered by then). A release before that is kept and done at that word. The word always comes: the
 * connection (the link is there already), or "not connected" when the link went or the client was refused.
 *
 * Safe on every thread: release() comes on the thread of the module, the word of the stack on a thread of the
 * system (the module gives the client no handler, so that the word also comes when the thread of the module
 * ended). The two calls of the client are made outside the lock, one time.
 *
 * JVM tests: android/app/src/test/java/libs/bluetoothle/BluetoothLeHoldTest.java
 */
public final class BluetoothLeHold {
    /** BluetoothGatt, for the two calls that end a client. */
    public interface Client {
        void disconnect();

        void close();
    }

    @Nullable
    private Client client;
    private boolean known;
    private boolean released;
    private boolean closed;

    /** connectGatt() returned this client. */
    public synchronized void made(Client made) {
        if (client == null) {
            client = made;
        }
    }

    /**
     * BluetoothGattCallback.onConnectionStateChange of the client. true: the hold is over (the caller forgets
     * it): the client is not connected, or a release waited for this word.
     */
    public boolean onState(Client from, boolean disconnected) {
        final Client target;
        final boolean disconnect;
        synchronized (this) {
            if (client == null) {
                client = from;
            }
            known = true;
            if (closed) {
                return true;
            }
            if (!disconnected && !released) {
                return false;
            }
            closed = true;
            target = client;
            disconnect = !disconnected;
        }
        end(target, disconnect);
        return true;
    }

    /** The module lets go of the hold. Done now when the stack knows the client, else at its first word. */
    public void release() {
        final Client target;
        synchronized (this) {
            released = true;
            if (!known || closed || client == null) {
                return;
            }
            closed = true;
            target = client;
        }
        end(target, true);
    }

    private static void end(Client target, boolean disconnect) {
        try {
            if (disconnect) {
                target.disconnect();
            }
        } finally {
            target.close();
        }
    }
}
