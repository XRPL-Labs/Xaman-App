package com.xrpllabs.xumm;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.test.annotation.UiThreadTest;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.ActivityTestRule;
import com.facebook.react.devsupport.DevSettingsActivity;
import com.reactnativenavigation.options.Options;
import com.reactnativenavigation.options.params.Bool;
import com.reactnativenavigation.react.CommandListenerAdapter;
import com.reactnativenavigation.viewcontrollers.overlay.OverlayManager;
import com.reactnativenavigation.viewcontrollers.viewcontroller.NoOpYellowBoxDelegate;
import com.reactnativenavigation.viewcontrollers.viewcontroller.ViewController;
import com.reactnativenavigation.viewcontrollers.viewcontroller.overlay.ViewControllerOverlay;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.*;

/**
 * Issue 729: an alert (Navigator.showAlertModal: overlay.isolateAccessibilityFocus) keeps the accessibility
 * focus and the key focus in the alert. The screen behind it (the exchange warning of the account import:
 * "Address", "Scan QR code", "Next") stays visible but is out of reach, and all comes back when the alert goes.
 */
@RunWith(AndroidJUnit4.class)
public class AlertOverlayFocusTest {
    private static final String[] SCREEN = {"Address", "Scan QR code", "Next"};
    private static final String[] ALERT = {"Back", "Continue"};

    @Rule public ActivityTestRule<DevSettingsActivity> activity = new ActivityTestRule<>(DevSettingsActivity.class);
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final OverlayManager manager = new OverlayManager();
    private final CommandListenerAdapter listener = new CommandListenerAdapter();
    private CoordinatorLayout overlays;
    private LinearLayout screen;
    private Button next;

    /** The Enter address step of the account import, with the key focus on "Next". */
    private void openImportStep() {
        Activity host = activity.getActivity();
        // The views of the host activity itself (a list) are not part of this test.
        ViewGroup root = host.findViewById(android.R.id.content);
        for (int i = 0; i < root.getChildCount(); i++) root.getChildAt(i).setVisibility(View.GONE);
        FrameLayout content = new FrameLayout(host);
        host.addContentView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        screen = buttons(host, SCREEN);
        screen.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        next = (Button) screen.getChildAt(2);
        content.addView(screen);
        overlays = new CoordinatorLayout(host);
        content.addView(overlays);
    }

    private static LinearLayout buttons(Activity host, String[] names) {
        LinearLayout layout = new LinearLayout(host);
        layout.setOrientation(LinearLayout.VERTICAL);
        for (String name : names) {
            Button button = new Button(host);
            button.setText(name);
            button.setContentDescription(name);
            layout.addView(button);
        }
        return layout;
    }

    private View show(String id, boolean lock) {
        return show(id, lock, true);
    }

    /** isolate false: an overlay as the alert was shown before this change (no focus option) */
    private View show(String id, boolean lock, boolean isolate) {
        Activity host = activity.getActivity();
        Options options = new Options();
        if (lock) options.overlayOptions.accessibilityModal = new Bool(true);
        else if (isolate) options.overlayOptions.isolateAccessibilityFocus = new Bool(true);
        ViewController<FrameLayout> controller = new ViewController<FrameLayout>(host, id,
                new NoOpYellowBoxDelegate(host), options, new ViewControllerOverlay(host)) {
            @Override public FrameLayout createView() {
                FrameLayout view = new FrameLayout(host);
                view.addView(buttons(host, "alert".equals(id) ? ALERT : new String[]{id}));
                return view;
            }
            @Override public String getCurrentComponentName() { return id; }
            @Override public void sendOnNavigationButtonPressed(String buttonId) {}
        };
        manager.show(overlays, controller, listener);
        return controller.getView();
    }

    private static View firstButton(View overlay) {
        return ((ViewGroup) ((ViewGroup) overlay).getChildAt(0)).getChildAt(0);
    }

