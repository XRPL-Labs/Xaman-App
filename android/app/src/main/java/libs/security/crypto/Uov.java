package libs.security.crypto;

/**
 * The native UOV engine and SHAKE (docs/crypto-module.md, "UOV"): libxamancrypto.so, built from
 * android/app/src/main/cpp. The C source is the one of the iOS app (ios/Xaman/Libs/Security/Crypto/Uov.c).
 *
 * The library is loaded at the first call, not before. Every native method gives the result value of the
 * engine (Uov.h); CryptoPrimitives makes the error for JS.
 */
final class Uov {
    private Uov() {
    }

    /* Result values of the engine (Uov.h) */
    static final int OK = 0;
    static final int INVALID = 1;
    static final int NO_MEMORY = 2;
    static final int FAILED = 3;
    static final int REJECTED = 4;
    static final int KEY_MISMATCH = 5;

    private static boolean loaded;

    /** @throws UnsatisfiedLinkError when the build has no libxamancrypto */
    static synchronized void load() {
        if (!loaded) {
            System.loadLibrary("xamancrypto");
            loaded = true;
        }
    }

    /**
     * The limits of the engine, in the order of CryptoPrimitives.UOV_LIMIT_NAMES. out: int[13].
     */
    static native int nativeLimits(int[] out);

    /**
     * params: int[9] = field, n, m, hash bits, expander rounds, salt bytes, secret seed bytes, public seed bytes,
     * compressed public key (0 / 1). sizes: long[3] = public key bytes, signature bytes, memory bytes.
     */
    static native int nativeCheck(int[] params, long[] sizes);

    static native int nativePublicKey(int[] params, byte[] secretSeed, byte[] out);

    /** publicKey can be null. */
    static native int nativeSign(int[] params, byte[] secretSeed, byte[] message, byte[] salt, byte[] publicKey, byte[] out);

    static native int nativeVerify(int[] params, byte[] publicKey, byte[] message, byte[] signature);

    static native int nativeXof(int bits, byte[] input, byte[] out);
}
