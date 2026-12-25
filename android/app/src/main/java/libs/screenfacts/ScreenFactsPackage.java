package libs.screenfacts;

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
 * The screen facts module, made on demand: React Native makes the module object when JS first asks for
 * NativeModules.ScreenFactsModule, not when the app starts.
 */
public class ScreenFactsPackage extends BaseReactPackage {
    @Nullable
    @Override
    public NativeModule getModule(@NonNull String name, @NonNull ReactApplicationContext reactContext) {
        if (ScreenFactsModule.NAME.equals(name)) {
            return new ScreenFactsModule(reactContext);
        }
        return null;
    }

    @Override
    public ReactModuleInfoProvider getReactModuleInfoProvider() {
        return () -> {
            Map<String, ReactModuleInfo> infos = new HashMap<>();
            infos.put(ScreenFactsModule.NAME, new ReactModuleInfo(
                    ScreenFactsModule.NAME,
                    ScreenFactsModule.class.getName(),
                    false, // canOverrideExistingModule
                    false, // needsEagerInit
                    false, // isCxxModule
                    false  // isTurboModule
            ));
            return infos;
        };
    }
}
