package libs.security.crypto;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.security.crypto.*'
 *
 * The known-answer vectors are scripts/crypto-vectors/vectors.json (Wycheproof, RFC and NIST cases); the iOS
 * code runs the same file in ios/XamanTests/CryptoPrimitivesTest.swift. Each run writes one line per case to
 * android/app/build/crypto-outcomes/android.txt (or $XAMAN_CRYPTO_OUTCOMES):
 * scripts/crypto-vectors/compare-outcomes.js compares that file with the one of iOS.
 *
 * In these tests AES, HMAC, SHA-2 and P-256 run on the providers of the desktop JVM, not on the providers of
 * Android. The Android providers are checked with the same vectors on a device (docs/crypto-module.md).
 */
public class CryptoPrimitivesTest {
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

    private static Object perform(String operation, Object... pairs) throws CryptoPrimitives.Failure {
        return CryptoPrimitives.perform(operation, params(pairs));
    }

    private static String failure(String operation, Object... pairs) {
        try {
            Object result = CryptoPrimitives.perform(operation, params(pairs));
            fail(operation + " gave a result: " + result);
            return null;
        } catch (CryptoPrimitives.Failure failure) {
            return failure.code;
        }
    }

    private static String canonical(Object value) {
        if (value instanceof Map) {
            StringBuilder out = new StringBuilder();
            for (Map.Entry<?, ?> entry : new TreeMap<>((Map<?, ?>) value).entrySet()) {
                out.append(entry.getKey()).append('=').append(entry.getValue()).append(';');
            }
            return out.toString();
        }
        return String.valueOf(value);
    }

