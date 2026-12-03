package libs.security.vault.store;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.facebook.react.bridge.ReactApplicationContext;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import libs.security.crypto.CryptoPrimitives;
import libs.security.providers.UniqueIdProvider;
import libs.security.vault.VaultManagerModule;
import libs.security.vault.storage.PrefsStorage;

/**
 * The vault store on a device or emulator: the real preferences file, the real Android Keystore, the real
 * wipe, and a real vault next to it (docs/vault-store.md). The rules of the store with doubles in memory are
 * in the JVM test VaultStoreCoreTest; the system prompt is not part of this test (it needs a person).
 *
 * The test removes every item and key of the store before and after each case. It makes and purges one
 * vault of its own; it does not call the wipe of the vaults on data that it did not make, apart from the one
 * case that says so in its name.
 */
@RunWith(AndroidJUnit4.class)
public class VaultStoreAndroidTest {
    private static final String VAULT_NAME = "VAULT_STORE_ANDROID_TEST";
    private static final String VAULT_DATA = "vault data";
    private static final String VAULT_KEY = "vault key";

    private Context context;
    private VaultStoreCore store;
    private VaultManagerModule vault;

    @Before
    public void before() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        ReactApplicationContext reactContext = new ReactApplicationContext(context);
        UniqueIdProvider.sharedInstance().init(reactContext);
        vault = new VaultManagerModule(reactContext);
        assertTrue(VaultStoreAndroid.clearAll(context));
        store = VaultStoreAndroid.create(context);
    }

    @After
    public void after() throws Exception {
        VaultStoreAndroid.clearAll(context);
        if (vault.vaultExist(VAULT_NAME)) {
            vault.purgeVault(VAULT_NAME);
        }
    }

    /** The Keystore aliases of the store. */
    private static Set<String> aliases() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        Set<String> found = new TreeSet<>();
        Enumeration<String> all = keyStore.aliases();
        while (all.hasMoreElements()) {
            String alias = all.nextElement();
            if (alias.startsWith("app.xaman.vaultstore.")) {
                found.add(alias);
            }
        }
        return found;
    }

    private File preferencesFile() {
        return new File(new File(context.getApplicationInfo().dataDir, "shared_prefs"), VaultStoreAndroid.PREFERENCES + ".xml");
    }

    private SharedPreferences preferences() {
        return context.getSharedPreferences(VaultStoreAndroid.PREFERENCES, Context.MODE_PRIVATE);
    }

    private static String code(Exception error) {
        return error instanceof VaultStoreCore.Failure ? ((VaultStoreCore.Failure) error).code : error.getClass().getSimpleName();
    }

    @Test
    public void nothingExistsBeforeTheFirstWrite() throws Exception {
        assertFalse(preferencesFile().exists());
        assertEquals(Collections.emptySet(), aliases());
        // reads make nothing
        assertNull(store.getItem("none"));
        assertFalse(store.hasItem("none"));
        assertEquals(Collections.emptyList(), store.listKeys());
        assertFalse(store.removeItem("none"));
        assertFalse(preferencesFile().exists());
        assertEquals(Collections.emptySet(), aliases());
    }

    @Test
    public void itemsWithTheRealKeystore() throws Exception {
        store.setItem("first", "value one", false);
        store.setItem("Another_2", "{\"json\":true,\"text\":\"ünï©ode 🔐\"}", false);
        assertEquals("value one", store.getItem("first"));
        assertEquals("{\"json\":true,\"text\":\"ünï©ode 🔐\"}", store.getItem("Another_2"));
        assertEquals(Arrays.asList("Another_2", "first"), store.listKeys());
        assertTrue(preferencesFile().exists());

        // the entry: GENERATION:ENVELOPE, and no value in clear text
        String entry = preferences().getString("item.first", null);
        assertNotNull(entry);
        assertTrue(entry, entry.matches("^[0-9a-f]{8}:s1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$"));
        assertFalse(entry.contains("value one"));
        // one Keystore key for each item: app.xaman.vaultstore.item.NAME#GENERATION
        Set<String> two = aliases();
        assertEquals(2, two.size());
        String generation = entry.substring(0, 8);
        assertTrue(two.toString(), two.contains("app.xaman.vaultstore.item.first#" + generation));

        // a new write: a new key, the key of before is gone
        store.setItem("first", "value two", false);
        assertEquals("value two", store.getItem("first"));
        Set<String> after = aliases();
        assertEquals(2, after.size());
        assertFalse(after.contains("app.xaman.vaultstore.item.first#" + generation));

        // a new object reads what is stored (a new process does the same)
        assertEquals("value two", VaultStoreAndroid.create(context).getItem("first"));

        assertTrue(store.removeItem("first"));
        assertNull(store.getItem("first"));
        assertEquals(1, aliases().size());
        assertFalse(preferences().contains("item.first"));
    }

    @Test
    public void theKeysOfOneItemAreNotThoseOfAnother() throws Exception {
        // "a" is the start of "a.b" and of "a-b": removeItem deletes the keys of the one item only
        store.setItem("a", "1", false);
        store.setItem("a.b", "2", false);
        store.setItem("a-b", "3", false);
        assertTrue(store.removeItem("a"));
        assertEquals("2", store.getItem("a.b"));
        assertEquals("3", store.getItem("a-b"));
        assertEquals(2, aliases().size());

        // an entry that is copied to another name does not open
        preferences().edit().putString("item.copy", preferences().getString("item.a.b", null)).commit();
        try {
            store.getItem("copy");
            fail("the copied entry opened");
        } catch (Exception error) {
            assertEquals(VaultStoreCore.OPERATION_FAILED, code(error));
        }
        // an entry whose Keystore key is gone is a failure, and removeItem repairs it
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        for (String alias : aliases()) {
            if (alias.startsWith("app.xaman.vaultstore.item.a-b#")) {
                keyStore.deleteEntry(alias);
            }
        }
        try {
            store.getItem("a-b");
            fail("an entry without its key gave a value");
        } catch (Exception error) {
            assertEquals(VaultStoreCore.OPERATION_FAILED, code(error));
        }
        assertTrue(store.hasItem("a-b"));
        assertTrue(store.removeItem("a-b"));
        store.setItem("a-b", "again", false);
        assertEquals("again", store.getItem("a-b"));
    }

    @Test
    public void preferencesEntries() {
        VaultStoreAndroid.PreferencesEntries entries = new VaultStoreAndroid.PreferencesEntries(context);
        assertNull(entries.get("item.x"));
        assertEquals(Collections.emptySet(), entries.names());
        // a remove of an entry that does not exist makes no file
        entries.remove("item.x");
        assertFalse(preferencesFile().exists());
        entries.put("item.x", "one");
        entries.put("item.y", "two");
        assertTrue(preferencesFile().exists());
        assertEquals("one", entries.get("item.x"));
        assertEquals(new TreeSet<>(Arrays.asList("item.x", "item.y")), new TreeSet<>(entries.names()));
        entries.put("item.x", "three");
        assertEquals("three", entries.get("item.x"));
        entries.remove("item.x");
        assertNull(entries.get("item.x"));
        // after the file is deleted (the wipe), the same object reads and writes the new state
        assertTrue(VaultStoreAndroid.clearAll(context));
        assertNull(entries.get("item.y"));
        entries.put("item.z", "after");
        assertEquals(Collections.singleton("item.z"), entries.names());
    }

    @Test
    public void anItemWithAuthenticationOnThisDevice() throws Exception {
        store.setItem("x", "old value", false);
        if (!VaultStoreAndroid.isDeviceSecure(context)) {
            // no screen lock: refused, and the value of before stays
            try {
                store.setItem("x", "new value", true);
                fail("no failure");
            } catch (VaultStoreCore.Failure failure) {
                assertEquals(VaultStoreCore.AUTH_NOT_AVAILABLE, failure.code);
            }
            assertEquals("old value", store.getItem("x"));
            assertEquals(1, aliases().size());
            return;
        }
        // a screen lock: the write needs no authentication and makes the RSA key of the item
        store.setItem("x", "new value", true);
        Set<String> found = aliases();
        assertEquals(found.toString(), 1, found.size());
        assertTrue(found.iterator().next().startsWith("app.xaman.vaultstore.auth.x#"));
        assertTrue(preferences().getString("item.x", "").matches("^[0-9a-f]{8}:a1:.+"));
        assertTrue(store.hasItem("x"));
        // the read gives the value (inside the validity window of an unlock) or asks for authentication
        try {
            assertEquals("new value", store.getItem("x"));
        } catch (VaultStoreCore.AuthenticationRequired expected) {
            // the module shows the prompt and reads again
        }
        assertTrue(store.removeItem("x"));
        assertEquals(Collections.emptySet(), aliases());
    }

    /** The store and the vaults do not see each other: a real vault, the real files. */
    @Test
    public void namespaceWithARealVault() throws Exception {
        assertTrue(vault.createVault(VAULT_NAME, VAULT_DATA, VAULT_KEY));
        Map<String, ?> vaultFile = new HashMap<>(context.getSharedPreferences(PrefsStorage.KEYCHAIN_DATA, Context.MODE_PRIVATE).getAll());
        assertFalse(vaultFile.isEmpty());

        // the store does not see the vault, and an item with its name is another item
        assertNull(store.getItem(VAULT_NAME));
        assertFalse(store.hasItem(VAULT_NAME));
        assertFalse(store.removeItem(VAULT_NAME));
        store.setItem(VAULT_NAME, "not the vault", false);
        store.setItem("mine", "store value", false);
        assertEquals("not the vault", store.getItem(VAULT_NAME));
        assertEquals(VAULT_DATA, vault.openVault(VAULT_NAME, VAULT_KEY, false));

        // the file of the vaults did not change; the file of the store holds only its own entries
        assertEquals(vaultFile, context.getSharedPreferences(PrefsStorage.KEYCHAIN_DATA, Context.MODE_PRIVATE).getAll());
        for (String name : preferences().getAll().keySet()) {
            assertTrue(name, name.startsWith("item."));
        }
        // the vault functions do not see a store item
        assertFalse(vault.vaultExist("mine"));

        // the wipe of the store leaves the vault
        assertTrue(VaultStoreAndroid.clearAll(context));
        assertEquals(Collections.emptyList(), store.listKeys());
        assertTrue(vault.vaultExist(VAULT_NAME));
        assertEquals(VAULT_DATA, vault.openVault(VAULT_NAME, VAULT_KEY, false));
        assertEquals(vaultFile, context.getSharedPreferences(PrefsStorage.KEYCHAIN_DATA, Context.MODE_PRIVATE).getAll());
    }

    @Test
    public void hardwareBoundKeys() throws Exception {
        byte[] data = "data to sign".getBytes("UTF-8");
        Map<String, Object> created = HardwareKeys.create(context, "test.sign", "sign", false, true);
        String hardware = String.valueOf(created.get("hardware"));
        assertTrue(hardware, Arrays.asList("strongBox", "trustedEnvironment", "secureHardware", "software").contains(hardware));
        assertEquals("sign", created.get("purpose"));
        assertEquals(130, String.valueOf(created.get("publicKey")).length());
        assertTrue(aliases().contains("app.xaman.vaultstore.key.test.sign"));
        try {
            HardwareKeys.create(context, "test.sign", "sign", false, true);
            fail("a second key with the same id");
        } catch (VaultStoreCore.Failure failure) {
            assertEquals(VaultStoreCore.ALREADY_EXISTS, failure.code);
        }

        // a Keystore signature verifies with the software P-256 code of the crypto primitives
        byte[] signature = HardwareKeys.sign("test.sign", data, "sha256", "raw");
        assertEquals(64, signature.length);
        Map<String, Object> verify = new HashMap<>();
        verify.put("algorithm", "p256");
        verify.put("publicKey", created.get("publicKey"));
        verify.put("data", CryptoPrimitives.encodeBinary(data, false));
        verify.put("signature", CryptoPrimitives.encodeBinary(signature, false));
        assertEquals(Boolean.TRUE, CryptoPrimitives.perform("verify", verify));
        verify.put("data", CryptoPrimitives.encodeBinary("other data".getBytes("UTF-8"), false));
        assertEquals(Boolean.FALSE, CryptoPrimitives.perform("verify", verify));

        if (HardwareKeys.hasKeyAgreement()) {
            Map<String, Object> agree = HardwareKeys.create(context, "test.agree", "keyAgreement", false, true);
            Map<String, Object> generate = new HashMap<>();
            generate.put("algorithm", "p256");
            @SuppressWarnings("unchecked")
            Map<String, Object> peer = (Map<String, Object>) CryptoPrimitives.perform("generateKeyPair", generate);
            byte[] shared = HardwareKeys.agree("test.agree", CryptoPrimitives.decodeBinary(String.valueOf(peer.get("publicKey")), false));
            Map<String, Object> software = new HashMap<>();
            software.put("algorithm", "p256");
            software.put("privateKey", peer.get("privateKey"));
            software.put("publicKey", agree.get("publicKey"));
            assertEquals(CryptoPrimitives.perform("keyAgreement", software), CryptoPrimitives.encodeBinary(shared, false));
            assertEquals(Arrays.asList("test.agree", "test.sign"), HardwareKeys.list());
            assertTrue(HardwareKeys.delete("test.agree"));
        }
        assertEquals(Collections.singletonList("test.sign"), HardwareKeys.list());
        assertTrue(HardwareKeys.delete("test.sign"));
        assertFalse(HardwareKeys.delete("test.sign"));
        assertNull(HardwareKeys.info("test.sign"));
        assertEquals(Collections.emptySet(), aliases());
    }

    /** The wipe of the store: every entry, the file, every key. A second wipe has nothing to do and says so. */
    @Test
    public void clearAllRemovesTheFileAndTheKeys() throws Exception {
        store.setItem("one", "1", false);
        store.setItem("two", "2", false);
        HardwareKeys.create(context, "test.key", "sign", false, true);
        assertTrue(preferencesFile().exists());
        assertEquals(3, aliases().size());

        assertTrue(VaultStoreAndroid.clearAll(context));
        assertFalse(preferencesFile().exists());
        assertEquals(Collections.emptySet(), aliases());
        assertFalse(VaultStoreAndroid.isClearPending(context));
        // the marker of a wipe that did not end: a new process finds it, and a wipe that works takes it away
        File marker = new File(context.getNoBackupFilesDir(), "vaultstore.clear-pending");
        assertTrue(marker.createNewFile());
        assertTrue(VaultStoreAndroid.isClearPending(context));
        assertTrue(VaultStoreAndroid.clearAll(context));
        assertFalse(marker.exists());
        assertFalse(VaultStoreAndroid.isClearPending(context));
        assertEquals(Collections.emptyList(), store.listKeys());
        assertNull(store.getItem("one"));
        assertEquals(Collections.emptyList(), HardwareKeys.list());

        // again, on an empty store: a success, and no file is made
        assertTrue(VaultStoreAndroid.clearAll(context));
        assertFalse(preferencesFile().exists());
        assertFalse(new File(context.getNoBackupFilesDir(), "vaultstore.clear-pending").exists());

        // a key that is made after the wipe started does not stay: the wipe raised the epoch
        int epoch = VaultStoreCore.epoch();
        VaultStoreAndroid.clearAll(context);
        assertFalse(VaultStoreCore.isCurrent(epoch));

        // the store works after the wipe
        store.setItem("one", "again", false);
        assertEquals("again", store.getItem("one"));
    }

    /**
     * The wipe of the app (VaultManagerModule.clearStorage) removes the store with the vaults. This case
     * clears the vaults of the app under test: it is for a test install.
     */
    @Test
    public void clearStorageOfTheVaultModuleRemovesTheStore() throws Exception {
        // This case wipes the vaults of the app under test. It runs only when the app has no vault entry: on
        // an install that holds accounts it is skipped, and it deletes nothing.
        Map<String, ?> existing = context.getSharedPreferences(PrefsStorage.KEYCHAIN_DATA, Context.MODE_PRIVATE).getAll();
        Assume.assumeTrue("the app under test has vault entries (" + existing.size() + "): the wipe case is skipped", existing.isEmpty());
        assertTrue(vault.createVault(VAULT_NAME, VAULT_DATA, VAULT_KEY));
        store.setItem("one", "1", false);
        HardwareKeys.create(context, "test.key", "sign", false, true);

        vault.clearStorage();

        assertFalse(vault.vaultExist(VAULT_NAME));
        assertFalse(preferencesFile().exists());
        assertEquals(Collections.emptySet(), aliases());
        assertEquals(Collections.emptyList(), VaultStoreAndroid.create(context).listKeys());
    }
}