    private void assertBlocked(View view) {
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, view.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BLOCK_DESCENDANTS, ((ViewGroup) view).getDescendantFocusability());
    }

    @Test @UiThreadTest public void exchangeWarningKeepsTheFocusInTheAlert() {
        openImportStep();
        assertFalse("the test needs a window out of touch mode", screen.isInTouchMode());
        assertTrue(next.requestFocus());
        View alert = show("alert", false);
        // the step stays visible behind the alert, but is out of reach
        assertTrue(next.isShown());
        assertBlocked(screen);
        assertFalse(next.isFocused());
        assertTrue(firstButton(alert).isFocused());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, alert.getImportantForAccessibility());
        // Back goes to the alert's own handler (JavaScript), as before
        assertFalse(manager.isAccessibilityModalShown());
        manager.dismiss(overlays, "alert", listener);
        assertEquals(0, overlays.getChildCount());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, screen.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BEFORE_DESCENDANTS, screen.getDescendantFocusability());
        assertTrue(next.isFocused());
    }

    @Test @UiThreadTest public void alertOverTheSigningOverlay() {
        openImportStep();
        View signing = show("sign", false);
        View alert = show("alert", false);
        assertTrue(signing.isShown());
        assertBlocked(signing);
        assertBlocked(screen);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, alert.getImportantForAccessibility());
        manager.dismiss(overlays, "alert", listener);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, signing.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BEFORE_DESCENDANTS, ((ViewGroup) signing).getDescendantFocusability());
        assertBlocked(screen);
        manager.dismiss(overlays, "sign", listener);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, screen.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BEFORE_DESCENDANTS, screen.getDescendantFocusability());
    }

    // An alert of the lock screen itself (showAlertModal with `now`): the lock screen is out of reach while the
    // alert shows, and is the only content again when it goes.
    @Test @UiThreadTest public void alertOfTheLockScreen() {
        openImportStep();
        View lock = show("lock", true);
        View alert = show("alert", false);
        assertTrue(lock.isShown());
        assertTrue(alert.isShown());
        assertBlocked(lock);
        assertFalse(next.isShown());
        assertTrue(manager.isAccessibilityModalShown());
        manager.dismiss(overlays, "alert", listener);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, lock.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BEFORE_DESCENDANTS, ((ViewGroup) lock).getDescendantFocusability());
        assertFalse(next.isShown());
        assertBlocked(screen);
        manager.dismiss(overlays, "lock", listener);
        assertTrue(next.isShown());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, screen.getImportantForAccessibility());
    }

    // What an accessibility service (a screen reader) gets: with the alert open only the alert's buttons, not the
    // controls of the step behind it; all of them again when the alert goes. First the fault of issue 729: an
    // alert without the option lets the reader get the step's controls too.
    @Test public void screenReaderGetsOnlyTheAlert() {
        UiAutomation reader = instrumentation.getUiAutomation();
        AccessibilityServiceInfo settings = reader.getServiceInfo();
        settings.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        settings.flags &= ~AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        reader.setServiceInfo(settings);
        instrumentation.runOnMainSync(this::openImportStep);
        assertTrue("the step before the alert", readerSees(reader, SCREEN, new String[0]));
        instrumentation.runOnMainSync(() -> show("alert", false, false));
        String[] both = {"Back", "Continue", "Address", "Scan QR code", "Next"};
        assertTrue("without the option: the alert and the step", readerSees(reader, both, new String[0]));
        instrumentation.runOnMainSync(() -> manager.dismiss(overlays, "alert", listener));
        assertTrue("the step again", readerSees(reader, SCREEN, ALERT));
        instrumentation.runOnMainSync(() -> show("alert", false));
        assertTrue("only the alert", readerSees(reader, ALERT, SCREEN));
        instrumentation.runOnMainSync(() -> manager.dismiss(overlays, "alert", listener));
        assertTrue("the step after the alert", readerSees(reader, SCREEN, ALERT));
    }

    private boolean readerSees(UiAutomation reader, String[] present, String[] absent) {
        long deadline = SystemClock.uptimeMillis() + 5000;
        do {
            boolean ok = true;
            for (String name : present) ok &= readerHas(reader, name);
            for (String name : absent) ok &= !readerHas(reader, name);
            if (ok) return true;
            SystemClock.sleep(100);
        } while (SystemClock.uptimeMillis() < deadline);
        return false;
    }

    private boolean readerHas(UiAutomation reader, String description) {
        for (AccessibilityWindowInfo window : reader.getWindows()) {
            if (hasDescription(window.getRoot(), description)) return true;
        }
        return false;
    }

    private boolean hasDescription(AccessibilityNodeInfo node, String expected) {
        if (node == null) return false;
        if (expected.contentEquals(node.getContentDescription() == null ? "" : node.getContentDescription())) {
            return true;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            if (hasDescription(node.getChild(i), expected)) return true;
        }
        return false;
    }
}
