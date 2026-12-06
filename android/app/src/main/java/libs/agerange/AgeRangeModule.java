package libs.agerange;

import android.app.Activity;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.module.annotations.ReactModule;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.play.agesignals.AgeSignalsAccessRequest;
import com.google.android.play.agesignals.AgeSignalsManagerFactory;

import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The age range of the user for JS: isAvailable, requestAgeRange (docs/age-range.md), through the Play Age
 * Signals API. The constructor only keeps the context: nothing else runs until JS calls a method.
 *
 * requestAgeRange resolves { status: "shared" | "declined" | "notAvailable", ... } and rejects with an error
 * value as its code (INVALID_OPTIONS, IN_PROGRESS, NO_SCREEN, NETWORK, FAILED).
 *
 * The answer goes to JS and that is all: not stored, not logged, not sent anywhere.
 */
@ReactModule(name = AgeRangeModule.NAME)
public class AgeRangeModule extends ReactContextBaseJavaModule {
    public static final String NAME = "AgeRangeModule";

    // One request at a time, for all module objects. The value is the module object that has the request: a
    // reload of JS ends that object, and its request then does not block the new JS side.
    private static final AtomicReference<Object> open = new AtomicReference<>(null);

    private final ReactApplicationContext reactContext;

    public AgeRangeModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @Override
    public void invalidate() {
        // only the request that this object started
        open.compareAndSet(this, null);
        super.invalidate();
    }

    /** Google Play services is on the device and can be used. No question to the user, no network. */
    @ReactMethod
    public void isAvailable(Promise promise) {
        boolean available;
        try {
            available = GoogleApiAvailability.getInstance()
                    .isGooglePlayServicesAvailable(reactContext) == ConnectionResult.SUCCESS;
        } catch (Throwable error) {
            available = false;
        }
        promise.resolve(available);
    }

    /** options: { ageGates: number[] }. Google Play has its own ranges, so the ages are checked and not sent. */
    @ReactMethod
    public void requestAgeRange(ReadableMap options, Promise promise) {
        try {
            if (options != null && options.hasKey("ageGates") && options.getType("ageGates") != ReadableType.Null) {
                if (options.getType("ageGates") != ReadableType.Array) {
                    throw new IllegalArgumentException("ageGates must have 1 to " + AgeRangeValues.MAX_GATES + " ages");
                }
                AgeRangeValues.gates(options.getArray("ageGates").toArrayList());
            }
        } catch (IllegalArgumentException error) {
            promise.reject(AgeRangeOutcome.ERROR_INVALID_OPTIONS, error.getMessage());
            return;
        } catch (Throwable error) {
            promise.reject(AgeRangeOutcome.ERROR_INVALID_OPTIONS, "The options are not valid");
            return;
        }

        // A device without Google Play services (for example a phone with other mobile services) has no Play
        // Store to ask: the answer is given here and no code of the Google library runs.
        if (playServicesMissing()) {
            settle(promise, AgeRangeOutcome.notAvailable(AgeRangeOutcome.REASON_NO_STORE));
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            promise.reject(AgeRangeOutcome.ERROR_NO_SCREEN, "No screen of the app is in front");
            return;
        }
        if (!open.compareAndSet(null, this)) {
            promise.reject(AgeRangeOutcome.ERROR_IN_PROGRESS, "Another age range request is open");
            return;
        }

        final Object owner = this;
        final AgeRangeFlow.Callback finish = outcome -> {
            open.compareAndSet(owner, null);
            settle(promise, outcome);
        };
        UiThreadUtil.runOnUiThread(() -> {
            try {
                AgeRangeFlow.run(
                        AgeSignalsManagerFactory.create(reactContext.getApplicationContext()),
                        AgeSignalsAccessRequest.builder().setActivity(activity).build(),
                        // the callbacks of Google Play: on the main thread
                        UiThreadUtil::runOnUiThread,
                        finish);
            } catch (Throwable error) {
                finish.done(AgeRangeFlow.fromThrowable(error));
            }
        });
    }

    /** Not on the device, switched off, or not the real one. "Too old" is not missing: Google Play says so itself. */
    private boolean playServicesMissing() {
        try {
            return AgeRangeValues.playServicesMissing(
                    GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(reactContext));
        } catch (Throwable error) {
            return true;
        }
    }

    private static void settle(Promise promise, AgeRangeOutcome outcome) {
        if (outcome.isFailure()) {
            promise.reject(outcome.errorCode, outcome.errorMessage);
            return;
        }
        WritableMap result = Arguments.createMap();
        for (Map.Entry<String, Object> entry : outcome.toMap().entrySet()) {
            Object value = entry.getValue();
            if (value instanceof Integer) {
                result.putInt(entry.getKey(), (Integer) value);
            } else {
                result.putString(entry.getKey(), String.valueOf(value));
            }
        }
        promise.resolve(result);
    }
}
