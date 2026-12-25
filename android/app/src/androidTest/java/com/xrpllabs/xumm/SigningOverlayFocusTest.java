package com.xrpllabs.xumm;

import android.app.Activity;
import android.app.Instrumentation;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class SigningOverlayFocusTest {
    @Rule public ActivityTestRule<DevSettingsActivity> activity = new ActivityTestRule<>(DevSettingsActivity.class);
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final OverlayManager manager = new OverlayManager();
    private final CommandListenerAdapter listener = new CommandListenerAdapter();
    private FrameLayout content;
    private CoordinatorLayout overlays;
    private FrameLayout review;
    private WebView web;
    private View accept;
    private View signing;

    private void openSigningReview() {
        openReview();
        signing = show("sign", false);
    }

    private void openReview() {
        Activity host = activity.getActivity();
        // The views of the host activity itself (a list) are not part of this test: they take no key focus.
        ViewGroup root = host.findViewById(android.R.id.content);
        for (int i = 0; i < root.getChildCount(); i++) root.getChildAt(i).setVisibility(View.GONE);
        content = new FrameLayout(host);
        host.addContentView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        review = new FrameLayout(host);
        web = new WebView(host);
        review.addView(web);
        // the Accept control of the review: it has the key focus when the signing overlay comes
        accept = new View(host);
        accept.setFocusable(true);
        review.addView(accept, new FrameLayout.LayoutParams(100, 100));
        review.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        review.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        content.addView(review);
        overlays = new CoordinatorLayout(host);
        content.addView(overlays);
    }

    private View show(String id, boolean lock) {
        Activity host = activity.getActivity();
        Options options = new Options();
        if (lock) options.overlayOptions.accessibilityModal = new Bool(true);
        else options.overlayOptions.isolateAccessibilityFocus = new Bool(true);
        ViewController<FrameLayout> controller = new ViewController<FrameLayout>(host, id,
                new NoOpYellowBoxDelegate(host), options, new ViewControllerOverlay(host)) {
            @Override public FrameLayout createView() {
                FrameLayout view = new FrameLayout(host);
                // a key of the keypad (signing) or of the lock screen
                View key = new View(host);
                key.setFocusable(true);
                view.addView(key, new FrameLayout.LayoutParams(100, 100));
                return view;
            }
            @Override public String getCurrentComponentName() { return id; }
            @Override public void sendOnNavigationButtonPressed(String buttonId) {}
        };
        manager.show(overlays, controller, listener);
        return controller.getView();
    }

    private static View key(View overlay) {
        return ((ViewGroup) overlay).getChildAt(0);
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

    // #756 audit, point 3: the lock overlay alone (no signing overlay): it hides what is under it, and all
    // comes back when it goes.
    @Test @UiThreadTest public void lockOnly() {
        openReview();
        View lock = show("lock", true);
        assertTrue(manager.isAccessibilityModalShown());
        assertTrue(lock.isShown());
        assertFalse(web.isShown());
        assertEquals(View.INVISIBLE, review.getVisibility());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, review.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BLOCK_DESCENDANTS, review.getDescendantFocusability());
        // the still picture of the screen under the lock is the only other view in the overlays
        assertEquals(2, overlays.getChildCount());
        assertSame(lock, overlays.getChildAt(1));
        manager.dismiss(overlays, "lock", listener);
        assertFalse(manager.isAccessibilityModalShown());
        assertEquals(View.VISIBLE, review.getVisibility());
        assertRestored();
    }

    // #756 audit, point 3 (Back): Android Back is held only while a lock overlay is on the screen
    // (NavigationActivity and Navigator.handleBack read isAccessibilityModalShown). Under the signing overlay
    // alone it goes to the JavaScript Back handler of the overlay, as before.
    @Test @UiThreadTest public void backIsHeldOnlyWhileTheLockShows() {
        openSigningReview();
        assertFalse(manager.isAccessibilityModalShown());
        show("lock", true);
        assertTrue(manager.isAccessibilityModalShown());
        manager.dismiss(overlays, "lock", listener);
        assertFalse(manager.isAccessibilityModalShown());
        manager.dismiss(overlays, "sign", listener);
        assertFalse(manager.isAccessibilityModalShown());
    }

    // #756 audit, point 2: the key focus (hardware keyboard) goes back to the control that had it when the
    // signing overlay goes. It is in the signing overlay while that shows.
    @Test @UiThreadTest public void keyFocusComesBackAfterSigning() {
        openReview();
        assertFalse("the test needs a window out of touch mode", content.isInTouchMode());
        assertTrue(accept.requestFocus());
        signing = show("sign", false);
        assertFalse(accept.isFocused());
        assertTrue(key(signing).isFocused());
        manager.dismiss(overlays, "sign", listener);
        assertRestored();
        assertTrue(accept.isFocused());
    }

    // #756 audit, point 2, with a lock during signing: after the unlock the focus is on the keypad again, after
    // signing on the review again.
    @Test @UiThreadTest public void keyFocusComesBackAfterUnlockAndAfterSigning() {
        openReview();
        assertTrue(accept.requestFocus());
        signing = show("sign", false);
        assertTrue(key(signing).isFocused());
        View lock = show("lock", true);
        assertTrue(key(lock).isFocused());
        manager.dismiss(overlays, "lock", listener);
        assertSigningOnly();
        assertTrue(key(signing).isFocused());
        manager.dismiss(overlays, "sign", listener);
        assertTrue(accept.isFocused());
    }

    // #756 audit, point 2: the focus does not go back to a control that is not on the screen any more.
    @Test @UiThreadTest public void keyFocusDoesNotGoToAControlThatLeft() {
        openReview();
        assertTrue(accept.requestFocus());
        signing = show("sign", false);
        accept.setVisibility(View.GONE);
        manager.dismiss(overlays, "sign", listener);
        assertRestored();
        assertFalse(accept.isFocused());
        assertNull(content.getRootView().findFocus());
    }

    // #756 audit, point 1: a signing overlay that waited for the unlock can come over the lock overlay in the
    // moment before the lock overlay goes. Then the signing overlay is on top and is the only reachable content;
    // when the lock overlay goes the state is the same as for a signing overlay alone.
    @Test @UiThreadTest public void signingThatWaitedForTheUnlockComesOverTheLock() {
        openReview();
        View lock = show("lock", true);
        signing = show("sign", false);
        assertTrue(signing.isShown());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, lock.getImportantForAccessibility());
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, signing.getImportantForAccessibility());
        assertFalse(web.isShown());
        manager.dismiss(overlays, "lock", listener);
        assertSigningOnly();
        manager.dismiss(overlays, "sign", listener);
        assertRestored();
    }

    // #756 audit, point 3 (a drawn frame): a view that comes under the overlays while they show (a modal that
    // the library adds) is blocked by the guard before the next frame is drawn, and is free again after.
    @Test public void guardBlocksAViewThatComesUnderTheOverlaysAtTheNextFrame() throws Exception {
        View[] late = new View[2];
        int[] seen = new int[8];
        instrumentation.runOnMainSync(() -> {
            openSigningReview();
            late[0] = new FrameLayout(activity.getActivity());
            late[0].setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
            content.addView(late[0], 1);
        });
        awaitFrame();
        instrumentation.runOnMainSync(() -> {
            seen[0] = late[0].isShown() ? 1 : 0;
            seen[1] = late[0].getImportantForAccessibility();
            seen[2] = ((ViewGroup) late[0]).getDescendantFocusability();
            show("lock", true);
            late[1] = new FrameLayout(activity.getActivity());
            content.addView(late[1], 1);
        });
        awaitFrame();
        instrumentation.runOnMainSync(() -> {
            seen[3] = late[1].getVisibility();
            seen[4] = late[1].getImportantForAccessibility();
            manager.dismiss(overlays, "lock", listener);
            manager.dismiss(overlays, "sign", listener);
            seen[5] = late[1].getVisibility();
            seen[6] = late[0].getImportantForAccessibility();
            seen[7] = late[1].getImportantForAccessibility();
        });
        // under the signing overlay: visible, out of the accessibility tree, no key focus
        assertEquals(1, seen[0]);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, seen[1]);
        assertEquals(ViewGroup.FOCUS_BLOCK_DESCENDANTS, seen[2]);
        // under the lock overlay: not visible either
        assertEquals(View.INVISIBLE, seen[3]);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, seen[4]);
        // all free again after both went
        assertEquals(View.VISIBLE, seen[5]);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, seen[6]);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, seen[7]);
        instrumentation.runOnMainSync(() -> {
            seen[0] = review.getImportantForAccessibility();
            seen[1] = overlays.getChildCount();
        });
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, seen[0]);
        assertEquals(0, seen[1]);
    }

    /** Waits until the window drew a frame: the guard of the overlays ran before it. */
    private void awaitFrame() throws InterruptedException {
        CountDownLatch drawn = new CountDownLatch(1);
        instrumentation.runOnMainSync(() -> {
            ViewTreeObserver observer = content.getViewTreeObserver();
            observer.addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
                @Override public boolean onPreDraw() {
                    content.getViewTreeObserver().removeOnPreDrawListener(this);
                    drawn.countDown();
                    return true;
                }
            });
            content.invalidate();
        });
        assertTrue("no frame was drawn", drawn.await(10, TimeUnit.SECONDS));
        // the rest of that traversal (other listeners, the draw) ends before the next message
        instrumentation.waitForIdleSync();
    }
}
