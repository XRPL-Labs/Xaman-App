/**
 * Issue 728, the native side on Android (checked from the source; the behaviour is checked on a phone).
 *
 * - A notification that the app shows itself must start the launch activity when it is tapped. A
 *   broadcast can not bring the app to the front (and Android 12 and later refuse an activity start
 *   from a receiver of a notification tap).
 * - That tap must have the form of a tap on a notification that the system showed for a push: the
 *   launch intent with the id of the message, so the messaging library gives the message to the
 *   JavaScript in every state of the app.
 * - An intent that comes before React Native has a context must be kept as the intent of the
 *   activity (React Native drops it), before the library gets it.
 * - An activity that the system makes again gets the intent that first started its task. When the
 *   JavaScript read that intent before, its notification and link are taken off before React Native
 *   starts, so the same request does not open a second time.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const java = join(__dirname, '../..', '..');
const read = (path: string) => readFileSync(join(java, path), 'utf8');
// without comments: the checks are on the code
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('a tap on a notification of the app (Android)', () => {
    it('the notification that the app shows itself starts the launch activity', () => {
        const module = code(read('libs/notification/LocalNotificationModule.java'));
        expect(module).toContain('PendingIntent.getActivity(');
        expect(module).toContain('NotificationOpen.launchIntent(');
        expect(module).not.toContain('PendingIntent.getBroadcast(');
        expect(module).toContain('PendingIntent.FLAG_IMMUTABLE');
        expect(module).toContain('.setAutoCancel(true)');
    });

    it('the intent of that tap is the launch intent with the id of the message', () => {
        const open = code(read('libs/notification/NotificationOpen.java'));
        expect(open).toContain('KEY_MESSAGE_ID = "google.message_id"');
        expect(open).toContain('getLaunchIntentForPackage(context.getPackageName())');
        expect(open).toContain('Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP');
        expect(open).toContain('intent.putExtra(KEY_MESSAGE_ID, messageId)');
    });

    it('the launch activity keeps an intent that React Native can not deliver, before the library gets it', () => {
        const activity = code(read('com/xrpllabs/xumm/LaunchActivity.java'));
        const start = activity.indexOf('public void onNewIntent(Intent intent)');
        expect(start).toBeGreaterThan(-1);
        const body = activity.slice(start, activity.indexOf('super.onNewIntent(intent);', start));
        expect(body).toContain('StartIntent.keepForStart(carriesSomethingToOpen(intent), reactContextUp())');
        expect(body).toContain('setIntent(intent);');
        // What counts is decided in StartIntent (JUnit: StartIntentTest). The activity reads the extras first,
        // inside the try, and gives the action, "has data" and the two message id extras as they are.
        const carries = activity.slice(activity.indexOf('private static boolean carriesSomethingToOpen('));
        const rule = carries.slice(0, carries.indexOf('\n    }\n')).replace(/\s+/g, ' ');
        expect(rule.indexOf('intent.getExtras()')).toBeGreaterThan(rule.indexOf('try {'));
        expect(rule.indexOf('intent.getExtras()')).toBeLessThan(rule.indexOf('intent.getData()'));
        expect(rule).toContain('extras.get(NotificationOpen.KEY_MESSAGE_ID)');
        expect(rule).toContain('extras.get(NotificationOpen.KEY_MESSAGE_ID_OLD)');
        expect(rule).toContain(
            'StartIntent.carriesSomethingToOpen( ' +
                'intent.getAction(), intent.getData() != null, messageId, messageIdOld);',
        );
        expect(rule).toContain('catch (RuntimeException ignored) { return false; }');

        const manifest = readFileSync(join(java, '..', 'AndroidManifest.xml'), 'utf8');
        expect(manifest).toMatch(/android:name="\.LaunchActivity"[\s\S]*?android:launchMode="singleTask"/);
    });

    it('a restored activity forgets a start intent that the JavaScript read before, before React Native starts', () => {
        const activity = code(read('com/xrpllabs/xumm/LaunchActivity.java'));
        const create = activity.slice(
            activity.indexOf('protected void onCreate('),
            activity.indexOf('super.onCreate(savedInstanceState);'),
        );
        expect(create).toContain('prepareStartIntent(savedInstanceState);');

        const prepare = activity.slice(
            activity.indexOf('private void prepareStartIntent('),
            activity.indexOf('private void forgetStartIntent()'),
        );
        expect(prepare).toContain('savedInstanceState.getBoolean(STATE_START_INTENT_READ, false)');
        expect(prepare).toContain('StartIntent.startOfActivity(startIntentReadBefore);');
        expect(prepare).toContain('StartIntent.oldOnRestore(savedInstanceState != null, startIntentReadBefore)');
        expect(prepare).toContain('forgetStartIntent();');

        const forget = activity.slice(activity.indexOf('private void forgetStartIntent()'));
        expect(forget).toContain('intent.removeExtra(NotificationOpen.KEY_MESSAGE_ID);');
        expect(forget).toContain('intent.removeExtra(NotificationOpen.KEY_MESSAGE_ID_OLD);');
        expect(forget).toContain('intent.setData(null);');

        // the mark lives in the saved state of the activity, and the JavaScript sets it
        expect(activity).toContain('outState.putBoolean(STATE_START_INTENT_READ, StartIntent.wasRead());');
        const module = code(read('libs/notification/LocalNotificationModule.java'));
        expect(module).toMatch(/@ReactMethod\s+public void startIntentRead\(\) \{\s+StartIntent\.markRead\(\);/);
    });
});
