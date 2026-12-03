package libs.security.vault.store;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * The secure key-value store for JS (docs/vault-store.md): the rules of the store, without any Android class,
 * so that the same code runs in the JVM unit tests (android/app/src/test/java/libs/security/vault/store).
 *
 * Where the entries are kept ({@link Entries}: an own preferences file) and how a value is encrypted
 * ({@link Wrapper}: Android Keystore keys) come from VaultStoreAndroid.
 *
 * Namespace: this class only reads and writes entries of its own file, with names that start with "item.",
 * and only asks the wrapper for the key of such an entry. It has no way to name a vault entry, the storage
 * encryption key or the device identifier.
 *
 * A write never puts the value of before at risk: each write gets a new key (a new "generation"), the new
 * entry is stored, and only then the key of before is deleted. When any step fails, the entry and the key of
 * before are as they were.
 */
public final class VaultStoreCore {
    /* Error values (the same on iOS) */
    public static final String INVALID_INPUT = "INVALID_INPUT";
    public static final String NOT_FOUND = "NOT_FOUND";
    public static final String ALREADY_EXISTS = "ALREADY_EXISTS";
    public static final String NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String AUTH_CANCELLED = "AUTH_CANCELLED";
    public static final String AUTH_FAILED = "AUTH_FAILED";
    public static final String AUTH_NOT_AVAILABLE = "AUTH_NOT_AVAILABLE";
    public static final String OPERATION_FAILED = "OPERATION_FAILED";

    /* Limits (the same on iOS) */
    public static final int MAX_KEY_LENGTH = 128;
    public static final int MAX_VALUE_BYTES = 8192;
    public static final int MAX_KEY_ID_LENGTH = 64;

    static final String ENTRY_PREFIX = "item.";

    /**
     * The lock for the short steps that change the store: the write of an entry, a remove, the check after a
     * new hardware-bound key, and the wipe (VaultStoreAndroid.clearAll). Never held while a key is made (that
     * can take seconds in StrongBox) or while a prompt shows, so the wipe never waits for those.
     */
    public static final Object LOCK = new Object();

    // Goes up at each wipe. A write reads it before it makes its key; when the number changed before the write
    // is stored, a wipe ran in between: the write stores nothing and deletes its key.
    private static final AtomicInteger EPOCH = new AtomicInteger();

    public static int epoch() {
        return EPOCH.get();
    }

    /** Called by the wipe, inside LOCK, before it deletes anything. */
    static void nextEpoch() {
        EPOCH.incrementAndGet();
    }

    /** For a hardware-bound key that was made: inside LOCK, true when no wipe ran since `epoch` was read. */
    static boolean isCurrent(int epoch) {
        return EPOCH.get() == epoch;
    }

    /** A failure with a stable value for JS and the facts of the native error, when there is one. */
    public static final class Failure extends Exception {
        public final String code;
        public final String nativeClass;
        public final String nativeMessage;

        public Failure(String code, String message) {
            this(code, message, null);
        }

        public Failure(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
            this.nativeClass = cause == null ? null : cause.getClass().getName();
            this.nativeMessage = cause == null ? null : scrub(cause.getMessage());
        }
    }

    private static final Pattern ALIAS = Pattern.compile("app\\.xaman\\.vaultstore\\.(item|auth|key)\\.[A-Za-z0-9._#-]+");

    /**
     * The text of a native error for JS: no binary value (the filter of the crypto primitives) and no name of
     * an item or key (a Keystore alias of the store holds that name).
     */
    public static String scrub(String text) {
        if (text == null) {
            return null;
        }
        return libs.security.crypto.CryptoPrimitives.scrub(ALIAS.matcher(text).replaceAll("[alias]"));
    }

    /** The key of an entry can only be used after a device authentication: the module asks for it and tries again. */
    public static final class AuthenticationRequired extends Exception {
        public AuthenticationRequired(Throwable cause) {
            super("device authentication required", cause);
        }
    }

    /** The persistent name-to-text map of the store (an own preferences file on a device). */
    public interface Entries {
        String get(String name);

        void put(String name, String value) throws Exception;

        void remove(String name) throws Exception;

        Set<String> names();
    }

    /**
     * Encrypts and decrypts the value of one entry with a key that belongs to that entry only. A generation
     * names one key of an entry: 8 hex characters, new for each write.
     */
    public interface Wrapper {
        /** Makes the key of this generation. @return the text to store for this entry */
        String wrap(String key, String generation, String value, boolean requireAuthentication) throws Exception;

        /** @return the value; AuthenticationRequired when the device must authenticate the user first */
        String unwrap(String key, String generation, String envelope) throws Exception;

        /** Deletes the key of one generation of this entry. */
        void forget(String key, String generation) throws Exception;

        /** Deletes the keys of all generations of this entry. */
        void forgetAll(String key) throws Exception;
    }

    private final Entries entries;
    private final Wrapper wrapper;

    public VaultStoreCore(Entries entries, Wrapper wrapper) {
        this.entries = entries;
        this.wrapper = wrapper;
    }

