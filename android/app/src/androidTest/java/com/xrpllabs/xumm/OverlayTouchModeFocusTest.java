package com.xrpllabs.xumm;

import android.app.Activity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.test.annotation.UiThreadTest;
import androidx.test.ext.junit.runners.AndroidJUnit4;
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
 * Touch mode (a finger, also with TalkBack): an overlay with isolateAccessibilityFocus (an alert, the signing
 * overlay) changes only the accessibility tree and the focus rules of the screen under it. A text field that has
 * the focus keeps it (and its keyboard), as before the option. Under the lock overlay no view keeps the focus.
 */
@RunWith(AndroidJUnit4.class)
public class OverlayTouchModeFocusTest {
    @Rule public ActivityTestRule<DevSettingsActivity> activity =
            new ActivityTestRule<>(DevSettingsActivity.class, true);
    private final OverlayManager manager = new OverlayManager();
    private final CommandListenerAdapter listener = new CommandListenerAdapter();
    private CoordinatorLayout overlays;
    private FrameLayout screen;
    private EditText field;

    private void openScreenWithFocusedField() {
        Activity host = activity.getActivity();
        ViewGroup root = host.findViewById(android.R.id.content);
        for (int i = 0; i < root.getChildCount(); i++) root.getChildAt(i).setVisibility(View.GONE);
        FrameLayout content = new FrameLayout(host);
        host.addContentView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        screen = new FrameLayout(host);
        field = new EditText(host);
        screen.addView(field);
        content.addView(screen);
        overlays = new CoordinatorLayout(host);
        content.addView(overlays);
        assertTrue("the test needs a window in touch mode", content.isInTouchMode());
        assertTrue(field.requestFocus());
    }

    private void show(String id, boolean lock) {
        Activity host = activity.getActivity();
        Options options = new Options();
        if (lock) options.overlayOptions.accessibilityModal = new Bool(true);
        else options.overlayOptions.isolateAccessibilityFocus = new Bool(true);
        ViewController<FrameLayout> controller = new ViewController<FrameLayout>(host, id,
                new NoOpYellowBoxDelegate(host), options, new ViewControllerOverlay(host)) {
            @Override public FrameLayout createView() { return new FrameLayout(host); }
            @Override public String getCurrentComponentName() { return id; }
            @Override public void sendOnNavigationButtonPressed(String buttonId) {}
        };
        manager.show(overlays, controller, listener);
    }

    private void assertBlocked() {
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, screen.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BLOCK_DESCENDANTS, screen.getDescendantFocusability());
    }

    private void assertFree() {
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, screen.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BEFORE_DESCENDANTS, screen.getDescendantFocusability());
        assertTrue(screen.isShown());
    }

    @Test @UiThreadTest public void alertKeepsTheFocusOfATextField() {
        openScreenWithFocusedField();
        show("alert", false);
        assertBlocked();
        assertTrue(field.isShown());
        assertTrue(field.isFocused());
        manager.dismiss(overlays, "alert", listener);
        assertFree();
        assertTrue(field.isFocused());
    }

    @Test @UiThreadTest public void lockTakesTheFocusAlsoInTouchMode() {
        openScreenWithFocusedField();
        show("lock", true);
        assertBlocked();
        assertFalse(field.isShown());
        assertFalse(field.isFocused());
        manager.dismiss(overlays, "lock", listener);
        assertFree();
        assertFalse(field.isFocused());
    }

    @Test @UiThreadTest public void lockOverAnAlertTakesTheFocus() {
        openScreenWithFocusedField();
        show("alert", false);
        assertTrue(field.isFocused());
        show("lock", true);
        assertFalse(field.isFocused());
        manager.dismiss(overlays, "lock", listener);
        assertBlocked();
        manager.dismiss(overlays, "alert", listener);
        assertFree();
        assertFalse(field.isFocused());
    }
}
