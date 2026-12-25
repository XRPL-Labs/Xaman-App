package com.xrpllabs.xumm;

import com.reactnativenavigation.NavigationActivity;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.os.Bundle;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewParent;
import android.view.Gravity;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactNativeHost;
import com.reactnativenavigation.react.CommandListenerAdapter;
import com.reactnativenavigation.views.bottomtabs.BottomTabsContainer;

import com.facebook.react.bridge.ReactContext;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import libs.notification.PushNotificationDisplay;
import libs.ui.PostUnlockKeys;
import libs.security.authentication.Biometric.BiometricModule;

import java.util.Locale;

import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.WindowInsetsControllerCompat;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowMetrics;

import androidx.coordinatorlayout.widget.CoordinatorLayout;

import java.lang.ref.WeakReference;

public class LaunchActivity extends NavigationActivity implements PostUnlockKeys.Host {

    private final PostUnlockKeys postUnlockKeys = new PostUnlockKeys();

    @Override public PostUnlockKeys postUnlockKeys() {
        return postUnlockKeys;
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        // The newly focused control gets first refusal before an unhandled-key listener would run.
        return postUnlockKeys.consume(event) || super.dispatchKeyEvent(event);
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) postUnlockKeys.disarm();
        return super.dispatchTouchEvent(event);
    }

    private final PendingStartIntents starts = new PendingStartIntents();
    private boolean legacyStartReader;
    private static WeakReference<LaunchActivity> currentLaunch;
    private static double desiredWindowColumnWidthDp = Double.NaN;

    private View splashView;
    private boolean splashHidden = false;
    private int lastWindowBackground = Color.TRANSPARENT;
    private WeakReference<View> columnTabs;
    private boolean tabsColumnConstrained;
    private int originalTabsLeftMargin;
    private int originalTabsGravity;
    private final AndroidBottomTabLayout bottomTabLayout = new AndroidBottomTabLayout();
    private View windowStateDecor;
    // The orientation the app asks for (manifest and react-native-navigation: portrait). On the inner display
    // of a fold AndroidWindowLayout.orientationFor relaxes it, so the app fills the display (#652).
    private int appRequestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
    private Boolean foldCapable;
    private final View.OnLayoutChangeListener windowStateLayoutListener =
            (view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
                    AndroidWindowLayout.refreshWindowState(this);

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        // DeviceUtilsModule.getConstants() snapshots layout insets once, and
        // NavigationActivity starts React Native inside super.onCreate. Seed
        // before that or some phones keep a 0 top inset for the whole session.
        AndroidWindowLayout.initialize(this);
        seedInsetsFromResources();
        // before React Native starts: what the JavaScript reads as "the intent that started the app"
        prepareStartIntent(savedInstanceState);
        super.onCreate(savedInstanceState);

        System.setProperty("java.net.preferIPv4Stack", "true");
        System.setProperty("java.net.preferIPv6Addresses", "false");

        finishOtherXamanTasks();
        if (!isTaskRoot()) {
            finish();
            return;
        }

        currentLaunch = new WeakReference<>(this);
        if (AndroidWindowLayout.isFoldCapable(this)) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        }

        // initialise required modules
        BiometricModule.initialise();

        // set splash screen
        setSplashLayout();
        windowStateDecor = getWindow().getDecorView();
        windowStateDecor.addOnLayoutChangeListener(windowStateLayoutListener);
        AndroidWindowLayout.refreshWindowState(this);
    }

    @Override
    public void onPostCreate(@Nullable Bundle savedInstanceState) {
        super.onPostCreate(savedInstanceState);
        keepSplashInFront();
    }

    @Override
    protected void onDestroy() {
        if (windowStateDecor != null) {
            windowStateDecor.removeOnLayoutChangeListener(windowStateLayoutListener);
            windowStateDecor = null;
        }
        AndroidWindowLayout.clearActivity(this);
        if (currentLaunch != null && currentLaunch.get() == this) {
            currentLaunch.clear();
        }
        super.onDestroy();
    }

    @Override
    public void onNewIntent(Intent intent) {
        if (!starts.add(intent)) {
            // Nothing to open: not kept, the intent goes on as it came.
            super.onNewIntent(intent);
            return;
        }
        setIntent(starts.liveIntent(getIntent()));
        if (legacyStartReader) {
            // JavaScript that calls startIntentRead and has no peekPendingStart, on this binary: it does not
            // exist in a store build. Each store build has its own over-the-air runtime version, so this
            // binary only runs JavaScript made with it (which has the reader), and older JavaScript never
            // gets this binary. In that mix a tap before the first startIntentRead would be taken off the
            // intent with no reader, and later entries would stay in the list (the limits of
            // PendingStartQueue keep it small). The branch only keeps such a mix on the path of the
            // library; do not build on it.
            super.onNewIntent(intent);
        } else {
            // Firebase otherwise consumes its persisted notification here, even if the JS has no
            // listener yet. The unlocked reader resolves it using the id on the live intent.
            super.onNewIntent(PendingStartIntents.withoutOpenFields(intent));
            wakeStartReader();
        }
    }

    private void prepareStartIntent(Bundle savedInstanceState) {
        starts.restore(getIntent(), savedInstanceState);
        setIntent(starts.liveIntent(getIntent()));
    }

    /** The app is in front: a summary of the notification group with no notification left goes away. */
    private void removeEmptyNotificationGroup() {
        PushNotificationDisplay.removeSummaryWithoutMessages(this);
    }

    private void wakeStartReader() {
        ReactNativeHost host = ((ReactApplication) getApplication()).getReactNativeHost();
        if (!host.hasInstance() || starts.first() == null) return;
        ReactContext react = host.getReactInstanceManager().getCurrentReactContext();
        if (react != null && react.hasActiveReactInstance()) {
            react.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("xamanPendingStart", null);
        }
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        starts.save(outState);
    }

    @Nullable
    public Bundle pendingStart() {
        legacyStartReader = false;
        return starts.first();
    }

    public static LaunchActivity forStartRead() {
        return currentLaunch == null ? null : currentLaunch.get();
    }

    public void finishStart(String key, boolean messageRead) {
        if (messageRead) startRead(key);
        else {
            starts.deferMessage(key);
            setIntent(starts.liveIntent(getIntent()));
        }
    }

    public void startRead(String key) {
        if (starts.read(key)) setIntent(starts.liveIntent(getIntent()));
    }

    public void legacyStartRead() {
        legacyStartReader = true;
        Bundle head = starts.first();
        if (head != null) startRead(head.getString("key"));
    }

    @Override
    protected void onResume() {
        super.onResume();
        wakeStartReader();
        removeEmptyNotificationGroup();
        AndroidWindowLayout.refreshWindowState(this);
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        // A fold or unfold changes the display: give the request again for the display the app is on now.
        applyRequestedOrientation();
        AndroidWindowLayout.refreshWindowState(this);
    }

    @Override
    public void setRequestedOrientation(int requestedOrientation) {
        appRequestedOrientation = requestedOrientation;
        applyRequestedOrientation();
    }

    private boolean isFoldDevice() {
        if (foldCapable == null) {
            foldCapable = AndroidWindowLayout.isFoldCapable(this);
        }
        return foldCapable;
    }

    private void applyRequestedOrientation() {
        int effective = isFoldDevice()
                ? AndroidWindowLayout.orientationFor(this, appRequestedOrientation) : appRequestedOrientation;
        if (getRequestedOrientation() != effective) {
            super.setRequestedOrientation(effective);
        }
    }

    @Override
    public void onMultiWindowModeChanged(boolean isInMultiWindowMode) {
        super.onMultiWindowModeChanged(isInMultiWindowMode);
        AndroidWindowLayout.refreshWindowState(this);
    }

    @Override
    public void onMultiWindowModeChanged(boolean isInMultiWindowMode, Configuration configuration) {
        super.onMultiWindowModeChanged(isInMultiWindowMode, configuration);
        AndroidWindowLayout.refreshWindowState(this);
    }

    public static void hideLaunchSplashIfPresent() {
        LaunchActivity activity = currentLaunch != null ? currentLaunch.get() : null;
        if (activity == null || activity.isFinishing()) {
            return;
        }
        activity.runOnUiThread(activity::hideLaunchSplash);
    }

    /** Called on the UI thread by DeviceUtils; retain the width across Activity recreation. */
    public static void setAndroidWindowColumnWidth(double widthDp) {
        if (!AndroidWindowLayoutMath.validColumnWidth(widthDp)) {
            return;
        }
        desiredWindowColumnWidthDp = widthDp;
        LaunchActivity activity = currentLaunch != null ? currentLaunch.get() : null;
        if (activity != null && !activity.isFinishing()) {
            activity.applyAndroidWindowColumn();
            activity.applyAndroidBottomTabRow();
        }
    }

    /**
     * Drop the boot image only after the first React Native screen has painted.
     * RNN setRoot removes content child 0; a dummy view absorbs that so this
     * layout can stay in front until JS calls hide.
     */
    public void hideLaunchSplash() {
        if (splashHidden) {
            return;
        }
        splashHidden = true;
        if (splashView != null) {
            ViewGroup parent = splashView.getParent() instanceof ViewGroup
                    ? (ViewGroup) splashView.getParent()
                    : null;
            splashView.setVisibility(View.GONE);
            if (parent != null) {
                parent.removeView(splashView);
            }
            splashView = null;
        }
        applyNavigatorNavInset();
    }

    @Override
    public void invokeDefaultOnBackPressed() {
        navigator.handleBack(new CommandListenerAdapter());
    }

    /**
     * Keep one recents entry. Empty taskAffinity plus a NEW_TASK start used
     * to open a second Xaman next to the existing one.
     */
    private void finishOtherXamanTasks() {
        ActivityManager manager = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        if (manager == null) {
            return;
        }
        int current = getTaskId();
        for (ActivityManager.AppTask task : manager.getAppTasks()) {
            ActivityManager.RecentTaskInfo info = task.getTaskInfo();
            if (info == null) {
                continue;
            }
            int otherId = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? info.taskId : info.id;
            if (otherId != current) {
                task.finishAndRemoveTask();
            }
        }
    }

    /**
     * The window behind the start layout shows the pattern of that layout, drawn the same way: it covers the
     * window and keeps its shape. The theme has the plain colour only (a bitmap in a theme drawable can only
     * be stretched, which squeezed the pattern on a tall phone). After the window has its content, so that
     * each Android version takes this drawable and not the one of the theme.
     */
    private void applyStartWindowBackground(Window window) {
        try {
            Drawable pattern = ContextCompat.getDrawable(this, R.drawable.splash_screen_patterns);
            if (pattern != null) {
                window.setBackgroundDrawable(new CoverDrawable(
                        pattern, ContextCompat.getColor(this, R.color.splash_screen_background)));
            }
        } catch (RuntimeException e) {
            // the plain colour of the theme stays: a picture is no reason to stop a start
        }
    }

    private void setSplashLayout() {
        Window window = getWindow();
        // Draw behind system bars. Do not margin the content view: that letterbox
        // shows the window background (black) above and below the app.
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        WindowInsetsControllerCompat bars =
                new WindowInsetsControllerCompat(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);

        seedInsetsFromResources();
        setContentView(R.layout.activity_splash);
        applyStartWindowBackground(window);
        ViewGroup content = findViewById(android.R.id.content);
        splashView = findViewById(R.id.splash_root);
        if (splashView != null) {
            splashView.setElevation(1000f);
            splashView.setTranslationZ(1000f);
            // RNN setRoot removes content child 0. Keep a dummy there so the
            // real splash is not deleted before the first screen paints.
            View dummy = new View(this);
            dummy.setVisibility(View.GONE);
            content.addView(dummy, 0);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12+ keeps a solid-color system splash. Remove it so the
            // pattern + logo layout can show while React Native loads.
            getSplashScreen().setOnExitAnimationListener(splash -> splash.remove());
        }

        View rootView = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, insets) -> {
            Insets navigationBars = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            Insets displayCutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            SafeAreaInsets.setInsets(
                    topContentInsetPx(),
                    overlayNavInsetPx(view),
                    navigationBars.left,
                    navigationBars.right,
                    displayCutout.top
            );
            AndroidWindowLayout.refreshWindowState(this);
            keepSplashInFront();
            applyNavigatorNavInset();
            return insets;
        });
        ViewCompat.requestApplyInsets(rootView);
        rootView.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            keepSplashInFront();
            applyNavigatorNavInset();
        });
    }

    private void keepSplashInFront() {
        if (splashHidden || splashView == null) {
            return;
        }
        ViewGroup parent = splashView.getParent() instanceof ViewGroup
                ? (ViewGroup) splashView.getParent()
                : null;
        if (parent == null) {
            return;
        }
        if (parent.getChildAt(parent.getChildCount() - 1) != splashView) {
            splashView.bringToFront();
        }
        splashView.setVisibility(View.VISIBLE);
    }

    /**
     * RNN ignores navigation-bar insets on API 35+. Pad the navigator root so
     * screens sit above overlay nav (gesture pill). Classic 3-button bars already
     * sit outside the app on older APIs — extra pad there made a gap.
     * Keep navigator layers clear until React Native has painted, or a white
     * page covers the boot image.
     *
     * RNN stacks three CoordinatorLayouts in content: root, modals, overlays.
     * Only the root should be opaque. Painting overlays/modals hides the
     * screen behind ActionPanel (iOS keeps a dimmed scrim).
     *
     * The overlays layer itself has no padding: each overlay in it has. An
     * overlay that is a bottom panel marks itself (OVERLAY_TO_SCREEN_END) and
     * gets none, so the panel goes on behind the navigation area to the end of
     * the screen, as behind the home indicator on an iPhone. The panel keeps
     * its own controls above that area. Every other overlay is where it was.
     */
    private void applyNavigatorNavInset() {
        ViewGroup content = findViewById(android.R.id.content);
        if (content == null) {
            return;
        }
        int bottom = overlayNavInsetPx(content);
        boolean sawRoot = false;
        int layer = 0;
        for (int i = 0; i < content.getChildCount(); i++) {
            View child = content.getChildAt(i);
            if (!(child instanceof CoordinatorLayout)) {
                continue;
            }
            // RNN adds its layers in this order: root, modals, overlays.
            boolean overlays = ++layer == 3;
            setBottomPadding(child, overlays ? 0 : bottom);
            if (overlays) {
                ViewGroup overlaysLayer = (ViewGroup) child;
                watchOverlaysLayer(overlaysLayer);
                for (int n = 0; n < overlaysLayer.getChildCount(); n++) {
                    View overlay = overlaysLayer.getChildAt(n);
                    setBottomPadding(overlay, reachesScreenEnd(overlay, 0) ? 0 : bottom);
                }
            }
            if (!sawRoot) {
                sawRoot = true;
                paintNavigatorBackground((ViewGroup) child);
            } else {
                child.setBackgroundColor(Color.TRANSPARENT);
            }
        }
        applyAndroidWindowColumn();
        applyAndroidBottomTabRow();
    }

    private ViewGroup watchedOverlaysLayer;

    /** A new overlay has its padding from its first layout: the mark of a bottom panel comes later. */
    private void watchOverlaysLayer(ViewGroup overlaysLayer) {
        if (watchedOverlaysLayer == overlaysLayer) {
            return;
        }
        watchedOverlaysLayer = overlaysLayer;
        overlaysLayer.setOnHierarchyChangeListener(new ViewGroup.OnHierarchyChangeListener() {
            @Override
            public void onChildViewAdded(View parent, View overlay) {
                ViewGroup content = findViewById(android.R.id.content);
                if (content != null && overlay != null && !reachesScreenEnd(overlay, 0)) {
                    setBottomPadding(overlay, overlayNavInsetPx(content));
                }
            }

            @Override
            public void onChildViewRemoved(View parent, View overlay) {
            }
        });
    }

    private static void setBottomPadding(View view, int bottom) {
        if (view.getPaddingBottom() != bottom) {
            view.setPadding(view.getPaddingLeft(), view.getPaddingTop(), view.getPaddingRight(), bottom);
        }
    }

    /** The nativeID that the JavaScript wrapper of each screen gives to a bottom panel overlay. */
    private static final String OVERLAY_TO_SCREEN_END = "overlay-to-screen-end";

    /** The wrapper is the first React view of the overlay: a short look at the top of its view tree finds it. */
    private static boolean reachesScreenEnd(View view, int depth) {
        if (OVERLAY_TO_SCREEN_END.equals(view.getTag(com.facebook.react.R.id.view_tag_native_id))) {
            return true;
        }
        if (depth >= 8 || !(view instanceof ViewGroup)) {
            return false;
        }
        ViewGroup group = (ViewGroup) view;
        int count = Math.min(group.getChildCount(), 3);
        for (int i = 0; i < count; i++) {
            if (reachesScreenEnd(group.getChildAt(i), depth + 1)) {
                return true;
            }
        }
        return false;
    }

    /** Called on the UI thread after Xaman applies its theme, even if no layout changed. */
    public static void refreshNavigationBarBackground() {
        LaunchActivity activity = currentLaunch != null ? currentLaunch.get() : null;
        if (activity == null || activity.isFinishing() || !activity.splashHidden
                || activity.navigator.getCurrentChild() == null) {
            return;
        }
        activity.paintNavigatorBackground(activity.navigator.getView());
    }

    private void paintNavigatorBackground(ViewGroup root) {
        int background = resolveNavigatorBackgroundColor();
        if (!splashHidden || !hasLaidOutContent(root) || background == Color.TRANSPARENT) {
            root.setBackgroundColor(Color.TRANSPARENT);
            return;
        }
        root.setBackgroundColor(background);
        if (WindowBackground.changed(background, lastWindowBackground)) {
            lastWindowBackground = background;
            getWindow().setBackgroundDrawable(new ColorDrawable(background));
        }
    }

    private void applyAndroidWindowColumn() {
        View tabs = findNativeBottomTabsContainer();
        if (tabs == null || !(tabs.getParent() instanceof View)
                || !(tabs.getLayoutParams() instanceof CoordinatorLayout.LayoutParams)) {
            return;
        }
        int parentWidth = ((View) tabs.getParent()).getWidth();
        int columnWidth = AndroidWindowLayoutMath.columnWidthPx(
                desiredWindowColumnWidthDp, getResources().getDisplayMetrics().density, parentWidth);
        if (columnWidth == AndroidWindowLayoutMath.NOT_READY) {
            return;
        }
        CoordinatorLayout.LayoutParams params = (CoordinatorLayout.LayoutParams) tabs.getLayoutParams();
        if (columnTabs == null || columnTabs.get() != tabs) {
            columnTabs = null;
            tabsColumnConstrained = false;
        }

        int width;
        int leftMargin;
        int gravity;
        if (columnWidth == AndroidWindowLayoutMath.FULL_WIDTH) {
            // Leave ordinary full-width tab bars entirely under RNN's existing layout policy.
            if (!tabsColumnConstrained) {
                return;
            }
            width = ViewGroup.LayoutParams.MATCH_PARENT;
            leftMargin = originalTabsLeftMargin;
            gravity = originalTabsGravity;
            tabsColumnConstrained = false;
        } else {
            if (!tabsColumnConstrained) {
                originalTabsLeftMargin = params.leftMargin;
                originalTabsGravity = params.gravity;
                columnTabs = new WeakReference<>(tabs);
            }
            tabsColumnConstrained = true;
            width = columnWidth;
            leftMargin = parentWidth - columnWidth;
            gravity = (originalTabsGravity & ~Gravity.HORIZONTAL_GRAVITY_MASK
                    & ~Gravity.RELATIVE_LAYOUT_DIRECTION) | Gravity.RIGHT;
        }
        if (params.width != width || params.leftMargin != leftMargin || params.gravity != gravity) {
            params.width = width;
            params.leftMargin = leftMargin;
            params.gravity = gravity;
            tabs.setLayoutParams(params);
        }
    }

    private void applyAndroidBottomTabRow() {
        View tabs = findNativeBottomTabsContainer();
        if (!(tabs instanceof BottomTabsContainer) || !(tabs.getParent() instanceof View)) {
            return;
        }
        int parentWidth = ((View) tabs.getParent()).getWidth();
        int width = AndroidWindowLayoutMath.columnWidthPx(
                desiredWindowColumnWidthDp, getResources().getDisplayMetrics().density, parentWidth);
        if (width != AndroidWindowLayoutMath.NOT_READY) {
            bottomTabLayout.apply((BottomTabsContainer) tabs,
                    width == AndroidWindowLayoutMath.FULL_WIDTH ? parentWidth : width);
        }
    }

    private View findNativeBottomTabsContainer() {
        int id = getResources().getIdentifier("bottomTabs", "id", getPackageName());
        View tabs = id == 0 ? null : findViewById(id);
        ViewParent parent = tabs == null ? null : tabs.getParent();
        while (parent instanceof View && !(parent instanceof CoordinatorLayout)) {
            if (parent instanceof BottomTabsContainer) {
                return (View) parent;
            }
            parent = ((View) parent).getParent();
        }
        return null;
    }

    private int overlayNavInsetPx(View content) {
        WindowInsetsCompat windowInsets = ViewCompat.getRootWindowInsets(content);
        int nav = 0;
        if (windowInsets != null) {
            nav = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
        }
        if (nav <= 0) {
            nav = SafeAreaInsets.getSafeAreaBottom();
        }
        // 3-button nav on API 34 and older is a solid system bar, not an overlay.
        if (Build.VERSION.SDK_INT < 35 && !usesGestureNavigation()) {
            return 0;
        }
        return nav;
    }

    private boolean usesGestureNavigation() {
        try {
            return Settings.Secure.getInt(getContentResolver(), "navigation_mode", 0) == 2;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean hasLaidOutContent(ViewGroup coordinator) {
        for (int i = 0; i < coordinator.getChildCount(); i++) {
            View child = coordinator.getChildAt(i);
            if (child.getVisibility() == View.VISIBLE && child.getHeight() > 100) {
                return true;
            }
        }
        return false;
    }

    private int resolveNavigatorBackgroundColor() {
        int tabsId = getResources().getIdentifier("bottomTabs", "id", getPackageName());
        View tabs = tabsId != 0 ? findViewById(tabsId) : null;
        int fromTabs = opaqueTabsContainerColor(tabs);
        if (fromTabs != Color.TRANSPARENT) {
            return fromTabs;
        }
        if (splashHidden) {
            // Roots without tabs (onboarding, update required) still declare
            // the app's navigation bar colour. Android's theme can be different.
            int theme = navigator.getDefaultOptions().navigationBar.backgroundColor.get(Color.TRANSPARENT);
            if (Color.alpha(theme) == 0xFF) {
                return theme;
            }
            // Until an opaque colour is available, keep the splash from showing through.
            int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            return night == Configuration.UI_MODE_NIGHT_YES ? Color.BLACK : Color.WHITE;
        }
        return Color.TRANSPARENT;
    }

    private int opaqueTabsContainerColor(View tabs) {
        // RNN applies the current tab color to BottomTabsContainer, while the
        // inner bottomTabs view is transparent (or retains an older color).
        ViewParent parent = tabs == null ? null : tabs.getParent();
        while (parent instanceof View && !(parent instanceof CoordinatorLayout)) {
            View view = (View) parent;
            Drawable background = view.getBackground();
            if (background instanceof ColorDrawable) {
                int color = ((ColorDrawable) background).getColor();
                if (Color.alpha(color) == 0xFF) {
                    return color;
                }
            }
            parent = view.getParent();
        }
        // Keep the old inner-view lookup if there is no opaque tab container.
        // Do not reuse the navigator root's previously painted inset color.
        return opaqueColorFrom(tabs);
    }

    private int opaqueColorFrom(View view) {
        if (view == null) {
            return Color.TRANSPARENT;
        }
        Drawable background = view.getBackground();
        if (background instanceof ColorDrawable) {
            int color = ((ColorDrawable) background).getColor();
            if (Color.alpha(color) == 0xFF) {
                return color;
            }
        }
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                int color = opaqueColorFrom(group.getChildAt(i));
                if (color != Color.TRANSPARENT) {
                    return color;
                }
            }
        }
        return Color.TRANSPARENT;
    }

    private void seedInsetsFromResources() {
        int top = topContentInsetPx();
        int bottom = systemDimensionPx("navigation_bar_height");
        if (Build.VERSION.SDK_INT < 35 && !usesGestureNavigation()) {
            bottom = 0;
        }
        SafeAreaInsets.setInsets(top, bottom, 0, 0, top);
    }

    /**
     * Full-screen pages draw behind the status bar. Use the taller of the
     * status_bar_height resource and the real window inset. Private Space
     * reports the short 24dp resource while the parent user's status bar,
     * including the punch-hole, is still drawn over the app. Padding only
     * the short value puts the network switcher under the clock.
     */
    private int topContentInsetPx() {
        int resource = systemDimensionPx("status_bar_height");
        if (isFoldDevice()) {
            // The phone column is a portrait layout and its top inset is kept for the whole process. Started on
            // the landscape inner display of a fold, status_bar_height is the short landscape value; the cover
            // screen (camera cutout) and the turned state need the portrait one (#652).
            resource = Math.max(resource, systemDimensionPx("status_bar_height_portrait"));
        }
        int fromWindow = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                WindowMetrics metrics = getWindowManager().getCurrentWindowMetrics();
                WindowInsets insets = metrics.getWindowInsets();
                int status = insets.getInsetsIgnoringVisibility(WindowInsets.Type.statusBars()).top;
                int cutout = insets.getInsetsIgnoringVisibility(WindowInsets.Type.displayCutout()).top;
                fromWindow = Math.max(status, cutout);
            } catch (Exception ignored) {
                fromWindow = 0;
            }
        }
        int top = Math.max(resource, fromWindow);
        if (top > 0) {
            return top;
        }
        float density = getResources().getDisplayMetrics().density;
        return Math.round(32f * density);
    }

    private int systemDimensionPx(final String name) {
        int id = getResources().getIdentifier(name, "dimen", "android");
        return id > 0 ? getResources().getDimensionPixelSize(id) : 0;
    }

    @Override
    protected void attachBaseContext(Context newBase) {
        // Keep display/window fields undefined so Resources follows live configuration changes.
        final Configuration override = new Configuration();
        // disable font scaling
        override.fontScale = 1.0f;
        // A workaround for AndroidKeyStore bug in RTL languages
        override.setLocale(Locale.ENGLISH);
        
        applyOverrideConfiguration(override);
        super.attachBaseContext(newBase);
    }
}
