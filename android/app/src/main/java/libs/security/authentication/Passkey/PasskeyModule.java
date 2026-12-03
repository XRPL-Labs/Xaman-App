package libs.security.authentication.Passkey;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.module.annotations.ReactModule;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;

import java.util.concurrent.Executor;

/**
 * Passkeys for JS: isSupported, isPrfSupported, isLargeBlobSupported, create, get, cancel (docs/passkeys.md).
 * WebAuthn JSON in and out, through Credential Manager. The constructor only keeps the context: nothing else runs until JS
 * calls a method.
 *
 * The passkey provider reads the whole request (also the extensions and authenticatorAttachment) and decides what
 * it can do: this module passes the JSON on and the answer back, unchanged.
 *
 * A rejection has the error value as its code. When Credential Manager gave the error, its raw values are in
 * userInfo ({ platform: "android", type, message }), so that JS can correct the error value. When the module
 * itself ended the request (cancel, the time limit), userInfo has endedBy "module" and JS keeps the value.
 *
 * Only the callback methods of Credential Manager (createCredentialAsync, getCredentialAsync) are used. Its suspend
 * methods need a newer kotlinx-coroutines than the 1.5.2 this app pins for the Tangem SDK.
 */
@ReactModule(name = PasskeyModule.NAME)
public class PasskeyModule extends ReactContextBaseJavaModule {
    public static final String NAME = "PasskeyModule";

    // Passkeys: Android 9. Android 9 to 13 go through Google Play services, Android 14 and later through the system.
    private static final int MIN_SDK = Build.VERSION_CODES.P;
    private static final int FRAMEWORK_SDK = 34;
    // The Google Play services version from which androidx.credentials uses it (CredentialProviderPlayServicesImpl)
    private static final int MIN_PLAY_SERVICES_VERSION = 230815045;

    // how long the system gets to answer after the module asked it to close the sheet
    private static final long CLOSE_GRACE_MS = 1000;