    /**
     * Key names and key ids: A-Z a-z 0-9 . _ - only. A name is part of a preferences key and of a Keystore
     * alias; the same rule on iOS.
     */
    public static String checkName(String name, String what, int maxLength) throws Failure {
        if (name == null || name.isEmpty() || name.length() > maxLength) {
            throw new Failure(INVALID_INPUT, what + ": 1 to " + maxLength + " characters are required");
        }
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            boolean ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                    || c == '.' || c == '_' || c == '-';
            if (!ok) {
                throw new Failure(INVALID_INPUT, what + ": only A-Z a-z 0-9 . _ - are accepted");
            }
        }
        return name;
    }

    private static Failure failed(String operation, Exception error) {
        return new Failure(OPERATION_FAILED, operation + ": failed", error);
    }

    private static final SecureRandom RANDOM = new SecureRandom();

    private static String newGeneration(String not) {
        while (true) {
            String generation = String.format("%08x", RANDOM.nextInt());
            if (!generation.equals(not)) {
                return generation;
            }
        }
    }

    /** The stored text of an entry is GENERATION:ENVELOPE. @return { generation, envelope } or null */
    private static String[] parse(String text) {
        if (text == null) {
            return null;
        }
        int at = text.indexOf(':');
        if (at != 8) {
            throw new IllegalStateException("Unknown entry form");
        }
        return new String[]{text.substring(0, at), text.substring(at + 1)};
    }

    public void setItem(String key, String value, boolean requireAuthentication) throws Failure {
        checkName(key, "key", MAX_KEY_LENGTH);
        if (value == null) {
            throw new Failure(INVALID_INPUT, "value: a string is required");
        }
        if (value.getBytes(StandardCharsets.UTF_8).length > MAX_VALUE_BYTES) {
            throw new Failure(INVALID_INPUT, "value: at most " + MAX_VALUE_BYTES + " bytes (UTF-8)");
        }
        String name = ENTRY_PREFIX + key;
        String before = null;
        final int epoch;
        synchronized (LOCK) {
            epoch = EPOCH.get();
            try {
                String[] old = parse(entries.get(name));
                before = old == null ? null : old[0];
            } catch (RuntimeException unreadable) {
                // an entry in an unknown form: the write replaces it
            }
        }
        String generation = newGeneration(before);
        String text;
        try {
            // 1. the new key (not inside LOCK: it can take seconds). The entry and the key of before are not touched.
            text = generation + ":" + wrapper.wrap(key, generation, value, requireAuthentication);
        } catch (Exception error) {
            forgetQuietly(key, generation);
            throw error instanceof Failure ? (Failure) error : failed("setItem", error);
        }
        synchronized (LOCK) {
            if (EPOCH.get() != epoch) {
                // a wipe ran while the key was made: nothing of this write stays
                forgetQuietly(key, generation);
                throw new Failure(OPERATION_FAILED, "setItem: the store was wiped during the call");
            }
            try {
                // 2. the new entry
                entries.put(name, text);
            } catch (Exception error) {
                // the value of before can still be read; the key of the write that failed goes
                forgetQuietly(key, generation);
                throw failed("setItem", error);
            }
            // 3. the new entry is stored: the key of before is not needed any more
            if (before != null) {
                forgetQuietly(key, before);
            }
        }
    }

    // a key without an entry holds no data; removeItem and the wipe delete what stays
    private void forgetQuietly(String key, String generation) {
        try {
            wrapper.forget(key, generation);
        } catch (Exception ignored) {
            // see above
        }
    }

    /** The value, or null when there is no item with this key. */
    public String getItem(String key) throws Failure, AuthenticationRequired {
        checkName(key, "key", MAX_KEY_LENGTH);
        try {
            String[] entry;
            synchronized (LOCK) {
                entry = parse(entries.get(ENTRY_PREFIX + key));
            }
            if (entry == null) {
                return null;
            }
            // not inside LOCK: the Keystore can be slow
            return wrapper.unwrap(key, entry[0], entry[1]);
        } catch (AuthenticationRequired | Failure known) {
            throw known;
        } catch (Exception error) {
            throw failed("getItem", error);
        }
    }

    public boolean removeItem(String key) throws Failure {
        checkName(key, "key", MAX_KEY_LENGTH);
        synchronized (LOCK) {
            boolean existed = entries.get(ENTRY_PREFIX + key) != null;
            try {
                // the entry first: a key without an entry is harmless, an entry without its key cannot be read
                entries.remove(ENTRY_PREFIX + key);
                wrapper.forgetAll(key);
            } catch (Exception error) {
                throw failed("removeItem", error);
            }
            return existed;
        }
    }

    public boolean hasItem(String key) throws Failure {
        checkName(key, "key", MAX_KEY_LENGTH);
        synchronized (LOCK) {
            return entries.get(ENTRY_PREFIX + key) != null;
        }
    }

    /** The keys of all items, sorted. */
    public List<String> listKeys() {
        synchronized (LOCK) {
            List<String> keys = new ArrayList<>();
            for (String name : entries.names()) {
                if (name.startsWith(ENTRY_PREFIX)) {
                    keys.add(name.substring(ENTRY_PREFIX.length()));
                }
            }
            Collections.sort(keys);
            return keys;
        }
    }
}
