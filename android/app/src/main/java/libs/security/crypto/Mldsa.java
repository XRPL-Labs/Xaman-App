package libs.security.crypto;

/**
 * The native ML-DSA engine (docs/crypto-module.md, "ML-DSA"): a part of libxamancrypto.so (the library of the
 * UOV engine, built from android/app/src/main/cpp). The C source is the one of the iOS app
 * (ios/Xaman/Libs/Security/Crypto/Mldsa.c); xaman_mldsa_jni.c is its JNI layer.
 *
 * The library is loaded at the first call, not before. Every native method gives the result value of the
 * engine (Mldsa.h); CryptoPrimitives makes the error for JS. No method takes random bytes: the engine makes
 * the random bytes of a hedged signature itself.
 */
final class Mldsa {
    private Mldsa() {
    }

    /* Result values of the engine (Mldsa.h) */
    static final int OK = 0;
    static final int INVALID = 1;
    static final int INVALID_KEY = 2;
    static final int FAILED = 3;
    static final int REJECTED = 4;

    /* What the message is (Mldsa.h) */
    static final int MODE_PURE = 0;
    static final int MODE_PREHASH = 1;
    static final int MODE_EXTERNAL_MU = 2;

    /* The form of the signing key (Mldsa.h) */
    static final int KEY_SEED = 0;
    static final int KEY_EXPANDED = 1;

    static final int SEED_BYTES = 32;
    static final int MU_BYTES = 64;
    static final int MAX_CONTEXT_BYTES = 255;
    static final int MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

    private static boolean missing;

    /**
     * Loads libxamancrypto.so at the first call (the one loader of the library is Uov.load).
     * @return false when the build has no libxamancrypto
     */
    static synchronized boolean available() {
        if (missing) {
            return false;
        }
        try {
            Uov.load();
            return true;
        } catch (UnsatisfiedLinkError error) {
            missing = true;
            return false;
        }
    }

    static native String nativeEngine();

    /** sizes: int[3] = public key bytes, secret key bytes, signature bytes */
    static native int nativeSizes(int parameterSet, int[] sizes);

    /** The digest length of a pre-hash number, or 0. */
    static native int nativeDigestBytes(int preHash);

    static native int nativePublicKey(int parameterSet, int keyForm, byte[] key, byte[] out);

    static native int nativeSign(int parameterSet, int mode, int preHash, byte[] context, byte[] message,
                                 int keyForm, byte[] key, boolean deterministic, byte[] out);

    static native int nativeVerify(int parameterSet, int mode, int preHash, byte[] context, byte[] message,
                                   byte[] publicKey, byte[] signature);
}
