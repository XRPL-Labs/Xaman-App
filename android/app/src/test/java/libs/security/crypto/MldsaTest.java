package libs.security.crypto;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * The ML-DSA engine (docs/crypto-module.md, "ML-DSA"): mldsaPublicKey, mldsaSign, mldsaVerify.
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.security.crypto.*'
 *
 * The engine is C code. These tests run it through the JNI layer and the Java code of the app, as a library for
 * the machine of the build (task buildUovHostLibrary): the same sources as libxamancrypto.so, plus the test
 * functions of the engine (MldsaTestHooks).
 *
 * The known-answer file is scripts/crypto-vectors/vectors-mldsa.json (a sample of the NIST ACVP and Wycheproof
 * cases; scripts/crypto-vectors/mldsa-host/run.sh runs all of them through the same C code). The iOS tests read
 * the same file. Each run writes one line per case to android/app/build/crypto-outcomes/android-mldsa.txt (or
 * the directory of $XAMAN_CRYPTO_OUTCOMES).
 */
public class MldsaTest {
    private static final String MLDSA_MISSING = "ML-DSA HOST LIBRARY MISSING: libxamancrypto for this machine was not "
            + "built (scripts/crypto-vectors/build-uov-host-library.sh needs a C compiler and the JNI headers of the "
            + "JDK). The ML-DSA unit tests are SKIPPED. Set XAMAN_UOV_HOST_REQUIRED=1 to make this a failure.";

    /**
     * Every test of this class runs the engine: without the library for this machine each one is skipped (JUnit
     * assumption) with one clear line, or fails when XAMAN_UOV_HOST_REQUIRED is 1 (the CI run). The same rule as
     * the UOV tests (CryptoPrimitivesTest).
     */
    @Before
    public void requireEngine() {
        boolean loaded;
        try {
            Uov.load();
            loaded = true;
        } catch (UnsatisfiedLinkError error) {
            if ("1".equals(System.getenv("XAMAN_UOV_HOST_REQUIRED"))) {
                fail(MLDSA_MISSING + " (" + error.getMessage() + ")");
            }
            System.out.println(MLDSA_MISSING);
            loaded = false;
        }
        Assume.assumeTrue(MLDSA_MISSING, loaded);
    }

    // {set, public key bytes, secret key bytes, signature bytes}
    private static final int[][] SETS = {{44, 1312, 2560, 2420}, {65, 1952, 4032, 3309}, {87, 2592, 4896, 4627}};

    private static File repoFile(String relative) {
        File directory = new File(System.getProperty("user.dir")).getAbsoluteFile();
        while (directory != null) {
            File candidate = new File(directory, relative);
            if (candidate.exists()) {
                return candidate;
            }
            directory = directory.getParentFile();
        }
        throw new IllegalStateException(relative + " not found above " + System.getProperty("user.dir"));
    }

    private static File outcomesDirectory() {
        String target = System.getenv("XAMAN_CRYPTO_OUTCOMES");
        File directory = target != null && !target.isEmpty()
                ? new File(target).getAbsoluteFile().getParentFile()
                : new File("build/crypto-outcomes").getAbsoluteFile();
        directory.mkdirs();
        return directory;
    }

    private static String repeat(String text, int count) {
        StringBuilder out = new StringBuilder(text.length() * count);
        for (int i = 0; i < count; i++) {
            out.append(text);
        }
        return out.toString();
    }