    private static String shortHash(String text) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
        return Crypto.BytesToHex(hash).substring(0, 16);
    }

    /* The vector files ==================================================================== */

    @SuppressWarnings("unchecked")
    private static int runVectors(String fileName, Map<String, String> outcomes, List<String> problems) throws Exception {
        String text = new String(Files.readAllBytes(repoFile("scripts/crypto-vectors/" + fileName).toPath()), StandardCharsets.UTF_8);
        Map<String, Object> file = (Map<String, Object>) MiniJson.parse(text);
        int count = 0;
        for (Object groupObject : (List<Object>) file.get("groups")) {
            Map<String, Object> group = (Map<String, Object>) groupObject;
            String operation = (String) group.get("op");
            Map<String, Object> common = (Map<String, Object>) group.get("common");
            for (Object caseObject : (List<Object>) group.get("cases")) {
                Map<String, Object> entry = (Map<String, Object>) caseObject;
                Map<String, Object> callParams = new HashMap<>(common);
                callParams.putAll((Map<String, Object>) entry.get("p"));
                String expect = (String) entry.get("x");
                Object expected = entry.get("r");
                String name = group.get("source") + " | " + operation + " | " + entry.get("id");
                count++;

                String outcome;
                Object result = null;
                CryptoPrimitives.Failure failure = null;
                try {
                    result = CryptoPrimitives.perform(operation, callParams);
                    outcome = "ok:" + shortHash(canonical(result));
                } catch (CryptoPrimitives.Failure error) {
                    failure = error;
                    outcome = "err:" + error.code;
                }
                if (failure != null && CryptoPrimitives.NOT_SUPPORTED.equals(failure.code)) {
                    outcomes.put(name, outcome);
                    if (!fileName.contains("pq")) {
                        problems.add(name + ": NOT_SUPPORTED");
                    }
                    continue;
                }
                outcomes.put(name, outcome);

                // an error text must never hold a value of the call
                if (failure != null) {
                    for (Object value : callParams.values()) {
                        if (value instanceof String && ((String) value).length() >= 16
                                && (failure.getMessage().contains((String) value)
                                || (failure.nativeMessage != null && failure.nativeMessage.contains((String) value)))) {
                            problems.add(name + ": the error text holds a parameter value");
                        }
                    }
                }

                boolean isVerify = "verify".equals(operation);
                boolean failed = failure != null || (isVerify && Boolean.FALSE.equals(result));
                switch (expect) {
                    case "valid":
                        if (failed) {
                            problems.add(name + ": expected a result, got " + outcome);
                        } else if (expected != null && !canonical(expected).equals(canonical(result))) {
                            problems.add(name + ": wrong result");
                        }
                        break;
                    case "invalid":
                        if (!failed) {
                            problems.add(name + ": expected a refusal, got a result");
                        } else if (failure != null && CryptoPrimitives.OPERATION_FAILED.equals(failure.code)) {
                            // a refusal is INVALID_INPUT, INVALID_KEY or DECRYPT_FAILED (or verify = false): never
                            // a failure of the native code that the module did not see coming
                            problems.add(name + ": refused with OPERATION_FAILED");
                        } else if (entry.get("e") != null && (failure == null || !entry.get("e").equals(failure.code))) {
                            problems.add(name + ": expected " + entry.get("e") + ", got " + outcome);
                        }
                        break;
                    case "either":
                        if (!failed && !isVerify && expected != null && !canonical(expected).equals(canonical(result))) {
                            problems.add(name + ": wrong result");
                        }
                        break;
                    default:
                        problems.add(name + ": unknown expectation " + expect);
                }
            }
        }
        return count;
    }

    @Test
    public void knownAnswerVectors() throws Exception {
        Map<String, String> outcomes = new TreeMap<>();
        List<String> problems = new ArrayList<>();
        int count = runVectors("vectors.json", outcomes, problems);
        int countPq = runVectors("vectors-pq.json", outcomes, problems);

        String target = System.getenv("XAMAN_CRYPTO_OUTCOMES");
        File out = target != null && !target.isEmpty() ? new File(target) : new File("build/crypto-outcomes/android.txt");
        if (out.getParentFile() != null) {
            out.getParentFile().mkdirs();
        }
        StringBuilder lines = new StringBuilder();
        for (Map.Entry<String, String> entry : outcomes.entrySet()) {
            lines.append(entry.getKey()).append('\t').append(entry.getValue()).append('\n');
        }
        Files.write(out.toPath(), lines.toString().getBytes(StandardCharsets.UTF_8));

        assertTrue("vectors.json has cases", count > 3000);
        assertTrue("vectors-pq.json has cases", countPq > 50);
        assertEquals(problems.size() + " problems: " + problems, 0, problems.size());
        // ML-KEM and ML-DSA: not on Android, and every such case says so
        for (Map.Entry<String, String> entry : outcomes.entrySet()) {
            if (entry.getKey().contains("mlkem") || entry.getKey().contains("mldsa")) {
                assertEquals(entry.getKey(), "err:NOT_SUPPORTED", entry.getValue());
            }
        }
    }

    /* What one platform makes, the other one accepts ================================================ */

    private static Map<String, Object> artifact(String operation, Map<String, Object> callParams, Object result) {
        Map<String, Object> artifact = new LinkedHashMap<>();
        artifact.put("op", operation);
        artifact.put("params", callParams);
        artifact.put("result", result);
        return artifact;
    }

    private static Map<String, Object> with(Map<String, Object> base, Object... pairs) {
        Map<String, Object> map = new TreeMap<>(base);
        map.putAll(params(pairs));
        return map;
    }

    /**
     * New keys, signatures and ciphertexts of this platform, as calls with the result that every platform must
     * give: verify = true, aesDecrypt = the clear data, keyAgreement = the secret that this platform computed.
     */
    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> makeArtifacts() throws Exception {
        List<Map<String, Object>> artifacts = new ArrayList<>();
        Map<String, Object> capabilities = CryptoPrimitives.capabilities(0, "jvm");
        String data = ((Map<String, Object>) perform("generateKeyPair", "algorithm", "x25519")).get("publicKey") + "00ff";
        String digest = (String) perform("digest", "hash", "sha256", "data", data);

        for (String algorithm : (List<String>) capabilities.get("signature")) {
            Map<String, Object> pair = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
            boolean ecdsa = !"ed25519".equals(algorithm);
            for (String format : ecdsa ? Arrays.asList("raw", "der") : Collections.singletonList("raw")) {
                for (String hash : ecdsa ? Arrays.asList("sha256", "none") : Collections.singletonList("sha256")) {
                    Map<String, Object> base = new TreeMap<>(params("algorithm", algorithm, "data", "none".equals(hash) ? digest : data));
                    if (ecdsa) {
                        base.put("format", format);
                        base.put("hash", hash);
                    }
                    String signature = (String) CryptoPrimitives.perform("sign", with(base, "privateKey", pair.get("privateKey")));
                    artifacts.add(artifact("verify", with(base, "publicKey", pair.get("publicKey"), "signature", signature), true));
                }
            }
        }
        for (String algorithm : (List<String>) capabilities.get("keyAgreement")) {
            Map<String, Object> mine = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
            Map<String, Object> other = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
            Object shared = perform("keyAgreement", "algorithm", algorithm, "privateKey", mine.get("privateKey"), "publicKey", other.get("publicKey"));
            artifacts.add(artifact("keyAgreement", new TreeMap<>(params("algorithm", algorithm, "privateKey", other.get("privateKey"), "publicKey", mine.get("publicKey"))), shared));
        }
        String key = (String) perform("digest", "hash", "sha256", "data", data + "01");
        String iv = ((String) perform("digest", "hash", "sha256", "data", data + "02")).substring(0, 24);
        Map<String, Object> gcm = (Map<String, Object>) perform("aesEncrypt", "mode", "gcm", "key", key, "iv", iv, "data", data, "aad", digest);
        artifacts.add(artifact("aesDecrypt", new TreeMap<>(params("mode", "gcm", "key", key, "iv", iv, "data", gcm.get("ciphertext"), "tag", gcm.get("tag"), "aad", digest)), data));
        Map<String, Object> cbc = (Map<String, Object>) perform("aesEncrypt", "mode", "cbc", "key", key, "iv", iv + "00000000", "data", data);
        artifacts.add(artifact("aesDecrypt", new TreeMap<>(params("mode", "cbc", "key", key, "iv", iv + "00000000", "data", cbc.get("ciphertext"))), data));
        // the same GCM call in base64
        Base64.Encoder b64 = Base64.getEncoder();
        String key64 = b64.encodeToString(Crypto.HexToBytes(key));
        String iv64 = b64.encodeToString(Crypto.HexToBytes(iv));
        String data64 = b64.encodeToString(Crypto.HexToBytes(data));
        Map<String, Object> gcm64 = (Map<String, Object>) perform("aesEncrypt", "mode", "gcm", "encoding", "base64", "key", key64, "iv", iv64, "data", data64);
        artifacts.add(artifact("aesDecrypt", new TreeMap<>(params("mode", "gcm", "encoding", "base64", "key", key64, "iv", iv64,
                "data", gcm64.get("ciphertext"), "tag", gcm64.get("tag"))), data64));
        return artifacts;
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
            // the values are hex, base64 and fixed names: only these two characters need an escape
            return '"' + ((String) value).replace("\\", "\\\\").replace("\"", "\\\"") + '"';
        }
        return String.valueOf(value);
    }

    /**
     * Writes the artifacts of Android, and checks the artifacts of iOS when a run of the iOS tests left them
     * (ios/build/crypto-outcomes/artifacts-ios.json, or $XAMAN_CRYPTO_PEER_ARTIFACTS).
     */
    @Test
    @SuppressWarnings("unchecked")
    public void artifactsOfTheOtherPlatform() throws Exception {
        String ownPath = System.getenv("XAMAN_CRYPTO_ARTIFACTS");
        String peerPath = System.getenv("XAMAN_CRYPTO_PEER_ARTIFACTS");
        File own = ownPath != null && !ownPath.isEmpty() ? new File(ownPath) : new File("build/crypto-outcomes/artifacts-android.json");
        File peer = peerPath != null && !peerPath.isEmpty() ? new File(peerPath)
                : new File(repoFile("scripts/crypto-vectors/vectors.json").getParentFile().getParentFile().getParentFile(),
                "ios/build/crypto-outcomes/artifacts-ios.json");

        List<Map<String, Object>> artifacts = makeArtifacts();
        // every artifact is correct on the platform that made it
        for (Map<String, Object> artifact : artifacts) {
            Object result = CryptoPrimitives.perform((String) artifact.get("op"), (Map<String, Object>) artifact.get("params"));
            assertEquals(canonical(artifact.get("result")), canonical(result));
        }
        if (own.getAbsoluteFile().getParentFile() != null) {
            own.getAbsoluteFile().getParentFile().mkdirs();
        }
        Files.write(own.toPath(), json(artifacts).getBytes(StandardCharsets.UTF_8));
        // the file is JSON that the reader of the tests accepts
        assertEquals(artifacts.size(), ((List<Object>) MiniJson.parse(json(artifacts))).size());

        if (!peer.exists()) {
            System.out.println("CRYPTO-PEER-CHECK android: no artifacts of the other platform at " + peer);
            return;
        }
        int checked = 0;
        int notSupported = 0;
        String text = new String(Files.readAllBytes(peer.toPath()), StandardCharsets.UTF_8);
        for (Object item : (List<Object>) MiniJson.parse(text)) {
            Map<String, Object> artifact = (Map<String, Object>) item;
            String operation = (String) artifact.get("op");
            Map<String, Object> callParams = (Map<String, Object>) artifact.get("params");
            try {
                Object result = CryptoPrimitives.perform(operation, callParams);
                assertEquals(operation + " " + callParams.get("algorithm"), canonical(artifact.get("result")), canonical(result));
                checked++;
            } catch (CryptoPrimitives.Failure failure) {
                assertEquals(operation, CryptoPrimitives.NOT_SUPPORTED, failure.code);
                notSupported++;
            }
        }
        assertTrue(checked > 10);
        String summary = "CRYPTO-PEER-CHECK android: " + checked + " artifacts of the other platform accepted, " + notSupported + " not supported here";
        System.out.println(summary);
        Files.write(new File(own.getAbsoluteFile().getParentFile(), "peer-check-android.txt").toPath(), summary.getBytes(StandardCharsets.UTF_8));
    }

    /* Round trips with new keys ==================================================================== */

    @Test
    @SuppressWarnings("unchecked")
    public void signaturesOfNewKeys() throws Exception {
        String data = "00112233445566778899aabbccddeeff";
        for (String algorithm : Arrays.asList("ed25519", "p256", "secp256k1")) {
            Map<String, Object> pair = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
            String privateKey = (String) pair.get("privateKey");
            String publicKey = (String) pair.get("publicKey");
            assertEquals(algorithm, publicKey, perform("getPublicKey", "algorithm", algorithm, "privateKey", privateKey));
            assertEquals(algorithm, 64, privateKey.length());
            assertEquals(algorithm, "ed25519".equals(algorithm) ? 64 : "p256".equals(algorithm) ? 130 : 66, publicKey.length());

            List<String> formats = "ed25519".equals(algorithm) ? Collections.singletonList("raw") : Arrays.asList("raw", "der");
            for (String format : formats) {
                String signature = (String) perform("sign", "algorithm", algorithm, "privateKey", privateKey, "data", data, "format", format);
                assertEquals(Boolean.TRUE, perform("verify", "algorithm", algorithm, "publicKey", publicKey, "data", data, "signature", signature, "format", format));
                // other data, other key, changed signature: false, not an error
                assertEquals(Boolean.FALSE, perform("verify", "algorithm", algorithm, "publicKey", publicKey, "data", data + "00", "signature", signature, "format", format));
                Map<String, Object> other = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
                assertEquals(Boolean.FALSE, perform("verify", "algorithm", algorithm, "publicKey", other.get("publicKey"), "data", data, "signature", signature, "format", format));
                char last = signature.charAt(signature.length() - 1);
                String changed = signature.substring(0, signature.length() - 1) + (last == '0' ? '1' : '0');
                assertEquals(Boolean.FALSE, perform("verify", "algorithm", algorithm, "publicKey", publicKey, "data", data, "signature", changed, "format", format));
                assertEquals(Boolean.FALSE, perform("verify", "algorithm", algorithm, "publicKey", publicKey, "data", data, "signature", "", "format", format));
            }
        }
        // secp256k1 gives the uncompressed key on request, and both forms verify
        Map<String, Object> pair = (Map<String, Object>) perform("generateKeyPair", "algorithm", "secp256k1", "compressed", false);
        assertEquals(130, ((String) pair.get("publicKey")).length());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void keyAgreementsOfNewKeys() throws Exception {
        for (String algorithm : Arrays.asList("x25519", "p256", "secp256k1")) {
            Map<String, Object> a = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
            Map<String, Object> b = (Map<String, Object>) perform("generateKeyPair", "algorithm", algorithm);
            String ab = (String) perform("keyAgreement", "algorithm", algorithm, "privateKey", a.get("privateKey"), "publicKey", b.get("publicKey"));
            String ba = (String) perform("keyAgreement", "algorithm", algorithm, "privateKey", b.get("privateKey"), "publicKey", a.get("publicKey"));
            assertEquals(algorithm, ab, ba);
            assertEquals(algorithm, 64, ab.length());
        }
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("keyAgreement", "algorithm", "ed25519", "privateKey", "00", "publicKey", "00"));
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("sign", "algorithm", "x25519", "privateKey", "00", "data", "00"));
    }

    @Test
    @SuppressWarnings("unchecked")
    public void aesRoundTripAndEncodings() throws Exception {
        String key = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        byte[] keyBytes = Crypto.HexToBytes(key);
        byte[] iv = Crypto.HexToBytes("0102030405060708090a0b0c");
        byte[] data = "The same call with hex and with base64".getBytes(StandardCharsets.UTF_8);
        Base64.Encoder b64 = Base64.getEncoder();

        Map<String, Object> hex = (Map<String, Object>) perform("aesEncrypt", "mode", "gcm", "key", key,
                "iv", Crypto.BytesToHex(iv), "data", Crypto.BytesToHex(data));
        Map<String, Object> base64 = (Map<String, Object>) perform("aesEncrypt", "mode", "gcm", "encoding", "base64",
                "key", b64.encodeToString(keyBytes), "iv", b64.encodeToString(iv), "data", b64.encodeToString(data));
        assertArrayEquals(Crypto.HexToBytes((String) hex.get("ciphertext")), Base64.getDecoder().decode((String) base64.get("ciphertext")));
        assertArrayEquals(Crypto.HexToBytes((String) hex.get("tag")), Base64.getDecoder().decode((String) base64.get("tag")));
        assertEquals(Crypto.BytesToHex(data), perform("aesDecrypt", "mode", "gcm", "key", key, "iv", Crypto.BytesToHex(iv),
                "data", hex.get("ciphertext"), "tag", hex.get("tag")));

        // a wrong tag, key, iv or aad: DECRYPT_FAILED
        String tag = (String) hex.get("tag");
        String wrongTag = (tag.charAt(0) == '0' ? '1' : '0') + tag.substring(1);
        assertEquals(CryptoPrimitives.DECRYPT_FAILED, failure("aesDecrypt", "mode", "gcm", "key", key, "iv", Crypto.BytesToHex(iv), "data", hex.get("ciphertext"), "tag", wrongTag));
        assertEquals(CryptoPrimitives.DECRYPT_FAILED, failure("aesDecrypt", "mode", "gcm", "key", key, "iv", Crypto.BytesToHex(iv), "data", hex.get("ciphertext"), "tag", tag, "aad", "00"));
        assertEquals(CryptoPrimitives.DECRYPT_FAILED, failure("aesDecrypt", "mode", "cbc", "key", key, "iv", "000102030405060708090a0b0c0d0e0f", "data", "00"));
        assertEquals(CryptoPrimitives.DECRYPT_FAILED, failure("aesDecrypt", "mode", "cbc", "key", key, "iv", "000102030405060708090a0b0c0d0e0f", "data", ""));

        Map<String, Object> cbc = (Map<String, Object>) perform("aesEncrypt", "mode", "cbc", "key", key, "iv", "000102030405060708090a0b0c0d0e0f", "data", Crypto.BytesToHex(data));
        assertEquals(Crypto.BytesToHex(data), perform("aesDecrypt", "mode", "cbc", "key", key, "iv", "000102030405060708090a0b0c0d0e0f", "data", cbc.get("ciphertext")));
        assertFalse(cbc.containsKey("tag"));
    }

    /* Refusals ==================================================================== */

    @Test
    public void refusals() throws Exception {
        String key32 = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        String in = CryptoPrimitives.INVALID_INPUT;
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("noSuchOperation"));
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure(null));
        assertEquals(in, failure("digest", "hash", "sha1", "data", "00"));
        assertEquals(in, failure("digest", "hash", "sha256"));
        assertEquals(in, failure("digest", "hash", "sha256", "data", 5.0));
        assertEquals(in, failure("digest", "hash", "sha256", "data", "0"));
        assertEquals(in, failure("digest", "hash", "sha256", "data", "zz"));
        assertEquals(in, failure("digest", "hash", "sha256", "data", "00", "encoding", "utf8"));
        assertEquals(in, failure("digest", "hash", "sha256", "data", "!!!!", "encoding", "base64"));
        assertEquals(in, failure("hmac", "hash", "sha256", "key", "", "data", "00"));
        // AES: only 256-bit keys, the IV and tag lengths of the documentation
        assertEquals(in, failure("aesEncrypt", "mode", "gcm", "key", key32.substring(0, 32), "iv", "000102030405060708090a0b", "data", "00"));
        assertEquals(in, failure("aesEncrypt", "mode", "gcm", "key", key32, "iv", "0001020304050607080910", "data", "00"));
        assertEquals(in, failure("aesEncrypt", "mode", "ctr", "key", key32, "iv", "000102030405060708090a0b", "data", "00"));
        assertEquals(in, failure("aesEncrypt", "mode", "cbc", "key", key32, "iv", "000102030405060708090a0b", "data", "00"));
        assertEquals(in, failure("aesDecrypt", "mode", "gcm", "key", key32, "iv", "000102030405060708090a0b", "data", "00", "tag", "0011"));
        assertEquals(in, failure("aesDecrypt", "mode", "gcm", "key", key32, "iv", "000102030405060708090a0b", "data", "00"));
        // key derivation limits
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", "00", "iterations", 0.0, "length", 32.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", "00", "iterations", 1.5, "length", 32.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", "00", "iterations", 10000001.0, "length", 32.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", "00", "iterations", 1.0, "length", 1025.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "", "salt", "00", "iterations", 1.0, "length", 32.0));
        // total work: iterations x output blocks
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", "00", "iterations", 10000000.0, "length", 33.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha512", "password", "70", "salt", "00", "iterations", 5000001.0, "length", 65.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", "00", "iterations", 312501.0, "length", 1024.0));
        assertEquals(2048, ((String) CryptoPrimitives.perform("pbkdf2", params("hash", "sha256", "password", "70", "salt", "00",
                "iterations", 312500.0, "length", 1024.0))).length());
        // the salt bytes that one call hashes: output blocks x salt length, at most 64 MiB (32 blocks x 2 MiB)
        String salt2MiB = repeat("5a", 2 * 1024 * 1024);
        String data8MiB = repeat("5a", 8 * 1024 * 1024);
        assertEquals(2048, ((String) CryptoPrimitives.perform("pbkdf2", params("hash", "sha256", "password", "70", "salt", salt2MiB,
                "iterations", 1.0, "length", 1024.0))).length());
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", salt2MiB + "5a", "iterations", 1.0, "length", 1024.0));
        assertEquals(in, failure("pbkdf2", "hash", "sha256", "password", "70", "salt", data8MiB, "iterations", 1.0, "length", 1024.0));
        assertEquals(512, ((String) CryptoPrimitives.perform("pbkdf2", params("hash", "sha256", "password", "70", "salt", data8MiB,
                "iterations", 1.0, "length", 256.0))).length());
        // the same for the salt of scrypt (4 x r x p blocks) and the info of hkdf
        assertEquals(in, failure("scrypt", "password", "70", "salt", data8MiB, "N", 2.0, "r", 64.0, "p", 16.0, "length", 32.0));
        assertEquals(in, failure("hkdf", "hash", "sha256", "ikm", "00", "info", data8MiB, "length", 8160.0));
        assertEquals(512, ((String) CryptoPrimitives.perform("hkdf", params("hash", "sha256", "ikm", "00", "info", data8MiB, "length", 256.0))).length());
        assertEquals(in, failure("hkdf", "hash", "sha256", "ikm", "", "length", 32.0));
        assertEquals(in, failure("hkdf", "hash", "sha256", "ikm", "00", "length", 0.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 3.0, "r", 8.0, "p", 1.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 1048576.0, "r", 8.0, "p", 1.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 16.0, "r", 0.0, "p", 1.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 16.0, "r", 8.0, "p", 17.0, "length", 32.0));
        // RFC 7914: N is less than 2^(128 * r / 8); BouncyCastle throws for it, the module refuses it first
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 65536.0, "r", 1.0, "p", 1.0, "length", 32.0));
        assertEquals(64, ((String) CryptoPrimitives.perform("scrypt", params("password", "70", "salt", "00",
                "N", 32768.0, "r", 1.0, "p", 1.0, "length", 32.0))).length());
        // total work: N x r x p
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 65536.0, "r", 8.0, "p", 16.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 524288.0, "r", 1.0, "p", 16.0, "length", 32.0));
        // r: 1 to 64. BouncyCastle throws ArrayIndexOutOfBoundsException for r above 512: refused before the call
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 4.0, "r", 65.0, "p", 1.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 8.0, "r", 1024.0, "p", 1.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 8.0, "r", 65536.0, "p", 8.0, "length", 32.0));
        assertEquals(64, ((String) CryptoPrimitives.perform("scrypt", params("password", "70", "salt", "00",
                "N", 4.0, "r", 64.0, "p", 1.0, "length", 32.0))).length());
        // memory: the three buffers together, 128 x r x N + 128 x r x p + 256 x r, at most 65 MiB
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 65536.0, "r", 9.0, "p", 1.0, "length", 32.0));
        assertEquals(in, failure("scrypt", "password", "70", "salt", "00", "N", 16384.0, "r", 64.0, "p", 1.0, "length", 32.0));
        assertEquals(64, ((String) CryptoPrimitives.perform("scrypt", params("password", "70", "salt", "00",
                "N", 65536.0, "r", 8.0, "p", 1.0, "length", 32.0))).length());
        assertEquals(64, ((String) CryptoPrimitives.perform("scrypt", params("password", "70", "salt", "00",
                "N", 8192.0, "r", 64.0, "p", 1.0, "length", 32.0))).length());
        assertEquals(in, failure("argon2id", "password", "70", "salt", "00010203040506", "iterations", 1.0, "memoryKiB", 64.0, "parallelism", 1.0, "length", 32.0));
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 1.0, "memoryKiB", 7.0, "parallelism", 1.0, "length", 32.0));
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 1.0, "memoryKiB", 65537.0, "parallelism", 1.0, "length", 32.0));
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 65.0, "memoryKiB", 64.0, "parallelism", 1.0, "length", 32.0));
        // total work: iterations x memoryKiB
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 17.0, "memoryKiB", 65536.0, "parallelism", 1.0, "length", 32.0));
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 64.0, "memoryKiB", 16385.0, "parallelism", 1.0, "length", 32.0));
        assertEquals(64, ((String) CryptoPrimitives.perform("argon2id", params("password", "70", "salt", "0001020304050607",
                "iterations", 64.0, "memoryKiB", 64.0, "parallelism", 1.0, "length", 32.0))).length());
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 1.0, "memoryKiB", 64.0, "parallelism", 0.0, "length", 32.0));
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 1.0, "memoryKiB", 64.0, "parallelism", 1.0, "length", 1025.0));
        assertEquals(in, failure("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 1.0, "memoryKiB", 64.0, "parallelism", 1.0, "length", 32.0, "secret", "zz"));
        // keys
        assertEquals(in, failure("getPublicKey", "algorithm", "rsa", "privateKey", key32));
        assertEquals(in, failure("getPublicKey", "algorithm", "ed25519", "privateKey", "00"));
        assertEquals(in, failure("getPublicKey", "algorithm", "p256", "privateKey", "00"));
        assertEquals(CryptoPrimitives.INVALID_KEY, failure("getPublicKey", "algorithm", "p256", "privateKey",
                "0000000000000000000000000000000000000000000000000000000000000000"));
        assertEquals(CryptoPrimitives.INVALID_KEY, failure("getPublicKey", "algorithm", "p256", "privateKey",
                "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"));
        assertEquals(in, failure("verify", "algorithm", "p256", "publicKey", "00", "data", "00", "signature", "00"));
        assertEquals(in, failure("verify", "algorithm", "p256", "publicKey",
                "0260fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6", "data", "00", "signature", "00"));
        assertEquals(in, failure("sign", "algorithm", "p256", "privateKey", key32, "data", "00", "hash", "none"));
        assertEquals(in, failure("sign", "algorithm", "p256", "privateKey", key32, "data", "00", "hash", "sha512"));
        assertEquals(in, failure("sign", "algorithm", "p256", "privateKey", key32, "data", "00", "format", "pem"));
        assertEquals(CryptoPrimitives.INVALID_KEY, failure("keyAgreement", "algorithm", "p256", "privateKey", key32, "publicKey",
                "04" + key32 + key32));
        assertEquals(CryptoPrimitives.INVALID_KEY, failure("keyAgreement", "algorithm", "x25519", "privateKey", key32, "publicKey",
                "0000000000000000000000000000000000000000000000000000000000000000"));
        // not on Android
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("generateKeyPair", "algorithm", "mlkem768"));
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("kemEncapsulate", "algorithm", "mlkem768", "publicKey", "00"));
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("sign", "algorithm", "mldsa65", "privateKey", key32, "data", "00"));
        assertEquals(CryptoPrimitives.NOT_SUPPORTED, failure("verify", "algorithm", "mldsa65", "publicKey", key32, "data", "00", "signature", "00"));
    }

    @Test
    public void errorTextHasNoKeyMaterial() {
        assertEquals("key [hex] refused", CryptoPrimitives.scrub("key 000102030405060708090a0b0c0d0e0f refused"));
        assertEquals("key [hex] refused", CryptoPrimitives.scrub("key 000102030405060708090A0B0C0D0E0F101112131415161718191a1b1c1d1e1f refused"));
        assertEquals("value [data]", CryptoPrimitives.scrub("value QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9w"));
        assertEquals("mac check in GCM failed", CryptoPrimitives.scrub("mac check in GCM failed"));
        // a hex dump and the text of Arrays.toString(byte[])
        assertEquals("key [hex] refused", CryptoPrimitives.scrub("key 0x030a1118 1f262d34 3b424950 575e656c refused"));
        assertEquals("key <[hex]> refused", CryptoPrimitives.scrub("key <030a1118 1f262d34 3b424950 575e656c> refused"));
        assertEquals("key [hex] refused", CryptoPrimitives.scrub("key 0x030a11181f262d343b424950575e656c refused"));
        assertEquals("key [hex] refused", CryptoPrimitives.scrub("key 03:0a:11:18:1f:26:2d:34 refused"));
        assertEquals("key [[bytes]] refused", CryptoPrimitives.scrub("key " + Arrays.toString(new byte[] {3, -10, 17, 24, 31, 38, 45, 52, 59}) + " refused"));
        assertEquals("error -25300, status 12", CryptoPrimitives.scrub("error -25300, status 12"));
        // the group rule starts and ends at a word boundary: no part of a word goes
        assertEquals("padded [hex] blocks", CryptoPrimitives.scrub("padded 16 32 48 64 blocks"));
        assertEquals("the feed added a bad cafe", CryptoPrimitives.scrub("the feed added a bad cafe"));
        assertEquals("error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT",
                CryptoPrimitives.scrub("error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT"));
        assertEquals("javax.crypto.AEADBadTagException", CryptoPrimitives.scrub("javax.crypto.AEADBadTagException"));
        assertEquals(null, CryptoPrimitives.scrub(null));
        // a long text is cut
        StringBuilder words = new StringBuilder();
        for (int i = 0; i < 100; i++) {
            words.append("word ");
        }
        assertEquals(300, CryptoPrimitives.scrub(words.toString()).length());

        // a failed decrypt gives the class and text of the native error, and no parameter value
        String key = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        try {
            CryptoPrimitives.perform("aesDecrypt", params("mode", "gcm", "key", key, "iv", "000102030405060708090a0b",
                    "data", "00112233", "tag", "000102030405060708090a0b0c0d0e0f"));
            fail("no failure");
        } catch (CryptoPrimitives.Failure failure) {
            assertEquals(CryptoPrimitives.DECRYPT_FAILED, failure.code);
            assertNotNull(failure.nativeClass);
            assertFalse(failure.getMessage().contains(key));
            assertFalse(String.valueOf(failure.nativeMessage).contains(key));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void capabilities() {
        Map<String, Object> capabilities = CryptoPrimitives.capabilities(36, "16");
        assertEquals(1, capabilities.get("version"));
        assertEquals("android", capabilities.get("platform"));
        assertEquals(36, capabilities.get("osApiLevel"));
        assertEquals(Arrays.asList("hex", "base64"), capabilities.get("encodings"));
        assertEquals(Arrays.asList("gcm", "cbc"), capabilities.get("aes"));
        assertEquals(Boolean.TRUE, capabilities.get("scrypt"));
        assertEquals(Boolean.TRUE, capabilities.get("argon2id"));
        assertEquals(Arrays.asList("x25519", "ed25519", "p256", "secp256k1"), capabilities.get("keyPair"));
        assertEquals(Arrays.asList("ed25519", "p256", "secp256k1"), capabilities.get("signature"));
        assertEquals(Arrays.asList("x25519", "p256", "secp256k1"), capabilities.get("keyAgreement"));
        assertTrue(((List<String>) capabilities.get("kem")).isEmpty());
        Map<String, Object> limits = (Map<String, Object>) capabilities.get("limits");
        assertEquals(CryptoPrimitives.MAX_DATA_BYTES, limits.get("maxDataBytes"));
        // every algorithm that the capabilities name works
        for (String algorithm : (List<String>) capabilities.get("keyPair")) {
            try {
                assertNotNull(perform("generateKeyPair", "algorithm", algorithm));
            } catch (CryptoPrimitives.Failure failure) {
                fail(algorithm + ": " + failure.code);
            }
        }
        assertEquals(65536, limits.get("argon2MaxMemoryKiB"));
        assertEquals(10000000.0, limits.get("pbkdf2MaxWork"));
        assertEquals(64.0 * 1024 * 1024, limits.get("kdfMaxHashedBytes"));
        assertEquals(16, limits.get("scryptMaxP"));
        assertEquals(64, limits.get("scryptMaxR"));
        assertEquals(65.0 * 1024 * 1024, limits.get("scryptMaxMemoryBytes"));
        assertEquals(4194304.0, limits.get("scryptMaxWork"));
        assertEquals(1048576.0, limits.get("argon2MaxWork"));
        // the memory-hard functions work at their largest memory setting (64 MiB)
        try {
            assertEquals(64, ((String) perform("scrypt", "password", "70", "salt", "00", "N", 65536.0, "r", 8.0, "p", 1.0, "length", 32.0)).length());
            assertEquals(128, ((String) perform("argon2id", "password", "70", "salt", "0001020304050607", "iterations", 1.0,
                    "memoryKiB", 65536.0, "parallelism", 4.0, "length", 64.0)).length());
        } catch (CryptoPrimitives.Failure failure) {
            fail("memory-hard function: " + failure.code);
        }
        assertTrue(CryptoPrimitives.isHeavy("argon2id"));
        assertTrue(CryptoPrimitives.isHeavy("scrypt"));
        assertTrue(CryptoPrimitives.isHeavy("pbkdf2"));
        assertFalse(CryptoPrimitives.isHeavy("sign"));
    }

    @Test
    public void deterministicAndRandomSignatures() throws Exception {
        String key = "c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721";
        String digest = "af2bdbe1aa9b6ec1e2ade1d694f41fc71a831d0268e9891562113d8a62add1bf";
        assertEquals(perform("sign", "algorithm", "secp256k1", "privateKey", key, "data", digest, "hash", "none"),
                perform("sign", "algorithm", "secp256k1", "privateKey", key, "data", digest, "hash", "none"));
        assertEquals(perform("sign", "algorithm", "ed25519", "privateKey", key, "data", digest),
                perform("sign", "algorithm", "ed25519", "privateKey", key, "data", digest));
        // P-256 of the platform provider: a new random value for each signature
        assertNotEquals(perform("sign", "algorithm", "p256", "privateKey", key, "data", digest),
                perform("sign", "algorithm", "p256", "privateKey", key, "data", digest));
    }

    /** Ed25519: a public key of small order is refused in every encoding (with and without the sign bit). */
    @Test
    public void ed25519SmallOrderPublicKeys() throws Exception {
        String[] keys = {
                "0000000000000000000000000000000000000000000000000000000000000000",
                "0100000000000000000000000000000000000000000000000000000000000000",
                "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
                "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
                "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
                "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
                "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
        };
        // a signature that verifies for the identity key with a library that does not refuse it (Wycheproof ed25519 #152)
        // R = the base point, S = 1: it verifies for every message when the public key is the identity
        String forged = "5866666666666666666666666666666666666666666666666666666666666666"
                + "0100000000000000000000000000000000000000000000000000000000000000";
        for (String key : keys) {
            for (int signBit = 0; signBit < 2; signBit++) {
                byte[] bytes = Crypto.HexToBytes(key);
                if (signBit == 1) {
                    bytes[31] |= (byte) 0x80;
                }
                String publicKey = Crypto.BytesToHex(bytes);
                assertTrue(publicKey, CryptoPrimitives.isEd25519SmallOrder(bytes));
                assertEquals(publicKey, Boolean.FALSE, perform("verify", "algorithm", "ed25519", "publicKey", publicKey, "data", "", "signature", forged));
            }
        }
        // a normal key is not in the list (RFC 8032 test 1)
        assertFalse(CryptoPrimitives.isEd25519SmallOrder(Crypto.HexToBytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")));
    }

    /* The functions that the app uses today give the results of before ============================== */

    @Test
    public void presentFunctions() throws Exception {
        byte[] data = "Hello World".getBytes(StandardCharsets.UTF_8);
        assertEquals("0a4d55a8d778e5022fab701977c5d840bbc486d0", Crypto.BytesToHex(Crypto.SHA1Hash(data)));
        assertEquals("a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e", Crypto.BytesToHex(Crypto.SHA256Hash(data)));
        assertEquals("2c74fd17edafd80e8447b0d46741ee243b7eb74dd2149a0ab1b9246fb30382f27e853d8585719e0e67cbda0daa8f51671064615d645ae27acb15bfb1447f459b",
                Crypto.BytesToHex(Crypto.SHA512Hash(data)));
        assertEquals("ba4f7d6c4547be22bd697e0610575ad7068ba7086e17dea752a97476fc2be9ba",
                Crypto.BytesToHex(Crypto.HMAC256(data, "Secret Key".getBytes(StandardCharsets.UTF_8))));
        assertEquals("3f6baa35c545b1815761d32e26fe381d53a1673518f9880e9258280c5e25b632",
                Crypto.BytesToHex(Crypto.PBKDF2("Hello World".toCharArray(),
                        Crypto.HexToBytes("e263d5ca3f8664326a453b6f6f34c67551ed9ea9e67e4fb1bfe51010f3dc5354"), 91337)));
        // Crypto.AESEncrypt / AESDecrypt are not checked here: they use parameter and padding names that only
        // the Android providers know (IvParameterSpec for GCM, PKCS7Padding). They are not changed.
        assertEquals(64, Crypto.RandomBytes(64).length);
        assertEquals("000a", Crypto.BytesToHex(new byte[]{0, 10}));
        assertArrayEquals(new byte[]{0, 10}, Crypto.HexToBytes("000A"));
    }
}
