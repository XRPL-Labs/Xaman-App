package libs.security.authentication;

/**
 * Which part of the app has the system authentication prompt of the Activity (androidx.biometric).
 *
 * One Activity has one prompt and one callback: both are in a view model of the Activity. A second
 * BiometricPrompt on the same Activity does not show, and it takes the callback of the first: the code that
 * made the second prompt then gets the result of the first one. Two parts of the app show such a prompt: the
 * biometric module (a strong biometric only: the unlock of the app) and the vault store (its prompt also
 * accepts the device credential). So each of them takes this flag before it makes a prompt and gives it back
 * when its request is settled, and makes no prompt while the other part has the flag.
 *
 * The flag is in memory only and says nothing about fragments: a fragment of the library that the system
 * restores after it destroyed the Activity or the process is not a prompt. A part that asks again while it has
 * the flag itself gets it (the biometric module has its own rule for a second request).
 */
public final class SystemPrompt {
    private SystemPrompt() {
    }

    public enum Owner {
        BIOMETRIC_MODULE,
        VAULT_STORE
    }

    private static Owner owner;

    /** @return false when the other part has a prompt: the caller must start nothing */
    public static synchronized boolean acquire(Owner who) {
        if (owner != null && owner != who) {
            return false;
        }
        owner = who;
        return true;
    }

    /** The request of this part is settled. Does nothing when this part does not have the flag. */
    public static synchronized void release(Owner who) {
        if (owner == who) {
            owner = null;
        }
    }

    /** The part that has a prompt now, or null. */
    public static synchronized Owner owner() {
        return owner;
    }
}