    private static Map<String, Object> params(Object... pairs) {
        Map<String, Object> map = new HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            map.put((String) pairs[i], pairs[i + 1]);
        }
        return map;
    }

    private static Map<String, Object> with(Map<String, Object> base, Object... pairs) {
        Map<String, Object> map = new TreeMap<>(base);
        for (int i = 0; i < pairs.length; i += 2) {
            if (pairs[i + 1] == null) {
                map.remove((String) pairs[i]);
            } else {
                map.put((String) pairs[i], pairs[i + 1]);
            }
        }
        return map;
    }

    private static Object perform(String operation, Map<String, Object> callParams) throws CryptoPrimitives.Failure {
        return CryptoPrimitives.perform(operation, callParams);
    }

    private static String failure(String operation, Map<String, Object> callParams) {
        try {
            Object result = CryptoPrimitives.perform(operation, callParams);
            fail(operation + " gave a result: " + result);
            return null;
        } catch (CryptoPrimitives.Failure failure) {
            return failure.code;
        }
    }

    private static byte[] unhex(String hex) {
        return Crypto.HexToBytes(hex);
    }

    private static String sha256Hex(String hex) throws Exception {
        return Crypto.BytesToHex(MessageDigest.getInstance("SHA-256").digest(unhex(hex)));
    }

    private static String shortHash(String text) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
        return Crypto.BytesToHex(hash).substring(0, 16);
    }

    private static String base64(String hex) {
        return Base64.getEncoder().encodeToString(unhex(hex));
    }

    private static String json(Object value) {
        if (value instanceof Map) {
            StringBuilder out = new StringBuilder("{");
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                if (out.length() > 1) {
                    out.append(',');
                }
                out.append(json(String.valueOf(entry.getKey()))).append(':').append(json(entry.getValue()));
            }
            return out.append('}').toString();
        }
        if (value instanceof List) {
            StringBuilder out = new StringBuilder("[");
            for (Object item : (List<?>) value) {
                if (out.length() > 1) {
                    out.append(',');
                }
                out.append(json(item));
            }
            return out.append(']').toString();
        }
        if (value instanceof String) {
            return '"' + ((String) value).replace("\\", "\\\\").replace("\"", "\\\"") + '"';
        }
        return String.valueOf(value);
    }

    /** The expanded secret key of a seed (hex), from the test function of the engine. */
    private static String secretKeyForTests(int set, String seed) {
        assertTrue(Mldsa.available());
        int[] sizes = new int[3];
        assertEquals(Mldsa.OK, Mldsa.nativeSizes(set, sizes));
        byte[] publicKey = new byte[sizes[0]];
        byte[] secretKey = new byte[sizes[1]];
        assertEquals(Mldsa.OK, MldsaTestHooks.nativeKeyPair(set, unhex(seed), publicKey, secretKey));
        return Crypto.BytesToHex(secretKey);
    }

    /** mldsaSign with the random bytes of the case, through the test function of the engine. */
    private static String signWithRandomForTests(Map<String, Object> callParams, String rnd) throws Exception {
        int set = ((Number) callParams.get("parameterSet")).intValue();
        int[] sizes = new int[3];
        assertEquals(Mldsa.OK, Mldsa.nativeSizes(set, sizes));
        int mode = Mldsa.MODE_PURE;
        int preHash = 0;
        if (Boolean.TRUE.equals(callParams.get("externalMu"))) {
            mode = Mldsa.MODE_EXTERNAL_MU;
        } else if (callParams.get("preHash") != null) {
            mode = Mldsa.MODE_PREHASH;
            preHash = Arrays.asList(CryptoPrimitives.MLDSA_HASHES).indexOf(callParams.get("preHash")) + 1;
        }
        byte[] context = callParams.get("context") == null ? new byte[0] : unhex((String) callParams.get("context"));
        boolean seed = callParams.get("seed") != null;
        byte[] key = unhex((String) callParams.get(seed ? "seed" : "secretKey"));
        byte[] out = new byte[sizes[2]];
        int status = MldsaTestHooks.nativeSignWithRandom(set, mode, preHash, context, unhex((String) callParams.get("data")),
                seed ? Mldsa.KEY_SEED : Mldsa.KEY_EXPANDED, key, unhex(rnd), out);
        if (status != Mldsa.OK) {
            throw new IllegalStateException("sign with random bytes: " + status);
        }
        return Crypto.BytesToHex(out);
    }

    private static void count(Map<String, Integer> counts, String name) {
        Integer value = counts.get(name);
        counts.put(name, value == null ? 1 : value + 1);
    }

    private static int number(Map<String, Integer> counts, String name) {
        Integer value = counts.get(name);
        return value == null ? 0 : value;
    }

    @Test
    @SuppressWarnings("unchecked")
    public void mldsaKnownAnswerVectors() throws Exception {
        String text = new String(Files.readAllBytes(repoFile("scripts/crypto-vectors/vectors-mldsa.json").toPath()), StandardCharsets.UTF_8);
        Map<String, Object> file = (Map<String, Object>) MiniJson.parse(text);
        Map<String, String> outcomes = new TreeMap<>();
        List<String> problems = new ArrayList<>();
        Map<String, Integer> counts = new TreeMap<>();
        int hedgedWithRandom = 0;
        int secretKeys = 0;
        for (Object groupObject : (List<Object>) file.get("groups")) {
            Map<String, Object> group = (Map<String, Object>) groupObject;
            String operation = (String) group.get("op");
            for (Object caseObject : (List<Object>) group.get("cases")) {
                Map<String, Object> entry = (Map<String, Object>) caseObject;
                Map<String, Object> callParams = new HashMap<>((Map<String, Object>) group.get("common"));
                callParams.putAll((Map<String, Object>) entry.get("p"));
                String expect = (String) entry.get("x");
                String name = group.get("source") + " | " + operation + " | " + entry.get("id");
                int set = ((Number) callParams.get("parameterSet")).intValue();
                count(counts, "all");
                count(counts, operation + " " + set);
                for (String option : new String[]{"preHash", "externalMu", "context", "secretKey"}) {
                    if (callParams.get(option) != null) {
                        count(counts, option);
                    }
                }

                Object result = null;
                CryptoPrimitives.Failure failure = null;
                try {
                    String rnd = (String) entry.get("rnd");
                    if ("mldsaSign".equals(operation) && rnd != null) {
                        // a case of the hedged variant gives its random bytes: only a test build can sign with them
                        result = signWithRandomForTests(callParams, rnd);
                        hedgedWithRandom++;
                        // the function of the app (new random bytes) gives another signature, which verifies
                        String hedged = (String) perform(operation, callParams);
                        Map<String, Object> keyParams = new HashMap<>();
                        for (String key : new String[]{"parameterSet", "seed", "secretKey"}) {
                            if (callParams.get(key) != null) {
                                keyParams.put(key, callParams.get(key));
                            }
                        }
                        Map<String, Object> check = with(callParams, "seed", null, "secretKey", null, "deterministic", null,
                                "publicKey", perform("mldsaPublicKey", keyParams), "signature", hedged);
                        if (hedged.equals(result) || !Boolean.TRUE.equals(perform("mldsaVerify", check))) {
                            problems.add(name + ": the hedged signature of the app function is not correct");
                        }
                    } else {
                        result = perform(operation, callParams);
                    }
                } catch (CryptoPrimitives.Failure error) {
                    failure = error;
                }
                String outcome = failure != null ? "err:" + failure.code : "ok:" + shortHash(String.valueOf(result));
                outcomes.put(name, outcome);
                if (failure != null) {
                    for (Object value : callParams.values()) {
                        if (value instanceof String && ((String) value).length() >= 16
                                && (failure.getMessage().contains((String) value)
                                || (failure.nativeMessage != null && failure.nativeMessage.contains((String) value)))) {
                            problems.add(name + ": the error text holds a parameter value");
                        }
                    }
                }
                boolean failed = failure != null || ("mldsaVerify".equals(operation) && Boolean.FALSE.equals(result));
                if ("valid".equals(expect)) {
                    if (failed) {
                        problems.add(name + ": expected a result, got " + outcome);
                    } else if (entry.get("r") != null && !String.valueOf(entry.get("r")).equals(String.valueOf(result))) {
                        problems.add(name + ": wrong result");
                    } else if (entry.get("rh") != null && !entry.get("rh").equals(sha256Hex((String) result))) {
                        problems.add(name + ": wrong signature");
                    }
                    // key generation: the expanded secret key too (the test function of the engine)
                    if (entry.get("skh") != null && callParams.get("seed") != null) {
                        String secretKey = secretKeyForTests(set, (String) callParams.get("seed"));
                        secretKeys++;
                        if (!entry.get("skh").equals(sha256Hex(secretKey))) {
                            problems.add(name + ": wrong expanded secret key");
                        } else if (!String.valueOf(result).equals(perform("mldsaPublicKey", params("parameterSet", set, "secretKey", secretKey)))) {
                            problems.add(name + ": the public key of the expanded secret key is another key");
                        }
                    }
                } else {
                    if (!failed) {
                        problems.add(name + ": expected a refusal, got a result");
                    } else if (failure != null && (CryptoPrimitives.OPERATION_FAILED.equals(failure.code) || CryptoPrimitives.NOT_SUPPORTED.equals(failure.code))) {
                        problems.add(name + ": refused with " + failure.code);
                    } else if (entry.get("e") != null && (failure == null || !entry.get("e").equals(failure.code))) {
                        problems.add(name + ": expected " + entry.get("e") + ", got " + outcome);
                    }
                }
            }
        }
        StringBuilder lines = new StringBuilder();
        for (Map.Entry<String, String> entry : outcomes.entrySet()) {
            lines.append(entry.getKey()).append('\t').append(entry.getValue()).append('\n');
        }
        Files.write(new File(outcomesDirectory(), "android-mldsa.txt").toPath(), lines.toString().getBytes(StandardCharsets.UTF_8));

        // the exact numbers of cases of the file (build-mldsa-vectors.js and the iOS test have the same
        // numbers): a file that lost or got cases must fail here
        System.out.println("MLDSA-VECTORS android: " + counts + "; hedged with the random bytes of the case: " + hedgedWithRandom
                + "; expanded secret keys: " + secretKeys + "; problems: " + problems.size());
        Map<String, Integer> expected = new TreeMap<>();
        expected.put("all", 491);
        expected.put("context", 131);
        expected.put("externalMu", 144);
        expected.put("preHash", 66);
        expected.put("secretKey", 90);
        for (int set : new int[]{44, 65, 87}) {
            expected.put("mldsaPublicKey " + set, 25);
            expected.put("mldsaSign " + set, 90);
            expected.put("mldsaVerify " + set, set == 87 ? 50 : 48);
        }
        assertEquals(expected, counts);
        assertEquals(102, hedgedWithRandom);
        assertEquals(75, secretKeys);
        assertEquals(problems.size() + " problems: " + problems.subList(0, Math.min(10, problems.size())), 0, problems.size());
    }

    @Test
    public void mldsaRoundTripsOptionsAndEncodings() throws Exception {
        String message = "00112233445566778899aabbccddeeff";
        String seed = (String) perform("digest", params("hash", "sha256", "data", message));
        String digest64 = (String) perform("digest", params("hash", "sha512", "data", message));
        for (int[] sizes : SETS) {
            int set = sizes[0];
            String publicKey = (String) perform("mldsaPublicKey", params("parameterSet", set, "seed", seed));
            assertEquals(sizes[1] * 2, publicKey.length());
            String secretKey = secretKeyForTests(set, seed);
            assertEquals(sizes[2] * 2, secretKey.length());
            assertEquals(publicKey, perform("mldsaPublicKey", params("parameterSet", set, "secretKey", secretKey)));

            List<Map<String, Object>> options = Arrays.asList(
                    params(), params("context", "a1b2"), params("context", repeat("5a", 255)),
                    params("preHash", "sha512", "data", digest64), params("preHash", "sha256", "data", seed, "context", "00"),
                    params("preHash", "shake256", "data", digest64), params("externalMu", true, "data", digest64));
            for (Map<String, Object> option : options) {
                Map<String, Object> base = with(params("parameterSet", set, "data", message));
                base.putAll(option);
                // deterministic: the same signature for the seed and the expanded key, two times
                String first = (String) perform("mldsaSign", with(base, "seed", seed, "deterministic", true));
                assertEquals(sizes[3] * 2, first.length());
                assertEquals(first, perform("mldsaSign", with(base, "seed", seed, "deterministic", true)));
                assertEquals(first, perform("mldsaSign", with(base, "secretKey", secretKey, "deterministic", true)));
                // hedged (the default): another signature each time
                String hedged = (String) perform("mldsaSign", with(base, "seed", seed));
                assertNotEquals(first, hedged);
                assertNotEquals(hedged, perform("mldsaSign", with(base, "seed", seed)));
                for (String signature : new String[]{first, hedged}) {
                    Map<String, Object> check = with(base, "publicKey", publicKey, "signature", signature);
                    assertEquals(set + " " + option.keySet(), true, perform("mldsaVerify", check));
                    // changed data, changed signature, a signature of another length, another option: false
                    String data = (String) check.get("data");
                    String changedData = data.substring(0, data.length() - 2) + (data.endsWith("00") ? "01" : "00");
                    assertEquals(false, perform("mldsaVerify", with(check, "data", changedData)));
                    assertEquals(false, perform("mldsaVerify", with(check, "signature", (signature.startsWith("0") ? "1" : "0") + signature.substring(1))));
                    assertEquals(false, perform("mldsaVerify", with(check, "signature", signature.substring(0, signature.length() - 2))));
                    assertEquals(false, perform("mldsaVerify", with(check, "signature", "")));
                    if (option.get("externalMu") == null) {
                        assertEquals(false, perform("mldsaVerify", with(check, "context", "ff")));
                    }
                }
                // a signature of one mode is not a signature of another mode
                if (option.isEmpty()) {
                    assertEquals(false, perform("mldsaVerify", params("parameterSet", set, "publicKey", publicKey, "signature", first, "data", seed, "preHash", "sha256")));
                }
            }
            // base64 gives the same bytes
            String hexSignature = (String) perform("mldsaSign", params("parameterSet", set, "seed", seed, "data", message, "deterministic", true));
            String base64Signature = (String) perform("mldsaSign", params("parameterSet", set, "encoding", "base64", "seed", base64(seed), "data", base64(message), "deterministic", true));
            assertEquals(base64(hexSignature), base64Signature);
            assertEquals(base64Signature, perform("mldsaSign", params("parameterSet", set, "encoding", "base64", "secretKey", base64(secretKey), "data", base64(message), "deterministic", true)));
            assertEquals(true, perform("mldsaVerify", params("parameterSet", set, "encoding", "base64", "publicKey", base64(publicKey), "data", base64(message), "signature", base64Signature)));
            // upper case hex
            assertEquals(publicKey, perform("mldsaPublicKey", params("parameterSet", set, "seed", seed.toUpperCase())));
            // an empty message
            String empty = (String) perform("mldsaSign", params("parameterSet", set, "seed", seed, "data", ""));
            assertEquals(true, perform("mldsaVerify", params("parameterSet", set, "publicKey", publicKey, "data", "", "signature", empty)));
        }
    }

    @Test
    public void mldsaRefusals() throws Exception {
        String input = CryptoPrimitives.INVALID_INPUT;
        String invalidKey = CryptoPrimitives.INVALID_KEY;
        String seed = repeat("11", 32);
        String data = "00ff";
        String publicKey = (String) perform("mldsaPublicKey", params("parameterSet", 44, "seed", seed));
        String secretKey = secretKeyForTests(44, seed);
        String signature = (String) perform("mldsaSign", params("parameterSet", 44, "seed", seed, "data", data));
        Map<String, Object> sign = params("parameterSet", 44, "seed", seed, "data", data);
        Map<String, Object> verify = params("parameterSet", 44, "publicKey", publicKey, "data", data, "signature", signature);

        // the parameter set
        for (Object set : new Object[]{0, 43, 45, 64, 128, 1000, 1001, -44, 44.5}) {
            assertEquals(String.valueOf(set), input, failure("mldsaPublicKey", params("parameterSet", set, "seed", seed)));
            assertEquals(String.valueOf(set), input, failure("mldsaSign", with(sign, "parameterSet", set)));
            assertEquals(String.valueOf(set), input, failure("mldsaVerify", with(verify, "parameterSet", set)));
        }
        for (Object set : new Object[]{"44", "mldsa44", true}) {
            assertEquals(String.valueOf(set), input, failure("mldsaPublicKey", params("parameterSet", set, "seed", seed)));
        }
        assertEquals(input, failure("mldsaPublicKey", params("seed", seed)));

        // the key: one of seed and secretKey, with the exact length
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 44)));
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 44, "seed", seed, "secretKey", secretKey)));
        assertEquals(input, failure("mldsaSign", with(sign, "secretKey", secretKey)));
        for (String bad : new String[]{"", "11", repeat("11", 31), repeat("11", 33), repeat("11", 64), repeat("zz", 32), repeat("1", 63), secretKey}) {
            assertEquals(String.valueOf(bad.length()), input, failure("mldsaPublicKey", params("parameterSet", 44, "seed", bad)));
            assertEquals(String.valueOf(bad.length()), input, failure("mldsaSign", with(sign, "seed", bad)));
        }
        for (String bad : new String[]{"", seed, secretKey.substring(0, secretKey.length() - 2), secretKey + "00", repeat("zz", 2560)}) {
            assertEquals(String.valueOf(bad.length()), input, failure("mldsaPublicKey", params("parameterSet", 44, "secretKey", bad)));
        }
        // the expanded key of another set has another length
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 65, "secretKey", secretKey)));
        // an expanded key of the correct length that is not a key: INVALID_KEY
        assertEquals(invalidKey, failure("mldsaPublicKey", params("parameterSet", 44, "secretKey", repeat("ff", 2560))));
        assertEquals(invalidKey, failure("mldsaSign", params("parameterSet", 44, "data", data, "secretKey", repeat("ff", 2560))));
        // a changed byte of tr (bytes 64 to 128 of the expanded key): INVALID_KEY
        String changed = secretKey.substring(0, 200) + (secretKey.charAt(200) == '0' ? "1" : "0") + secretKey.substring(201);
        assertEquals(invalidKey, failure("mldsaSign", params("parameterSet", 44, "data", data, "secretKey", changed)));
        // base64 of a wrong form
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 44, "encoding", "base64", "seed", repeat("A", 43) + "*")));
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 44, "encoding", "base64", "seed", repeat("A", 42) + "==")));
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 44, "encoding", "base64", "seed", "=" + repeat("A", 43))));
        assertNotNull(perform("mldsaPublicKey", params("parameterSet", 44, "encoding", "base64", "seed", repeat("A", 43) + "=")));

        // the context: at most 255 bytes
        assertEquals(input, failure("mldsaSign", with(sign, "context", repeat("5a", 256))));
        assertEquals(input, failure("mldsaVerify", with(verify, "context", repeat("5a", 256))));
        assertEquals(input, failure("mldsaSign", with(sign, "context", repeat("5a", 8 * 1024 * 1024))));
        assertEquals(input, failure("mldsaSign", with(sign, "context", 5)));
        // the message: at most 8 MiB
        String large = repeat("5a", 8 * 1024 * 1024);
        assertNotNull(perform("mldsaSign", with(sign, "data", large)));
        assertEquals(input, failure("mldsaSign", with(sign, "data", large + "5a")));
        assertEquals(input, failure("mldsaVerify", with(verify, "data", large + "5a")));
        assertEquals(input, failure("mldsaSign", params("parameterSet", 44, "seed", seed)));
        // pre-hash: a known name, and a digest of the length of the hash
        for (String name : new String[]{"sha1", "none", "SHA256", "sha3", ""}) {
            assertEquals(name, input, failure("mldsaSign", with(sign, "preHash", name, "data", seed)));
        }
        assertEquals(input, failure("mldsaSign", with(sign, "preHash", 2, "data", seed)));
        Map<String, Integer> lengths = new LinkedHashMap<>();
        String[] names = {"sha224", "sha256", "sha384", "sha512", "sha512-224", "sha512-256", "sha3-224", "sha3-256", "sha3-384", "sha3-512", "shake128", "shake256"};
        int[] bytes = {28, 32, 48, 64, 28, 32, 28, 32, 48, 64, 32, 64};
        for (int i = 0; i < names.length; i++) {
            lengths.put(names[i], bytes[i]);
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> capabilities = (Map<String, Object>) CryptoPrimitives.capabilities(36, "16").get("mldsa");
        assertEquals(new HashSet<>(Arrays.asList(names)), new HashSet<>((List<?>) capabilities.get("preHash")));
        for (Map.Entry<String, Integer> entry : lengths.entrySet()) {
            String name = entry.getKey();
            String digest = repeat("ab", entry.getValue());
            String made = (String) perform("mldsaSign", with(sign, "preHash", name, "data", digest));
            assertEquals(name, true, perform("mldsaVerify", with(verify, "preHash", name, "data", digest, "signature", made)));
            for (int wrong : new int[]{entry.getValue() - 1, entry.getValue() + 1, 0}) {
                assertEquals(name, input, failure("mldsaSign", with(sign, "preHash", name, "data", repeat("ab", wrong))));
                assertEquals(name, input, failure("mldsaVerify", with(verify, "preHash", name, "data", repeat("ab", wrong))));
            }
        }
        // external mu: 64 bytes, no pre-hash, no context
        String mu = repeat("cd", 64);
        assertNotNull(perform("mldsaSign", with(sign, "externalMu", true, "data", mu, "context", "")));
        assertEquals(input, failure("mldsaSign", with(sign, "externalMu", true, "data", mu.substring(2))));
        assertEquals(input, failure("mldsaSign", with(sign, "externalMu", true, "data", mu, "context", "00")));
        assertEquals(input, failure("mldsaSign", with(sign, "externalMu", true, "data", mu, "preHash", "sha512")));
        assertEquals(input, failure("mldsaVerify", with(verify, "externalMu", true, "data", mu, "context", "00")));
        assertEquals(input, failure("mldsaSign", with(sign, "externalMu", "yes", "data", mu)));
        assertEquals(input, failure("mldsaSign", with(sign, "deterministic", 1)));

        // verify: the public key has the exact length; a signature above 8 MiB is refused
        for (String bad : new String[]{"", publicKey.substring(2), publicKey + "00"}) {
            assertEquals(input, failure("mldsaVerify", with(verify, "publicKey", bad)));
        }
        assertEquals(input, failure("mldsaVerify", with(verify, "parameterSet", 65)));
        assertEquals(input, failure("mldsaVerify", with(verify, "signature", large + "5a")));
        assertEquals(input, failure("mldsaVerify", params("parameterSet", 44, "publicKey", publicKey, "data", data)));
        // a public key of the correct length that is random bytes: false, not an error
        assertEquals(false, perform("mldsaVerify", with(verify, "publicKey", repeat("ff", 1312))));

        // A parameter name that this build does not know is refused, never dropped. This also means that no
        // caller can give the random bytes of a hedged signature: there is no name for them.
        for (String name : new String[]{"rnd", "random", "randomness", "salt", "contex", "Context", "externalMU", "prehash", "hash", "algorithm", "privateKey", "message"}) {
            assertEquals(name, input, failure("mldsaSign", with(sign, name, repeat("00", 32))));
            assertEquals(name, input, failure("mldsaVerify", with(verify, name, repeat("00", 32))));
            assertEquals(name, input, failure("mldsaPublicKey", params("parameterSet", 44, "seed", seed, name, "00")));
        }
        // the names of one function are not names of another one
        assertEquals(input, failure("mldsaPublicKey", params("parameterSet", 44, "seed", seed, "data", data)));
        assertEquals(input, failure("mldsaVerify", with(verify, "deterministic", true)));
        assertEquals(input, failure("mldsaVerify", with(verify, "seed", seed)));
        assertEquals(input, failure("mldsaSign", with(sign, "publicKey", publicKey)));
        // null is not "the option is not there"
        for (String name : new String[]{"preHash", "context", "externalMu", "deterministic", "encoding", "data"}) {
            Map<String, Object> withNull = new HashMap<>(sign);
            withNull.put(name, null);
            assertEquals(name, input, failure("mldsaSign", withNull));
            withNull = new HashMap<>(verify);
            withNull.put(name, null);
            assertEquals(name, input, failure("mldsaVerify", withNull));
        }
        // two hedged signatures of the same input are different
        assertNotEquals(perform("mldsaSign", sign), perform("mldsaSign", sign));
        // no error text holds the seed
        try {
            perform("mldsaSign", with(sign, "context", repeat("5a", 256)));
            fail("expected a refusal");
        } catch (CryptoPrimitives.Failure failure) {
            assertFalse((failure.getMessage() + " " + failure.nativeMessage).contains(seed));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void mldsaCapabilitiesAndThread() throws Exception {
        Map<String, Object> capabilities = CryptoPrimitives.capabilities(36, "16");
        Map<String, Object> mldsa = (Map<String, Object>) capabilities.get("mldsa");
        assertNotNull(mldsa);
        assertEquals(Arrays.asList(44, 65, 87), mldsa.get("parameterSets"));
        assertEquals(Arrays.asList("seed", "secretKey"), mldsa.get("keyForms"));
        assertEquals("mldsa-native v2.1.0 (C)", mldsa.get("engine"));
        assertEquals(1, mldsa.get("version"));
        assertEquals(true, mldsa.get("externalMu"));
        assertEquals(true, mldsa.get("deterministic"));
        assertEquals(true, mldsa.get("hedged"));
        assertEquals(12, ((List<?>) mldsa.get("preHash")).size());
        Map<String, Object> limits = (Map<String, Object>) capabilities.get("limits");
        assertEquals(255, limits.get("mldsaMaxContextBytes"));
        assertEquals(8 * 1024 * 1024, limits.get("mldsaMaxMessageBytes"));
        // the lists of the functions of #589 are not changed by this engine
        assertFalse(((List<?>) capabilities.get("signature")).contains("mldsa44"));
        // the work is for the thread of the long operations
        for (String operation : new String[]{"mldsaPublicKey", "mldsaSign", "mldsaVerify"}) {
            assertTrue(operation, CryptoPrimitives.isHeavy(operation));
            assertTrue(operation, CryptoPrimitives.OPERATIONS.contains(operation));
        }
        // the React Native module has the three methods, and no method for a test
        List<String> methods = new ArrayList<>();
        for (java.lang.reflect.Method method : CryptoModule.class.getDeclaredMethods()) {
            methods.add(method.getName());
            assertFalse(method.getName(), method.getName().contains("ForTests") || method.getName().toLowerCase().contains("withrandom"));
        }
        assertTrue(methods.containsAll(Arrays.asList("mldsaPublicKey", "mldsaSign", "mldsaVerify")));
        // the class of the app has no native method that takes random bytes or gives an expanded key
        for (java.lang.reflect.Method method : Mldsa.class.getDeclaredMethods()) {
            assertFalse(method.getName(), method.getName().toLowerCase().contains("random") || method.getName().toLowerCase().contains("keypair"));
        }

        // the engine on a thread with 512 KiB of stack: the largest set, with the stack scrub of the engine
        final String seed = repeat("22", 32);
        final Object[] results = new Object[2];
        Thread thread = new Thread(null, () -> {
            try {
                String signature = (String) perform("mldsaSign", params("parameterSet", 87, "seed", seed, "data", "00"));
                String publicKey = (String) perform("mldsaPublicKey", params("parameterSet", 87, "seed", seed));
                results[0] = signature;
                results[1] = perform("mldsaVerify", params("parameterSet", 87, "publicKey", publicKey, "data", "00", "signature", signature));
            } catch (Throwable error) {
                results[1] = error;
            }
        }, "mldsa-small-stack", 512 * 1024);
        thread.start();
        thread.join(30000);
        assertEquals(4627 * 2, String.valueOf(results[0]).length());
        assertEquals(true, results[1]);
    }

    /**
     * Signatures of new seeds for every set and mode, for the other platform (artifacts-mldsa-android.json next
     * to the outcome file), and the check of the file of iOS when a run of the iOS tests left it
     * (ios/build/crypto-outcomes/artifacts-mldsa-ios.json, or $XAMAN_CRYPTO_PEER_MLDSA_ARTIFACTS).
     */
    @Test
    @SuppressWarnings("unchecked")
    public void mldsaArtifactsOfTheOtherPlatform() throws Exception {
        List<Map<String, Object>> artifacts = new ArrayList<>();
        String digest = (String) perform("digest", params("hash", "sha512", "data", "0a0b0c"));
        for (int[] sizes : SETS) {
            int set = sizes[0];
            String seed = ((Map<String, String>) perform("generateKeyPair", params("algorithm", "x25519"))).get("privateKey");
            String publicKey = (String) perform("mldsaPublicKey", params("parameterSet", set, "seed", seed));
            List<Map<String, Object>> options = Arrays.asList(
                    params("data", "0a0b0c"), params("data", "0a0b0c", "context", "c0ffee"), params("data", digest, "preHash", "sha512", "context", "01"),
                    params("data", digest, "externalMu", true), params("data", "", "deterministic", true));
            for (Map<String, Object> option : options) {
                Map<String, Object> callParams = with(option, "parameterSet", set);
                String signature = (String) perform("mldsaSign", with(callParams, "seed", seed));
                Map<String, Object> artifact = new LinkedHashMap<>();
                artifact.put("op", "mldsaVerify");
                artifact.put("params", with(callParams, "publicKey", publicKey, "signature", signature, "deterministic", null));
                artifact.put("result", true);
                artifacts.add(artifact);
            }
            // the same seed gives the same public key and the same deterministic signature on every platform
            String fixed = repeat(String.format("%02x", set), 32);
            Map<String, Object> key = new LinkedHashMap<>();
            key.put("op", "mldsaPublicKey");
            key.put("params", with(params("parameterSet", set, "seed", fixed)));
            key.put("result", perform("mldsaPublicKey", params("parameterSet", set, "seed", fixed)));
            artifacts.add(key);
            Map<String, Object> fixedParams = with(params("parameterSet", set, "seed", fixed, "data", "0a0b0c", "context", "c0ffee", "deterministic", true));
            Map<String, Object> signed = new LinkedHashMap<>();
            signed.put("op", "mldsaSign");
            signed.put("params", fixedParams);
            signed.put("result", perform("mldsaSign", fixedParams));
            artifacts.add(signed);
        }
        File directory = outcomesDirectory();
        Files.write(new File(directory, "artifacts-mldsa-android.json").toPath(), json(artifacts).getBytes(StandardCharsets.UTF_8));
        assertEquals(artifacts.size(), ((List<Object>) MiniJson.parse(json(artifacts))).size());

        String peerPath = System.getenv("XAMAN_CRYPTO_PEER_MLDSA_ARTIFACTS");
        File peer = peerPath != null && !peerPath.isEmpty() ? new File(peerPath)
                : new File(repoFile("scripts/crypto-vectors/vectors-mldsa.json").getParentFile().getParentFile().getParentFile(),
                "ios/build/crypto-outcomes/artifacts-mldsa-ios.json");
        if (!peer.exists()) {
            System.out.println("MLDSA-PEER-CHECK android: no file of the other platform at " + peer);
            return;
        }
        int checked = 0;
        String text = new String(Files.readAllBytes(peer.toPath()), StandardCharsets.UTF_8);
        for (Object item : (List<Object>) MiniJson.parse(text)) {
            Map<String, Object> artifact = (Map<String, Object>) item;
            Object result = perform((String) artifact.get("op"), (Map<String, Object>) artifact.get("params"));
            assertEquals((String) artifact.get("op"), String.valueOf(artifact.get("result")), String.valueOf(result));
            checked++;
        }
        assertTrue(checked >= 21);
        String summary = "MLDSA-PEER-CHECK android: " + checked + " artifacts of the other platform accepted";
        System.out.println(summary);
        Files.write(new File(directory, "peer-check-mldsa-android.txt").toPath(), summary.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    public void mldsaTimes() throws Exception {
        String seed = repeat("33", 32);
        StringBuilder lines = new StringBuilder();
        for (int[] sizes : SETS) {
            int set = sizes[0];
            String publicKey = (String) perform("mldsaPublicKey", params("parameterSet", set, "seed", seed));
            String signature = (String) perform("mldsaSign", params("parameterSet", set, "seed", seed, "data", "00"));
            double[][] times = new double[3][50];
            for (int run = 0; run < 50; run++) {
                long start = System.nanoTime();
                perform("mldsaPublicKey", params("parameterSet", set, "seed", seed));
                times[0][run] = (System.nanoTime() - start) / 1e6;
                start = System.nanoTime();
                perform("mldsaSign", params("parameterSet", set, "seed", seed, "data", String.format("%04x", run)));
                times[1][run] = (System.nanoTime() - start) / 1e6;
                start = System.nanoTime();
                perform("mldsaVerify", params("parameterSet", set, "publicKey", publicKey, "data", "00", "signature", signature));
                times[2][run] = (System.nanoTime() - start) / 1e6;
            }
            for (double[] list : times) {
                Arrays.sort(list);
            }
            lines.append(String.format("ML-DSA-%d: public key %.2f ms, sign %.2f ms, verify %.2f ms; ", set, times[0][25], times[1][25], times[2][25]));
        }
        System.out.println("MLDSA-TIMES android JVM (median of 50, through CryptoPrimitives.perform): " + lines);
    }
}
