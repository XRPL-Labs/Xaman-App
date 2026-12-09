package com.xrpllabs.xumm;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The rules of the links and notification taps that wait for the JavaScript (issue 739), with no Android type:
 * JVM tests in PendingStartQueueTest. PendingStartIntents reads the fields from an intent and keeps the entries
 * in the saved state of the activity.
 *
 * A third kind of entry has no link and no message id: a tap on the group of the notifications of the app
 * (`groupOpened`, NotificationOpen.KEY_GROUP_OPENED). It waits and is read as every other entry.
 *
 * Every field here comes from outside the app, and the saved state of an activity must stay small:
 * - at most MAX_ENTRIES entries wait; one more drops the oldest;
 * - a message id for which the messaging library has no message leaves after MAX_MESSAGE_MISSES reads;
 * - an entry with a link longer than MAX_URL or a message id longer than MAX_MESSAGE_ID waits and is handled
 *   as every other entry, but it does not go into the saved state (`savedEntries`). The length is a limit of
 *   the saved state only, not of what the app opens.
 *
 * What the end of the process does to an entry that is not in the saved state:
 * - it came with the intent that started the task: the system gives that intent again to the new activity, and
 *   the saved state has the key of the entry (`unsavedInitialKey`), so it is queued again, first in line, with
 *   the same key. When it was read before the end of the process there is no key, and it is not queued again;
 * - it came with a later intent: the system does not keep that intent, the entry is lost.
 */
final class PendingStartQueue {
    static final int MAX_ENTRIES = 16;
    static final int MAX_URL = 4096;
    static final int MAX_MESSAGE_ID = 512;
    static final int MAX_MESSAGE_MISSES = 3;
    private static final int MAX_KEY = 64;

    static final class Entry {
        final String key;
        /** The action of a link (VIEW or NDEF_DISCOVERED), with `url`; both null when there is no link. */
        String action;
        String url;
        /** The id of an opened notification, or null. */
        final String messageId;
        /** How many times the JavaScript read this entry and the messaging library had no message for the id. */
        int misses;
        /** From the intent that started the task, which the system gives again after the end of the process. */
        boolean fromInitial;
        /**
         * A tap on the group of the notifications of the app (no link, no message id): the JavaScript shows
         * the list of the requests.
         */
        final boolean group;

        Entry(String key, String action, String url, String messageId, int misses) {
            this(key, action, url, messageId, misses, false);
        }

        Entry(String key, String action, String url, String messageId, int misses, boolean group) {
            this.key = key;
            this.action = action;
            this.url = url;
            this.messageId = messageId;
            this.misses = misses;
            this.group = group;
        }

        /** Small enough for the saved state of the activity. */
        boolean fitsSavedState() {
            return (url == null || url.length() <= MAX_URL)
                    && (messageId == null || messageId.length() <= MAX_MESSAGE_ID);
        }

        /** The entry has the form of one that this class made and saved (a saved state can hold anything). */
        boolean valid() {
            boolean link = url != null;
            boolean notification = messageId != null && !messageId.isEmpty();
            if (!validKey(key)) return false;
            if (group) return url == null && messageId == null && action == null && misses == 0;
            if (!link && !notification) return false;
            if (link && !StartIntent.isLinkAction(action)) return false;
            if (!link && action != null) return false;
            if (!fitsSavedState()) return false;
            return misses >= 0 && misses < MAX_MESSAGE_MISSES;
        }
    }

    private static boolean validKey(String key) {
        return key != null && !key.isEmpty() && key.length() <= MAX_KEY;
    }

    private final ArrayDeque<Entry> pending = new ArrayDeque<>();

    /**
     * What an intent gives to open, or null when it has nothing to open (StartIntent.carriesSomethingToOpen).
     * There is no limit of length here: the app opens a long link as it did before this list.
     *
     * @param action       the action of the intent, or null
     * @param url          the data of the intent as a string, or null
     * @param messageId    the extra "google.message_id", of any type, or null
     * @param messageIdOld the extra "message_id", of any type, or null
     */
    static Entry from(String action, String url, Object messageId, Object messageIdOld) {
        if (!StartIntent.carriesSomethingToOpen(action, url != null, messageId, messageIdOld)) return null;
        // (the messaging library takes the first key when it holds a string, else the second key)
        Object id = messageId instanceof String ? messageId : messageIdOld;
        boolean notification = id instanceof String && !((String) id).isEmpty();
        boolean link = url != null && StartIntent.isLinkAction(action);
        return new Entry(UUID.randomUUID().toString(), link ? action : null, link ? url : null,
                notification ? (String) id : null, 0);
    }

