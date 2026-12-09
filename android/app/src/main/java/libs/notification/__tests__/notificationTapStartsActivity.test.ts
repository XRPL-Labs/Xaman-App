/**
 * Issues 728 and 739, the native side on Android, checked from the source. The rules of what waits for the
 * JavaScript have JVM tests (PendingStartQueueTest); the behaviour on a device has instrumented tests
 * (NotificationLaunchTest).
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const java = join(__dirname, '../..', '..');
const read = (path: string) => readFileSync(join(java, path), 'utf8');
// without comments: the checks are on the code
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

it('delivers a notification tap to the singleTask launch activity', () => {
    const manifest = readFileSync(join(__dirname, '../../../../AndroidManifest.xml'), 'utf8');
    expect(manifest).toMatch(/android:name="\.LaunchActivity"[\s\S]*?android:launchMode="singleTask"/);
});

it('the notification that the app shows itself starts the launch activity, one PendingIntent per message', () => {
    // A broadcast can not bring the app to the front (issue 728).
    // (the notification is made by the builder that PushMessagingService also uses)
    const module = code(read('libs/notification/LocalNotificationModule.java'));
    expect(module).toContain('PushNotificationDisplay.show(this.context, remoteMessage, true);');
    expect(module).not.toContain('PendingIntent.getBroadcast(');
    expect(module).not.toContain('PendingIntent.getActivity(');
    const display = code(read('libs/notification/PushNotificationDisplay.java'));
    expect(display).toContain('NotificationOpen.tapIntent(context, messageId)');
    expect(display).not.toContain('PendingIntent.getBroadcast(');
    expect(display).not.toContain('PendingIntent.getActivity(');
    expect(display).toContain('.setAutoCancel(true)');

    const open = code(read('libs/notification/NotificationOpen.java'));
    expect(open).toContain('KEY_MESSAGE_ID = "google.message_id"');
    expect(open).toContain('intent.putExtra(KEY_MESSAGE_ID, messageId)');
    // the identity of the intent has the whole id of the message (the extras do not count for it)
    expect(open).toContain('intent.setIdentifier(messageId)');
    expect(open.replace(/\s+/g, ' ')).toContain(
        'PendingIntent.getActivity(context, 0, launchIntent(context, messageId), ' +
            'PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)',
    );
});

it('the launch activity keeps what waits in its saved state, and reads it before React Native starts', () => {
    const activity = code(read('com/xrpllabs/xumm/LaunchActivity.java'));
    const create = activity.slice(
        activity.indexOf('protected void onCreate('),
        activity.indexOf('super.onCreate(savedInstanceState);'),
    );
    expect(create).toContain('prepareStartIntent(savedInstanceState);');
    expect(activity).toContain('starts.restore(getIntent(), savedInstanceState);');
    expect(activity).toMatch(/super\.onSaveInstanceState\(outState\);\s+starts\.save\(outState\);/);
    // the rules and the limits are in the class with the JVM tests
    const starts = code(read('com/xrpllabs/xumm/PendingStartIntents.java'));
    expect(starts).toContain('queue.restore(saved, state != null, legacyRead, fromIntent(initial), initialKey);');
    // only what is small enough goes into the saved state
    expect(starts).toContain('for (PendingStartQueue.Entry entry : queue.savedEntries())');
    expect(starts).toContain('return queue.add(fromIntent(intent));');
    expect(starts).toContain('queue.deferMessage(key);');
});
