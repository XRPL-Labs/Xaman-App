package libs.ui;

import android.app.Activity;
import android.graphics.Rect;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;

import androidx.core.view.ViewCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.UIManagerHelper;
import com.facebook.react.uimanager.ViewGroupManager;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.uimanager.events.Event;
import com.facebook.react.uimanager.events.EventDispatcher;
import com.facebook.react.views.view.ReactViewGroup;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/** Listen on the passcode pad without taking focus away from its Tab/Enter buttons. */
public class PinPadViewManager extends ViewGroupManager<PinPadViewManager.PinPad> {
    static final class PinPad extends ReactViewGroup {
        boolean lockScreen;

        PinPad(ThemedReactContext context) {
            super(context);
        }
    }

    private static final String EVENT = "topPinKey";
    private final ViewCompat.OnUnhandledKeyEventListenerCompat listener = this::onKey;

    @Override public String getName() {
        return "XamanPinPadView";
    }

    @Override protected PinPad createViewInstance(ThemedReactContext context) {
        return new PinPad(context);
    }

    @Override public Map<String, Object> getExportedCustomDirectEventTypeConstants() {
        Map<String, Object> events = super.getExportedCustomDirectEventTypeConstants();
        if (events == null) events = new HashMap<>();
        events.put(EVENT, Collections.singletonMap("registrationName", "onPinKey"));
        return events;
    }

    @ReactProp(name = "lockScreen")
    public void setLockScreen(PinPad pad, boolean lockScreen) {
        pad.lockScreen = lockScreen;
    }

    @ReactProp(name = "onPinKey")
    public void setOnPinKey(ReactViewGroup pad, boolean enabled) {
        if (enabled) ViewCompat.addOnUnhandledKeyEventListener(pad, listener);
        else ViewCompat.removeOnUnhandledKeyEventListener(pad, listener);
    }

    static boolean canReceiveKey(View pad) {
        if (!pad.hasWindowFocus() || !pad.isShown() || !pad.isEnabled()
                || pad.getWindowVisibility() != View.VISIBLE || !pad.getGlobalVisibleRect(new Rect())) {
            return false;
        }
        View focus = pad.getRootView().findFocus();
        if (focus != null && focus.onCheckIsTextEditor()) return false;

        // Navigation keeps the screen underneath an alert visible while blocking its descendants.
        for (View view = pad; view != null; ) {
            if (view.getAlpha() <= 0.01f
                    || view.getImportantForAccessibility() == View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                    || (view instanceof ViewGroup && ((ViewGroup) view).getDescendantFocusability()
                            == ViewGroup.FOCUS_BLOCK_DESCENDANTS)) {
                return false;
            }
            ViewParent parent = view.getParent();
            view = parent instanceof View ? (View) parent : null;
        }
        return true;
    }

    private boolean onKey(View pad, KeyEvent event) {
        if (!canReceiveKey(pad)) return false;
        String key = PinPadKey.translate(event.getSource(), event.getAction(), event.getRepeatCount(),
                event.getFlags(), event.getMetaState(), event.getKeyCode(), event.getUnicodeChar());
        if (key == null) return false;

        ThemedReactContext context = (ThemedReactContext) pad.getContext();
        EventDispatcher dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, pad.getId());
        if (dispatcher == null) return false;
        if (((PinPad) pad).lockScreen && !"Backspace".equals(key)) {
            Activity activity = context.getCurrentActivity();
            if (activity instanceof PostUnlockKeys.Host) {
                ((PostUnlockKeys.Host) activity).postUnlockKeys().onDigit(pad, event);
            }
        }
        dispatcher.dispatchEvent(new PinKeyEvent(pad, key));
        return true;
    }

    private static final class PinKeyEvent extends Event<PinKeyEvent> {
        private final String key;

        PinKeyEvent(View pad, String key) {
            super(UIManagerHelper.getSurfaceId(pad), pad.getId());
            this.key = key;
        }

        @Override public String getEventName() { return EVENT; }

        @Override public boolean canCoalesce() { return false; }

        @Override protected WritableMap getEventData() {
            WritableMap data = Arguments.createMap();
            data.putString("key", key);
            return data;
        }
    }
}
