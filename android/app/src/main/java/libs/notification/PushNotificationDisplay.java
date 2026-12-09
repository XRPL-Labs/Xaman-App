package libs.notification;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.res.Resources;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.google.firebase.messaging.RemoteMessage;
import com.xrpllabs.xumm.R;

/**
 * The notification that the app shows for a push message. One builder for the two places that show one:
 * - PushMessagingService: a push that comes while the app is not in front (in the background, the process
 *   ended, the phone locked);
 * - LocalNotificationModule.complete: a push that comes while the app is in front.
 *
 * Each message has its own notification (tag = TAG_PREFIX + the id of the message, id 0), and its tap starts
 * the launch activity with the id of that message (NotificationOpen.tapIntent): the app opens what that
 * message is about. A message that is delivered a second time replaces its own notification.
 *
 * How the notifications are grouped depends on the Android version:
 * - up to Android 14 (API level 34): each notification has its own group key and there is no summary. The
 *   system does not put such notifications into a group of its own making, so each one stays a row of its
 *   own with its own tap.
 * - Android 15 and later (API level 35+): the system puts the notifications of an app into a group when the
 *   app does not do that itself, and a tap on such a group of the system starts the app with no message.
 *   So the app makes the group itself: one group key and one summary notification. A tap on the collapsed
 *   group is a tap on the summary: it starts the launch activity with a mark (NotificationOpen.groupTapIntent)
 *   and the app shows the list of the requests. A tap on one notification inside the group opens that
 *   message. With one notification in the group the system shows that notification alone.
 */
public final class PushNotificationDisplay {
    /** The tag of the notification of one message: this prefix + the id of the message. */
    static final String TAG_PREFIX = "FCM-Notification:";
    /** The group of the app (API level 35+), and the start of the group key of one message (up to 34). */
    static final String GROUP = "com.xrpllabs.xumm.push";
    /** The tag of the summary notification of the group (API level 35+), with id 0. */
    static final String SUMMARY_TAG = "com.xrpllabs.xumm.push.summary";
    /** The first API level with one group of the app and a summary (Android 15). */
    static final int ONE_GROUP_FROM_API = 35;

    private static final String TAG = "XamanPush";
    /**
     * One at a time: the post of a notification with its summary (`show`), and the check that takes a summary
     * without notifications away (`removeSummaryWithoutMessages`). Without it, a notification posted between
     * the read and the cancel of that check loses its summary.
     */
    private static final Object POSTS = new Object();

    private PushNotificationDisplay() {}

    /** One group of the app with its own summary (true), or each notification on its own (false). */
    static boolean oneGroup() {
        return Build.VERSION.SDK_INT >= ONE_GROUP_FROM_API;
    }

    /**
     * Shows the notification of a push message.
     *
     * @param inFront the push came while the app was in front (LocalNotificationModule.complete). The look
     *                of each of the two cases is the look it had before this class: in front as `complete`
     *                made it, else as the messaging SDK made it (the text of the message can be expanded,
     *                and the visibility on the lock screen is the one of the message, if it gives one).
     * @throws IllegalArgumentException the message has no notification part or no id. Nothing throws after
     *                                  the notification of the message is posted: PushMessagingService gives
     *                                  a message to the SDK when this method throws, and the SDK would show
     *                                  a posted message a second time.
     */
    public static void show(Context context, RemoteMessage message, boolean inFront) {
        RemoteMessage.Notification notification = message.getNotification();
        String messageId = message.getMessageId();
        if (notification == null || TextUtils.isEmpty(messageId)) {
            throw new IllegalArgumentException("not a notification message with an id");
        }

        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        String channel = channel(context, manager);
        String title = text(context, notification.getTitle(),
                notification.getTitleLocalizationKey(), notification.getTitleLocalizationArgs());
        String body = text(context, notification.getBody(),
                notification.getBodyLocalizationKey(), notification.getBodyLocalizationArgs());

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_icon_xaman_android_notification)
                .setColor(ContextCompat.getColor(context, R.color.push_notification))
                .setContentTitle(title)
                .setContentText(body)
                .setAutoCancel(true)
                // The tap starts the launch activity, with the id of the message. The app comes to the front
                // in every state (in front, in the background, process ended) and the JavaScript gets
                // "notification opened" for this message. A broadcast can not do that (issue 728).
                .setContentIntent(NotificationOpen.tapIntent(context, messageId));

