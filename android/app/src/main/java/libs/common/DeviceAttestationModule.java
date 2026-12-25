package libs.common;

import android.util.Base64;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.google.android.play.core.integrity.IntegrityManagerFactory;
import com.google.android.play.core.integrity.StandardIntegrityManager;
import com.google.android.play.core.integrity.StandardIntegrityManager.PrepareIntegrityTokenRequest;
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenRequest;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** One standard Play Integrity request for the server's one-time enrollment challenge. */
public final class DeviceAttestationModule extends ReactContextBaseJavaModule {
    DeviceAttestationModule(ReactApplicationContext context) {
        super(context);
    }

    @NonNull
    @Override
    public String getName() {
        return "DeviceAttestationModule";
    }

    @ReactMethod
    public void playIntegrity(String challenge, String projectNumber, Promise promise) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(challenge.getBytes(StandardCharsets.UTF_8));
            String hash = Base64.encodeToString(digest, Base64.NO_PADDING | Base64.NO_WRAP | Base64.URL_SAFE);
            StandardIntegrityManager manager = IntegrityManagerFactory.createStandard(getReactApplicationContext());
            manager.prepareIntegrityToken(PrepareIntegrityTokenRequest.builder()
                    .setCloudProjectNumber(Long.parseLong(projectNumber)).build())
                .onSuccessTask(provider -> provider.request(StandardIntegrityTokenRequest.builder()
                    .setRequestHash(hash).build()))
                .addOnCompleteListener(task -> {
                    if (task.isSuccessful()) {
                        promise.resolve(task.getResult().token());
                    } else {
                        promise.reject("E_INTEGRITY", "Play Integrity unavailable");
                    }
                });
        } catch (Exception ignored) {
            promise.reject("E_INTEGRITY", "Play Integrity unavailable");
        }
    }
}
