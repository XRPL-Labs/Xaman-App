package libs.security.crypto;

/**
 * TEST SOURCES ONLY: the test functions of the ML-DSA engine. They exist in the host library of the JVM unit
 * tests (scripts/crypto-vectors/build-uov-host-library.sh, built with XAMAN_MLDSA_TEST_HOOKS) and not in
 * libxamancrypto.so of the app; this class is not in the app either.
 */
final class MldsaTestHooks {
    private MldsaTestHooks() {
    }

    /** A signature with the 32 random bytes `rnd` of the caller in place of new random bytes. */
    static native int nativeSignWithRandom(int parameterSet, int mode, int preHash, byte[] context, byte[] message,
                                           int keyForm, byte[] key, byte[] rnd, byte[] out);

    /** The key pair of a seed, with the expanded secret key. */
    static native int nativeKeyPair(int parameterSet, byte[] seed, byte[] publicKey, byte[] secretKey);
}
