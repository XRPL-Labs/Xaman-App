package libs.notification;

import android.content.Context;
import android.content.Intent;

import com.xrpllabs.xumm.LaunchActivity;

/**
 * The intent of a tap on a notification that the app showed itself (a push that came while the app was in
 * front). It has the same form as the intent of a notification that the system showed for a push: the launch
 * activity, with the id of the message. The messaging library finds the message by that id.
 */
public final class NotificationOpen {
    /** The key the messaging library reads the id of the message from. */
    public static final String KEY_MESSAGE_ID = "google.message_id";
    /** The older key for the same id (the messaging library reads it when the first one is not there). */
    public static final String KEY_MESSAGE_ID_OLD = "message_id";

    private NotificationOpen() {}

    public static Intent launchIntent(Context context, String messageId) {
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (intent == null) {
            intent = new Intent(context, LaunchActivity.class);
            intent.setAction(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);
        }
        intent.setPackage(context.getPackageName());
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(KEY_MESSAGE_ID, messageId);
        return intent;
    }
}
