package libs.security.vault.store;

import android.app.Activity;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.fragment.app.Fragment;
import androidx.fragment.app.FragmentActivity;
import androidx.fragment.app.FragmentManager;
import androidx.lifecycle.Lifecycle;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.UiThreadUtil;

import libs.security.authentication.SystemPrompt;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The system prompt for a device authentication (biometrics or the device credential), for an item or a
 * hardware-bound key of the vault store that needs it (docs/vault-store.md).
 *
 * After a success the Keystore lets the key work for VaultStoreAndroid.AUTH_VALIDITY_SECONDS.
 * Nothing is kept between calls: the one listener (of the fragment of the prompt) is there only while the
 * prompt of a call shows.
 */
public final class DeviceAuthentication {
    private DeviceAuthentication() {
    }

    public interface Result {
        /** @param code null after a successful authentication, else AUTH_CANCELLED, AUTH_FAILED or AUTH_NOT_AVAILABLE */
        void done(String code, int systemCode, String systemMessage);
    }

    static String codeFor(int biometricError) {
        switch (biometricError) {
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
            case BiometricPrompt.ERROR_CANCELED:
                return VaultStoreCore.AUTH_CANCELLED;
            case BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL:
            case BiometricPrompt.ERROR_NO_BIOMETRICS:
            case BiometricPrompt.ERROR_HW_NOT_PRESENT:
                return VaultStoreCore.AUTH_NOT_AVAILABLE;
            default:
                return VaultStoreCore.AUTH_FAILED;
        }
    }

