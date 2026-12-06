package libs.agerange;

import com.google.android.gms.tasks.Task;
import com.google.android.play.agesignals.AgeSignalsAccessRequest;
import com.google.android.play.agesignals.AgeSignalsAccessResult;
import com.google.android.play.agesignals.AgeSignalsException;
import com.google.android.play.agesignals.AgeSignalsManager;
import com.google.android.play.agesignals.AgeSignalsRequest;
import com.google.android.play.agesignals.AgeSignalsResult;

import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * One age range request with the Play Age Signals API (library 0.0.6):
 * 1. requestAgeSignalsAccess: Google Play decides if the app may have the range. It can show its own sheet.
 * 2. Only when the answer is "shared": checkAgeSignals reads the range.
 *
 * The manager comes from the caller, so the JVM tests can give the FakeAgeSignalsManager of the library.
 * The callback gets one outcome, one time.
 */
public final class AgeRangeFlow {
    public interface Callback {
        void done(AgeRangeOutcome outcome);
    }

    private AgeRangeFlow() {
    }

    public static void run(AgeSignalsManager manager, AgeSignalsAccessRequest accessRequest, Executor executor,
                           Callback callback) {
        final Callback once = once(callback);
        try {
            Task<AgeSignalsAccessResult> access = manager.requestAgeSignalsAccess(accessRequest);
            access.addOnSuccessListener(executor, result -> {
                try {
                    AgeRangeOutcome ended = AgeRangeValues.fromAccessStatus(result == null ? null : result.ageSignalsStatus());
                    if (ended != null) {
                        once.done(ended);
                        return;
                    }
                    read(manager, executor, once);
                } catch (Throwable error) {
                    once.done(fromThrowable(error));
                }
            });
            access.addOnFailureListener(executor, error -> once.done(fromThrowable(error)));
            access.addOnCanceledListener(executor, () -> once.done(canceled()));
        } catch (Throwable error) {
            once.done(fromThrowable(error));
        }
    }

    private static void read(AgeSignalsManager manager, Executor executor, Callback once) {
        Task<AgeSignalsResult> signals = manager.checkAgeSignals(AgeSignalsRequest.builder().build());
        signals.addOnSuccessListener(executor, result -> {
            try {
                if (result == null) {
                    once.done(AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED, "Google Play gave no age signals"));
                    return;
                }
                // Only the range and its source are read. The install id and the significant change values
                // stay in the library object.
                once.done(AgeRangeValues.fromSignals(result.ageLower(), result.ageUpper(), result.ageRangeSource()));
            } catch (Throwable error) {
                once.done(fromThrowable(error));
            }
        });
        signals.addOnFailureListener(executor, error -> once.done(fromThrowable(error)));
        signals.addOnCanceledListener(executor, () -> once.done(canceled()));
    }

    static AgeRangeOutcome fromThrowable(Throwable error) {
        if (error instanceof AgeSignalsException) {
            return AgeRangeValues.fromErrorCode(((AgeSignalsException) error).getErrorCode());
        }
        // the class name only: a message of another library is not for JS
        return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED,
                "The age range request failed: " + error.getClass().getSimpleName());
    }

    private static AgeRangeOutcome canceled() {
        return AgeRangeOutcome.failure(AgeRangeOutcome.ERROR_FAILED, "Google Play ended the request");
    }

    private static Callback once(Callback callback) {
        final AtomicBoolean done = new AtomicBoolean(false);
        return outcome -> {
            if (done.compareAndSet(false, true)) {
                callback.done(outcome);
            }
        };
    }
}
