package com.xrpllabs.xumm;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import java.util.ArrayList;
import java.util.List;
import libs.notification.NotificationOpen;

/**
 * Accessed on the activity thread. Keep only the fields read by Linking and Firebase.
 * The rules (what is kept, the order, the limits) are in PendingStartQueue, which has no Android type.
 */
final class PendingStartIntents {
    private static final String STATE = "xaman.pendingStarts";
    private static final String LEGACY_READ = "xaman.startIntentRead";
    private static final String INITIAL_KEY = "xaman.pendingStartInitialKey";
    private final PendingStartQueue queue = new PendingStartQueue();

    void restore(Intent initial, Bundle state) {
        List<PendingStartQueue.Entry> saved = null;
        boolean legacyRead = false;
        String initialKey = null;
        if (state != null) {
            try {
                if (state.containsKey(STATE)) {
                    saved = new ArrayList<>();
                    ArrayList<Bundle> records = state.getParcelableArrayList(STATE);
                    if (records != null) {
                        for (Bundle record : records) {
                            if (record != null) saved.add(fromRecord(record));
                        }
                    }
                }
                legacyRead = state.getBoolean(LEGACY_READ, false);
                initialKey = state.getString(INITIAL_KEY);
            } catch (RuntimeException ignored) {
                // A saved state that can not be read: what could be read stays, and the first intent of the
                // task is not queued a second time.
                if (saved == null) saved = new ArrayList<>();
            }
        }
        queue.restore(saved, state != null, legacyRead, fromIntent(initial), initialKey);
    }

    /**
     * Only entries that are small enough go into the saved state (PendingStartQueue.savedEntries). An entry
     * of the first intent of the task that is too long leaves only its key: the system gives that intent again.
     */
    void save(Bundle state) {
        ArrayList<Bundle> records = new ArrayList<>();
        for (PendingStartQueue.Entry entry : queue.savedEntries()) {
            Bundle record = toBundle(entry);
            record.putInt("misses", entry.misses);
            records.add(record);
        }
        state.putParcelableArrayList(STATE, records);
        String initialKey = queue.unsavedInitialKey();
        if (initialKey != null) state.putString(INITIAL_KEY, initialKey);
    }

    boolean add(Intent intent) {
        return queue.add(fromIntent(intent));
    }

    /** The head, as the JavaScript reads it: `key`, and `url` + `action` and / or `messageId`, or `group`. */
    Bundle first() {
        PendingStartQueue.Entry head = queue.first();
        return head == null ? null : toBundle(head);
    }

    boolean read(String key) {
        return queue.read(key);
    }

    void deferMessage(String key) {
        queue.deferMessage(key);
    }

    // The messaging library resolves a message by id from the live intent. Give it only the head.
    Intent liveIntent(Intent original) {
        Intent live = withoutOpenFields(original);
        PendingStartQueue.Entry head = queue.first();
        if (head != null) {
            if (head.messageId != null) live.putExtra(NotificationOpen.KEY_MESSAGE_ID, head.messageId);
            if (head.url != null) {
                live.setAction(head.action);
                live.setData(Uri.parse(head.url));
            }
        }
        return live;
    }

    static Intent withoutOpenFields(Intent source) {
        if (source == null) return new Intent();
        try {
            Intent copy = new Intent(source);
            copy.removeExtra(NotificationOpen.KEY_MESSAGE_ID);
            copy.removeExtra(NotificationOpen.KEY_MESSAGE_ID_OLD);
            copy.removeExtra(NotificationOpen.KEY_GROUP_OPENED);
            if (Intent.ACTION_VIEW.equals(copy.getAction()) ||
                    android.nfc.NfcAdapter.ACTION_NDEF_DISCOVERED.equals(copy.getAction())) {
                copy.setDataAndType(null, copy.getType());
            }
            return copy;
        } catch (RuntimeException ignored) {
            return new Intent();
        }
    }

    private static PendingStartQueue.Entry fromIntent(Intent intent) {
        if (intent == null) return null;
        try {
            Bundle extras = intent.getExtras();
            Object id = extras == null ? null : extras.get(NotificationOpen.KEY_MESSAGE_ID);
            Object idOld = extras == null ? null : extras.get(NotificationOpen.KEY_MESSAGE_ID_OLD);
            // A tap on the group of the notifications of the app: only when the intent has nothing else, and
            // not from an intent that the system gives again for a start from the list of recent apps.
            Object groupMark = extras == null ? null : extras.get(NotificationOpen.KEY_GROUP_OPENED);
            boolean fromHistory = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
            return PendingStartQueue.from(intent.getAction(), intent.getDataString(), id, idOld,
                    groupMark, fromHistory);
        } catch (RuntimeException ignored) {
            // A malformed parcel cannot replace a tap already waiting for unlock.
            return null;
        }
    }

    private static PendingStartQueue.Entry fromRecord(Bundle record) {
        return new PendingStartQueue.Entry(record.getString("key"), record.getString("action"),
                record.getString("url"), record.getString("messageId"), record.getInt("misses", 0),
                record.getBoolean("group", false));
    }

    private static Bundle toBundle(PendingStartQueue.Entry entry) {
        Bundle record = new Bundle();
        record.putString("key", entry.key);
        if (entry.url != null) {
            record.putString("action", entry.action);
            record.putString("url", entry.url);
        }
        if (entry.messageId != null) record.putString("messageId", entry.messageId);
        if (entry.group) record.putBoolean("group", true);
        return record;
    }
}