    static int authenticators() {
        // "biometrics or the device credential". Before Android 11 the strong class cannot be mixed with the
        // device credential in one prompt, so the prompt also takes a biometric of the weak class there (a face
        // unlock without secure hardware). That one does not open a Keystore key: the call then rejects with
        // AUTH_FAILED after the prompt, and the user must use the device credential or a fingerprint.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                : BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    /** The value of Result.done when the prompt went away and gave no result (see authenticate). */
    public static final String ENDED_WITHOUT_RESULT = "ENDED_WITHOUT_RESULT";

    // The tag that androidx.biometric 1.1.0 gives its fragment (BiometricPrompt.BIOMETRIC_FRAGMENT_TAG, private).
    // Used only to see that the prompt of this call went away. VaultStoreCoreTest fails when the library has
    // another value.
    static final String PROMPT_FRAGMENT_TAG = "androidx.biometric.BiometricFragment";

    private static final long ENDED_GRACE_MS = 1000;
    // after the Activity went away: how often to look for the new one (once each ENDED_GRACE_MS)
    private static final int NEW_ACTIVITY_TRIES = 6;
    // a prompt that gave no result and whose end was not seen: the caller is not left waiting for ever
    private static final long PROMPT_LIMIT_MS = 10 * 60 * 1000;

    /** One prompt: its result goes to the caller once, from the callback, the watch or the time limit. */
    private static final class Attempt {
        final ReactApplicationContext context;
        final Result result;
        final AtomicBoolean settled = new AtomicBoolean(false);
        final Handler handler = new Handler(Looper.getMainLooper());
        FragmentManager watched;
        FragmentManager.FragmentLifecycleCallbacks watch;
        int newActivityTries;
        // this attempt took the prompt flag of the Activity (SystemPrompt)
        boolean holdsPrompt;

        Attempt(ReactApplicationContext context, Result result) {
            this.context = context;
            this.result = result;
        }

        void settle(String code, int systemCode, String systemMessage) {
            if (settled.compareAndSet(false, true)) {
                stopWatch();
                handler.removeCallbacksAndMessages(null);
                // the flag of the Activity's prompt goes back before the caller hears the result
                if (holdsPrompt) {
                    holdsPrompt = false;
                    SystemPrompt.release(SystemPrompt.Owner.VAULT_STORE);
                }
                result.done(code, systemCode, systemMessage);
            }
        }

        void stopWatch() {
            if (watch != null && watched != null) {
                watched.unregisterFragmentLifecycleCallbacks(watch);
            }
            watch = null;
            watched = null;
        }

        /** Watches the fragment of the prompt on this Activity: when it goes away, the prompt ended. */
        void watch(FragmentActivity activity) {
            stopWatch();
            watched = activity.getSupportFragmentManager();
            watch = new FragmentManager.FragmentLifecycleCallbacks() {
                @Override
                public void onFragmentDetached(@NonNull FragmentManager manager, @NonNull Fragment fragment) {
                    if (!PROMPT_FRAGMENT_TAG.equals(fragment.getTag())) {
                        return;
                    }
                    stopWatch();
                    // a result that is on its way comes first
                    handler.postDelayed(Attempt.this::afterDetach, ENDED_GRACE_MS);
                }
            };
            watched.registerFragmentLifecycleCallbacks(watch, false);
        }

        private static boolean showsPrompt(FragmentActivity activity) {
            Fragment fragment = activity.getSupportFragmentManager().findFragmentByTag(PROMPT_FRAGMENT_TAG);
            return fragment != null && fragment.isAdded() && !fragment.isRemoving();
        }

        void afterDetach() {
            if (settled.get()) {
                return;
            }
            // The Activity was made again (rotation, font scale, locale): the prompt goes on in the new
            // Activity with the same callback. Watch that one. The new Activity can need more than a second:
            // look a few times before the prompt is taken as gone.
            Activity current = context.getCurrentActivity();
            boolean ready = current instanceof FragmentActivity && !current.isFinishing() && !current.isDestroyed()
                    && ((FragmentActivity) current).getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
            if (ready && showsPrompt((FragmentActivity) current)) {
                watch((FragmentActivity) current);
                return;
            }
            if (!ready && newActivityTries < NEW_ACTIVITY_TRIES) {
                newActivityTries++;
                handler.postDelayed(this::afterDetach, ENDED_GRACE_MS);
                return;
            }
            settle(ENDED_WITHOUT_RESULT, 0, "the prompt ended without a result");
        }
    }

    /**
     * Shows the prompt. The result comes once, on the main thread.
     *
     * One Activity has one prompt and one callback (SystemPrompt). So:
     * - when the biometric module of the app has a prompt, nothing is started and the result is AUTH_FAILED
     *   with the text "another authentication prompt is showing";
     * - when the prompt of this call goes away and no callback came (the Activity was destroyed), or no result
     *   came in 10 minutes, the result is ENDED_WITHOUT_RESULT: the caller tries the key once more.
     */
    public static void authenticate(ReactApplicationContext context, String title, Result result) {
        final Attempt attempt = new Attempt(context, result);
        UiThreadUtil.runOnUiThread(() -> {
            try {
                Activity activity = context.getCurrentActivity();
                if (!(activity instanceof FragmentActivity)) {
                    attempt.settle(VaultStoreCore.AUTH_FAILED, 0, "no activity");
                    return;
                }
                FragmentActivity fragmentActivity = (FragmentActivity) activity;
                if (fragmentActivity.isFinishing() || fragmentActivity.isDestroyed()
                        || !fragmentActivity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)
                        || fragmentActivity.getSupportFragmentManager().isStateSaved()) {
                    attempt.settle(VaultStoreCore.AUTH_FAILED, 0, "the app is not in front");
                    return;
                }
                if (!SystemPrompt.acquire(SystemPrompt.Owner.VAULT_STORE)) {
                    // do not make a BiometricPrompt: that alone would take the callback of the prompt that shows
                    attempt.settle(VaultStoreCore.AUTH_FAILED, 0, "another authentication prompt is showing");
                    return;
                }
                attempt.holdsPrompt = true;
                attempt.watch(fragmentActivity);
                attempt.handler.postDelayed(
                        () -> attempt.settle(ENDED_WITHOUT_RESULT, 0, "no result of the prompt in the time limit"), PROMPT_LIMIT_MS);
                // The library calls this executor on the main thread; the callback runs at once, not in a later
                // turn of the main loop: no other request can come between the result and its delivery.
                BiometricPrompt prompt = new BiometricPrompt(fragmentActivity, Runnable::run,
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int code, @NonNull CharSequence message) {
                                attempt.settle(codeFor(code), code, String.valueOf(message));
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult authentication) {
                                attempt.settle(null, 0, null);
                            }
                        });
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title == null || title.isEmpty() ? "Authenticate" : title)
                        .setAllowedAuthenticators(authenticators())
                        .setConfirmationRequired(false)
                        .build();
                prompt.authenticate(info);
            } catch (RuntimeException error) {
                attempt.settle(VaultStoreCore.AUTH_FAILED, 0, error.getClass().getName());
            }
        });
    }
}
