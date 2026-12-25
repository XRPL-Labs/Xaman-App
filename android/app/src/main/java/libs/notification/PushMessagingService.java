package libs.notification;

import android.app.ActivityManager;
import android.app.ActivityManager.RunningAppProcessInfo;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Process;
import android.text.TextUtils;
import android.util.Log;

import com.google.firebase.messaging.RemoteMessage;

import java.util.List;

import io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService;

/**
 * The messaging service of the app: the service of the messaging library, with one change. A push message
 * with a notification part that comes while the app is not in front is shown by the app
 * (PushNotificationDisplay), not by the messaging SDK.
 *
 * Why: the SDK shows such a message with a tag of its own, without a group and without a way to give one.
 * Android puts two or more of those notifications into a group of the system, and a tap on that group
 * starts the app with no message: the app opens, the request does not, and the notifications are gone.
 * A notification of the app has the group rule of PushNotificationDisplay and a tap that carries the id of
 * its message (NotificationOpen).
 *
 * How: `handleIntent` gets every intent of the SDK for this service before the SDK does anything with it.
 * It is not part of the documented API of the SDK: this class was written for
 * com.google.firebase:firebase-messaging 26.0.1 and @react-native-firebase/messaging 20.4.0
 * (pushMessagingService.test.ts fails when one of the two versions changes: read the SDK again then).
 * In that SDK: handleIntent -> handleMessageIntent (duplicate check, "message handled" to Google Play
 * services) -> dispatchMessage: with a notification part, and the app not in front, DisplayNotification
 * shows it and onMessageReceived is not called.
 *
 * So for such a message this class shows the notification and gives the SDK the same intent without the
 * mark "has a notification part". The SDK then does all its other work for the message as before (the
 * duplicate check, its statistics, the answer to Google Play services) and shows nothing. Every other intent
 * (a data message, a message while the app is in front, a new token) goes to the SDK as it came. When this
 * class can not show the notification, for any reason, the intent goes to the SDK as it came and the SDK
 * shows it, as before this class.
 *
 * The message itself is not kept here. The receiver of the messaging library
 * (ReactNativeFirebaseMessagingReceiver) gets the same broadcast and stores every message with a notification
 * part by its id; the library reads that store when the notification is opened, also after the end of the
 * process.
 */
public class PushMessagingService extends ReactNativeFirebaseMessagingService {
    private static final String TAG = "XamanPush";

    // The names of the SDK (com.google.firebase.messaging.Constants).
    private static final String ACTION_RECEIVE = "com.google.android.c2dm.intent.RECEIVE";
    private static final String KEY_MESSAGE_TYPE = "message_type";
    private static final String MESSAGE_TYPE_MESSAGE = "gcm";
    private static final String KEY_NOTIFICATION = "gcm.n.e";
    private static final String KEY_NOTIFICATION_OLD = "gcm.notification.e";
    private static final String KEY_NO_UI = "gcm.n.noui";
    private static final String KEY_NO_UI_OLD = "gcm.notification.noui";

    /** The ids of the last messages with a notification part that came here, in front or not. */
    private static final PushMessageIds seenIds = new PushMessageIds(PushMessageIds.LIMIT);

    @Override
    public void handleIntent(Intent intent) {
        Intent withoutNotification = null;
        try {
            withoutNotification = showInApp(intent);
        } catch (Throwable error) {
            // The SDK shows it, as before this class.
            Log.w(TAG, "the app could not show the notification of a push message, the SDK shows it", error);
        }
        super.handleIntent(withoutNotification != null ? withoutNotification : intent);
    }

    /**
     * Shows the notification of the message when the SDK would show one for this intent.
     *
     * @return the intent for the SDK (the same message with no notification part), or null when the intent
     *         is not such a message: it then goes to the SDK as it came
     */
    private Intent showInApp(Intent intent) {
        if (intent == null || !ACTION_RECEIVE.equals(intent.getAction())) return null;
        Bundle extras = intent.getExtras();
        if (extras == null) return null;
        String type = extras.getString(KEY_MESSAGE_TYPE);
        if (type != null && !MESSAGE_TYPE_MESSAGE.equals(type)) return null;
        // The same conditions as the SDK (dispatchMessage, DisplayNotification.handleNotification).
        if (!"1".equals(extras.getString(KEY_NOTIFICATION))
                && !"1".equals(extras.getString(KEY_NOTIFICATION_OLD))) return null;
        if (isTrue(extras.getString(KEY_NO_UI)) || isTrue(extras.getString(KEY_NO_UI_OLD))) return null;

        RemoteMessage message = new RemoteMessage(extras);
        String messageId = message.getMessageId();
        // (no id: no tag for the notification and no message for its tap)
        if (TextUtils.isEmpty(messageId) || message.getNotification() == null) return null;

        // The id is recorded for every such message, before the check "in front": a message that came while
        // the app was in front (the JavaScript handled it) and is delivered a second time while the app is
        // not in front is not shown, as the SDK did not show it (its duplicate check drops the message).
        boolean firstTime = seenIds.firstTime(messageId);
        if (appInFront()) return null;
        if (firstTime) PushNotificationDisplay.show(this, message, false);

        Intent withoutNotification = new Intent(intent);
        withoutNotification.removeExtra(KEY_NOTIFICATION);
        withoutNotification.removeExtra(KEY_NOTIFICATION_OLD);
        return withoutNotification;
    }

    private static boolean isTrue(String value) {
        return "1".equals(value) || Boolean.parseBoolean(value);
    }

    /**
     * The rule of the SDK (DisplayNotification.isAppForeground): not in front when the phone is locked, else
     * in front when the process of the app has the importance "foreground".
     */
    private boolean appInFront() {
        KeyguardManager keyguard = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard != null && keyguard.isKeyguardLocked()) return false;
        int pid = Process.myPid();
        ActivityManager activityManager = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        List<RunningAppProcessInfo> processes =
                activityManager == null ? null : activityManager.getRunningAppProcesses();
        if (processes != null) {
            for (RunningAppProcessInfo process : processes) {
                if (process.pid == pid) return process.importance == RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
            }
        }
        return false;
    }
}
