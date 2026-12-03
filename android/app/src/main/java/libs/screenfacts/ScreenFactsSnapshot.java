package libs.screenfacts;

import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.graphics.Path;
import android.graphics.Point;
import android.graphics.Rect;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Size;
import android.view.Display;
import android.view.DisplayCutout;
import android.view.RoundedCorner;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.animation.ValueAnimator;

import com.xrpllabs.xumm.AndroidWindowLayout;
import com.xrpllabs.xumm.AndroidWindowLayoutMath;
import com.xrpllabs.xumm.SafeAreaInsets;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The raw facts about the screen, the window and the device, as one map for JS. Public API only.
 * Every field, its source and its API level: docs/screen-facts.md.
 *
 * Units: a length without a unit in its name is in layout units (dp, the `unit` of the snapshot: the numbers of
 * a React Native layout), the same as on iOS (points). A field or a group whose name ends in `Px` is in pixels,
 * as the system gave it. The groups `metrics`, `configuration` and a display mode have the names of the Android
 * API, which tell the unit (widthPixels, screenWidthDp, physicalWidth).
 *
 * UI thread only. Nothing here changes a view, a window or the state of the existing layout classes.
 */
final class ScreenFactsSnapshot {
    private static final int CUTOUT_PATH_POINTS_MAX = 256;

    // Fixed for the process: read once.
    private static Map<String, Object> cachedFeatures;
    private static Map<String, Object> cachedDevice;
    // Fixed for a display while nothing about the displays changes: the module clears it on a display signal, and
    // it is only used while the module listens to these signals.
    private static final Map<Integer, List<Object>> cachedModes = new HashMap<>();

    /** A display was added, removed or changed. */
    static void forgetDisplays() {
        synchronized (cachedModes) {
            cachedModes.clear();
        }
    }

    private ScreenFactsSnapshot() {}

