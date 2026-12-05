package libs.utils;

import android.content.Context;
import android.provider.Settings;

/**
 * A value that is the same for the whole time the phone runs and another one after each start of
 * the phone. The elapsed real time (getElapsedRealtime) starts at zero at each start of the phone:
 * two of its values can only be compared when they are from the same run. JS stores this value next
 * to a stored elapsed real time and compares only when it is the same.
 *
 * Android counts its starts in Settings.Global.BOOT_COUNT (API 24; read-only for apps, no permission).
 */
public final class BootIdentity {
    private BootIdentity() {
    }

    /**
     * @return the identity for a boot count of the system, or null when the count is not a usable one
     */
    public static String fromBootCount(int bootCount) {
        return bootCount > 0 ? "android-boot-" + bootCount : null;
    }

    /**
     * @return the identity of this run of the phone, or null when the system gives none
     */
    public static String read(Context context) {
        try {
            return fromBootCount(
                    Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT));
        } catch (Throwable e) {
            // no value, or no access: the caller treats "no identity" as "can not be compared"
            return null;
        }
    }
}