        if (inFront) {
            builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_CALL);
        } else {
            if (!TextUtils.isEmpty(body)) builder.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
            Integer visibility = notification.getVisibility();
            if (visibility != null) builder.setVisibility(visibility);
        }

        if (oneGroup()) {
            // (the notifications of the messages make the sound, not the summary)
            builder.setGroup(GROUP).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN);
        } else {
            builder.setGroup(GROUP + "." + messageId);
        }

        Notification ofMessage = builder.build();
        // (made before anything is posted; null when it can not be made)
        Notification ofGroup = oneGroup() ? summaryOrNull(context, channel) : null;

        synchronized (POSTS) {
            manager.notify(TAG_PREFIX + messageId, 0, ofMessage);
            // Directly after the first notification of the group: a group without a summary is taken
            // into a group of the system after some seconds.
            if (ofGroup != null) postSummary(manager, ofGroup);
        }
    }

    private static Notification summaryOrNull(Context context, String channel) {
        try {
            return summary(context, channel).build();
        } catch (Throwable error) {
            Log.w(TAG, "no summary for the group of notifications", error);
            return null;
        }
    }

    /** After the notification of the message: a failure here stays here (see `show`). */
    private static void postSummary(NotificationManager manager, Notification summary) {
        try {
            manager.notify(SUMMARY_TAG, 0, summary);
        } catch (Throwable error) {
            Log.w(TAG, "the summary of the group of notifications was not posted", error);
        }
    }

    /**
     * The summary of the group of the app. The system shows the notifications of the group, not this one;
     * a tap on the collapsed group is a tap on this notification.
     */
    private static NotificationCompat.Builder summary(Context context, String channel) {
        return new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_icon_xaman_android_notification)
                .setColor(ContextCompat.getColor(context, R.color.push_notification))
                // (only seen where a summary shows as a row of its own: the name of the app, no new text)
                .setContentTitle(context.getApplicationInfo().loadLabel(context.getPackageManager()))
                .setGroup(GROUP)
                .setGroupSummary(true)
                .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setContentIntent(NotificationOpen.groupTapIntent(context));
    }

    /**
     * API level 35+: takes the summary away when no notification of the group is left. The system does this
     * itself when the user opens or removes the last notification; this is for every other way a notification
     * can go. Called when the app comes to the front.
     */
    public static void removeSummaryWithoutMessages(Context context) {
        if (!oneGroup()) return;
        try {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            synchronized (POSTS) {
                boolean summary = false;
                boolean message = false;
                for (StatusBarNotification shown : manager.getActiveNotifications()) {
                    if (!GROUP.equals(shown.getNotification().getGroup())) continue;
                    if (SUMMARY_TAG.equals(shown.getTag())) summary = true;
                    else message = true;
                }
                if (summary && !message) manager.cancel(SUMMARY_TAG, 0);
            }
        } catch (RuntimeException ignored) {
            // (a summary that stays is a row with the name of the app; its tap shows the list of requests)
        }
    }

    /**
     * The app shows the notifications of its push messages itself. Android 10 and later: Google Play services
     * can show a notification in the name of the app ("notification delegation"); such a notification does not
     * come through PushMessagingService and has no group and no message id in its tap. The manifest turns
     * that off (firebase_messaging_notification_delegation_enabled), but the messaging SDK reads the manifest
     * value only one time, at its first start after the install: on a phone that had the app before, the
     * delegation stays as it was. So it is also taken away here, at each start of the app.
     */
    public static void keepDisplayInApp(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        try {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationDelegate() != null) {
                manager.setNotificationDelegate(null);
            }
        } catch (RuntimeException ignored) {
            // (the manifest value still applies to a new install)
        }
    }

    /** The channel of all notifications of the app, made when it is not there yet. */
    private static String channel(Context context, NotificationManager manager) {
        String id = context.getString(R.string.default_notification_channel_id);
        manager.createNotificationChannel(
                new NotificationChannel(id, "All Notifications", NotificationManager.IMPORTANCE_DEFAULT));
        return id;
    }

    /** The text of the message, or the text of its key in the resources of the app (as the messaging SDK). */
    private static String text(Context context, String text, String key, String[] args) {
        if (!TextUtils.isEmpty(text) || TextUtils.isEmpty(key)) return text;
        try {
            Resources resources = context.getResources();
            int id = resources.getIdentifier(key, "string", context.getPackageName());
            if (id == 0) return text;
            return args == null ? resources.getString(id) : resources.getString(id, (Object[]) args);
        } catch (RuntimeException ignored) {
            return text;
        }
    }
}
