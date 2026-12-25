package libs.nfc;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.BaseReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.module.model.ReactModuleInfo;
import com.facebook.react.module.model.ReactModuleInfoProvider;

import java.util.HashMap;
import java.util.Map;

/**
 * The NFC transport module, made on demand: React Native makes the module object when JS first asks
 * for NativeModules.NFCTransportModule, not when the app starts.
 */
public class NFCTransportPackage extends BaseReactPackage {
    @Nullable
    @Override
    public NativeModule getModule(@NonNull String name, @NonNull ReactApplicationContext reactContext) {
        if (NFCTransportModule.NAME.equals(name)) {
            return new NFCTransportModule(reactContext);
        }
        return null;
    }

    @Override
    public ReactModuleInfoProvider getReactModuleInfoProvider() {
        return () -> {
            Map<String, ReactModuleInfo> infos = new HashMap<>();
            infos.put(NFCTransportModule.NAME, new ReactModuleInfo(
                    NFCTransportModule.NAME,
                    NFCTransportModule.class.getName(),
                    false, // canOverrideExistingModule
                    false, // needsEagerInit
                    false, // isCxxModule
                    false  // isTurboModule
            ));
            return infos;
        };
    }
}
