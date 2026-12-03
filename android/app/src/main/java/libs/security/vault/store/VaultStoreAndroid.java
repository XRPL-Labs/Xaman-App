package libs.security.vault.store;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.security.keystore.UserNotAuthenticatedException;
import android.util.Base64;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import javax.crypto.spec.SecretKeySpec;

import libs.security.vault.storage.cipherStorage.CipherStorage;
import libs.security.vault.storage.cipherStorage.CipherStorageKeystoreAesGcm;

/**
 * The Android parts of the secure key-value store (docs/vault-store.md).
 *
 * Entries: the preferences file XAMAN_VAULT_STORE. The vault entries are in another file (RN_KEYCHAIN), which
 * this class never opens.
 *
 * Keys: one Android Keystore key for each write of an item (a "generation", see VaultStoreCore).
 * - An item without authentication: the cipher storage of the vaults (CipherStorageKeystoreAesGcm: AES-256-GCM,
 *   StrongBox when the device has it), with the alias app.xaman.vaultstore.item.NAME#GENERATION. The class is
 *   used as it is: the vault code is not changed. That class writes a log line when a Keystore operation fails.
 * - An item with authentication: an RSA-2048 key (alias app.xaman.vaultstore.auth.NAME#GENERATION) that can only decrypt
 *   for AUTH_VALIDITY_SECONDS after a device authentication (biometrics or the device credential). It wraps a
 *   one-time AES-256-GCM key. A write needs the public key only, so that only a read asks for authentication.
 *
 * No preferences file and no Keystore key exists before the first call.
 */
public final class VaultStoreAndroid {
    private VaultStoreAndroid() {
    }

