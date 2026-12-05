package libs.ui;

import android.app.Activity;
import android.app.Dialog;

import androidx.fragment.app.DialogFragment;
import androidx.fragment.app.Fragment;
import androidx.fragment.app.FragmentActivity;
import androidx.fragment.app.FragmentManager;

import com.facebook.react.modules.dialog.AlertFragment;
import com.reactnativecommunity.webview.RNCWebChromeClient;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * The dialogs of the app that are a window of their own (an alert of React Native, the prompt, the
 * action sheet, a dialog of a page in a web view). Such a window is over every screen of the app,
 * also over the lock screen, so the app closes them when it locks. A dialog that is closed this way
 * gives its "dismissed" / "cancel" answer, never the answer of a button.
 *
 * Only the dialogs that the app's own code made are closed: a dialog fragment of another library
 * (the fingerprint dialog of the biometric library on Android 8) stays.
 */
public final class OpenDialogs {
    private static final Set<Dialog> dialogs = Collections.newSetFromMap(new WeakHashMap<Dialog, Boolean>());

    private OpenDialogs() {}

    /**
     * Shows a dialog that has no fragment (the action sheet) and keeps it for `closeAll`. In one
     * step: a close sees the dialog as shown, or it does not see it at all.
     */
    public static void show(Dialog dialog) {
        synchronized (dialogs) {
            dialogs.add(dialog);
            dialog.show();
        }
    }

    /**
     * Closes the alerts of React Native and the prompt (dialog fragments of the activity), the
     * dialogs that were shown with `show`, and the dialogs of pages in a web view. On the UI thread.
     *
     * @return the number of dialogs that were closed
     */
    public static int closeAll(Activity activity) {
        int closed = 0;
        if (activity instanceof FragmentActivity) {
            FragmentManager manager = ((FragmentActivity) activity).getSupportFragmentManager();
            try {
                // a dialog that was asked for a moment ago is a fragment only after this
                manager.executePendingTransactions();
            } catch (Exception e) {
                // the transactions run now, or the manager is gone: the list below is what there is
            }
            ArrayList<Fragment> fragments = new ArrayList<>(manager.getFragments());
            for (Fragment fragment : fragments) {
                if (fragment instanceof AlertFragment || fragment instanceof PromptFragment) {
                    ((DialogFragment) fragment).dismissAllowingStateLoss();
                    closed += 1;
                }
            }
        }
        ArrayList<Dialog> open;
        synchronized (dialogs) {
            open = new ArrayList<>(dialogs);
            dialogs.clear();
        }
        for (Dialog dialog : open) {
            if (dialog != null && dialog.isShowing()) {
                // (cancel: the listener of the dialog gives the "cancel" answer to JavaScript)
                dialog.cancel();
                closed += 1;
            }
        }
        closed += RNCWebChromeClient.xamanCloseDialogs();
        return closed;
    }
}
