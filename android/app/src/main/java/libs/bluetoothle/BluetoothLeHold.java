package libs.bluetoothle;

import androidx.annotation.Nullable;

/**
 * The end of one GATT client object of the app: a hold of the module on a link (BluetoothLeModule.holdCentral),
 * and a connection of the central role (BluetoothLeModule.connect).
 *
 * Why this is not just disconnect() + close(): BluetoothGatt registers its client with the Bluetooth service,
 * and connects when the service answered. Before that answer disconnect() and close() do nothing (Android 12,
 * 13 and the first 14: "if (mService == null || mClientIf == 0) return"), and the client then connects all the
 * same, with no object left that ends it: a link that is held, or a connection that the module does not know,
 * for as long as the app lives. The module lets go of a client a few milliseconds after it was made in normal
 * use (a link that came and went; connect() and stopAll() in the same moment).
 *
 * The rule: the client is ended at the moment the module lets go of it (in the normal case the service knows
 * it, and a connection that is on its way is cancelled at once). When a word of the stack about that client
 * comes AFTER that (onConnectionStateChange), the end did nothing: a close() that worked takes the callback
 * away, a close() that did nothing leaves it. The client is then ended again, and now the calls work.
 *
 * Safe on every thread: release() comes on the thread of the module, the word of the stack on a thread of the
 * system (the module gives the client no handler, so that the word also comes when the thread of the module
 * ended). The calls of the client are made outside the lock.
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
    private boolean released;

    /** connectGatt() returned this client. */
    public void made(Client made) {
        final Client target;
        synchronized (this) {
            if (client == null) {
                client = made;
            }
            if (!released) {
                return;
            }
            target = client;
        }
        // let go before connectGatt() returned
        end(target, true);
    }

    /**
     * BluetoothGattCallback.onConnectionStateChange of a hold. true: the hold is over (the caller forgets it):
     * its link is gone, or the module let go of it before.
     */
    public boolean onState(Client from, boolean disconnected) {
        return word(from, disconnected, true);
    }

    /**
     * The same for a client that its owner closes itself when it is not connected any more (a connection of the
     * central role: the core closes it). true: the module let go of the client before this word, and it was
     * ended again now.
     */
    public boolean onWord(Client from, boolean disconnected) {
        return word(from, disconnected, false);
    }

    private boolean word(Client from, boolean disconnected, boolean endsWhenDisconnected) {
        final Client target;
        synchronized (this) {
            if (client == null) {
                client = from;
            }
            if (!released) {
                if (!(disconnected && endsWhenDisconnected)) {
                    return false;
                }
                // a hold whose link went: its client is closed, and a later word closes it again
                released = true;
            }
            target = client;
        }
        // After the module let go: the stack still tells about this client, so its end did nothing (or this is
        // a word that was on its way; the calls then do nothing). End it (again).
        end(target, !disconnected);
        return true;
    }

    /** The module lets go of the client: ended now. A word of the stack after this ends it again. */
    public void release() {
        final Client target;
        synchronized (this) {
            if (released) {
                return;
            }
            released = true;
            target = client;
        }
        if (target != null) {
            end(target, true);
        }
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