    private final ReactApplicationContext reactContext;
    private final Executor callbackExecutor = UiThreadUtil::runOnUiThread;
    // The open request: one at a time, answered once. One for the app, not one per module instance: a reload of JS
    // makes a new module, and a sheet of the old one can still be on the screen.
    private static final PasskeyRequestSlot slot = new PasskeyRequestSlot();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public PasskeyModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
    }

    /** The promise of a request as the answer of the slot. */
    private static PasskeyRequestSlot.Answer answer(final Promise promise) {
        return new PasskeyRequestSlot.Answer() {
            @Override
            public void resolve(String response) {
                promise.resolve(response);
            }

            @Override
            public void reject(String code, String message, Object raw, boolean byModule) {
                WritableMap values = raw instanceof WritableMap ? (WritableMap) raw : null;
                if (byModule) {
                    // the module decided this error value: JS must not read another one from the raw values
                    if (values == null) {
                        values = Arguments.createMap();
                        values.putString("platform", "android");
                    }
                    values.putString("endedBy", "module");
                }
                if (values != null) {
                    promise.reject(code, message, values);
                } else {
                    promise.reject(code, message);
                }
            }
        };
    }

    /**
     * True when requests go to the Credential Manager of the system (Android 14 and later). The system closes its
     * sheet when the request is cancelled. On Android 9 to 13 the requests go to Google Play services, whose sheet
     * the app cannot close: androidx.credentials 1.3.0 only looks at the cancellation signal before it starts and
     * before it gives the result, and then drops the result.
     */
    private boolean systemCredentialManager() {
        try {
            return Build.VERSION.SDK_INT >= FRAMEWORK_SDK && reactContext.getSystemService("credential") != null;
        } catch (Throwable e) {
            return false;
        }
    }

    /**
     * Ends a request from the module's side (cancel(), the time limit). The value is one of
     * PasskeyRequestSlot.ENDED / FORCED / CANNOT_CLOSE / NOTHING_OPEN (see PasskeyRequestSlot.end).
     *
     * Android 14 and later: the system closes its sheet and answers; when no answer comes the request is answered
     * after a short time. Android 9 to 13: the sheet is the one of Google Play services and the app cannot close
     * it. Without force the request stays open (no result is lost). With force the request is answered now and the
     * slot is free; the sheet stays on the screen and a result that comes later is dropped.
     */
    private String end(PasskeyRequestSlot.Pending pending, String code, String message, boolean force) {
        return slot.end(pending, code, message, force, task -> later(pending, task, CLOSE_GRACE_MS));
    }

    /** A timer of one request. It is stopped when the request has its answer, so that it keeps nothing alive. */
    private void later(final PasskeyRequestSlot.Pending pending, final Runnable task, long delayMs) {
        mainHandler.postDelayed(task, delayMs);
        pending.whenSettled(() -> mainHandler.removeCallbacks(task));
    }

    /**
     * A reload of JS ends this module. The promise of an open request then has nobody to answer: where the system
     * can close its sheet (Android 14 and later) it is closed and the request is ended now. On Android 9 to 13
     * the sheet stays, and the request stays the open one until the sheet ends (the new JS gets IN_PROGRESS, and
     * can end it with a forced cancel): no second sheet can start over the first.
     */
    @Override
    public void invalidate() {
        // only the request that this instance started: the new JS side can have one of its own by now
        slot.abandon(slot.currentOf(this), PasskeyErrors.CANCELLED, "The app reloaded");
        super.invalidate();
    }

    private static boolean flag(ReadableMap map, String key) {
        return map != null && map.hasKey(key) && map.getType(key) == ReadableType.Boolean && map.getBoolean(key);
    }

    /** The time limit JS gave ("timeoutMs" of the settings), or 0. */
    private static long timeoutMs(ReadableMap settings) {
        if (settings == null || !settings.hasKey("timeoutMs") || settings.getType("timeoutMs") != ReadableType.Number) {
            return 0;
        }
        return PasskeyRequestSlot.timeLimit(settings.getDouble("timeoutMs"));
    }

    /** The time limit acts on its own request only. "forceTimeout": see end(). */
    private void startTimeLimit(final PasskeyRequestSlot.Pending pending, ReadableMap settings) {
        final long timeoutMs = timeoutMs(settings);
        if (timeoutMs <= 0) {
            return;
        }
        final boolean force = flag(settings, "forceTimeout");
        later(pending, () -> end(pending, PasskeyErrors.TIMED_OUT, "No answer within the time limit", force), timeoutMs);
    }

    /** The signal of one request, when the system can close its sheet on it (Android 14 and later); else null. */
    private CancellationSignal closeSignal(final PasskeyRequestSlot.Pending pending) {
        if (!systemCredentialManager()) {
            return null;
        }
        final CancellationSignal signal = new CancellationSignal();
        pending.setCloser(signal::cancel);
        return signal;
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    private boolean supported() {
        if (Build.VERSION.SDK_INT < MIN_SDK) {
            return false;
        }
        try {
            if (Build.VERSION.SDK_INT >= FRAMEWORK_SDK && reactContext.getSystemService("credential") != null) {
                return true;
            }
            return GoogleApiAvailability.getInstance()
                    .isGooglePlayServicesAvailable(reactContext, MIN_PLAY_SERVICES_VERSION) == ConnectionResult.SUCCESS;
        } catch (Throwable e) {
            return false;
        }
    }

    @ReactMethod
    public void isSupported(Promise promise) {
        promise.resolve(supported());
    }

    /**
     * On Android the passkey provider (for example Google Password Manager) decides about the PRF extension, not the
     * system version. True means "ask": the answer is clientExtensionResults.prf of the result.
     */
    @ReactMethod
    public void isPrfSupported(Promise promise) {
        promise.resolve(supported());
    }

    /**
     * As for PRF: the passkey provider decides. The answer is clientExtensionResults.largeBlob of the result.
     */
    @ReactMethod
    public void isLargeBlobSupported(Promise promise) {
        promise.resolve(supported());
    }

    /**
     * settings: { timeoutMs: number, forceTimeout: boolean } (see end()). Which authenticator makes the passkey
     * follows from the request itself (authenticatorSelection.authenticatorAttachment), which the JS wrapper sets.
     */
    @ReactMethod
    public void create(String requestJson, ReadableMap settings, Promise promise) {
        if (!supported()) {
            promise.reject(PasskeyErrors.NOT_SUPPORTED, "Passkeys need Android 9 or later with a passkey provider");
            return;
        }

        final CreatePublicKeyCredentialRequest create;
        try {
            create = new CreatePublicKeyCredentialRequest(requestJson == null ? "" : requestJson);
        } catch (Throwable e) {
            promise.reject(PasskeyErrors.INVALID_OPTIONS, describe("The options cannot be read", e), raw(null, e));
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject(PasskeyErrors.FAILED, "No activity to show the passkey sheet in");
            return;
        }
        final PasskeyRequestSlot.Pending request = slot.begin(answer(promise), this);
        if (request == null) {
            promise.reject(PasskeyErrors.IN_PROGRESS, "Another passkey request is open");
            return;
        }

        final CancellationSignal signal = closeSignal(request);
        try {
            CredentialManager.create(reactContext).createCredentialAsync(
                    activity,
                    create,
                    signal,
                    callbackExecutor,
                    new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                        @Override
                        public void onResult(CreateCredentialResponse response) {
                            if (response instanceof CreatePublicKeyCredentialResponse) {
                                slot.resolve(request,
                                        ((CreatePublicKeyCredentialResponse) response).getRegistrationResponseJson());
                            } else {
                                slot.reject(request, PasskeyErrors.FAILED,
                                        "The provider gave another kind of credential", null);
                            }
                        }

                        @Override
                        public void onError(@NonNull CreateCredentialException e) {
                            slot.reject(request,
                                    PasskeyErrors.fromError(e.getType(), e.getMessage()),
                                    describe(e.getType(), e),
                                    raw(e.getType(), e));
                        }
                    }
            );
            startTimeLimit(request, settings);
        } catch (Throwable e) {
            slot.reject(request, PasskeyErrors.FAILED, describe(null, e), raw(null, e));
        }
    }

    /**
     * settings: { preferImmediatelyAvailable: boolean, timeoutMs: number, forceTimeout: boolean }. "authenticators" is not used on
     * Android: the sheet of the provider offers what the provider has.
     */
    @ReactMethod
    public void get(String requestJson, ReadableMap settings, Promise promise) {
        final boolean preferImmediatelyAvailable = flag(settings, "preferImmediatelyAvailable");

        if (!supported()) {
            promise.reject(PasskeyErrors.NOT_SUPPORTED, "Passkeys need Android 9 or later with a passkey provider");
            return;
        }

        final GetCredentialRequest get;
        try {
            get = new GetCredentialRequest.Builder()
                    .addCredentialOption(new GetPublicKeyCredentialOption(requestJson == null ? "" : requestJson))
                    .setPreferImmediatelyAvailableCredentials(preferImmediatelyAvailable)
                    .build();
        } catch (Throwable e) {
            promise.reject(PasskeyErrors.INVALID_OPTIONS, describe("The options cannot be read", e), raw(null, e));
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject(PasskeyErrors.FAILED, "No activity to show the passkey sheet in");
            return;
        }
        final PasskeyRequestSlot.Pending request = slot.begin(answer(promise), this);
        if (request == null) {
            promise.reject(PasskeyErrors.IN_PROGRESS, "Another passkey request is open");
            return;
        }

        final CancellationSignal signal = closeSignal(request);
        try {
            CredentialManager.create(reactContext).getCredentialAsync(
                    (Context) activity,
                    get,
                    signal,
                    callbackExecutor,
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse response) {
                            Credential credential = response.getCredential();
                            if (credential instanceof PublicKeyCredential) {
                                slot.resolve(request, ((PublicKeyCredential) credential).getAuthenticationResponseJson());
                            } else {
                                slot.reject(request, PasskeyErrors.FAILED,
                                        "The provider gave another kind of credential", null);
                            }
                        }

                        @Override
                        public void onError(@NonNull GetCredentialException e) {
                            slot.reject(request,
                                    PasskeyErrors.fromError(e.getType(), e.getMessage()),
                                    describe(e.getType(), e),
                                    raw(e.getType(), e));
                        }
                    }
            );
            startTimeLimit(request, settings);
        } catch (Throwable e) {
            slot.reject(request, PasskeyErrors.FAILED, describe(null, e), raw(null, e));
        }
    }

    /**
     * End the open create or get; that call then ends with CANCELLED. options: { force: boolean }.
     * Resolves what was done:
     *   "ENDED"         the system closes its sheet (Android 14 and later); the request also ends when the system
     *                   does not answer
     *   "CANNOT_CLOSE"  Android 9 to 13 without force: the sheet is the one of Google Play services, the app
     *                   cannot close it, and the request stays open until the user ends the sheet (so that a
     *                   passkey the user makes in it is not lost)
     *   "FORCED"        Android 9 to 13 with force: the request is ended now and the next one can start; the
     *                   sheet stays on the screen and what the user does in it after this is lost
     *   "NOTHING_OPEN"  no open request
     */
    @ReactMethod
    public void cancel(ReadableMap options, Promise promise) {
        promise.resolve(end(slot.current(), PasskeyErrors.CANCELLED, "Cancelled by the app", flag(options, "force")));
    }

    /**
     * The raw values of an error, for JS (the "native" field of a PasskeyError):
     * { platform: "android", type?, message?, class, causes?: [{ class, message? }], endedBy?: "module" }
     * type is the type of a Credential Manager exception; it is not there for another exception.
     */
    private static WritableMap raw(String type, Throwable e) {
        WritableMap map = Arguments.createMap();
        map.putString("platform", "android");
        if (type != null) {
            map.putString("type", type);
        }
        if (e != null) {
            map.putString("class", e.getClass().getName());
            if (e.getMessage() != null) {
                map.putString("message", cut(e.getMessage()));
            }
            WritableArray causes = Arguments.createArray();
            Throwable cause = e.getCause();
            for (int depth = 0; cause != null && depth < 5; depth++) {
                WritableMap entry = Arguments.createMap();
                entry.putString("class", cause.getClass().getName());
                if (cause.getMessage() != null) {
                    entry.putString("message", cut(cause.getMessage()));
                }
                causes.pushMap(entry);
                cause = cause.getCause();
            }
            if (causes.size() > 0) {
                map.putArray("causes", causes);
            }
        }
        return map;
    }

    private static String cut(String text) {
        return text.length() > 500 ? text.substring(0, 500) + "…" : text;
    }

    private static String describe(String type, Throwable e) {
        String message = e.getMessage();
        String name = type != null ? type : e.getClass().getSimpleName();
        return message == null || message.isEmpty() ? name : name + ": " + message;
    }
}
