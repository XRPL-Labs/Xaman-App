/**
 * The app shows the notifications of its push messages itself (Android), checked from the source:
 * PushMessagingService takes a message with a notification part before the messaging SDK shows it, and
 * PushNotificationDisplay gives each notification its tap and its group.
 *
 * The service overrides `handleIntent` of the SDK, which is not part of its documented API. It was written
 * against the two versions below. When one of them changes, this test fails on purpose: read the SDK again
 * (FirebaseMessagingService.handleIntent -> handleMessageIntent -> dispatchMessage, DisplayNotification,
 * NotificationParams.isNotification, ProxyNotificationInitializer) and the receiver of the messaging library
 * (it must still store a message with a notification part by its id), then set the new versions here.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '../../../../../../../..');
const java = join(__dirname, '../..', '..');
const read = (path: string) => readFileSync(join(java, path), 'utf8');
// without comments: the checks are on the code
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const oneLine = (source: string) => code(source).replace(/\s+/g, ' ');
const manifest = readFileSync(join(java, '..', 'AndroidManifest.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
// the tags on one line, with one space between the parts
const tags = manifest.replace(/\s+/g, ' ');

const SDK_VERSION = '26.0.1';
const LIBRARY_VERSION = '20.4.0';

describe('the versions the override of the hidden SDK method was written for', () => {
    it(`com.google.firebase:firebase-messaging is ${SDK_VERSION}`, () => {
        const gradle = readFileSync(join(root, 'android/app/build.gradle'), 'utf8');
        const versions = [...gradle.matchAll(/com\.google\.firebase:firebase-messaging:([^'"\s]+)/g)].map((m) => m[1]);
        expect(versions).toEqual([SDK_VERSION]);
    });

    it(`@react-native-firebase/messaging is ${LIBRARY_VERSION}`, () => {
        const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
        expect(packageJson.dependencies['@react-native-firebase/messaging']).toBe(LIBRARY_VERSION);
    });

    it('the service says the same versions', () => {
        const service = read('libs/notification/PushMessagingService.java');
        expect(service).toContain(`com.google.firebase:firebase-messaging ${SDK_VERSION}`);
        expect(service).toContain(`@react-native-firebase/messaging ${LIBRARY_VERSION}`);
    });
});

describe('the manifest', () => {
    it('has the service of the app in the place of the service of the messaging library', () => {
        const library = 'io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService';
        expect(tags).toContain(`<service android:name="${library}" tools:node="remove" />`);
        expect(tags).toContain(
            '<service android:name="libs.notification.PushMessagingService" android:exported="false"> ' +
                '<intent-filter> <action android:name="com.google.firebase.MESSAGING_EVENT" /> </intent-filter> ' +
                '</service>',
        );
    });

    it('turns off the notifications that Google Play services shows in the name of the app', () => {
        expect(tags).toContain(
            '<meta-data android:name="firebase_messaging_notification_delegation_enabled" android:value="false" />',
        );
        // the manifest value counts only at the first start after an install: also at each start of the app
        const display = oneLine(read('libs/notification/PushNotificationDisplay.java'));
        expect(display).toContain(
            'if (manager != null && manager.getNotificationDelegate() != null) { ' +
                'manager.setNotificationDelegate(null); }',
        );
        expect(code(read('com/xrpllabs/xumm/ApplicationLoader.java'))).toContain(
            'PushNotificationDisplay.keepDisplayInApp(this);',
        );
    });
});

describe('PushMessagingService', () => {
    const service = oneLine(read('libs/notification/PushMessagingService.java'));

    it('is the service of the messaging library with an override of handleIntent', () => {
        expect(service).toContain('public class PushMessagingService extends ReactNativeFirebaseMessagingService {');
        expect(service).toContain('@Override public void handleIntent(Intent intent) {');
    });

    it('always gives the intent to the SDK: without the notification mark when the app showed it', () => {
        const handle = service.slice(
            service.indexOf('public void handleIntent('),
            service.indexOf('private Intent showInApp('),
        );
        expect(handle).toContain('try { withoutNotification = showInApp(intent); } catch (Throwable error) {');
        expect(handle).toContain('super.handleIntent(withoutNotification != null ? withoutNotification : intent);');
        // one call of the SDK for one intent
        expect(handle.match(/super\.handleIntent\(/g)).toHaveLength(1);
        // a failure can not leave the variable set: the assignment is the last step of the try block
        expect(handle).not.toMatch(/catch \(Throwable error\) \{[^}]*return/);
    });

    it('takes only what the SDK would show itself', () => {
        const show = service.slice(
            service.indexOf('private Intent showInApp('),
            service.indexOf('private static boolean isTrue('),
        );
        expect(service).toContain('ACTION_RECEIVE = "com.google.android.c2dm.intent.RECEIVE"');
        expect(service).toContain('KEY_NOTIFICATION = "gcm.n.e"');
        expect(service).toContain('KEY_NOTIFICATION_OLD = "gcm.notification.e"');
        expect(service).toContain('KEY_NO_UI = "gcm.n.noui"');
        expect(show).toContain('if (intent == null || !ACTION_RECEIVE.equals(intent.getAction())) return null;');
        expect(show).toContain('if (type != null && !MESSAGE_TYPE_MESSAGE.equals(type)) return null;');
        expect(show).toContain(
            'if (!"1".equals(extras.getString(KEY_NOTIFICATION)) ' +
                '&& !"1".equals(extras.getString(KEY_NOTIFICATION_OLD))) return null;',
        );
        expect(show).toContain(
            'if (isTrue(extras.getString(KEY_NO_UI)) || isTrue(extras.getString(KEY_NO_UI_OLD))) return null;',
        );
        expect(show).toContain('if (appInFront()) return null;');
        expect(show).toContain('if (firstTime) PushNotificationDisplay.show(this, message, false);');
        // the checks come before the notification, and the SDK gets a copy without the mark
        expect(show.indexOf('if (appInFront()) return null;')).toBeLessThan(
            show.indexOf('PushNotificationDisplay.show('),
        );
        expect(show).toContain('Intent withoutNotification = new Intent(intent);');
        expect(show).toContain('withoutNotification.removeExtra(KEY_NOTIFICATION);');
        expect(show).toContain('withoutNotification.removeExtra(KEY_NOTIFICATION_OLD);');
    });

    it('records the id of every notification message, also one that comes while the app is in front', () => {
        const show = service.slice(
            service.indexOf('private Intent showInApp('),
            service.indexOf('private static boolean isTrue('),
        );
        // (a second delivery while the app is not in front is then not shown; PushMessageIdsTest has the rule)
        expect(show).toContain('boolean firstTime = seenIds.firstTime(messageId);');
        expect(show.indexOf('seenIds.firstTime(messageId)')).toBeLessThan(
            show.indexOf('if (appInFront()) return null;'),
        );
        expect(show.match(/seenIds\.firstTime\(/g)).toHaveLength(1);
        expect(show.match(/PushNotificationDisplay\.show\(/g)).toHaveLength(1);
        expect(service).toContain('seenIds = new PushMessageIds(PushMessageIds.LIMIT);');
        const ids = oneLine(read('libs/notification/PushMessageIds.java'));
        expect(ids).toContain('static final int LIMIT = 10;');
        expect(ids).toContain('synchronized boolean firstTime(String messageId) {');
    });

    it('has the rule of the SDK for "the app is in front"', () => {
        const front = service.slice(service.indexOf('private boolean appInFront('));
        expect(front).toContain('if (keyguard != null && keyguard.isKeyguardLocked()) return false;');
        expect(front).toContain(
            'if (process.pid == pid) return process.importance == RunningAppProcessInfo.IMPORTANCE_FOREGROUND;',
        );
    });
});

describe('PushNotificationDisplay', () => {
    const display = oneLine(read('libs/notification/PushNotificationDisplay.java'));

    it('each message has its own notification, and the tap carries the id of the message', () => {
        expect(display).toContain('TAG_PREFIX = "FCM-Notification:"');
        expect(display).toContain('Notification ofMessage = builder.build();');
        expect(display).toContain('manager.notify(TAG_PREFIX + messageId, 0, ofMessage);');
        expect(display).toContain('.setContentIntent(NotificationOpen.tapIntent(context, messageId))');
        expect(display).toContain('.setAutoCancel(true)');
    });

    it('up to API level 34 each notification has its own group; from 35 the app has one group with a summary', () => {
        expect(display).toContain('ONE_GROUP_FROM_API = 35;');
        expect(display).toContain('return Build.VERSION.SDK_INT >= ONE_GROUP_FROM_API;');
        expect(display).toContain(
            'if (oneGroup()) { ' +
                'builder.setGroup(GROUP).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN); } ' +
                'else { builder.setGroup(GROUP + "." + messageId); }',
        );
        expect(display).toContain('Notification ofGroup = oneGroup() ? summaryOrNull(context, channel) : null;');
        expect(display).toContain(
            'synchronized (POSTS) { manager.notify(TAG_PREFIX + messageId, 0, ofMessage); ' +
                'if (ofGroup != null) postSummary(manager, ofGroup); }',
        );
        const summary = display.slice(display.indexOf('private static NotificationCompat.Builder summary('));
        expect(summary).toContain(
            '.setGroup(GROUP) .setGroupSummary(true) .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)',
        );
        expect(summary).toContain('.setContentIntent(NotificationOpen.groupTapIntent(context))');
    });

    it('nothing throws after the notification of the message is posted (no second one from the SDK)', () => {
        const show = display.slice(
            display.indexOf('public static void show('),
            display.indexOf('private static Notification summaryOrNull('),
        );
        // the post of the message is the last step of `show` that can throw
        expect(show.slice(show.indexOf('manager.notify(TAG_PREFIX + messageId, 0, ofMessage);'))).toBe(
            'manager.notify(TAG_PREFIX + messageId, 0, ofMessage); ' +
                'if (ofGroup != null) postSummary(manager, ofGroup); } } ',
        );
        expect(display).toContain(
            'try { return summary(context, channel).build(); } catch (Throwable error) {',
        );
        expect(display).toContain('try { manager.notify(SUMMARY_TAG, 0, summary); } catch (Throwable error) {');
    });

    it('the post of a notification and the check for a summary alone do not run at the same time', () => {
        expect(display).toContain('private static final Object POSTS = new Object();');
        const remove = display.slice(
            display.indexOf('public static void removeSummaryWithoutMessages('),
            display.indexOf('public static void keepDisplayInApp('),
        );
        const locked = remove.slice(remove.indexOf('synchronized (POSTS) {'));
        expect(locked).toContain('manager.getActiveNotifications()');
        expect(locked).toContain('if (summary && !message) manager.cancel(SUMMARY_TAG, 0);');
        expect(remove.slice(0, remove.indexOf('synchronized (POSTS) {'))).not.toContain('getActiveNotifications');
    });

    it('a summary with no notification left goes away when the app comes to the front', () => {
        expect(display).toContain('if (summary && !message) manager.cancel(SUMMARY_TAG, 0);');
        const activity = oneLine(read('com/xrpllabs/xumm/LaunchActivity.java'));
        const resume = activity.slice(
            activity.indexOf('protected void onResume()'),
            activity.indexOf('public void onConfigurationChanged('),
        );
        expect(resume).toContain('removeEmptyNotificationGroup();');
        const remove = activity.slice(activity.indexOf('private void removeEmptyNotificationGroup()'));
        expect(remove.slice(0, remove.indexOf('}'))).toContain(
            'PushNotificationDisplay.removeSummaryWithoutMessages(this);',
        );
    });

    it('a push that comes while the app is in front has the same notification', () => {
        const module = code(read('libs/notification/LocalNotificationModule.java'));
        expect(module).toContain('PushNotificationDisplay.show(this.context, remoteMessage, true);');
        expect(module).not.toContain('NotificationCompat.Builder');
    });
});

describe('the tap on the group', () => {
    it('starts the launch activity with a mark and no message id', () => {
        const open = oneLine(read('libs/notification/NotificationOpen.java'));
        expect(open).toContain('KEY_GROUP_OPENED = "com.xrpllabs.xumm.notification.group"');
        const group = open.slice(open.indexOf('public static PendingIntent groupTapIntent('));
        expect(group).toContain('intent.putExtra(KEY_GROUP_OPENED, true);');
        expect(group).toContain('intent.setIdentifier(KEY_GROUP_OPENED)');
        expect(group).not.toContain('KEY_MESSAGE_ID');
        expect(group).toContain(
            'PendingIntent.getActivity(context, 0, intent, ' +
                'PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)',
        );
    });

    it('waits in the list of the launch activity as a link or a tap on one notification does', () => {
        const starts = oneLine(read('com/xrpllabs/xumm/PendingStartIntents.java'));
        expect(starts).toContain(
            'Object groupMark = extras == null ? null : extras.get(NotificationOpen.KEY_GROUP_OPENED);',
        );
        // not from an intent that the system gives again for a start from the list of recent apps
        expect(starts).toContain(
            'boolean fromHistory = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;',
        );
        expect(starts).toContain(
            'return PendingStartQueue.from(intent.getAction(), intent.getDataString(), id, idOld, ' +
                'groupMark, fromHistory);',
        );
        // (PendingStartQueueTest has the rule)
        const queue = oneLine(read('com/xrpllabs/xumm/PendingStartQueue.java'));
        expect(queue).toContain('return Boolean.TRUE.equals(groupMark) && !fromHistory ? groupOpened() : null;');
        expect(starts).toContain('if (entry.group) record.putBoolean("group", true);');
        expect(starts).toContain('copy.removeExtra(NotificationOpen.KEY_GROUP_OPENED);');
    });
});
