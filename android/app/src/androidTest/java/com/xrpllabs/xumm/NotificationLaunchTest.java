package com.xrpllabs.xumm;

import static org.junit.Assert.*;

import android.app.Activity;
import android.app.Application;
import android.app.Instrumentation;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import java.io.File;
import java.io.FileOutputStream;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.os.Bundle;
import android.os.Parcel;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.ActivityTestRule;
import com.facebook.react.devsupport.DevSettingsActivity;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import libs.notification.NotificationOpen;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class NotificationLaunchTest {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();
    @Rule public ActivityTestRule<LaunchActivity> activity = new ActivityTestRule<>(LaunchActivity.class, false, false);

    private Intent link(String value) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(value));
    }

    private Bundle saved(PendingStartIntents starts) {
        Bundle state = new Bundle();
        starts.save(state);
        Parcel parcel = Parcel.obtain();
        try {
            parcel.writeBundle(state);
            parcel.setDataPosition(0);
            return parcel.readBundle(getClass().getClassLoader());
        } finally {
            parcel.recycle();
        }
    }

    @Test public void handleReadAThenUnreadBAcrossTwoRestores() {
        Intent a = NotificationOpen.launchIntent(context, "A");
        PendingStartIntents starts = new PendingStartIntents();
        starts.restore(a, null);
        assertTrue(starts.read(starts.first().getString("key")));
        assertFalse(starts.liveIntent(a).hasExtra(NotificationOpen.KEY_MESSAGE_ID));
        PendingStartIntents restored = new PendingStartIntents();
        restored.restore(a, saved(starts));
        assertNull(restored.first());
        restored.add(NotificationOpen.launchIntent(context, "B"));
        PendingStartIntents again = new PendingStartIntents();
        again.restore(a, saved(restored));
        assertEquals("B", again.liveIntent(a).getStringExtra(NotificationOpen.KEY_MESSAGE_ID));
        assertTrue(again.read(again.first().getString("key")));
        assertNull(again.first());
    }

    @Test public void keepNfcAndViewButIgnoreMalformedExtrasAndDataWithAnotherAction() {
        PendingStartIntents starts = new PendingStartIntents();
        Intent nfc = new Intent(NfcAdapter.ACTION_NDEF_DISCOVERED, Uri.parse("https://xaman.app/"));
        assertTrue(starts.add(nfc));
        assertFalse(starts.add(new Intent(Intent.ACTION_SEND, Uri.parse("https://example.com/"))));
        assertFalse(starts.add(new Intent().putExtra(NotificationOpen.KEY_MESSAGE_ID, 37)));
        assertTrue(starts.add(link("xumm://second")));
        String firstKey = starts.first().getString("key");
        assertEquals(NfcAdapter.ACTION_NDEF_DISCOVERED, starts.liveIntent(nfc).getAction());
        assertTrue(starts.read(firstKey));
        assertFalse(starts.read(firstKey));
        assertEquals("xumm://second", starts.first().getString("url"));
        assertTrue(starts.read(starts.first().getString("key")));
        assertNull(starts.liveIntent(nfc).getData());
    }

    // the PendingIntent that LocalNotificationModule.complete gives to the notification it shows
    private PendingIntent tap(String id) {
        return NotificationOpen.tapIntent(context, id);
    }

    @Test public void savedStateKeepsTheReadsWithoutAMessageAndTheLimits() {
        Intent main = new Intent(Intent.ACTION_MAIN);
        PendingStartIntents starts = new PendingStartIntents();
        starts.restore(NotificationOpen.launchIntent(context, "lost"), null);
        String key = starts.first().getString("key");
        // the JavaScript reads the key, the link and the message id; the count stays on the native side
        assertFalse(starts.first().containsKey("misses"));
        for (int read = 1; read < PendingStartQueue.MAX_MESSAGE_MISSES; read++) {
            starts.deferMessage(key);
            PendingStartIntents restored = new PendingStartIntents();
            restored.restore(main, saved(starts));
            starts = restored;
            assertEquals(key, starts.first().getString("key"));
            assertEquals("lost", starts.liveIntent(main).getStringExtra(NotificationOpen.KEY_MESSAGE_ID));
        }
        starts.deferMessage(key);
        assertNull(starts.first());
        assertFalse(starts.liveIntent(main).hasExtra(NotificationOpen.KEY_MESSAGE_ID));

        char[] longLink = new char[PendingStartQueue.MAX_URL + 1];
        java.util.Arrays.fill(longLink, 'a');
        // A long link waits and is read whole, but it is not in the saved state.
        Intent longIntent = link("xumm://" + new String(longLink));
        assertTrue(starts.add(longIntent));
        assertEquals(longIntent.getDataString(), starts.first().getString("url"));
        assertEquals(longIntent.getData(), starts.liveIntent(main).getData());
        java.util.ArrayList<Bundle> none = saved(starts).getParcelableArrayList("xaman.pendingStarts");
        assertEquals(0, none.size());
        assertFalse(saved(starts).containsKey("xaman.pendingStartInitialKey"));
        for (int i = 0; i < PendingStartQueue.MAX_ENTRIES + 3; i++) {
            assertTrue(starts.add(NotificationOpen.launchIntent(context, "m" + i)));
        }
        PendingStartIntents restored = new PendingStartIntents();
        restored.restore(main, saved(starts));
        assertEquals("m3", restored.first().getString("messageId"));
        java.util.ArrayList<Bundle> records = saved(starts).getParcelableArrayList("xaman.pendingStarts");
        assertEquals(PendingStartQueue.MAX_ENTRIES, records.size());

        // A long link that started the task: the saved state has its key, and the new activity (which gets
        // the same intent from the system) queues it again with that key.
        PendingStartIntents cold = new PendingStartIntents();
        cold.restore(longIntent, null);
        String coldKey = cold.first().getString("key");
        assertEquals(coldKey, saved(cold).getString("xaman.pendingStartInitialKey"));
        PendingStartIntents again = new PendingStartIntents();
        again.restore(longIntent, saved(cold));
        assertEquals(coldKey, again.first().getString("key"));
        assertEquals(longIntent.getDataString(), again.first().getString("url"));
        assertTrue(again.read(coldKey));
        PendingStartIntents after = new PendingStartIntents();
        after.restore(longIntent, saved(again));
        assertNull(after.first());
        assertNull(after.liveIntent(longIntent).getData());
    }

    @Test public void notificationIdentityUsesTheWholeMessageIdWithoutProducingALink() {
        // Equal Java hash codes still represent separate notifications.
        assertEquals("Aa".hashCode(), "BB".hashCode());
        assertNotEquals(tap("Aa"), tap("BB"));
        assertEquals(tap("Aa"), tap("Aa"));
        assertNull(NotificationOpen.launchIntent(context, "Aa").getData());
    }

    @Test public void activityKeepsEarlyLinkAndStripsItFromTheLiveIntentAfterRead() {
        LaunchActivity launch = activity.launchActivity(new Intent(Intent.ACTION_MAIN));
        instrumentation.runOnMainSync(() -> {
            launch.onNewIntent(link("xumm://first"));
            launch.onNewIntent(new Intent(Intent.ACTION_MAIN));
            assertEquals("xumm://first", launch.pendingStart().getString("url"));
            launch.startRead(launch.pendingStart().getString("key"));
            assertNull(launch.pendingStart());
            assertNull(launch.getIntent().getData());
        });
    }

    private void awaitDisposableWelcomeScreen() {
        if (!"true".equals(InstrumentationRegistry.getArguments().getString("screenshots"))) return;
        long deadline = SystemClock.uptimeMillis() + 45000;
        while (SystemClock.uptimeMillis() < deadline) {
            android.view.accessibility.AccessibilityNodeInfo root =
                    instrumentation.getUiAutomation().getRootInActiveWindow();
            if (root != null && !root.findAccessibilityNodeInfosByText("Start").isEmpty()) return;
            SystemClock.sleep(250);
        }
        fail("The disposable profile did not reach the welcome screen for the screenshot");
    }

    private void screenshot(String name) throws Exception {
        if (!"true".equals(InstrumentationRegistry.getArguments().getString("screenshots"))) return;
        // Wait for the window transition before capturing the screen for the issue comment.
        instrumentation.waitForIdleSync();
        SystemClock.sleep(1200);
        Bitmap screen = instrumentation.getUiAutomation().takeScreenshot();
        assertNotNull(screen);
        try (FileOutputStream file = new FileOutputStream(new File(context.getFilesDir(), name + ".png"))) {
            assertTrue(screen.compress(Bitmap.CompressFormat.PNG, 100, file));
        } finally {
            screen.recycle();
        }
    }

    @Test public void recreationRestoresTheUnreadTapOnTheActualActivity() {
        LaunchActivity launch = activity.launchActivity(new Intent(Intent.ACTION_MAIN));
        Instrumentation.ActivityMonitor monitor = instrumentation.addMonitor(LaunchActivity.class.getName(), null, false);
        try {
            instrumentation.runOnMainSync(() -> {
                launch.onNewIntent(NotificationOpen.launchIntent(context, "unread"));
                assertEquals("unread", launch.getIntent().getStringExtra(NotificationOpen.KEY_MESSAGE_ID));
                launch.recreate();
            });
            LaunchActivity recreated = (LaunchActivity) monitor.waitForActivityWithTimeout(8000);
            assertNotNull(recreated);
            instrumentation.runOnMainSync(() -> {
                assertEquals("unread", recreated.pendingStart().getString("messageId"));
                recreated.startRead(recreated.pendingStart().getString("key"));
                assertFalse(recreated.getIntent().hasExtra(NotificationOpen.KEY_MESSAGE_ID));
            });
        } finally {
            instrumentation.removeMonitor(monitor);
        }
    }

    @Test public void warmTapPausesAndResumesLaunchAndClosesAnInterveningLibraryActivity() throws Exception {
        LaunchActivity launch = activity.launchActivity(new Intent(Intent.ACTION_MAIN));
        awaitDisposableWelcomeScreen();
        CountDownLatch paused = new CountDownLatch(1);
        CountDownLatch resumed = new CountDownLatch(1);
        Application.ActivityLifecycleCallbacks callbacks = new Application.ActivityLifecycleCallbacks() {
            public void onActivityPaused(Activity a) { if (a == launch) paused.countDown(); }
            public void onActivityResumed(Activity a) { if (a == launch && paused.getCount() == 0) resumed.countDown(); }
            public void onActivityCreated(Activity a, Bundle b) {}
            public void onActivityStarted(Activity a) {}
            public void onActivityStopped(Activity a) {}
            public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            public void onActivityDestroyed(Activity a) {}
        };
        launch.getApplication().registerActivityLifecycleCallbacks(callbacks);
        try {
            tap("warm").send();
            assertTrue("pause", paused.await(8, TimeUnit.SECONDS));
            assertTrue("resume", resumed.await(8, TimeUnit.SECONDS));
            Instrumentation.ActivityMonitor monitor = instrumentation.addMonitor(DevSettingsActivity.class.getName(),
                    null, false);
            Activity library;
            try {
                instrumentation.runOnMainSync(() -> launch.startActivity(new Intent(launch, DevSettingsActivity.class)));
                library = monitor.waitForActivityWithTimeout(8000);
            } finally {
                instrumentation.removeMonitor(monitor);
            }
            assertNotNull(library);
            screenshot("library-before-notification");
            tap("above-library").send();
            long until = SystemClock.uptimeMillis() + 8000;
            while (!library.isDestroyed() && SystemClock.uptimeMillis() < until) SystemClock.sleep(50);
            assertTrue("library activity closed", library.isDestroyed());
            awaitDisposableWelcomeScreen();
            screenshot("xaman-after-notification");
        } finally {
            launch.getApplication().unregisterActivityLifecycleCallbacks(callbacks);
        }
    }
}