    /**
     * What an intent gives to open, with the tap on the group of the notifications of the app: the mark of
     * that tap counts only when the intent has nothing else to open, and not when the system gives the intent
     * again for a start of the task from the list of recent apps (that start is not a new tap on the group).
     *
     * @param groupMark   the extra NotificationOpen.KEY_GROUP_OPENED, of any type, or null
     * @param fromHistory the intent has Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY
     */
    static Entry from(String action, String url, Object messageId, Object messageIdOld,
                      Object groupMark, boolean fromHistory) {
        Entry entry = from(action, url, messageId, messageIdOld);
        if (entry != null) return entry;
        return Boolean.TRUE.equals(groupMark) && !fromHistory ? groupOpened() : null;
    }

    /** A tap on the group of the notifications of the app: an entry with no link and no message id. */
    static Entry groupOpened() {
        return new Entry(UUID.randomUUID().toString(), null, null, null, 0, true);
    }

    /**
     * The start of an activity.
     *
     * @param saved      the list of the saved state; null when the saved state has no list (a new task, or the
     *                   state of a build from before this list)
     * @param restored   the activity has a saved state
     * @param legacyRead the mark of a build from before this list: the JavaScript read the first intent
     * @param initial    what the intent of the activity gives to open (`from`), or null
     * @param initialKey the saved `unsavedInitialKey`, or null: the entry of the first intent was too long for
     *                   the saved list and was not read yet
     */
    void restore(List<Entry> saved, boolean restored, boolean legacyRead, Entry initial, String initialKey) {
        pending.clear();
        if (saved != null) {
            // The list is the truth: the first intent of the task is in it, or it was read. One exception: it
            // was too long for the list and not read yet. Then the saved state has its key and the intent of
            // the activity still has its content: it waits again, first in line (it was the oldest), with
            // the same key (a "finish" of the JavaScript for it still fits, and the JavaScript does not handle
            // one key two times). Only an intent that is too long counts: a key in a saved state must not
            // queue an intent a second time that the list holds or that was read.
            if (initial != null && !initial.fitsSavedState() && validKey(initialKey)) {
                Entry again = new Entry(initialKey, initial.action, initial.url, initial.messageId, 0);
                again.fromInitial = true;
                add(again);
            }
            for (Entry entry : saved) {
                if (entry != null && entry.valid()) add(entry);
            }
        } else if ((!restored || !legacyRead) && initial != null) {
            initial.fromInitial = true;
            add(initial);
        }
    }

    boolean add(Entry entry) {
        if (entry == null) return false;
        pending.add(entry);
        while (pending.size() > MAX_ENTRIES) pending.remove();
        return true;
    }

    Entry first() {
        return pending.peek();
    }

    /** All that waits, in order (also what does not go into the saved state). */
    List<Entry> entries() {
        return new ArrayList<>(pending);
    }

    /** What goes into the saved state of the activity, in order. */
    List<Entry> savedEntries() {
        List<Entry> small = new ArrayList<>();
        for (Entry entry : pending) {
            if (entry.fitsSavedState()) small.add(entry);
        }
        return small;
    }

    /**
     * For the saved state: the key of the entry of the first intent of the task, when that entry waits and is
     * not in `savedEntries`; else null.
     */
    String unsavedInitialKey() {
        for (Entry entry : pending) {
            if (entry.fromInitial && !entry.fitsSavedState()) return entry.key;
        }
        return null;
    }

    /** The JavaScript handled the head. A key that is not the key of the head changes nothing. */
    boolean read(String key) {
        Entry head = pending.peek();
        if (head == null || key == null || !head.key.equals(key)) return false;
        pending.remove();
        return true;
    }

    /**
     * The JavaScript read the head, and the messaging library had no message for its id (yet). The link, if
     * there was one, was delivered. The id goes to the end of the line, for a next read; after
     * MAX_MESSAGE_MISSES reads without a message it leaves.
     */
    void deferMessage(String key) {
        Entry head = pending.peek();
        if (!read(key)) return;
        head.action = null;
        head.url = null;
        // (its link was delivered: the intent of the task must not bring it back after the end of the process)
        head.fromInitial = false;
        head.misses += 1;
        if (head.messageId == null || head.misses >= MAX_MESSAGE_MISSES) return;
        pending.add(head);
    }
}