    /** The types of window insets by name (WindowInsets.Type, API 30). */
    static Map<String, Integer> insetTypes() {
        Map<String, Integer> types = new LinkedHashMap<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            types.put("statusBars", WindowInsets.Type.statusBars());
            types.put("navigationBars", WindowInsets.Type.navigationBars());
            types.put("captionBar", WindowInsets.Type.captionBar());
            types.put("ime", WindowInsets.Type.ime());
            types.put("systemGestures", WindowInsets.Type.systemGestures());
            types.put("mandatorySystemGestures", WindowInsets.Type.mandatorySystemGestures());
            types.put("tappableElement", WindowInsets.Type.tappableElement());
            types.put("displayCutout", WindowInsets.Type.displayCutout());
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            types.put("systemOverlays", WindowInsets.Type.systemOverlays());
        }
        return types;
    }

    static Map<String, Object> rect(Rect rect) {
        if (rect == null) return null;
        Map<String, Object> map = new HashMap<>();
        map.put("x", (double) rect.left);
        map.put("y", (double) rect.top);
        map.put("width", (double) rect.width());
        map.put("height", (double) rect.height());
        return map;
    }

    static Map<String, Object> insets(int left, int top, int right, int bottom) {
        Map<String, Object> map = new HashMap<>();
        map.put("top", (double) top);
        map.put("left", (double) left);
        map.put("bottom", (double) bottom);
        map.put("right", (double) right);
        return map;
    }

    private static Map<String, Object> insets(Insets insets) {
        return insets == null ? null : insets(insets.left, insets.top, insets.right, insets.bottom);
    }

    /** Pixels as layout units (dp). */
    static double dp(double pixels, double density) {
        return density > 0 ? pixels / density : pixels;
    }

    /** A rectangle in pixels as one in layout units. Null for null. */
    static Map<String, Object> rectDp(Map<String, Object> rectPx, double density) {
        if (rectPx == null) return null;
        Map<String, Object> map = new HashMap<>();
        for (String key : new String[]{"x", "y", "width", "height"}) {
            Object value = rectPx.get(key);
            map.put(key, value instanceof Number ? (Object) dp(((Number) value).doubleValue(), density) : null);
        }
        return map;
    }

    /** Insets in pixels as insets in layout units. Null for null. */
    static Map<String, Object> insetsDp(Map<String, Object> insetsPx, double density) {
        if (insetsPx == null) return null;
        Map<String, Object> map = new HashMap<>();
        for (String key : new String[]{"top", "left", "bottom", "right"}) {
            Object value = insetsPx.get(key);
            map.put(key, value instanceof Number ? (Object) dp(((Number) value).doubleValue(), density) : null);
        }
        return map;
    }

    /**
     * The status bar in the form of iOS: hidden, and its rectangle in the window in layout units (no height
     * when it is hidden).
     */
    static Map<String, Object> statusBar(boolean visible, double topInsetPx, double windowWidthPx, double density) {
        Map<String, Object> map = new HashMap<>();
        map.put("hidden", !visible);
        Map<String, Object> frame = new HashMap<>();
        frame.put("x", 0.0);
        frame.put("y", 0.0);
        frame.put("width", dp(windowWidthPx, density));
        frame.put("height", visible ? dp(topInsetPx, density) : 0.0);
        map.put("frame", frame);
        map.put("heightPx", topInsetPx);
        return map;
    }

    private static Map<String, Object> size(double width, double height) {
        Map<String, Object> map = new HashMap<>();
        map.put("width", width);
        map.put("height", height);
        return map;
    }

    private static List<Object> rects(List<Rect> rects) {
        List<Object> list = new ArrayList<>();
        if (rects != null) {
            for (Rect rect : rects) {
                list.add(rect(rect));
            }
        }
        return list;
    }

    private static Map<String, Object> mode(Display.Mode mode) {
        if (mode == null) return null;
        Map<String, Object> map = new HashMap<>();
        map.put("modeId", (double) mode.getModeId());
        map.put("physicalWidth", (double) mode.getPhysicalWidth());
        map.put("physicalHeight", (double) mode.getPhysicalHeight());
        map.put("refreshRate", ScreenFactsReader.number(mode.getRefreshRate()));
        return map;
    }

    private static Map<String, Object> roundedCorner(RoundedCorner corner) {
        if (corner == null) return null;
        Map<String, Object> map = new HashMap<>();
        map.put("radius", (double) corner.getRadius());
        Point center = corner.getCenter();
        Map<String, Object> point = new HashMap<>();
        point.put("x", (double) center.x);
        point.put("y", (double) center.y);
        map.put("center", point);
        return map;
    }

    private static final String[] CORNER_NAMES = {"topLeft", "topRight", "bottomRight", "bottomLeft"};
    // RoundedCorner.POSITION_TOP_LEFT ... POSITION_BOTTOM_LEFT (API 31)
    private static final int[] CORNER_POSITIONS = {0, 1, 2, 3};

    /** The cutout of the display or of the window (API 28). */
    private static Map<String, Object> cutout(DisplayCutout cutout) {
        if (cutout == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null;
        Map<String, Object> map = new HashMap<>();
        map.put("safeInsets", insets(cutout.getSafeInsetLeft(), cutout.getSafeInsetTop(),
                cutout.getSafeInsetRight(), cutout.getSafeInsetBottom()));
        map.put("boundingRects", rects(cutout.getBoundingRects()));
        map.put("waterfallInsets", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? insets(cutout.getWaterfallInsets()) : null);
        // API 31: the outline of the cutout, as points (x, y, x, y, ...) along it
        List<Object> points = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                Path path = cutout.getCutoutPath();
                if (path != null) {
                    points = new ArrayList<>();
                    // (fraction, x, y) for each point; an error of at most half a pixel
                    float[] values = path.approximate(0.5f);
                    for (int index = 0; index + 2 < values.length && points.size() < CUTOUT_PATH_POINTS_MAX * 2; index += 3) {
                        points.add(ScreenFactsReader.number(values[index + 1]));
                        points.add(ScreenFactsReader.number(values[index + 2]));
                    }
                }
            } catch (RuntimeException ignored) {
                points = null;
            }
        }
        map.put("pathPoints", points);
        return map;
    }

    private static Map<String, Object> displayFacts(Display display, boolean useCache) {
        Map<String, Object> map = new HashMap<>();
        map.put("displayId", (double) display.getDisplayId());
        map.put("name", display.getName());
        map.put("state", (double) display.getState());
        map.put("rotation", (double) display.getRotation());
        map.put("flags", (double) display.getFlags());
        map.put("refreshRate", ScreenFactsReader.number(display.getRefreshRate()));
        map.put("isValid", display.isValid());
        map.put("isHdr", display.isHdr());
        map.put("isWideColorGamut", display.isWideColorGamut());
        map.put("mode", mode(display.getMode()));
        List<Object> modes = null;
        if (useCache) {
            synchronized (cachedModes) {
                modes = cachedModes.get(display.getDisplayId());
            }
        }
        if (modes == null) {
            modes = new ArrayList<>();
            for (Display.Mode mode : display.getSupportedModes()) {
                modes.add(mode(mode));
            }
            if (useCache) {
                synchronized (cachedModes) {
                    cachedModes.put(display.getDisplayId(), modes);
                }
            }
        }
        map.put("supportedModes", modes);
        map.put("cutoutPx", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? cutout(display.getCutout()) : null);
        Map<String, Object> corners = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            corners = new HashMap<>();
            for (int index = 0; index < CORNER_NAMES.length; index++) {
                corners.put(CORNER_NAMES[index], roundedCorner(display.getRoundedCorner(CORNER_POSITIONS[index])));
            }
        }
        map.put("roundedCornersPx", corners);
        return map;
    }

    private static Map<String, Object> insetsFacts(WindowInsets insets, String source) {
        if (insets == null) return null;
        Map<String, Object> map = new HashMap<>();
        map.put("source", source);
        map.put("isRound", insets.isRound());
        map.put("isConsumed", insets.isConsumed());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Map<String, Object> types = new HashMap<>();
            for (Map.Entry<String, Integer> entry : insetTypes().entrySet()) {
                int type = entry.getValue();
                Map<String, Object> facts = new HashMap<>();
                facts.put("insets", insets(insets.getInsets(type)));
                // the keyboard has no insets "when it is not visible"
                facts.put("insetsIgnoringVisibility", type == WindowInsets.Type.ime()
                        ? null : insets(insets.getInsetsIgnoringVisibility(type)));
                facts.put("visible", insets.isVisible(type));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                    facts.put("boundingRects", rects(insets.getBoundingRects(type)));
                } else {
                    facts.put("boundingRects", null);
                }
                types.put(entry.getKey(), facts);
            }
            map.put("types", types);
            // each bit of the type mask that has insets, also a bit that this build has no name for
            Map<String, Object> bits = new HashMap<>();
            for (int bit = 0; bit < 16; bit++) {
                Insets value = insets.getInsets(1 << bit);
                if (value != null && !Insets.NONE.equals(value)) {
                    bits.put(String.valueOf(1 << bit), insets(value));
                }
            }
            map.put("byTypeBit", bits);
            map.put("systemBarsAndCutout", insets(insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout())));
        } else {
            map.put("types", null);
            map.put("byTypeBit", null);
            map.put("systemBarsAndCutout", insets(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom()));
        }
        map.put("stableInsets", insets(insets.getStableInsetLeft(), insets.getStableInsetTop(),
                insets.getStableInsetRight(), insets.getStableInsetBottom()));
        map.put("cutout", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? cutout(insets.getDisplayCutout()) : null);
        Map<String, Object> corners = null;
        Object privacyIndicator = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            corners = new HashMap<>();
            for (int index = 0; index < CORNER_NAMES.length; index++) {
                corners.put(CORNER_NAMES[index], roundedCorner(insets.getRoundedCorner(CORNER_POSITIONS[index])));
            }
            privacyIndicator = rect(insets.getPrivacyIndicatorBounds());
        }
        map.put("roundedCorners", corners);
        map.put("privacyIndicatorBounds", privacyIndicator);
        Object frame = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            Size size = insets.getFrame();
            frame = size == null ? null : size(size.getWidth(), size.getHeight());
        }
        map.put("frame", frame);
        return map;
    }

    private static Map<String, Object> configurationFacts(Configuration configuration) {
        Map<String, Object> map = new HashMap<>();
        map.put("screenWidthDp", (double) configuration.screenWidthDp);
        map.put("screenHeightDp", (double) configuration.screenHeightDp);
        map.put("smallestScreenWidthDp", (double) configuration.smallestScreenWidthDp);
        map.put("densityDpi", (double) configuration.densityDpi);
        map.put("orientation", (double) configuration.orientation);
        map.put("screenLayout", (double) configuration.screenLayout);
        map.put("uiMode", (double) configuration.uiMode);
        map.put("colorMode", (double) configuration.colorMode);
        map.put("fontScale", ScreenFactsReader.number(configuration.fontScale));
        map.put("fontWeightAdjustment", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                ? (Object) (double) configuration.fontWeightAdjustment : null);
        map.put("keyboard", (double) configuration.keyboard);
        map.put("keyboardHidden", (double) configuration.keyboardHidden);
        map.put("hardKeyboardHidden", (double) configuration.hardKeyboardHidden);
        map.put("navigation", (double) configuration.navigation);
        map.put("touchscreen", (double) configuration.touchscreen);
        map.put("layoutDirection", (double) configuration.getLayoutDirection());
        map.put("isScreenRound", configuration.isScreenRound());
        map.put("isScreenWideColorGamut", configuration.isScreenWideColorGamut());
        map.put("isScreenHdr", configuration.isScreenHdr());
        map.put("isNightModeActive", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? (Object) configuration.isNightModeActive() : null);
        return map;
    }

    private static Map<String, Object> metricsFacts(DisplayMetrics metrics) {
        Map<String, Object> map = new HashMap<>();
        map.put("density", ScreenFactsReader.number(metrics.density));
        map.put("densityDpi", (double) metrics.densityDpi);
        map.put("scaledDensity", ScreenFactsReader.number(metrics.scaledDensity));
        map.put("xdpi", ScreenFactsReader.number(metrics.xdpi));
        map.put("ydpi", ScreenFactsReader.number(metrics.ydpi));
        map.put("widthPixels", (double) metrics.widthPixels);
        map.put("heightPixels", (double) metrics.heightPixels);
        return map;
    }

    private static synchronized Map<String, Object> deviceFacts() {
        if (cachedDevice != null) {
            return cachedDevice;
        }
        Map<String, Object> map = new HashMap<>();
        map.put("brand", Build.BRAND);
        map.put("manufacturer", Build.MANUFACTURER);
        map.put("model", Build.MODEL);
        map.put("device", Build.DEVICE);
        map.put("product", Build.PRODUCT);
        map.put("hardware", Build.HARDWARE);
        map.put("systemName", "Android");
        map.put("systemVersion", Build.VERSION.RELEASE);
        map.put("sdkInt", (double) Build.VERSION.SDK_INT);
        map.put("codename", Build.VERSION.CODENAME);
        cachedDevice = map;
        return map;
    }

    private static final String[] FEATURES = {
            "android.hardware.sensor.hinge_angle",
            "android.software.freeform_window_management",
            "android.software.picture_in_picture",
            "android.software.activities_on_secondary_displays",
            "android.hardware.type.pc",
            "android.hardware.type.watch",
            "android.hardware.type.television",
            "android.hardware.type.automotive",
            "android.hardware.touchscreen",
            "android.hardware.screen.portrait",
            "android.hardware.screen.landscape",
            "android.software.window_magnification",
    };

    private static synchronized Map<String, Object> featureFacts(Context context) {
        if (cachedFeatures != null) {
            return cachedFeatures;
        }
        Map<String, Object> map = new HashMap<>();
        PackageManager packages = context.getPackageManager();
        for (String feature : FEATURES) {
            map.put(feature, packages != null && packages.hasSystemFeature(feature));
        }
        if (packages != null) {
            cachedFeatures = map;
        }
        return map;
    }

    /**
     * The animation settings of the system (Settings.Global, public keys; "Remove animations" sets them to 0).
     * A scale is null when the setting has no value (the system then uses 1).
     */
    private static Map<String, Object> animationFacts(Context context) {
        Map<String, Object> map = new HashMap<>();
        String[][] settings = {
                {"animatorDurationScale", Settings.Global.ANIMATOR_DURATION_SCALE},
                {"transitionAnimationScale", Settings.Global.TRANSITION_ANIMATION_SCALE},
                {"windowAnimationScale", Settings.Global.WINDOW_ANIMATION_SCALE},
        };
        for (String[] setting : settings) {
            Object value = null;
            try {
                value = ScreenFactsReader.number(Settings.Global.getFloat(context.getContentResolver(), setting[1]));
            } catch (Settings.SettingNotFoundException | RuntimeException ignored) {
                value = null;
            }
            map.put(setting[0], value);
        }
        // false when the animator duration scale is 0 (API 26)
        map.put("areAnimatorsEnabled", ValueAnimator.areAnimatorsEnabled());
        return map;
    }

    private static Map<String, Object> powerFacts(Context context) {
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (power == null) return null;
        Map<String, Object> map = new HashMap<>();
        map.put("isPowerSaveMode", power.isPowerSaveMode());
        map.put("isInteractive", power.isInteractive());
        map.put("thermalStatus", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? (Object) (double) power.getCurrentThermalStatus() : null);
        return map;
    }

    /** What the existing layout classes of the app tell now. Read only: nothing is refreshed. */
    private static Map<String, Object> existingFacts(Context context) {
        Map<String, Object> map = new HashMap<>();
        AndroidWindowLayout.WindowState state = AndroidWindowLayout.currentWindowState();
        map.put("windowState", state == null ? null : state.toMap());
        map.put("isFoldCapable", AndroidWindowLayout.isFoldCapable(context));
        AndroidWindowLayoutMath.PhoneBox phoneBox = AndroidWindowLayout.phoneBox(context);
        map.put("foldLayout", phoneBox == null ? null : size(phoneBox.widthDp, phoneBox.heightDp));
        AndroidWindowLayoutMath.PhoneBox windowBox = AndroidWindowLayout.windowBox(context);
        map.put("windowLayout", windowBox == null ? null : size(windowBox.widthDp, windowBox.heightDp));
        Map<String, Object> safeArea = new HashMap<>();
        safeArea.put("statusBarHeightPx", (double) SafeAreaInsets.getStatusBarHeight());
        safeArea.put("navigationBarHeightPx", (double) SafeAreaInsets.getNavigationBarHeight());
        safeArea.put("hasVirtualNavigation", SafeAreaInsets.hasVirtualNavigation());
        map.put("safeAreaInsets", safeArea);
        return map;
    }

    private static Map<String, Object> hingeFacts(Context context, Float hingeAngle) {
        SensorManager sensors = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        Sensor sensor = sensors != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? sensors.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE) : null;
        if (sensor == null) {
            return null;
        }
        Map<String, Object> map = new HashMap<>();
        // 0 closed, 180 flat. Null until the sensor gave a value: the module listens to the sensor only while JS
        // listens and the app is in front.
        map.put("angleDegrees", hingeAngle == null ? null : ScreenFactsReader.number(hingeAngle));
        map.put("maximumRangeDegrees", ScreenFactsReader.number(sensor.getMaximumRange()));
        map.put("sensorName", sensor.getName());
        return map;
    }

    /**
     * The snapshot. `context` must not be an Activity (the existing layout classes take an Activity as
     * "the activity of the app"); `activity` is the current one, or null.
     */
    static Map<String, Object> build(Context context, Activity activity, Float hingeAngle, boolean useCache) {
        Map<String, Object> snapshot = new HashMap<>();
        snapshot.put("platform", "android");
        snapshot.put("unit", "dp");

        Context themed = activity != null ? activity : context;
        DisplayMetrics metrics = themed.getResources().getDisplayMetrics();
        double density = metrics.density;
        snapshot.put("density", ScreenFactsReader.number(metrics.density));
        snapshot.put("animation", animationFacts(context));
        snapshot.put("metrics", metricsFacts(metrics));
        snapshot.put("configuration", configurationFacts(themed.getResources().getConfiguration()));
        snapshot.put("device", deviceFacts());
        snapshot.put("features", featureFacts(context));
        snapshot.put("power", powerFacts(context));
        snapshot.put("hinge", hingeFacts(context, hingeAngle));
        snapshot.put("existing", existingFacts(context));

        // the display of the activity, and every display of the device
        DisplayManager displays = (DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE);
        Display display = null;
        if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                display = activity.getDisplay();
            } catch (RuntimeException ignored) {
                display = null;
            }
        }
        if (display == null && displays != null) {
            display = displays.getDisplay(Display.DEFAULT_DISPLAY);
        }
        List<Object> allDisplays = new ArrayList<>();
        if (displays != null) {
            for (Display other : displays.getDisplays()) {
                Map<String, Object> facts = new HashMap<>();
                facts.put("displayId", (double) other.getDisplayId());
                facts.put("name", other.getName());
                facts.put("state", (double) other.getState());
                facts.put("flags", (double) other.getFlags());
                facts.put("rotation", (double) other.getRotation());
                facts.put("mode", mode(other.getMode()));
                allDisplays.add(facts);
            }
        }
        snapshot.put("displays", allDisplays);

        Map<String, Object> screen = display == null ? new HashMap<>() : displayFacts(display, useCache);
        screen.put("scale", ScreenFactsReader.number(metrics.density));
        Display.Mode displayMode = display == null ? null : display.getMode();
        screen.put("nativeBoundsPx", displayMode == null ? null
                : rect(new Rect(0, 0, displayMode.getPhysicalWidth(), displayMode.getPhysicalHeight())));
        screen.put("bounds", null);
        screen.put("boundsPx", null);
        double windowWidthPx = metrics.widthPixels;

        Map<String, Object> window = null;
        WindowInsets insets = null;
        String insetsSource = null;
        if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
            window = new HashMap<>();
            Window activityWindow = activity.getWindow();
            View decor = activityWindow == null ? null : activityWindow.peekDecorView();
            WindowMetrics current = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowManager manager = activity.getWindowManager();
                current = manager.getCurrentWindowMetrics();
                // The rectangle of the system: the window on its display, in pixels.
                window.put("boundsPx", rect(current.getBounds()));
                // The size of the window in layout units, from 0, 0: the same as on iOS (UIView.bounds). The place
                // of the window is in frameOnScreen on both platforms.
                window.put("bounds", rectDp(rect(new Rect(0, 0, current.getBounds().width(), current.getBounds().height())), density));
                windowWidthPx = current.getBounds().width();
                Rect maximum = manager.getMaximumWindowMetrics().getBounds();
                window.put("maximumBoundsPx", rect(maximum));
                // the area the system can give a window of the app: the display, in the rotation of now
                screen.put("boundsPx", rect(maximum));
                screen.put("bounds", rectDp(rect(maximum), density));
                window.put("metricsDensity", Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                        ? ScreenFactsReader.number(current.getDensity()) : null);
            } else {
                window.put("boundsPx", null);
                window.put("bounds", null);
                window.put("maximumBoundsPx", null);
                window.put("metricsDensity", null);
            }
            if (decor != null && decor.isAttachedToWindow()) {
                int[] location = new int[2];
                decor.getLocationOnScreen(location);
                Rect visible = new Rect();
                decor.getWindowVisibleDisplayFrame(visible);
                Map<String, Object> onScreen = rect(new Rect(location[0], location[1],
                        location[0] + decor.getWidth(), location[1] + decor.getHeight()));
                // the window (its decor view) in the coordinates of the screen
                window.put("frameOnScreenPx", onScreen);
                window.put("frameOnScreen", rectDp(onScreen, density));
                window.put("visibleDisplayFramePx", rect(visible));
                window.put("layoutDirection", (double) decor.getLayoutDirection());
                insets = decor.getRootWindowInsets();
                insetsSource = "rootWindowInsets";
            } else {
                window.put("frameOnScreenPx", null);
                window.put("frameOnScreen", null);
                window.put("visibleDisplayFramePx", null);
                window.put("layoutDirection", null);
            }
            if (insets == null && current != null) {
                insets = current.getWindowInsets();
                insetsSource = "windowMetrics";
            }
            window.put("isInMultiWindowMode", activity.isInMultiWindowMode());
            window.put("isInPictureInPictureMode", activity.isInPictureInPictureMode());
            window.put("requestedOrientation", (double) activity.getRequestedOrientation());
            WindowManager.LayoutParams attributes = activityWindow == null ? null : activityWindow.getAttributes();
            window.put("softInputMode", attributes == null ? null : (Object) (double) attributes.softInputMode);
            window.put("layoutInDisplayCutoutMode", attributes == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P
                    ? null : (Object) (double) attributes.layoutInDisplayCutoutMode);
        }
        Map<String, Object> insetsFacts = insetsFacts(insets, insetsSource);
        if (window != null) {
            // the same form as iOS: the system bars and the cutout together
            @SuppressWarnings("unchecked")
            Map<String, Object> safeAreaPx = insetsFacts == null ? null
                    : (Map<String, Object>) insetsFacts.get("systemBarsAndCutout");
            window.put("safeAreaInsetsPx", safeAreaPx);
            window.put("safeAreaInsets", insetsDp(safeAreaPx, density));
        }
        snapshot.put("window", window);
        snapshot.put("insetsPx", insetsFacts);
        snapshot.put("screen", screen);

        Map<String, Object> statusBar = null;
        if (insets != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            statusBar = statusBar(insets.isVisible(WindowInsets.Type.statusBars()),
                    insets.getInsets(WindowInsets.Type.statusBars()).top, windowWidthPx, density);
        }
        snapshot.put("statusBar", statusBar);
        return snapshot;
    }

    /**
     * One view: its rectangle in its window and on the screen, and the part of each side that the safe area of
     * the window (system bars and cutout) covers. Layout units. UI thread.
     */
    static Map<String, Object> measure(View view) {
        Map<String, Object> map = new HashMap<>();
        map.put("found", view != null);
        if (view == null) {
            return map;
        }
        boolean attached = view.isAttachedToWindow();
        map.put("attached", attached);
        double density = view.getResources().getDisplayMetrics().density;
        View root = view.getRootView();
        if (!attached || root == null) {
            map.put("frameInWindow", null);
            map.put("frameOnScreen", null);
            map.put("safeAreaInsets", null);
            map.put("windowBounds", null);
            return map;
        }
        int[] inWindow = new int[2];
        int[] onScreen = new int[2];
        view.getLocationInWindow(inWindow);
        view.getLocationOnScreen(onScreen);
        int width = view.getWidth();
        int height = view.getHeight();
        map.put("frameInWindow", rectDp(rect(new Rect(inWindow[0], inWindow[1], inWindow[0] + width, inWindow[1] + height)), density));
        map.put("frameOnScreen", rectDp(rect(new Rect(onScreen[0], onScreen[1], onScreen[0] + width, onScreen[1] + height)), density));
        map.put("windowBounds", rectDp(rect(new Rect(0, 0, root.getWidth(), root.getHeight())), density));
        WindowInsets insets = view.getRootWindowInsets();
        Map<String, Object> safeArea = null;
        if (insets != null) {
            int left;
            int top;
            int right;
            int bottom;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                left = safe.left;
                top = safe.top;
                right = safe.right;
                bottom = safe.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }
            safeArea = insetsDp(overlap(left, top, right, bottom, inWindow[0], inWindow[1], width, height,
                    root.getWidth(), root.getHeight()), density);
        }
        map.put("safeAreaInsets", safeArea);
        return map;
    }

    /**
     * The part of a view, on each side, that the insets of its window cover (as UIView.safeAreaInsets on iOS):
     * the view is at (x, y) in a window of windowWidth x windowHeight. Pixels in, pixels out. A side is never
     * negative and never more than the inset of the window; a view outside the window has none.
     */
    static Map<String, Object> overlap(int insetLeft, int insetTop, int insetRight, int insetBottom,
                                       int x, int y, int width, int height, int windowWidth, int windowHeight) {
        if (x >= windowWidth || y >= windowHeight || x + width <= 0 || y + height <= 0) {
            return insets(0, 0, 0, 0);
        }
        return insets(
                Math.max(0, Math.min(insetLeft, insetLeft - x)),
                Math.max(0, Math.min(insetTop, insetTop - y)),
                Math.max(0, Math.min(insetRight, insetRight - (windowWidth - (x + width)))),
                Math.max(0, Math.min(insetBottom, insetBottom - (windowHeight - (y + height)))));
    }
}
