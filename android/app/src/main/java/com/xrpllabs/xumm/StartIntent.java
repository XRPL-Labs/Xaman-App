package com.xrpllabs.xumm;

/** Validates only the fields that Linking or Firebase can actually read. */
public final class StartIntent {
    private StartIntent() {}

    static final String ACTION_VIEW = "android.intent.action.VIEW";
    static final String ACTION_NDEF_DISCOVERED = "android.nfc.action.NDEF_DISCOVERED";

    /**
     * An intent carries something to open when a reader of the JavaScript side accepts it, and only then:
     * - a link: React Native's Linking reads the data of an intent only for the actions VIEW and NDEF_DISCOVERED;
     * - a notification: the messaging library reads the message id as a string, from "google.message_id" and,
     *   when that is not there, from "message_id".
     * Any other intent (data with another action, an id that is not a string or is empty) is not read by them,
     * so it is not kept: it must not take the place of an intent that is still to be read.
     *
     * @param action       the action of the intent, or null
     * @param hasData      the intent has a data URI
     * @param messageId    the extra "google.message_id", of any type, or null
     * @param messageIdOld the extra "message_id", of any type, or null
     */
    public static boolean carriesSomethingToOpen(
            String action, boolean hasData, Object messageId, Object messageIdOld) {
        // (the library takes the first key when it holds a string, also an empty one; else the second key)
        Object id = messageId instanceof String ? messageId : messageIdOld;
        boolean notification = id instanceof String && !((String) id).isEmpty();
        boolean link = hasData && isLinkAction(action);
        return notification || link;
    }

    /** React Native's Linking reads the data of an intent only for these actions. */
    static boolean isLinkAction(String action) {
        return ACTION_VIEW.equals(action) || ACTION_NDEF_DISCOVERED.equals(action);
    }

}
