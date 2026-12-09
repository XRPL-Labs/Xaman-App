package libs.notification;

import java.util.ArrayDeque;

/**
 * The ids of the last push messages with a notification part that came to PushMessagingService, in front or
 * not. A message that is delivered a second time is in this list, and the app does not show it again: the
 * first delivery was shown by the app, or was handled by the JavaScript while the app was in front.
 *
 * The list has a limit (the messaging SDK keeps the same number of ids for its own duplicate check): the
 * oldest id goes when a new one comes. No Android type here: PushMessageIdsTest runs on the JVM.
 */
final class PushMessageIds {
    /** As the messaging SDK (FirebaseMessagingService: its list of the last message ids). */
    static final int LIMIT = 10;

    private final int limit;
    private final ArrayDeque<String> ids;

    PushMessageIds(int limit) {
        this.limit = Math.max(1, limit);
        this.ids = new ArrayDeque<>(this.limit);
    }

    /**
     * Records the id.
     *
     * @return true when the id was not in the list (the first delivery of the message)
     */
    synchronized boolean firstTime(String messageId) {
        if (ids.contains(messageId)) return false;
        if (ids.size() >= limit) ids.remove();
        ids.add(messageId);
        return true;
    }
}
