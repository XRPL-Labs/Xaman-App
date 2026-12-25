package com.xrpllabs.xumm;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.drawable.ColorDrawable;
import android.os.SystemClock;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.ActivityTestRule;

import com.aurelhubert.ahbottomnavigation.AHBottomNavigation;
import com.aurelhubert.ahbottomnavigation.AHBottomNavigationItem;
import com.aurelhubert.ahbottomnavigation.notification.AHNotification;
import com.facebook.react.devsupport.DevSettingsActivity;
import com.reactnativenavigation.views.bottomtabs.BottomTabs;

import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public class EventsBadgeTest {
    @Rule public ActivityTestRule<DevSettingsActivity> activity = new ActivityTestRule<>(DevSettingsActivity.class);
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private BottomTabs tabs;

    @Test public void reportsLiveEventsCountWhileHomeStaysSelected() {
        UiAutomation reader = instrumentation.getUiAutomation();
        AccessibilityServiceInfo settings = reader.getServiceInfo();
        settings.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        reader.setServiceInfo(settings);
        instrumentation.runOnMainSync(() -> {
            tabs = new BottomTabs(activity.getActivity());
            tabs.setTitleState(AHBottomNavigation.TitleState.ALWAYS_SHOW);
            for (String title : new String[]{"Home", "Events", "", "xApps", "Settings"}) {
                tabs.addItem(new AHBottomNavigationItem(title, new ColorDrawable(0), new ColorDrawable(0), title));
            }
            activity.getActivity().addContentView(tabs, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        });
        assertTrue(readerHasDescription(reader, "Events, tab, 2 out of 5"));
        for (String badge : new String[]{"2", "3", "1", ""}) {
            instrumentation.runOnMainSync(() -> tabs.setNotification(
                    new AHNotification.Builder().setText(badge).animate(false).build(), 1));
            String count = badge.isEmpty() ? "" : badge + ("1".equals(badge) ? " new item, " : " new items, ");
            String expected = "Events, " + count + "tab, 2 out of 5";
            assertTrue(expected, readerHasDescription(reader, expected));
            assertTrue(readerHasDescription(reader, "selected, Home, tab, 1 out of 5"));
            android.util.Log.i("EventsBadgeTest", expected);
        }
    }

    private boolean readerHasDescription(UiAutomation reader, String expected) {
        long deadline = SystemClock.uptimeMillis() + 5000;
        do {
            for (AccessibilityWindowInfo window : reader.getWindows()) {
                if (hasDescription(window.getRoot(), expected)) return true;
            }
            SystemClock.sleep(100);
        } while (SystemClock.uptimeMillis() < deadline);
        return false;
    }

    private boolean hasDescription(AccessibilityNodeInfo node, String expected) {
        if (node == null) return false;
        if (expected.equals(node.getContentDescription())) return true;
        for (int i = 0; i < node.getChildCount(); i++) {
            if (hasDescription(node.getChild(i), expected)) return true;
        }
        return false;
    }
}
