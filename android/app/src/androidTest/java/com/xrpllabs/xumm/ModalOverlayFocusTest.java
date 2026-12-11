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
import android.widget.ImageView;
import android.widget.LinearLayout;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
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
import java.util.Arrays;
import java.util.List;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.junit.runners.Parameterized;

import static org.junit.Assert.*;

/**
 * Issue 729: every MODAL overlay of the app (rule `isolate` in src/common/helpers/overlayFocus.ts, which gives it
 * overlay.isolateAccessibilityFocus) keeps a screen reader in the overlay while it shows. The screen under it stays
 * visible (no INVISIBLE, no picture), and a screen reader gets it again when the overlay closes, on each close path:
 * a normal close, a lock over the overlay and the unlock, the close of all overlays.
 *
 * The list below is the list of the app: overlayFocus.test.ts (jest) fails when they differ. Each overlay has the
 * shape of its view: a DIALOG (a box with its buttons over a backdrop that is no control) or a SHEET (a backdrop
 * that is a "Close" control, and a panel with its buttons).
 */
@RunWith(Parameterized.class)
public class ModalOverlayFocusTest {
    private static final String DIALOG = "dialog";
    private static final String SHEET = "sheet";
    private static final String[] SCREEN = {"Address", "Scan QR code", "Next"};
    private static final String LOCK = "overlay.lock";

    @Parameterized.Parameters(name = "{0}")
    public static List<Object[]> overlays() {
        return Arrays.asList(new Object[][] {
            // modal overlays: start
            {"overlay.Alert", DIALOG},
            {"overlay.Auth", DIALOG},
            {"overlay.PassphraseAuthentication", DIALOG},
            {"overlay.FlaggedDestination", DIALOG},
            {"overlay.ConfirmDestinationTag", DIALOG},
            {"overlay.ConnectionIssue", DIALOG},
            {"overlay.ChangeLog", DIALOG},
            {"overlay.SwitchAssetCategory", DIALOG},
            {"overlay.NetworkRailsSync", DIALOG},
            {"overlay.CriticalProcessing", DIALOG},
            {"overlay.Vault", DIALOG},
            {"overlay.NFTActions", DIALOG},
            {"overlay.SwitchAccount", SHEET},
            {"overlay.AddToken", SHEET},
            {"overlay.ShareAccount", SHEET},
            {"overlay.RequestDecline", SHEET},
            {"overlay.EnterDestinationTag", SHEET},
            {"overlay.ExplainBalance", SHEET},
            {"overlay.ParticipantMenu", SHEET},
            {"overlay.SelectAccount", SHEET},
            {"overlay.SelectCurrency", SHEET},
            {"overlay.SelectFee", SHEET},
            {"overlay.HomeActions", SHEET},
            {"overlay.SwitchNetwork", SHEET},
            {"overlay.XAppInfo", SHEET},
            {"overlay.AssetListFilter", SHEET},
            {"overlay.TokenHolders", SHEET},
            // modal overlays: end
        });
    }

    @Parameterized.Parameter(0) public String overlay;
    @Parameterized.Parameter(1) public String shape;

    @Rule public ActivityTestRule<DevSettingsActivity> activity = new ActivityTestRule<>(DevSettingsActivity.class);
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final OverlayManager manager = new OverlayManager();
    private final CommandListenerAdapter listener = new CommandListenerAdapter();
    private CoordinatorLayout overlays;
    private LinearLayout screen;

    private interface MainThreadWork {
        void run() throws Exception;
    }

    /** Runs on the main thread; a failed assert there fails the test here (not the app process). */
    private void onMain(MainThreadWork work) {
        Throwable[] error = new Throwable[1];
        instrumentation.runOnMainSync(() -> {
            try {
                work.run();
            } catch (Throwable thrown) {
                error[0] = thrown;
            }
        });
        if (error[0] instanceof AssertionError) throw (AssertionError) error[0];
        if (error[0] != null) throw new RuntimeException(error[0]);
    }

    private void openScreen() {
        Activity host = activity.getActivity();
        // The views of the host activity itself (a list) are not part of this test.
        ViewGroup root = host.findViewById(android.R.id.content);
        for (int i = 0; i < root.getChildCount(); i++) root.getChildAt(i).setVisibility(View.GONE);
        FrameLayout content = new FrameLayout(host);
        host.addContentView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        screen = buttons(host, SCREEN);
        screen.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        content.addView(screen);
        overlays = new CoordinatorLayout(host);
        content.addView(overlays);
    }

    private static LinearLayout buttons(Activity host, String[] names) {
        LinearLayout layout = new LinearLayout(host);
        layout.setOrientation(LinearLayout.VERTICAL);
        for (String name : names) layout.addView(button(host, name));
        return layout;
    }

    private static Button button(Activity host, String name) {
        Button button = new Button(host);
        button.setText(name);
        button.setContentDescription(name);
        return button;
    }

