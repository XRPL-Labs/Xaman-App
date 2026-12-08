package libs.notification;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) intent.setIdentifier(messageId);
        else intent.addCategory("com.xrpllabs.xumm.notification." + messageId);
        intent.putExtra(KEY_MESSAGE_ID, messageId);
        return intent;
    }

    /**
     * What the notification of one message starts at a tap. The system keeps one PendingIntent per intent
     * identity (the extras do not count), so the identity of `launchIntent` has the whole id of the message:
     * two notifications that wait at the same time each open their own message.
     */
    public static PendingIntent tapIntent(Context context, String messageId) {
        return PendingIntent.getActivity(context, 0, launchIntent(context, messageId),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
