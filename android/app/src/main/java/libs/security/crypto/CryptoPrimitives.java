package libs.security.crypto;

import org.bouncycastle.asn1.x9.X9ECParameters;
import org.bouncycastle.crypto.Digest;
import org.bouncycastle.crypto.digests.SHA256Digest;
import org.bouncycastle.crypto.digests.SHA512Digest;
import org.bouncycastle.crypto.ec.CustomNamedCurves;
import org.bouncycastle.crypto.agreement.X25519Agreement;
import org.bouncycastle.crypto.generators.Argon2BytesGenerator;
import org.bouncycastle.crypto.generators.HKDFBytesGenerator;
import org.bouncycastle.crypto.generators.PKCS5S2ParametersGenerator;
import org.bouncycastle.crypto.generators.SCrypt;
import org.bouncycastle.crypto.params.Argon2Parameters;
import org.bouncycastle.crypto.params.ECDomainParameters;
import org.bouncycastle.crypto.params.ECPrivateKeyParameters;
import org.bouncycastle.crypto.params.ECPublicKeyParameters;
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters;
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters;
import org.bouncycastle.crypto.params.HKDFParameters;
import org.bouncycastle.crypto.params.KeyParameter;
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters;
import org.bouncycastle.crypto.params.X25519PublicKeyParameters;
import org.bouncycastle.crypto.signers.ECDSASigner;
import org.bouncycastle.crypto.signers.Ed25519Signer;
import org.bouncycastle.crypto.signers.HMacDSAKCalculator;
import org.bouncycastle.math.ec.ECPoint;
import org.bouncycastle.math.ec.FixedPointCombMultiplier;