    public static final String PREFERENCES = "XAMAN_VAULT_STORE";
    public static final String ITEM_ALIAS_PREFIX = "app.xaman.vaultstore.item.";
    public static final String AUTH_ALIAS_PREFIX = "app.xaman.vaultstore.auth.";
    public static final String KEY_ALIAS_PREFIX = "app.xaman.vaultstore.key.";
    /** A key that needs authentication can be used for this time after the user authenticated to the device. */
    public static final int AUTH_VALIDITY_SECONDS = 10;

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String STANDARD = "s1";
    private static final String AUTHENTICATED = "a1";
    private static final String RSA_TRANSFORMATION = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    // the Keystore uses SHA-1 for MGF1 with this transformation; the software side must say the same
    private static final OAEPParameterSpec OAEP =
            new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);

    public static VaultStoreCore create(Context context) {
        return new VaultStoreCore(new PreferencesEntries(context), new KeystoreWrapper(context));
    }

    static KeyStore keyStore() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        return keyStore;
    }

    public static boolean isDeviceSecure(Context context) {
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard != null && keyguard.isDeviceSecure();
    }

    /** The rule of a key that needs a device authentication (biometrics or the device credential). */
    static void requireAuthentication(KeyGenParameterSpec.Builder builder) {
        builder.setUserAuthenticationRequired(true);
        // a new fingerprint or face does not delete the key: the device credential stays the way in
        builder.setInvalidatedByBiometricEnrollment(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(AUTH_VALIDITY_SECONDS,
                    KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
        } else {
            builder.setUserAuthenticationValidityDurationSeconds(AUTH_VALIDITY_SECONDS);
        }
    }

    /**
     * Deletes every Keystore key of the store (items and hardware-bound keys). Part of the wipe of the app.
     * Goes on after a key that cannot be deleted.
     *
     * @return the aliases that are still there
     */
    public static Set<String> deleteAllKeys() throws Exception {
        KeyStore keyStore = keyStore();
        Set<String> aliases = new HashSet<>();
        Enumeration<String> all = keyStore.aliases();
        while (all.hasMoreElements()) {
            aliases.add(all.nextElement());
        }
        Set<String> left = new HashSet<>();
        for (String alias : aliases) {
            if (alias.startsWith(ITEM_ALIAS_PREFIX) || alias.startsWith(AUTH_ALIAS_PREFIX) || alias.startsWith(KEY_ALIAS_PREFIX)) {
                try {
                    keyStore.deleteEntry(alias);
                } catch (Exception error) {
                    left.add(alias);
                }
            }
        }
        return left;
    }

    private static File preferencesFile(Context context, String suffix) {
        return new File(new File(context.getApplicationInfo().dataDir, "shared_prefs"), PREFERENCES + ".xml" + suffix);
    }

    /**
     * Removes the preferences file of the store. A file that does not exist is not made. The file is deleted
     * (not written empty): a commit that failed leaves an empty map in memory, and an "empty" write after that
     * would be skipped and would report a success.
     */
    public static void clearEntries(Context context) {
        if (!preferencesFile(context, "").exists() && !preferencesFile(context, ".bak").exists()
                && context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getAll().isEmpty()) {
            // nothing was stored
            return;
        }
        if (!context.deleteSharedPreferences(PREFERENCES)) {
            throw new IllegalStateException("Unable to clear the vault store");
        }
    }

    // A wipe that could not remove all of the store. In memory, and as an empty marker file that a new process
    // finds (in the directory that is never part of a back-up). The file is best effort: a problem with it
    // changes nothing of the wipe.
    private static volatile boolean clearPending = false;
    private static final String CLEAR_PENDING_FILE = "vaultstore.clear-pending";

    private static File clearPendingFile(Context context) {
        return new File(context.getNoBackupFilesDir(), CLEAR_PENDING_FILE);
    }

    public static boolean isClearPending(Context context) {
        if (clearPending) {
            return true;
        }
        try {
            return clearPendingFile(context).exists();
        } catch (RuntimeException error) {
            return false;
        }
    }

    /** @return false when the marker file could not be made or deleted */
    private static boolean setClearPending(Context context, boolean pending) {
        clearPending = pending;
        try {
            File marker = clearPendingFile(context);
            if (pending) {
                return marker.exists() || marker.createNewFile();
            }
            return !marker.exists() || marker.delete();
        } catch (Exception error) {
            return false;
        }
    }

    /**
     * The wipe of the store, as part of the wipe of the app. It never throws: a problem here must not stop
     * the steps of the wipe that come after it. It waits only for a short step of a store call (LOCK), never
     * for a key that is being made or for a prompt; a write that was on its way stores nothing (the epoch).
     *
     * The marker is set first: a wipe that the system stops midway is finished by the next call of the store.
     * The Keystore keys go first: without its key an entry cannot be read, also when the file of the entries
     * cannot be deleted.
     *
     * What counts as "something is left": the file of the entries, a hardware-bound key, or the marker that
     * cannot be taken away. A key of an item that cannot be deleted does NOT count when the file is gone: a
     * key without an entry holds no data (and a Keystore that refuses a delete for ever must not make the
     * store unusable for ever).
     *
     * @return false when something of the store is left: the store then refuses every call until a clear works
     */
    public static boolean clearAll(Context context) {
        synchronized (VaultStoreCore.LOCK) {
            VaultStoreCore.nextEpoch();
            setClearPending(context, true);
            boolean complete = true;
            try {
                for (String alias : deleteAllKeys()) {
                    if (alias.startsWith(KEY_ALIAS_PREFIX)) {
                        complete = false;
                    }
                }
            } catch (Exception error) {
                // the Keystore cannot be read at all: the keys of the items hold no data without the file, but
                // a hardware-bound key can be there
                complete = false;
            }
            try {
                clearEntries(context);
            } catch (Exception error) {
                complete = false;
            }
            if (!complete) {
                clearPending = true;
                return false;
            }
            // the marker that cannot be deleted would make every later call wipe again: the store stays refused
            if (!setClearPending(context, false)) {
                clearPending = true;
                return false;
            }
            return true;
        }
    }

    /* Entries ==================================================================== */

    static final class PreferencesEntries implements VaultStoreCore.Entries {
        private final Context context;

        PreferencesEntries(Context context) {
            this.context = context;
        }

        // asked for at each call: the wipe deletes the file, and an object of before the wipe would write its
        // old content back
        private SharedPreferences preferences() {
            return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        }

        @Override
        public String get(String name) {
            return preferences().getString(name, null);
        }

        // A commit that fails has changed the map in memory all the same: put the value of before back, so
        // that this process reads what is on disk.
        private void commit(String name, String value) {
            SharedPreferences preferences = preferences();
            String before = preferences.getString(name, null);
            SharedPreferences.Editor editor = preferences.edit();
            if (value == null) {
                editor.remove(name);
            } else {
                editor.putString(name, value);
            }
            if (!editor.commit()) {
                SharedPreferences.Editor restore = preferences.edit();
                if (before == null) {
                    restore.remove(name);
                } else {
                    restore.putString(name, before);
                }
                restore.commit();
                throw new IllegalStateException("Unable to persist the vault store");
            }
        }

        @Override
        public void put(String name, String value) {
            commit(name, value);
        }

        @Override
        public void remove(String name) {
            if (preferences().contains(name)) {
                commit(name, null);
            }
        }

        @Override
        public Set<String> names() {
            return Collections.unmodifiableSet(new HashSet<>(preferences().getAll().keySet()));
        }
    }

    /* Keys ==================================================================== */

    static final class KeystoreWrapper implements VaultStoreCore.Wrapper {
        private final Context context;
        private final CipherStorageKeystoreAesGcm cipherStorage = new CipherStorageKeystoreAesGcm();

        KeystoreWrapper(Context context) {
            this.context = context;
        }

        private static String encode(byte[] bytes) {
            return Base64.encodeToString(bytes, Base64.NO_WRAP);
        }

        private static byte[] decode(String text) {
            return Base64.decode(text, Base64.NO_WRAP);
        }

        // '#' cannot be in a key name: the aliases of item "a" never match those of item "a.b"
        private static String alias(String prefix, String key, String generation) {
            return prefix + key + "#" + generation;
        }

        @Override
        public String wrap(String key, String generation, String value, boolean requireAuthentication) throws Exception {
            if (!requireAuthentication) {
                // the key name is encrypted with the value: an entry that was copied to another name does not open
                CipherStorage.EncryptionResult result = cipherStorage.encrypt(alias(ITEM_ALIAS_PREFIX, key, generation), key, value);
                return STANDARD + ":" + encode(result.username) + ":" + encode(result.password);
            }
            if (!isDeviceSecure(context)) {
                throw new VaultStoreCore.Failure(VaultStoreCore.AUTH_NOT_AVAILABLE, "setItem: the device has no screen lock");
            }
            String alias = alias(AUTH_ALIAS_PREFIX, key, generation);
            KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(2048)
                    .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP);
            requireAuthentication(builder);
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE);
            generator.initialize(builder.build());
            PublicKey keystorePublic = generator.generateKeyPair().getPublic();
            // a copy of the public key outside the Keystore: an encryption with it needs no authentication
            PublicKey publicKey = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(keystorePublic.getEncoded()));

            SecureRandom random = new SecureRandom();
            byte[] dataKey = new byte[32];
            byte[] iv = new byte[12];
            random.nextBytes(dataKey);
            random.nextBytes(iv);
            try {
                Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
                aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(dataKey, "AES"), new GCMParameterSpec(128, iv));
                aes.updateAAD(key.getBytes(StandardCharsets.UTF_8));
                byte[] sealed = aes.doFinal(value.getBytes(StandardCharsets.UTF_8));
                Cipher rsa = Cipher.getInstance(RSA_TRANSFORMATION);
                rsa.init(Cipher.ENCRYPT_MODE, publicKey, OAEP);
                return AUTHENTICATED + ":" + encode(rsa.doFinal(dataKey)) + ":" + encode(iv) + ":" + encode(sealed);
            } finally {
                java.util.Arrays.fill(dataKey, (byte) 0);
            }
        }

        @Override
        public String unwrap(String key, String generation, String envelope) throws Exception {
            String[] parts = envelope.split(":");
            if (parts.length == 3 && STANDARD.equals(parts[0])) {
                CipherStorage.DecryptionResult result =
                        cipherStorage.decrypt(alias(ITEM_ALIAS_PREFIX, key, generation), decode(parts[1]), decode(parts[2]));
                if (!key.equals(result.username)) {
                    throw new IllegalStateException("The entry does not belong to this key");
                }
                return result.password;
            }
            if (parts.length == 4 && AUTHENTICATED.equals(parts[0])) {
                PrivateKey privateKey = (PrivateKey) keyStore().getKey(alias(AUTH_ALIAS_PREFIX, key, generation), null);
                if (privateKey == null) {
                    throw new IllegalStateException("The key of the entry does not exist");
                }
                byte[] dataKey;
                try {
                    Cipher rsa = Cipher.getInstance(RSA_TRANSFORMATION);
                    rsa.init(Cipher.DECRYPT_MODE, privateKey, OAEP);
                    dataKey = rsa.doFinal(decode(parts[1]));
                } catch (UserNotAuthenticatedException error) {
                    throw new VaultStoreCore.AuthenticationRequired(error);
                }
                try {
                    Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
                    aes.init(Cipher.DECRYPT_MODE, new SecretKeySpec(dataKey, "AES"), new GCMParameterSpec(128, decode(parts[2])));
                    aes.updateAAD(key.getBytes(StandardCharsets.UTF_8));
                    return new String(aes.doFinal(decode(parts[3])), StandardCharsets.UTF_8);
                } finally {
                    java.util.Arrays.fill(dataKey, (byte) 0);
                }
            }
            throw new IllegalStateException("Unknown entry form");
        }

        @Override
        public void forget(String key, String generation) throws Exception {
            KeyStore keyStore = keyStore();
            for (String alias : new String[]{alias(ITEM_ALIAS_PREFIX, key, generation), alias(AUTH_ALIAS_PREFIX, key, generation)}) {
                if (keyStore.containsAlias(alias)) {
                    keyStore.deleteEntry(alias);
                }
            }
        }

        @Override
        public void forgetAll(String key) throws Exception {
            KeyStore keyStore = keyStore();
            Set<String> aliases = new HashSet<>();
            Enumeration<String> all = keyStore.aliases();
            while (all.hasMoreElements()) {
                aliases.add(all.nextElement());
            }
            for (String alias : aliases) {
                if (alias.startsWith(ITEM_ALIAS_PREFIX + key + "#") || alias.startsWith(AUTH_ALIAS_PREFIX + key + "#")) {
                    keyStore.deleteEntry(alias);
                }
            }
        }
    }
}
