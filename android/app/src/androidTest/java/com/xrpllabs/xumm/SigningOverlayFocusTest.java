package com.xrpllabs.xumm;

import android.app.Activity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.rule.ActivityTestRule;
import androidx.test.annotation.UiThreadTest;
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

@RunWith(AndroidJUnit4.class)
public class SigningOverlayFocusTest {
    @Rule public ActivityTestRule<DevSettingsActivity> activity = new ActivityTestRule<>(DevSettingsActivity.class);
    private final OverlayManager manager = new OverlayManager();
    private final CommandListenerAdapter listener = new CommandListenerAdapter();
    private CoordinatorLayout overlays;
    private FrameLayout review;
    private WebView web;
    private View signing;

    private void openSigningReview() {
        Activity host = activity.getActivity();
        FrameLayout content = new FrameLayout(host);
        host.addContentView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        review = new FrameLayout(host);
        web = new WebView(host);
        review.addView(web);
        review.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        review.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        content.addView(review);
        overlays = new CoordinatorLayout(host);
        content.addView(overlays);
        signing = show("sign", false);
    }

    private View show(String id, boolean lock) {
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
        return controller.getView();
    }

    private void assertSigningOnly() {
        assertTrue(web.isShown());
        assertTrue(signing.isShown());
        assertEquals(1, overlays.getChildCount());
        assertSame(signing, overlays.getChildAt(0));
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, review.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BLOCK_DESCENDANTS, review.getDescendantFocusability());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, signing.getImportantForAccessibility());
        assertFalse(manager.isAccessibilityModalShown());
    }

    private void assertRestored() {
        assertTrue(web.isShown());
        assertEquals(0, overlays.getChildCount());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, review.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_AFTER_DESCENDANTS, review.getDescendantFocusability());
    }

    @Test @UiThreadTest public void dismissSigning() {
        openSigningReview();
        assertSigningOnly();
        manager.dismiss(overlays, "sign", listener);
        assertRestored();
    }

    @Test @UiThreadTest public void unlockReturnsToLiveSigningReview() {
        openSigningReview();
        show("lock", true);
        assertTrue(manager.isAccessibilityModalShown());
        assertFalse(web.isShown());
        manager.dismiss(overlays, "lock", listener);
        assertSigningOnly();
        manager.dismiss(overlays, "sign", listener);
        assertRestored();
    }

    @Test @UiThreadTest public void dismissAllWhileLocked() {
        openSigningReview();
        show("lock", true);
        manager.dismissAll(overlays, listener);
        assertRestored();
    }
}
