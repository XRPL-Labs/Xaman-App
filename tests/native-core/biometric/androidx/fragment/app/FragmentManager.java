package androidx.fragment.app;
public class FragmentManager {
    public boolean saved;
    public boolean isStateSaved() { return saved; }
    // A fragment of the biometric library that the system restored after it destroyed the Activity or the
    // process: it is there, and no prompt shows. The module must not take it for a prompt.
    public boolean restoredPromptFragment;
    public int fragmentLookups;
    public Object findFragmentByTag(String tag) {
        fragmentLookups++;
        return restoredPromptFragment && "androidx.biometric.BiometricFragment".equals(tag) ? new Object() : null;
    }
}