    /** The controls of the overlay under test, as a screen reader names them. */
    private String[] overlayControls() {
        if (SHEET.equals(shape)) return new String[]{"Close " + overlay, overlay + " first", overlay + " second"};
        return new String[]{overlay + " first", overlay + " second"};
    }

    /** The overlay under test (isolateAccessibilityFocus, as Navigator.showOverlay gives it) or the lock overlay. */
    private View show(String id) {
        Activity host = activity.getActivity();
        boolean lock = LOCK.equals(id);
        Options options = new Options();
        if (lock) options.overlayOptions.accessibilityModal = new Bool(true);
        else options.overlayOptions.isolateAccessibilityFocus = new Bool(true);
        String[] controls = lock ? new String[]{"Unlock"} : overlayControls();
        ViewController<FrameLayout> controller = new ViewController<FrameLayout>(host, id,
                new NoOpYellowBoxDelegate(host), options, new ViewControllerOverlay(host)) {
            @Override public FrameLayout createView() {
                FrameLayout view = new FrameLayout(host);
                if (!lock && SHEET.equals(shape)) {
                    // the backdrop of a sheet: a control over the whole overlay that closes it
                    view.addView(button(host, controls[0]), new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                    view.addView(buttons(host, Arrays.copyOfRange(controls, 1, controls.length)));
                } else {
                    view.addView(buttons(host, controls));
                }
                return view;
            }
            @Override public String getCurrentComponentName() { return id; }
            @Override public void sendOnNavigationButtonPressed(String buttonId) {}
        };
        manager.show(overlays, controller, listener);
        return controller.getView();
    }

    private void assertBlocked(View view) {
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, view.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BLOCK_DESCENDANTS, ((ViewGroup) view).getDescendantFocusability());
    }

    private void assertFree(View view, int importance) {
        assertEquals(importance, view.getImportantForAccessibility());
        assertEquals(ViewGroup.FOCUS_BEFORE_DESCENDANTS, ((ViewGroup) view).getDescendantFocusability());
    }

    /** The screen under the overlay: visible, no picture of it, out of reach of a screen reader and the key focus. */
    private void assertScreenUnderTheOverlay(View shown) {
        assertTrue(screen.isShown());
        assertEquals(View.VISIBLE, screen.getVisibility());
        for (int i = 0; i < overlays.getChildCount(); i++) assertFalse(overlays.getChildAt(i) instanceof ImageView);
        assertBlocked(screen);
        assertTrue(shown.isShown());
        assertFree(shown, View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        // Back goes to the overlay's own handler (JavaScript), as before
        assertFalse(manager.isAccessibilityModalShown());
    }

    private void assertScreenBack() {
        assertEquals(0, overlays.getChildCount());
        assertTrue(screen.isShown());
        assertFree(screen, View.IMPORTANT_FOR_ACCESSIBILITY_YES);
    }

    // What an accessibility service (a screen reader) gets: the screen, then only the overlay, then the screen again.
    @Test public void screenReaderGetsOnlyTheOverlay() {
        UiAutomation reader = instrumentation.getUiAutomation();
        AccessibilityServiceInfo settings = reader.getServiceInfo();
        settings.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        settings.flags &= ~AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        reader.setServiceInfo(settings);
        onMain(this::openScreen);
        assertTrue("the screen before the overlay", readerSees(reader, SCREEN, overlayControls()));
        View[] shown = new View[1];
        onMain(() -> {
            shown[0] = show(overlay);
            assertScreenUnderTheOverlay(shown[0]);
        });
        assertTrue("only the overlay", readerSees(reader, overlayControls(), SCREEN));
        onMain(() -> {
            manager.dismiss(overlays, overlay, listener);
            assertScreenBack();
        });
        assertTrue("the screen after the overlay", readerSees(reader, SCREEN, overlayControls()));
    }

    // A lock over the overlay, then the unlock: the overlay is the only content again, then its close frees the screen.
    @Test public void lockOverTheOverlayThenUnlockThenClose() {
        onMain(() -> {
            openScreen();
            View shown = show(overlay);
            View lock = show(LOCK);
            assertTrue(manager.isAccessibilityModalShown());
            assertTrue(lock.isShown());
            assertFalse(screen.isShown());
            assertBlocked(screen);
            assertBlocked(shown);
            manager.dismiss(overlays, LOCK, listener);
            assertEquals(1, overlays.getChildCount());
            assertScreenUnderTheOverlay(shown);
            manager.dismiss(overlays, overlay, listener);
            assertScreenBack();
        });
    }

    // The close of all overlays (with the lock over the overlay): all values come back.
    @Test public void closeOfAllOverlays() {
        onMain(() -> {
            openScreen();
            show(overlay);
            show(LOCK);
            manager.dismissAll(overlays, listener);
            assertFalse(manager.isAccessibilityModalShown());
            assertScreenBack();
        });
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