import java.math.BigInteger;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Crypto primitives for JS (docs/crypto-module.md). Pure Java: no Android class, so the same code runs in the
 * JVM unit tests (android/app/src/test/java/libs/security/crypto).
 *
 * One entry point: {@link #perform(String, Map)}. The parameters and results are the ones of the JS API; binary
 * values are hex (default) or base64 strings. The same operations, limits and error values exist on iOS
 * (ios/Xaman/Libs/Security/Crypto/CryptoPrimitives.swift).
 *
 * AES, HMAC, SHA-2 and the P-256 private-key operations (sign, key agreement) use the platform providers.
 * X25519, Ed25519, secp256k1, the ECDSA verification, HKDF, PBKDF2 and scrypt use the BouncyCastle lightweight
 * API (the library is already part of the app; no provider is registered). Argon2id uses BouncyCastle too.
 * UOV and SHAKE use the native engine of {@link Uov} (C code, the same source as on iOS); the library is loaded
 * at the first UOV or SHAKE call.
 *
 * Nothing here writes a log line, and no error text holds a parameter value.
 */
public final class CryptoPrimitives {
    private CryptoPrimitives() {
    }

    /* Error values (the same on iOS) */
    public static final String INVALID_INPUT = "INVALID_INPUT";
    public static final String INVALID_KEY = "INVALID_KEY";
    public static final String NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String DECRYPT_FAILED = "DECRYPT_FAILED";
    public static final String OPERATION_FAILED = "OPERATION_FAILED";

    /* Limits (the same on iOS) */
    public static final int MAX_DATA_BYTES = 8 * 1024 * 1024;
    public static final int GCM_IV_MIN = 12;
    public static final int GCM_IV_MAX = 64;
    public static final int GCM_TAG_BYTES = 16;
    public static final int KDF_MAX_OUTPUT = 1024;
    // random bytes for one call: the limit of crypto.getRandomValues (WebCrypto)
    public static final int RANDOM_MAX_BYTES = 65536;
    // The salt (pbkdf2, scrypt) or the info (hkdf) is hashed again for each block of output. The bytes of it
    // that one call hashes in total: output blocks x length of the salt / info. 64 MiB.
    public static final long KDF_MAX_HASHED_BYTES = 64L * 1024 * 1024;
    public static final int PBKDF2_MAX_ITERATIONS = 10_000_000;
    // the total work of one call: iterations x output blocks (a block = one hash length of output)
    public static final long PBKDF2_MAX_WORK = 10_000_000;
    // the three buffers of scrypt together: 128 x r x N + 128 x r x p + 256 x r bytes. 65 MiB, so that
    // N = 65536 with r = 8 (64 MiB for the largest buffer) is inside the limit.
    public static final long SCRYPT_MAX_MEMORY = 65L * 1024 * 1024;
    // BouncyCastle fails for r above 512 (ArrayIndexOutOfBoundsException); no parameter set in use has r above 32
    public static final int SCRYPT_MAX_R = 64;
    public static final int SCRYPT_MAX_P = 16;
    // the total work of one call: N x r x p
    public static final long SCRYPT_MAX_WORK = 4_194_304;
    public static final int ARGON2_MAX_MEMORY_KIB = 64 * 1024;
    public static final int ARGON2_MAX_ITERATIONS = 64;
    public static final int ARGON2_MAX_PARALLELISM = 16;
    // the total work of one call: iterations x memoryKiB
    public static final long ARGON2_MAX_WORK = 1_048_576;
    // UOV and SHAKE: the limits of the C engine (ios/Xaman/Libs/Security/Crypto/Uov.h). A unit test compares
    // these values with the ones that the engine reports (Uov.nativeLimits), in the order of UOV_LIMIT_NAMES.
    public static final int UOV_MIN_M = 2;
    public static final int UOV_MIN_V = 16;
    public static final int UOV_GF16_MAX_M = 64;
    public static final int UOV_GF16_MAX_V = 96;
    public static final int UOV_GF256_MAX_M = 96;
    public static final int UOV_GF256_MAX_V = 163;
    public static final int UOV_MAX_SALT_BYTES = 64;
    public static final int UOV_MIN_SECRET_SEED_BYTES = 16;
    public static final int UOV_MAX_SECRET_SEED_BYTES = 64;
    public static final int UOV_PUBLIC_SEED_BYTES = 16;
    public static final int UOV_MAX_MEMORY_BYTES = 8 * 1024 * 1024;
    public static final int UOV_MAX_SIGN_ATTEMPTS = 256;
    public static final int XOF_MAX_OUTPUT_BYTES = 1024 * 1024;
    static final List<String> UOV_LIMIT_NAMES = Arrays.asList(
            "uovMinM", "uovMinV", "uovGf16MaxM", "uovGf16MaxV", "uovGf256MaxM", "uovGf256MaxV", "uovMaxSaltBytes",
            "uovMinSecretSeedBytes", "uovMaxSecretSeedBytes", "uovPublicSeedBytes", "uovMaxMemoryBytes",
            "uovMaxSignAttempts", "xofMaxOutputBytes");
    static final int[] UOV_LIMIT_VALUES = {
            UOV_MIN_M, UOV_MIN_V, UOV_GF16_MAX_M, UOV_GF16_MAX_V, UOV_GF256_MAX_M, UOV_GF256_MAX_V, UOV_MAX_SALT_BYTES,
            UOV_MIN_SECRET_SEED_BYTES, UOV_MAX_SECRET_SEED_BYTES, UOV_PUBLIC_SEED_BYTES, UOV_MAX_MEMORY_BYTES,
            UOV_MAX_SIGN_ATTEMPTS, XOF_MAX_OUTPUT_BYTES};

    public static final List<String> OPERATIONS = Arrays.asList(
            "randomBytes", "digest", "hmac", "aesEncrypt", "aesDecrypt", "pbkdf2", "hkdf", "scrypt", "argon2id",
            "generateKeyPair", "getPublicKey", "sign", "verify", "keyAgreement",
            "kemEncapsulate", "kemDecapsulate", "xof", "uovPublicKey", "uovSign", "uovVerify",
            "mldsaPublicKey", "mldsaSign", "mldsaVerify");

    /** A failure with a stable value for JS and the facts of the native error, when there is one. */
    public static final class Failure extends Exception {
        public final String code;
        public final String nativeClass;
        public final String nativeMessage;

        Failure(String code, String message) {
            this(code, message, null);
        }

        Failure(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
            this.nativeClass = cause == null ? null : cause.getClass().getName();
            this.nativeMessage = cause == null ? null : scrub(cause.getMessage());
        }
    }

    private static final Pattern HEX_GROUPS = Pattern.compile("(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{2,}(?:[ :][0-9a-fA-F]{2,}){3,}(?![0-9A-Za-z])");
    private static final Pattern BYTE_LIST = Pattern.compile("(?:-?\\d{1,3}\\s*,\\s*){7,}-?\\d{1,3}");
    private static final Pattern HEX_RUN = Pattern.compile("(?:0x)?[0-9a-fA-F]{16,}");
    private static final Pattern TOKEN_RUN = Pattern.compile("[A-Za-z0-9+/=_-]{40,}");
    private static final Pattern BASE64 = Pattern.compile("[A-Za-z0-9+/]*={0,2}");

    /**
     * Takes binary values out of a native error text: such a text must never carry key material. Covered:
     * hex in groups with a space or colon between them (a hex dump), a list of decimal byte values (the text
     * of Arrays.toString), a hex run of 16 or more characters, a base64 / base64url run of 40 or more.
     */
    public static String scrub(String text) {
        if (text == null) {
            return null;
        }
        String clean = HEX_GROUPS.matcher(text).replaceAll("[hex]");
        clean = BYTE_LIST.matcher(clean).replaceAll("[bytes]");
        clean = HEX_RUN.matcher(clean).replaceAll("[hex]");
        clean = TOKEN_RUN.matcher(clean).replaceAll("[data]");
        return clean.length() > 300 ? clean.substring(0, 300) : clean;
    }

    /* Capabilities ==================================================================== */

    /**
     * What this build can do. ML-KEM has no implementation on Android. This call loads libxamancrypto.so (it asks
     * the ML-DSA engine for its name): the library has no load-time code, so the load only maps the file.
     */
    public static Map<String, Object> capabilities(int osApiLevel, String osVersion) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("version", 1);
        result.put("platform", "android");
        result.put("osVersion", osVersion);
        result.put("osApiLevel", osApiLevel);
        result.put("encodings", Arrays.asList("hex", "base64"));
        result.put("digest", Arrays.asList("sha256", "sha512"));
        result.put("hmac", Arrays.asList("sha256", "sha512"));
        result.put("aes", Arrays.asList("gcm", "cbc"));
        result.put("pbkdf2", Arrays.asList("sha256", "sha512"));
        result.put("hkdf", Arrays.asList("sha256", "sha512"));
        result.put("scrypt", true);
        result.put("argon2id", true);
        result.put("random", true);
        result.put("keyPair", Arrays.asList("x25519", "ed25519", "p256", "secp256k1"));
        result.put("signature", Arrays.asList("ed25519", "p256", "secp256k1"));
        result.put("keyAgreement", Arrays.asList("x25519", "p256", "secp256k1"));
        result.put("kem", new ArrayList<String>());
        result.put("xof", Arrays.asList("shake128", "shake256"));
        // UOV signatures with run-time parameters (docs/crypto-module.md, "UOV")
        Map<String, Object> uov = new LinkedHashMap<>();
        uov.put("fields", Arrays.asList(16, 256));
        uov.put("hash", Arrays.asList("shake128", "shake256"));
        uov.put("expander", Arrays.asList("aes128ctr", "aes128ctr-4r"));
        uov.put("keyForms", Arrays.asList("classic", "compressed"));
        result.put("uov", uov);
        // a signature of these algorithms is the same for the same key and data (RFC 6979 / RFC 8032)
        result.put("deterministicSignature", Arrays.asList("ed25519", "secp256k1"));
        Map<String, Object> limits = new LinkedHashMap<>();
        limits.put("maxDataBytes", MAX_DATA_BYTES);
        limits.put("gcmIvMinBytes", GCM_IV_MIN);
        limits.put("gcmIvMaxBytes", GCM_IV_MAX);
        limits.put("kdfMaxOutputBytes", KDF_MAX_OUTPUT);
        limits.put("randomMaxBytes", RANDOM_MAX_BYTES);
        limits.put("kdfMaxHashedBytes", (double) KDF_MAX_HASHED_BYTES);
        limits.put("pbkdf2MaxIterations", PBKDF2_MAX_ITERATIONS);
        limits.put("pbkdf2MaxWork", (double) PBKDF2_MAX_WORK);
        limits.put("scryptMaxMemoryBytes", (double) SCRYPT_MAX_MEMORY);
        limits.put("scryptMaxR", SCRYPT_MAX_R);
        limits.put("scryptMaxP", SCRYPT_MAX_P);
        limits.put("scryptMaxWork", (double) SCRYPT_MAX_WORK);
        limits.put("argon2MaxMemoryKiB", ARGON2_MAX_MEMORY_KIB);
        limits.put("argon2MaxIterations", ARGON2_MAX_ITERATIONS);
        limits.put("argon2MaxParallelism", ARGON2_MAX_PARALLELISM);
        limits.put("argon2MaxWork", (double) ARGON2_MAX_WORK);
        limits.put("xofMaxOutputBytes", XOF_MAX_OUTPUT_BYTES);
        for (int i = 0; i < UOV_LIMIT_NAMES.size() - 1; i++) {
            limits.put(UOV_LIMIT_NAMES.get(i), UOV_LIMIT_VALUES[i]);
        }
        // the ML-DSA engine (mldsaPublicKey, mldsaSign, mldsaVerify): libxamancrypto.so
        if (Mldsa.available()) {
            Map<String, Object> mldsa = new LinkedHashMap<>();
            mldsa.put("engine", Mldsa.nativeEngine());
            // the set of parameter names and options that this build knows: a later build has a higher number
            mldsa.put("version", MLDSA_VERSION);
            mldsa.put("parameterSets", Arrays.asList(44, 65, 87));
            mldsa.put("keyForms", Arrays.asList("seed", "secretKey"));
            mldsa.put("preHash", Arrays.asList(MLDSA_HASHES));
            mldsa.put("externalMu", true);
            mldsa.put("deterministic", true);
            mldsa.put("hedged", true);
            result.put("mldsa", mldsa);
            limits.put("mldsaMaxContextBytes", Mldsa.MAX_CONTEXT_BYTES);
            limits.put("mldsaMaxMessageBytes", Mldsa.MAX_MESSAGE_BYTES);
        }
        result.put("limits", limits);
        return result;
    }

    /** True for the operations that can take long: the module runs them on its own thread. */
    public static boolean isHeavy(String operation) {
        return "pbkdf2".equals(operation) || "scrypt".equals(operation) || "argon2id".equals(operation)
                || "uovPublicKey".equals(operation) || "uovSign".equals(operation) || "uovVerify".equals(operation)
                || "mldsaPublicKey".equals(operation) || "mldsaSign".equals(operation) || "mldsaVerify".equals(operation);
    }

    /* Entry point ==================================================================== */

    /**
     * @return a String (one binary value), a Boolean (verify) or a Map of String to String
     */
    public static Object perform(String operation, Map<String, Object> params) throws Failure {
        if (params == null) {
            throw new Failure(INVALID_INPUT, "params: an object is required");
        }
        Input in = new Input(params);
        try {
            switch (operation == null ? "" : operation) {
                case "randomBytes":
                    return in.out(randomBytes(in.integer("length", 0, RANDOM_MAX_BYTES)));
                case "digest":
                    return in.out(digest(in.hash(), in.bytes("data")));
                case "hmac":
                    return in.out(hmac(in.hash(), in.bytes("key", 1, MAX_DATA_BYTES), in.bytes("data")));
                case "aesEncrypt":
                    return aesEncrypt(in);
                case "aesDecrypt":
                    return aesDecrypt(in);
                case "pbkdf2":
                    return pbkdf2(in);
                case "hkdf":
                    return hkdf(in);
                case "scrypt":
                    return scrypt(in);
                case "argon2id":
                    return argon2id(in);
                case "generateKeyPair":
                    return generateKeyPair(in);
                case "getPublicKey":
                    return in.out(publicKey(in.algorithm(), in.bytes("privateKey"), in.flag("compressed", true)));
                case "sign":
                    return sign(in);
                case "verify":
                    return verify(in);
                case "keyAgreement":
                    return keyAgreement(in);
                case "kemEncapsulate":
                case "kemDecapsulate":
                    in.algorithm();
                    throw new Failure(NOT_SUPPORTED, "algorithm: not supported on this device");
                case "xof":
                    return xof(in);
                case "uovPublicKey":
                    return uovPublicKey(in);
                case "uovSign":
                    return uovSign(in);
                case "uovVerify":
                    return uovVerify(in);
                case "mldsaPublicKey":
                case "mldsaSign":
                case "mldsaVerify":
                    if (!Mldsa.available()) {
                        throw new Failure(NOT_SUPPORTED, "ML-DSA: not in this build");
                    }
                    return "mldsaPublicKey".equals(operation) ? mldsaPublicKey(in)
                            : "mldsaSign".equals(operation) ? mldsaSign(in) : mldsaVerify(in);
                default:
                    throw new Failure(NOT_SUPPORTED, "operation: not supported");
            }
        } catch (Failure failure) {
            throw failure;
        } catch (OutOfMemoryError error) {
            throw new Failure(OPERATION_FAILED, operation + ": not enough memory", error);
        } catch (UnsatisfiedLinkError error) {
            // a build without libxamancrypto (the UOV engine and SHAKE)
            throw new Failure(NOT_SUPPORTED, operation + ": not in this build", error);
        } catch (Exception error) {
            throw new Failure(OPERATION_FAILED, operation + ": failed", error);
        }
    }

    /* Parameters ==================================================================== */

    private static final class Input {
        private final Map<String, Object> params;
        private final boolean base64;

        Input(Map<String, Object> params) throws Failure {
            this.params = params;
            Object encoding = params.get("encoding");
            if (encoding == null || "hex".equals(encoding)) {
                base64 = false;
            } else if ("base64".equals(encoding)) {
                base64 = true;
            } else {
                throw new Failure(INVALID_INPUT, "encoding: hex or base64");
            }
        }

        boolean has(String name) {
            return params.get(name) != null;
        }

        /** An object inside the parameters (the parameter set of a UOV call). */
        @SuppressWarnings("unchecked")
        Input object(String name) throws Failure {
            Object value = params.get(name);
            if (!(value instanceof Map)) {
                throw new Failure(INVALID_INPUT, name + ": an object is required");
            }
            return new Input((Map<String, Object>) value);
        }

        String text(String name) throws Failure {
            Object value = params.get(name);
            if (!(value instanceof String)) {
                throw new Failure(INVALID_INPUT, name + ": a string is required");
            }
            return (String) value;
        }

        String choice(String name, String fallback, String... allowed) throws Failure {
            Object value = params.get(name);
            if (value == null && fallback != null) {
                return fallback;
            }
            if (value instanceof String) {
                for (String option : allowed) {
                    if (option.equals(value)) {
                        return option;
                    }
                }
            }
            throw new Failure(INVALID_INPUT, name + ": not a known value");
        }

        String hash() throws Failure {
            return choice("hash", null, "sha256", "sha512");
        }

        String algorithm() throws Failure {
            return choice("algorithm", null,
                    "x25519", "ed25519", "p256", "secp256k1", "mlkem768", "mlkem1024", "mldsa65", "mldsa87");
        }

        boolean flag(String name, boolean fallback) throws Failure {
            Object value = params.get(name);
            if (value == null) {
                return fallback;
            }
            if (!(value instanceof Boolean)) {
                throw new Failure(INVALID_INPUT, name + ": true or false");
            }
            return (Boolean) value;
        }

        int integer(String name, long min, long max) throws Failure {
            Object value = params.get(name);
            if (!(value instanceof Number)) {
                throw new Failure(INVALID_INPUT, name + ": a number is required");
            }
            double number = ((Number) value).doubleValue();
            if (number != Math.rint(number) || number < min || number > max) {
                throw new Failure(INVALID_INPUT, name + ": a whole number from " + min + " to " + max);
            }
            return (int) number;
        }

        byte[] bytes(String name) throws Failure {
            return bytes(name, 0, MAX_DATA_BYTES);
        }

        byte[] bytes(String name, int min, int max) throws Failure {
            byte[] value = decode(name, text(name));
            if (value.length < min || value.length > max) {
                throw new Failure(INVALID_INPUT, min == max
                        ? name + ": " + min + " bytes are required"
                        : name + ": " + min + " to " + max + " bytes");
            }
            return value;
        }

        /**
         * A secret value (a seed, the input of xof). As bytes(), but the decoded bytes are set to zero before a
         * refusal. The caller sets the result to zero after use. (The text of the value is a string of JS and of
         * the bridge: it cannot be set to zero.)
         */
        byte[] secretBytes(String name, int min, int max) throws Failure {
            byte[] value = decode(name, text(name));
            if (value.length < min || value.length > max) {
                Arrays.fill(value, (byte) 0);
                throw new Failure(INVALID_INPUT, min == max
                        ? name + ": " + min + " bytes are required"
                        : name + ": " + min + " to " + max + " bytes");
            }
            return value;
        }

        byte[] optionalBytes(String name, int max) throws Failure {
            return has(name) ? bytes(name, 0, max) : new byte[0];
        }

        /**
         * Refuses a parameter name that this build does not know, and a null value. For the functions whose
         * options select what is signed: a name of a later JS version (or a wrong spelling) must not be
         * dropped without a sign, because the call would then sign or verify another form.
         */
        void allow(java.util.Set<String> names) throws Failure {
            for (Map.Entry<String, Object> entry : params.entrySet()) {
                if (!names.contains(entry.getKey())) {
                    throw new Failure(INVALID_INPUT, "params: a parameter name that this version does not know");
                }
                if (entry.getValue() == null) {
                    throw new Failure(INVALID_INPUT, entry.getKey() + ": null is not a value");
                }
            }
        }

        /** The length of the text of `count` bytes: 2 characters for a byte in hex, 4 for each 3 bytes in base64. */
        private int encodedLength(int count) {
            return base64 ? ((count + 2) / 3) * 4 : count * 2;
        }

        /**
         * The same as bytes(name, min, max), with the limit checked on the length of the text before the text
         * is decoded: a value above the limit costs no memory and no time.
         */
        byte[] boundedBytes(String name, int min, int max) throws Failure {
            if (text(name).length() > encodedLength(max)) {
                throw new Failure(INVALID_INPUT, min == max
                        ? name + ": " + min + " bytes are required"
                        : name + ": " + min + " to " + max + " bytes");
            }
            return bytes(name, min, max);
        }

        byte[] optionalBoundedBytes(String name, int max) throws Failure {
            return has(name) ? boundedBytes(name, 0, max) : new byte[0];
        }

        /**
         * A secret value of exactly `count` bytes, decoded straight into one array that the caller fills with
         * zeros after use: no other array holds a copy. The text of the parameter itself is a string of JS and
         * of the bridge, which this code cannot clear.
         */
        byte[] secret(String name, int count) throws Failure {
            String value = text(name);
            Failure failure = new Failure(INVALID_INPUT, name + ": " + count + " bytes are required");
            if (value.length() != encodedLength(count)) {
                throw failure;
            }
            byte[] out = new byte[count];
            int written = 0;
            boolean complete = false;
            try {
                if (base64) {
                    // standard base64 with padding, the rule of decode()
                    int group = 0;
                    int filled = 0;
                    int padding = 0;
                    for (int i = 0; i < value.length(); i++) {
                        char c = value.charAt(i);
                        if (c == '=') {
                            padding++;
                            group <<= 6;
                        } else {
                            int six = sextet(c);
                            if (padding != 0 || six < 0) {
                                throw failure;
                            }
                            group = (group << 6) | six;
                        }
                        if (++filled == 4) {
                            if (padding > 2) {
                                throw failure;
                            }
                            for (int index = 0; index < 3 - padding; index++) {
                                if (written >= count) {
                                    throw failure;
                                }
                                out[written++] = (byte) (group >> (16 - 8 * index));
                            }
                            group = 0;
                            filled = 0;
                        }
                    }
                    if (filled != 0) {
                        throw failure;
                    }
                } else {
                    for (int i = 0; i < value.length(); i += 2) {
                        int high = nibble(value.charAt(i));
                        int low = nibble(value.charAt(i + 1));
                        if (high < 0 || low < 0) {
                            throw failure;
                        }
                        out[written++] = (byte) ((high << 4) | low);
                    }
                }
                if (written != count) {
                    throw failure;
                }
                complete = true;
                return out;
            } finally {
                if (!complete) {
                    Arrays.fill(out, (byte) 0);
                }
            }
        }

        private static int sextet(char c) {
            if (c >= 'A' && c <= 'Z') {
                return c - 'A';
            }
            if (c >= 'a' && c <= 'z') {
                return c - 'a' + 26;
            }
            if (c >= '0' && c <= '9') {
                return c - '0' + 52;
            }
            return c == '+' ? 62 : c == '/' ? 63 : -1;
        }

        private byte[] decode(String name, String value) throws Failure {
            byte[] out = decodeBinary(value, base64);
            if (out == null) {
                throw new Failure(INVALID_INPUT, name + (base64 ? ": not base64" : ": not hex"));
            }
            return out;
        }

        String out(byte[] value) {
            return encodeBinary(value, base64);
        }
    }

    /* Binary values as text (also used by the vault store) ============================================ */

    /** Hex (upper or lower case) or standard base64 with padding to bytes; null when the text is not that. */
    public static byte[] decodeBinary(String value, boolean base64) {
        if (value == null) {
            return null;
        }
        if (base64) {
            // groups of 4 characters, = only at the end (the same rule on iOS)
            if ((value.length() & 3) != 0 || !BASE64.matcher(value).matches()) {
                return null;
            }
            try {
                return Base64.getDecoder().decode(value);
            } catch (IllegalArgumentException error) {
                return null;
            }
        }
        int length = value.length();
        if ((length & 1) != 0) {
            return null;
        }
        byte[] out = new byte[length >> 1];
        for (int i = 0; i < length; i += 2) {
            int high = nibble(value.charAt(i));
            int low = nibble(value.charAt(i + 1));
            if (high < 0 || low < 0) {
                // the bytes that are decoded so far can be a part of a secret
                Arrays.fill(out, (byte) 0);
                return null;
            }
            out[i >> 1] = (byte) ((high << 4) | low);
        }
        return out;
    }

    private static int nibble(char c) {
        if (c >= '0' && c <= '9') {
            return c - '0';
        }
        if (c >= 'a' && c <= 'f') {
            return c - 'a' + 10;
        }
        if (c >= 'A' && c <= 'F') {
            return c - 'A' + 10;
        }
        return -1;
    }

    /** Bytes to lower case hex or to standard base64 with padding. */
    public static String encodeBinary(byte[] value, boolean base64) {
        return base64 ? Base64.getEncoder().encodeToString(value) : Crypto.BytesToHex(value);
    }

    /** An ECDSA signature of a 256-bit curve in the other form (raw or der); null when it is not in the form `from`. */
    public static byte[] convertEcdsaSignature(byte[] signature, String from, String to) {
        BigInteger[] rs = EcdsaSignature.parse(signature, from);
        return rs == null ? null : EcdsaSignature.encode(rs[0], rs[1], to);
    }

    /** True for the 65-byte uncompressed form of a point of P-256. */
    public static boolean isP256PublicKey(byte[] publicKey) {
        try {
            return publicKey != null && point("p256", publicKey) != null;
        } catch (Failure failure) {
            return false;
        }
    }

    /* Hash, HMAC ==================================================================== */

    private static byte[] digest(String hash, byte[] data) throws Exception {
        return MessageDigest.getInstance("sha256".equals(hash) ? "SHA-256" : "SHA-512").digest(data);
    }

    private static byte[] hmac(String hash, byte[] key, byte[] data) throws Exception {
        String name = "sha256".equals(hash) ? "HmacSHA256" : "HmacSHA512";
        Mac mac = Mac.getInstance(name);
        mac.init(new SecretKeySpec(key, name));
        return mac.doFinal(data);
    }

    private static Digest bouncyDigest(String hash) {
        return "sha256".equals(hash) ? new SHA256Digest() : new SHA512Digest();
    }

    /* AES-256 ==================================================================== */

    private static Object aesEncrypt(Input in) throws Exception {
        String mode = in.choice("mode", null, "gcm", "cbc");
        byte[] key = in.bytes("key", 32, 32);
        Map<String, Object> result = new LinkedHashMap<>();
        if ("gcm".equals(mode)) {
            byte[] iv = in.bytes("iv", GCM_IV_MIN, GCM_IV_MAX);
            byte[] data = in.bytes("data");
            byte[] aad = in.optionalBytes("aad", MAX_DATA_BYTES);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(GCM_TAG_BYTES * 8, iv));
            cipher.updateAAD(aad);
            byte[] sealed = cipher.doFinal(data);
            int split = sealed.length - GCM_TAG_BYTES;
            result.put("ciphertext", in.out(Arrays.copyOfRange(sealed, 0, split)));
            result.put("tag", in.out(Arrays.copyOfRange(sealed, split, sealed.length)));
            return result;
        }
        byte[] iv = in.bytes("iv", 16, 16);
        byte[] data = in.bytes("data");
        // PKCS5Padding with AES is PKCS#7 (the name PKCS7Padding does not exist on a desktop JVM)
        Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        result.put("ciphertext", in.out(cipher.doFinal(data)));
        return result;
    }

    private static Object aesDecrypt(Input in) throws Exception {
        String mode = in.choice("mode", null, "gcm", "cbc");
        byte[] key = in.bytes("key", 32, 32);
        if ("gcm".equals(mode)) {
            byte[] iv = in.bytes("iv", GCM_IV_MIN, GCM_IV_MAX);
            byte[] data = in.bytes("data");
            byte[] tag = in.bytes("tag", GCM_TAG_BYTES, GCM_TAG_BYTES);
            byte[] aad = in.optionalBytes("aad", MAX_DATA_BYTES);
            byte[] sealed = new byte[data.length + tag.length];
            System.arraycopy(data, 0, sealed, 0, data.length);
            System.arraycopy(tag, 0, sealed, data.length, tag.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(GCM_TAG_BYTES * 8, iv));
            cipher.updateAAD(aad);
            try {
                return in.out(cipher.doFinal(sealed));
            } catch (Exception error) {
                throw new Failure(DECRYPT_FAILED, "aesDecrypt: the data, tag, key, iv and aad do not match", error);
            }
        }
        byte[] iv = in.bytes("iv", 16, 16);
        byte[] data = in.bytes("data");
        if (data.length == 0 || data.length % 16 != 0) {
            throw new Failure(DECRYPT_FAILED, "aesDecrypt: the data is not a whole number of blocks");
        }
        Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        try {
            return in.out(cipher.doFinal(data));
        } catch (Exception error) {
            throw new Failure(DECRYPT_FAILED, "aesDecrypt: the padding is not correct", error);
        }
    }

    /* Random bytes ==================================================================== */

    /** Fills an array with random bytes. */
    interface RandomSource {
        void fill(byte[] bytes) throws Exception;
    }

    /**
     * Bytes of the system generator: a new SecureRandom of the default provider for each call, with no seed
     * (not getInstanceStrong: it gives no better bytes and can block). A failure is an error, never a short
     * or empty result. This is the only path of the app: no field or setter can give it another source.
     */
    static byte[] randomBytes(int count) throws Failure {
        return randomBytes(count, bytes -> new SecureRandom().nextBytes(bytes));
    }

    /** The same with the source as a parameter: only the unit tests call this, with a source that fails. */
    static byte[] randomBytes(int count, RandomSource source) throws Failure {
        if (count < 0 || count > RANDOM_MAX_BYTES) {
            throw new Failure(INVALID_INPUT, "length: 0 to " + RANDOM_MAX_BYTES + " is required");
        }
        byte[] bytes = new byte[count];
        try {
            source.fill(bytes);
        } catch (Exception error) {
            throw new Failure(OPERATION_FAILED, "randomBytes: failed", error);
        }
        return bytes;
    }

    /**
     * The blocking form, for the native module: the bytes as text (hex or base64), or null for a parameter
     * that is not valid and for a failure of the generator. Never a shorter or empty text for a length above 0.
     * An encoding of null is the default (hex).
     */
    static String randomBytesTextOrNull(Object length, Object encoding) {
        try {
            HashMap<String, Object> values = new HashMap<>();
            if (length != null) {
                values.put("length", length);
            }
            if (encoding != null) {
                values.put("encoding", encoding);
            }
            Object result = perform("randomBytes", values);
            return result instanceof String ? (String) result : null;
        } catch (Throwable error) {
            return null;
        }
    }

    /* Key derivation ==================================================================== */

    private static Object pbkdf2(Input in) throws Exception {
        String hash = in.hash();
        byte[] password = in.bytes("password", 1, MAX_DATA_BYTES);
        byte[] salt = in.bytes("salt");
        int iterations = in.integer("iterations", 1, PBKDF2_MAX_ITERATIONS);
        int length = in.integer("length", 1, KDF_MAX_OUTPUT);
        int hashLength = "sha256".equals(hash) ? 32 : 64;
        int blocks = (length + hashLength - 1) / hashLength;
        if ((long) iterations * blocks > PBKDF2_MAX_WORK) {
            throw new Failure(INVALID_INPUT, "iterations, length: more work than the limit");
        }
        // each block of output hashes the whole salt once
        if ((long) blocks * salt.length > KDF_MAX_HASHED_BYTES) {
            throw new Failure(INVALID_INPUT, "salt, length: more bytes to hash than the limit");
        }
        PKCS5S2ParametersGenerator generator = new PKCS5S2ParametersGenerator(bouncyDigest(hash));
        generator.init(password, salt, iterations);
        return in.out(((KeyParameter) generator.generateDerivedParameters(length * 8)).getKey());
    }

    private static Object hkdf(Input in) throws Exception {
        String hash = in.hash();
        byte[] ikm = in.bytes("ikm", 1, MAX_DATA_BYTES);
        byte[] salt = in.optionalBytes("salt", MAX_DATA_BYTES);
        byte[] info = in.optionalBytes("info", MAX_DATA_BYTES);
        int hashLength = "sha256".equals(hash) ? 32 : 64;
        // the limit of RFC 5869
        int length = in.integer("length", 1, 255 * hashLength);
        // each block of output hashes the whole info once
        if ((long) ((length + hashLength - 1) / hashLength) * info.length > KDF_MAX_HASHED_BYTES) {
            throw new Failure(INVALID_INPUT, "info, length: more bytes to hash than the limit");
        }
        HKDFBytesGenerator generator = new HKDFBytesGenerator(bouncyDigest(hash));
        generator.init(new HKDFParameters(ikm, salt, info));
        byte[] out = new byte[length];
        generator.generateBytes(out, 0, length);
        return in.out(out);
    }

    private static Object scrypt(Input in) throws Exception {
        byte[] password = in.bytes("password", 1, MAX_DATA_BYTES);
        byte[] salt = in.bytes("salt");
        int n = in.integer("N", 2, 1 << 30);
        int r = in.integer("r", 1, SCRYPT_MAX_R);
        int p = in.integer("p", 1, SCRYPT_MAX_P);
        int length = in.integer("length", 1, KDF_MAX_OUTPUT);
        if (Integer.bitCount(n) != 1) {
            throw new Failure(INVALID_INPUT, "N: a power of 2 is required");
        }
        // RFC 7914: N is less than 2^(128 * r / 8); only r = 1 can break this rule below the memory limit
        if (r == 1 && n >= 65536) {
            throw new Failure(INVALID_INPUT, "N, r: N is too large for r = 1");
        }
        // the three buffers that the algorithm needs: V (128 x r x N), B (128 x r x p), XY (256 x r)
        if (128L * r * n + 128L * r * p + 256L * r > SCRYPT_MAX_MEMORY) {
            throw new Failure(INVALID_INPUT, "N, r, p: more memory than the limit");
        }
        if ((long) n * r * p > SCRYPT_MAX_WORK) {
            throw new Failure(INVALID_INPUT, "N, r, p: more work than the limit");
        }
        // the first step of scrypt is PBKDF2 with 128 x r x p bytes of output: 4 x r x p blocks, each hashes the salt
        if (4L * r * p * salt.length > KDF_MAX_HASHED_BYTES) {
            throw new Failure(INVALID_INPUT, "salt, r, p: more bytes to hash than the limit");
        }
        return in.out(SCrypt.generate(password, salt, n, r, p, length));
    }

    /** Argon2id, version 1.3 (RFC 9106). */
    private static Object argon2id(Input in) throws Exception {
        byte[] password = in.bytes("password", 1, MAX_DATA_BYTES);
        byte[] salt = in.bytes("salt", 8, MAX_DATA_BYTES);
        byte[] secret = in.optionalBytes("secret", MAX_DATA_BYTES);
        byte[] associatedData = in.optionalBytes("associatedData", MAX_DATA_BYTES);
        int iterations = in.integer("iterations", 1, ARGON2_MAX_ITERATIONS);
        int parallelism = in.integer("parallelism", 1, ARGON2_MAX_PARALLELISM);
        int memoryKiB = in.integer("memoryKiB", 8L * parallelism, ARGON2_MAX_MEMORY_KIB);
        int length = in.integer("length", 4, KDF_MAX_OUTPUT);
        if ((long) iterations * memoryKiB > ARGON2_MAX_WORK) {
            throw new Failure(INVALID_INPUT, "iterations, memoryKiB: more work than the limit");
        }
        Argon2Parameters.Builder builder = new Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
                .withVersion(Argon2Parameters.ARGON2_VERSION_13)
                .withSalt(salt)
                .withIterations(iterations)
                .withMemoryAsKB(memoryKiB)
                .withParallelism(parallelism);
        if (secret.length > 0) {
            builder.withSecret(secret);
        }
        if (associatedData.length > 0) {
            builder.withAdditional(associatedData);
        }
        Argon2BytesGenerator generator = new Argon2BytesGenerator();
        generator.init(builder.build());
        byte[] out = new byte[length];
        generator.generateBytes(password, out);
        return in.out(out);
    }

    /* Curves ==================================================================== */

    private static final class P256 {
        static final X9ECParameters X9 = CustomNamedCurves.getByName("secp256r1");
        static final ECDomainParameters DOMAIN = new ECDomainParameters(X9.getCurve(), X9.getG(), X9.getN(), X9.getH());
        static final ECParameterSpec SPEC;

        static {
            try {
                AlgorithmParameters parameters = AlgorithmParameters.getInstance("EC");
                parameters.init(new ECGenParameterSpec("secp256r1"));
                SPEC = parameters.getParameterSpec(ECParameterSpec.class);
            } catch (Exception error) {
                throw new IllegalStateException("P-256 is not available", error);
            }
        }
    }

    private static final class K256 {
        static final X9ECParameters X9 = CustomNamedCurves.getByName("secp256k1");
        static final ECDomainParameters DOMAIN = new ECDomainParameters(X9.getCurve(), X9.getG(), X9.getN(), X9.getH());
        static final BigInteger HALF_N = X9.getN().shiftRight(1);
    }

    private static X9ECParameters curve(String algorithm) {
        return "p256".equals(algorithm) ? P256.X9 : K256.X9;
    }

    /** A private scalar: 32 bytes, 1 to n - 1. */
    private static BigInteger scalar(String algorithm, byte[] privateKey) throws Failure {
        if (privateKey.length != 32) {
            throw new Failure(INVALID_INPUT, "privateKey: 32 bytes are required");
        }
        BigInteger d = new BigInteger(1, privateKey);
        if (d.signum() == 0 || d.compareTo(curve(algorithm).getN()) >= 0) {
            throw new Failure(INVALID_KEY, "privateKey: not valid for this curve");
        }
        return d;
    }

    /** A public point: P-256 takes the uncompressed form only, secp256k1 the compressed and uncompressed form. */
    private static ECPoint point(String algorithm, byte[] publicKey) throws Failure {
        boolean uncompressed = publicKey.length == 65 && publicKey[0] == 0x04;
        boolean compressed = publicKey.length == 33 && (publicKey[0] == 0x02 || publicKey[0] == 0x03);
        if (!(uncompressed || (compressed && "secp256k1".equals(algorithm)))) {
            throw new Failure(INVALID_INPUT, "p256".equals(algorithm)
                    ? "publicKey: the 65-byte uncompressed point is required"
                    : "publicKey: a 33-byte or 65-byte point is required");
        }
        try {
            ECPoint point = curve(algorithm).getCurve().decodePoint(publicKey);
            if (point.isInfinity() || !point.isValid()) {
                throw new Failure(INVALID_KEY, "publicKey: not a point of this curve");
            }
            return point.normalize();
        } catch (Failure failure) {
            throw failure;
        } catch (Exception error) {
            throw new Failure(INVALID_KEY, "publicKey: not a point of this curve");
        }
    }

    private static byte[] fixed32(BigInteger value) {
        byte[] raw = value.toByteArray();
        byte[] out = new byte[32];
        int copy = Math.min(raw.length, 32);
        System.arraycopy(raw, raw.length - copy, out, 32 - copy, copy);
        return out;
    }

    private static PrivateKey p256Private(BigInteger d) throws Exception {
        return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(d, P256.SPEC));
    }

    private static PublicKey p256Public(ECPoint point) throws Exception {
        java.security.spec.ECPoint w = new java.security.spec.ECPoint(
                point.getAffineXCoord().toBigInteger(), point.getAffineYCoord().toBigInteger());
        return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(w, P256.SPEC));
    }

    private static byte[] publicKey(String algorithm, byte[] privateKey, boolean compressed) throws Failure {
        switch (algorithm) {
            case "x25519":
                requireLength("privateKey", privateKey, 32);
                return new X25519PrivateKeyParameters(privateKey, 0).generatePublicKey().getEncoded();
            case "ed25519":
                requireLength("privateKey", privateKey, 32);
                return new Ed25519PrivateKeyParameters(privateKey, 0).generatePublicKey().getEncoded();
            case "p256":
            case "secp256k1":
                BigInteger d = scalar(algorithm, privateKey);
                ECPoint q = new FixedPointCombMultiplier().multiply(curve(algorithm).getG(), d).normalize();
                return q.getEncoded("secp256k1".equals(algorithm) && compressed);
            default:
                throw new Failure(NOT_SUPPORTED, "algorithm: not supported on this device");
        }
    }

    private static void requireLength(String name, byte[] value, int length) throws Failure {
        if (value.length != length) {
            throw new Failure(INVALID_INPUT, name + ": " + length + " bytes are required");
        }
    }

    private static Object generateKeyPair(Input in) throws Failure {
        String algorithm = in.algorithm();
        boolean compressed = in.flag("compressed", true);
        SecureRandom random = new SecureRandom();
        byte[] privateKey = new byte[32];
        switch (algorithm) {
            case "x25519":
            case "ed25519":
                random.nextBytes(privateKey);
                break;
            case "p256":
            case "secp256k1":
                BigInteger n = curve(algorithm).getN();
                BigInteger d;
                do {
                    random.nextBytes(privateKey);
                    d = new BigInteger(1, privateKey);
                } while (d.signum() == 0 || d.compareTo(n) >= 0);
                break;
            default:
                throw new Failure(NOT_SUPPORTED, "algorithm: not supported on this device");
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("privateKey", in.out(privateKey));
        result.put("publicKey", in.out(publicKey(algorithm, privateKey, compressed)));
        Arrays.fill(privateKey, (byte) 0);
        return result;
    }

    /* Signatures ==================================================================== */

    /** The 32-byte value that ECDSA signs: SHA-256 of the data, or the data itself with hash none. */
    private static byte[] ecdsaDigest(Input in, byte[] data) throws Exception {
        String hash = in.choice("hash", "sha256", "sha256", "none");
        if ("none".equals(hash)) {
            if (data.length != 32) {
                throw new Failure(INVALID_INPUT, "data: with hash none, a 32-byte digest is required");
            }
            return data;
        }
        return digest("sha256", data);
    }

    private static Object sign(Input in) throws Exception {
        String algorithm = in.algorithm();
        byte[] privateKey = in.bytes("privateKey");
        byte[] data = in.bytes("data");
        switch (algorithm) {
            case "ed25519": {
                requireLength("privateKey", privateKey, 32);
                Ed25519Signer signer = new Ed25519Signer();
                signer.init(true, new Ed25519PrivateKeyParameters(privateKey, 0));
                signer.update(data, 0, data.length);
                return in.out(signer.generateSignature());
            }
            case "p256": {
                String format = in.choice("format", "raw", "raw", "der");
                byte[] digest = ecdsaDigest(in, data);
                Signature signature = Signature.getInstance("NONEwithECDSA");
                signature.initSign(p256Private(scalar(algorithm, privateKey)));
                signature.update(digest);
                BigInteger[] rs = EcdsaSignature.parseDer(signature.sign());
                if (rs == null) {
                    throw new Failure(OPERATION_FAILED, "sign: the provider gave an unknown signature form");
                }
                return in.out(EcdsaSignature.encode(rs[0], rs[1], format));
            }
            case "secp256k1": {
                String format = in.choice("format", "raw", "raw", "der");
                byte[] digest = ecdsaDigest(in, data);
                ECDSASigner signer = new ECDSASigner(new HMacDSAKCalculator(new SHA256Digest()));
                signer.init(true, new ECPrivateKeyParameters(scalar(algorithm, privateKey), K256.DOMAIN));
                BigInteger[] rs = signer.generateSignature(digest);
                BigInteger s = rs[1].compareTo(K256.HALF_N) > 0 ? K256.X9.getN().subtract(rs[1]) : rs[1];
                return in.out(EcdsaSignature.encode(rs[0], s, format));
            }
            default:
                throw new Failure(NOT_SUPPORTED, "algorithm: no signature with this algorithm on this device");
        }
    }

    /**
     * True or false. False also for a signature or a public key of the correct length that is not valid;
     * an error only for a parameter that is missing or has the wrong form or length.
     */
    private static Object verify(Input in) throws Exception {
        String algorithm = in.algorithm();
        byte[] publicKey = in.bytes("publicKey");
        byte[] data = in.bytes("data");
        byte[] signature = in.bytes("signature");
        switch (algorithm) {
            case "ed25519": {
                requireLength("publicKey", publicKey, 32);
                if (signature.length != 64 || isEd25519SmallOrder(publicKey)) {
                    return false;
                }
                try {
                    Ed25519Signer verifier = new Ed25519Signer();
                    verifier.init(false, new Ed25519PublicKeyParameters(publicKey, 0));
                    verifier.update(data, 0, data.length);
                    return verifier.verifySignature(signature);
                } catch (Exception error) {
                    return false;
                }
            }
            case "p256":
            case "secp256k1": {
                String format = in.choice("format", "raw", "raw", "der");
                byte[] digest = ecdsaDigest(in, data);
                ECPoint point;
                try {
                    point = point(algorithm, publicKey);
                } catch (Failure failure) {
                    if (INVALID_KEY.equals(failure.code)) {
                        return false;
                    }
                    throw failure;
                }
                BigInteger[] rs = EcdsaSignature.parse(signature, format);
                BigInteger n = curve(algorithm).getN();
                if (rs == null || rs[0].signum() <= 0 || rs[1].signum() <= 0
                        || rs[0].compareTo(n) >= 0 || rs[1].compareTo(n) >= 0) {
                    return false;
                }
                if ("secp256k1".equals(algorithm) && rs[1].compareTo(K256.HALF_N) > 0) {
                    return false;
                }
                // A verification has no secret value. BouncyCastle does it for both curves, so that the answer
                // is the same on every Android version (the platform providers differ in edge cases).
                try {
                    ECDSASigner verifier = new ECDSASigner();
                    verifier.init(false, new ECPublicKeyParameters(point,
                            "secp256k1".equals(algorithm) ? K256.DOMAIN : P256.DOMAIN));
                    return verifier.verifySignature(digest, rs[0], rs[1]);
                } catch (Exception error) {
                    return false;
                }
            }
            default:
                throw new Failure(NOT_SUPPORTED, "algorithm: no signature with this algorithm on this device");
        }
    }

    /**
     * The 8 points of small order of Curve25519 in Edwards form (the identity included), in every encoding.
     * With such a public key a signature can verify for any message, and the libraries do not agree on them
     * (CryptoKit accepts them, BouncyCastle refuses them): verify gives false on both platforms.
     * The list is the one of libsodium: the y coordinate, compared without the sign bit of x.
     */
    private static final String[] ED25519_SMALL_ORDER = {
            "0000000000000000000000000000000000000000000000000000000000000000", // y = 0, order 4
            "0100000000000000000000000000000000000000000000000000000000000000", // y = 1, the identity
            "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", // order 8
            "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", // order 8
            "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", // y = p - 1, order 2
            "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", // y = p: 0, not canonical
            "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", // y = p + 1: 1, not canonical
    };

    static boolean isEd25519SmallOrder(byte[] publicKey) {
        if (publicKey.length != 32) {
            return false;
        }
        byte[] key = publicKey.clone();
        key[31] &= 0x7f;
        String hex = Crypto.BytesToHex(key);
        for (String encoding : ED25519_SMALL_ORDER) {
            if (encoding.equals(hex)) {
                return true;
            }
        }
        return false;
    }

    /* Key agreement ==================================================================== */

    /** X25519: the 32-byte output of RFC 7748. P-256, secp256k1: the 32-byte x coordinate of the shared point. */
    private static Object keyAgreement(Input in) throws Exception {
        String algorithm = in.algorithm();
        byte[] privateKey = in.bytes("privateKey");
        byte[] publicKey = in.bytes("publicKey");
        switch (algorithm) {
            case "x25519": {
                requireLength("privateKey", privateKey, 32);
                requireLength("publicKey", publicKey, 32);
                X25519Agreement agreement = new X25519Agreement();
                agreement.init(new X25519PrivateKeyParameters(privateKey, 0));
                byte[] shared = new byte[32];
                try {
                    agreement.calculateAgreement(new X25519PublicKeyParameters(publicKey, 0), shared, 0);
                } catch (IllegalStateException error) {
                    throw new Failure(INVALID_KEY, "publicKey: the shared secret is all zero");
                }
                return in.out(shared);
            }
            case "p256": {
                BigInteger d = scalar(algorithm, privateKey);
                ECPoint point = point(algorithm, publicKey);
                KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
                agreement.init(p256Private(d));
                agreement.doPhase(p256Public(point), true);
                byte[] shared = agreement.generateSecret();
                return in.out(fixed32(new BigInteger(1, shared)));
            }
            case "secp256k1": {
                BigInteger d = scalar(algorithm, privateKey);
                ECPoint shared = point(algorithm, publicKey).multiply(d).normalize();
                if (shared.isInfinity()) {
                    throw new Failure(INVALID_KEY, "publicKey: not valid for a key agreement");
                }
                return in.out(fixed32(shared.getAffineXCoord().toBigInteger()));
            }
            default:
                throw new Failure(NOT_SUPPORTED, "algorithm: no key agreement with this algorithm on this device");
        }
    }

    /* SHAKE and UOV (the native engine, Uov.java) ==================================================== */

    /**
     * SHAKE128 / SHAKE256 with an output length. The input and the output can be secrets (a seed rule of JS): the
     * decoded input and the output bytes are set to zero before the method returns.
     */
    private static Object xof(Input in) throws Failure {
        int bits = "shake128".equals(in.choice("hash", null, "shake128", "shake256")) ? 128 : 256;
        int length = in.integer("length", 1, XOF_MAX_OUTPUT_BYTES);
        byte[] data = in.secretBytes("data", 0, MAX_DATA_BYTES);
        byte[] out = null;
        try {
            out = new byte[length];
            Uov.load();
            uovCheck(Uov.nativeXof(bits, data, out), "xof");
            return in.out(out);
        } finally {
            Arrays.fill(data, (byte) 0);
            if (out != null) {
                Arrays.fill(out, (byte) 0);
            }
        }
    }

    /** The parameter set of a UOV call and its sizes. */
    private static final class UovParameters {
        final int[] values = new int[9];
        int publicKeyBytes;
        int signatureBytes;
    }

    /**
     * The object `params` of the JS call. Every value is required; a value outside the limits of the engine is
     * INVALID_INPUT.
     */
    private static UovParameters uovParameters(Input in) throws Failure {
        Input values = in.object("params");
        UovParameters parameters = new UovParameters();
        int field = values.integer("field", 16, 256);
        if (field != 16 && field != 256) {
            throw new Failure(INVALID_INPUT, "params.field: 16 or 256");
        }
        int maxM = field == 16 ? UOV_GF16_MAX_M : UOV_GF256_MAX_M;
        int maxV = field == 16 ? UOV_GF16_MAX_V : UOV_GF256_MAX_V;
        int m = values.integer("m", UOV_MIN_M, maxM);
        int n = values.integer("n", UOV_MIN_M + UOV_MIN_V, maxM + maxV);
        parameters.values[0] = field;
        parameters.values[1] = n;
        parameters.values[2] = m;
        parameters.values[3] = "shake128".equals(values.choice("hash", null, "shake128", "shake256")) ? 128 : 256;
        parameters.values[4] = "aes128ctr".equals(values.choice("expander", null, "aes128ctr", "aes128ctr-4r")) ? 10 : 4;
        parameters.values[5] = values.integer("saltBytes", 0, UOV_MAX_SALT_BYTES);
        parameters.values[6] = values.integer("secretSeedBytes", UOV_MIN_SECRET_SEED_BYTES, UOV_MAX_SECRET_SEED_BYTES);
        parameters.values[7] = values.integer("publicSeedBytes", UOV_PUBLIC_SEED_BYTES, UOV_PUBLIC_SEED_BYTES);
        parameters.values[8] = "compressed".equals(values.choice("keyForm", null, "classic", "compressed")) ? 1 : 0;
        // the engine has the last word: n - m, even values for GF(16), the memory of one call
        Uov.load();
        long[] sizes = new long[3];
        if (Uov.nativeCheck(parameters.values, sizes) != Uov.OK) {
            throw new Failure(INVALID_INPUT, "params: outside the limits");
        }
        parameters.publicKeyBytes = (int) sizes[0];
        parameters.signatureBytes = (int) sizes[1];
        return parameters;
    }

    /** The result value of the engine as an error for JS. */
    private static void uovCheck(int status, String operation) throws Failure {
        switch (status) {
            case Uov.OK:
                return;
            case Uov.INVALID:
                throw new Failure(INVALID_INPUT, operation + ": a parameter or a length is not valid");
            case Uov.KEY_MISMATCH:
                throw new Failure(INVALID_KEY, "publicKey: not the public key of the secret seed");
            case Uov.NO_MEMORY:
                throw new Failure(OPERATION_FAILED, operation + ": not enough memory");
            default:
                throw new Failure(OPERATION_FAILED, operation + ": failed");
        }
    }

    private static Object uovPublicKey(Input in) throws Failure {
        UovParameters parameters = uovParameters(in);
        byte[] seed = in.secretBytes("secretSeed", parameters.values[6], parameters.values[6]);
        try {
            // inside the try: this array can be megabytes, and a failure to get it must not leave the seed
            byte[] publicKey = new byte[parameters.publicKeyBytes];
            uovCheck(Uov.nativePublicKey(parameters.values, seed, publicKey), "uovPublicKey");
            return in.out(publicKey);
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
    }

    /**
     * A signature. The salt is new random bytes for each call: no parameter of JS is a salt, and this class has
     * no method that takes one. (The tests with known answers call the engine, Uov.nativeSign.)
     */
    private static Object uovSign(Input in) throws Failure {
        UovParameters parameters = uovParameters(in);
        byte[] seed = in.secretBytes("secretSeed", parameters.values[6], parameters.values[6]);
        try {
            byte[] message = in.bytes("message");
            byte[] publicKey = in.has("publicKey") ? in.bytes("publicKey", parameters.publicKeyBytes, parameters.publicKeyBytes) : null;
            byte[] salt = new byte[parameters.values[5]];
            new SecureRandom().nextBytes(salt);
            byte[] signature = new byte[parameters.signatureBytes];
            uovCheck(Uov.nativeSign(parameters.values, seed, message, salt, publicKey, signature), "uovSign");
            return in.out(signature);
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
    }

    private static Object uovVerify(Input in) throws Failure {
        UovParameters parameters = uovParameters(in);
        byte[] publicKey = in.bytes("publicKey", parameters.publicKeyBytes, parameters.publicKeyBytes);
        byte[] message = in.bytes("message");
        byte[] signature = in.bytes("signature");
        int status = Uov.nativeVerify(parameters.values, publicKey, message, signature);
        if (status == Uov.REJECTED) {
            return Boolean.FALSE;
        }
        uovCheck(status, "uovVerify");
        return Boolean.TRUE;
    }

    /* ML-DSA engine (FIPS 204) ==================================================================== */

    // mldsaPublicKey, mldsaSign, mldsaVerify: the engine of Mldsa.c (the vendored mldsa-native library, portable
    // C) in libxamancrypto.so, the same code as on iOS. The engine checks every limit again, makes the random
    // bytes of a hedged signature itself and verifies each new signature before it returns it.

    static final int MLDSA_VERSION = 1;

    /* The parameter names of version 1. Every other name is refused (Input.allow). */
    private static final java.util.Set<String> MLDSA_KEY_NAMES = new java.util.HashSet<>(Arrays.asList(
            "encoding", "parameterSet", "seed", "secretKey"));
    private static final java.util.Set<String> MLDSA_SIGN_NAMES = new java.util.HashSet<>(Arrays.asList(
            "encoding", "parameterSet", "seed", "secretKey", "data", "context", "preHash", "externalMu", "deterministic"));
    private static final java.util.Set<String> MLDSA_VERIFY_NAMES = new java.util.HashSet<>(Arrays.asList(
            "encoding", "parameterSet", "publicKey", "signature", "data", "context", "preHash", "externalMu"));

    /** The pre-hash functions of FIPS 204; the number of a name in Mldsa.h is its index + 1. */
    static final String[] MLDSA_HASHES = {
            "sha224", "sha256", "sha384", "sha512", "sha512-224", "sha512-256",
            "sha3-224", "sha3-256", "sha3-384", "sha3-512", "shake128", "shake256",
    };

    /** The parameter set and its sizes: {set, public key bytes, secret key bytes, signature bytes}. */
    private static int[] mldsaSizes(Input in) throws Failure {
        int set = in.integer("parameterSet", 0, 1000);
        int[] sizes = new int[3];
        if (Mldsa.nativeSizes(set, sizes) != Mldsa.OK) {
            throw new Failure(INVALID_INPUT, "parameterSet: 44, 65 or 87");
        }
        return new int[]{set, sizes[0], sizes[1], sizes[2]};
    }

    /** What is signed: the mode, the pre-hash number, the context and the data. The same rules as on iOS. */
    private static final class MldsaMessage {
        int mode = Mldsa.MODE_PURE;
        int preHash = 0;
        byte[] context;
        byte[] data;

        MldsaMessage(Input in) throws Failure {
            if (in.flag("externalMu", false)) {
                // mu is the whole input of the signature: a context or a pre-hash has no place in this call
                if (in.has("preHash")) {
                    throw new Failure(INVALID_INPUT, "preHash: not with externalMu");
                }
                mode = Mldsa.MODE_EXTERNAL_MU;
                context = in.optionalBoundedBytes("context", 0);
                data = in.boundedBytes("data", Mldsa.MU_BYTES, Mldsa.MU_BYTES);
                return;
            }
            context = in.optionalBoundedBytes("context", Mldsa.MAX_CONTEXT_BYTES);
            if (in.has("preHash")) {
                String name = in.choice("preHash", null, MLDSA_HASHES);
                preHash = Arrays.asList(MLDSA_HASHES).indexOf(name) + 1;
                mode = Mldsa.MODE_PREHASH;
                int digestBytes = Mldsa.nativeDigestBytes(preHash);
                data = in.boundedBytes("data", digestBytes, digestBytes);
            } else {
                data = in.boundedBytes("data", 0, Mldsa.MAX_MESSAGE_BYTES);
            }
        }
    }

    /** The signing key: `seed` (32 bytes) or `secretKey` (the expanded key of the set), exactly one of the two. */
    private static byte[] mldsaKey(Input in, int[] sizes) throws Failure {
        if (in.has("seed") == in.has("secretKey")) {
            throw new Failure(INVALID_INPUT, "seed, secretKey: one of the two is required");
        }
        return in.has("seed") ? in.secret("seed", Mldsa.SEED_BYTES) : in.secret("secretKey", sizes[2]);
    }

    /** The error of a result value of the engine that is not OK. */
    private static Failure mldsaFailure(String operation, int status) {
        switch (status) {
            case Mldsa.INVALID:
                return new Failure(INVALID_INPUT, operation + ": a parameter is outside its limits");
            case Mldsa.INVALID_KEY:
                return new Failure(INVALID_KEY, "secretKey: not a valid key of this parameter set");
            default:
                return new Failure(OPERATION_FAILED, operation + ": failed");
        }
    }

    private static Object mldsaPublicKey(Input in) throws Failure {
        in.allow(MLDSA_KEY_NAMES);
        int[] sizes = mldsaSizes(in);
        byte[] key = mldsaKey(in, sizes);
        try {
            byte[] out = new byte[sizes[1]];
            int status = Mldsa.nativePublicKey(sizes[0], in.has("seed") ? Mldsa.KEY_SEED : Mldsa.KEY_EXPANDED, key, out);
            if (status != Mldsa.OK) {
                throw mldsaFailure("mldsaPublicKey", status);
            }
            return in.out(out);
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    private static Object mldsaSign(Input in) throws Failure {
        in.allow(MLDSA_SIGN_NAMES);
        int[] sizes = mldsaSizes(in);
        boolean deterministic = in.flag("deterministic", false);
        MldsaMessage message = new MldsaMessage(in);
        byte[] key = mldsaKey(in, sizes);
        try {
            byte[] out = new byte[sizes[3]];
            int status = Mldsa.nativeSign(sizes[0], message.mode, message.preHash, message.context, message.data,
                    in.has("seed") ? Mldsa.KEY_SEED : Mldsa.KEY_EXPANDED, key, deterministic, out);
            if (status != Mldsa.OK) {
                throw mldsaFailure("mldsaSign", status);
            }
            return in.out(out);
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    /**
     * True or false. False also for a signature of the wrong length; an error for a parameter that is missing
     * or outside its limits, a public key of the wrong length included.
     */
    private static Object mldsaVerify(Input in) throws Failure {
        in.allow(MLDSA_VERIFY_NAMES);
        int[] sizes = mldsaSizes(in);
        MldsaMessage message = new MldsaMessage(in);
        byte[] publicKey = in.boundedBytes("publicKey", sizes[1], sizes[1]);
        byte[] signature = in.boundedBytes("signature", 0, MAX_DATA_BYTES);
        int status = Mldsa.nativeVerify(sizes[0], message.mode, message.preHash, message.context, message.data,
                publicKey, signature);
        if (status == Mldsa.OK) {
            return true;
        }
        if (status == Mldsa.REJECTED) {
            return false;
        }
        throw mldsaFailure("mldsaVerify", status);
    }
}
