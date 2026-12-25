package libs.security.vault.store;

import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyProperties;
import android.security.keystore.UserNotAuthenticatedException;

import java.math.BigInteger;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.ProviderException;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import javax.crypto.KeyAgreement;

import libs.security.crypto.CryptoPrimitives;

/**
 * Hardware-bound keys for JS (docs/vault-store.md): P-256 keys of the Android Keystore, in StrongBox when the
 * device has it and the caller does not turn it off, else in the trusted execution environment of the device.
 * The private key never leaves the Keystore.
 *
 * Alias: app.xaman.vaultstore.key.ID. Every call here names such an alias: no other Keystore key (the vault
 * keys, the key of the biometric module) can be read, used or deleted through this class.
 * The purpose of a key, its authentication rule and where it is kept come from the Keystore (KeyInfo): nothing
 * else is stored.
 */
public final class HardwareKeys {
    private HardwareKeys() {
    }

    private static final String KEYSTORE = "AndroidKeyStore";

    private static String alias(String keyId) throws VaultStoreCore.Failure {
        return VaultStoreAndroid.KEY_ALIAS_PREFIX + VaultStoreCore.checkName(keyId, "keyId", VaultStoreCore.MAX_KEY_ID_LENGTH);
    }

    public static boolean hasStrongBox(Context context) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                && context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE);
    }

    /** A key agreement with a Keystore key exists from Android 12 (API 31). */
    public static boolean hasKeyAgreement() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S;
    }

    public static Map<String, Object> create(Context context, String keyId, String purpose,
                                             boolean requireAuthentication, boolean useStrongBox) throws Exception {
        String alias = alias(keyId);
        if (!"sign".equals(purpose) && !"keyAgreement".equals(purpose)) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, "purpose: not a known value");
        }
        if ("keyAgreement".equals(purpose) && !hasKeyAgreement()) {
            throw new VaultStoreCore.Failure(VaultStoreCore.NOT_SUPPORTED,
                    "hardwareKeyCreate: no key agreement with a hardware-bound key on this Android version");
        }
        KeyStore keyStore = VaultStoreAndroid.keyStore();
        if (keyStore.containsAlias(alias)) {
            throw new VaultStoreCore.Failure(VaultStoreCore.ALREADY_EXISTS, "hardwareKeyCreate: a key with this id exists");
        }
        if (requireAuthentication && !VaultStoreAndroid.isDeviceSecure(context)) {
            throw new VaultStoreCore.Failure(VaultStoreCore.AUTH_NOT_AVAILABLE, "hardwareKeyCreate: the device has no screen lock");
        }

        // a wipe that runs while the key is made must not leave the key (VaultStoreCore.LOCK is not held here:
        // a StrongBox key can take seconds)
        final int epoch = VaultStoreCore.epoch();
        boolean strongBox = useStrongBox && hasStrongBox(context);
        try {
            generate(alias, purpose, requireAuthentication, strongBox);
        } catch (ProviderException | java.security.GeneralSecurityException error) {
            if (!strongBox) {
                throw error;
            }
            // StrongBox refused (not available now, or it does not do this purpose): the normal Keystore
            if (keyStore.containsAlias(alias)) {
                keyStore.deleteEntry(alias);
            }
            generate(alias, purpose, requireAuthentication, false);
        }
        synchronized (VaultStoreCore.LOCK) {
            if (!VaultStoreCore.isCurrent(epoch)) {
                if (keyStore.containsAlias(alias)) {
                    keyStore.deleteEntry(alias);
                }
                throw new VaultStoreCore.Failure(VaultStoreCore.OPERATION_FAILED, "hardwareKeyCreate: the store was wiped during the call");
            }
        }
        Map<String, Object> info = info(keyId);
        if (info == null) {
            throw new VaultStoreCore.Failure(VaultStoreCore.OPERATION_FAILED, "hardwareKeyCreate: the key was not stored");
        }
        return info;
    }

    private static void generate(String alias, String purpose, boolean requireAuthentication, boolean strongBox) throws Exception {
        KeyGenParameterSpec.Builder builder;
        if ("sign".equals(purpose)) {
            builder = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    // NONE: the caller gives a digest (hash: none)
                    .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_NONE);
        } else {
            builder = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_AGREE_KEY);
        }
        builder.setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"));
        if (requireAuthentication) {
            VaultStoreAndroid.requireAuthentication(builder);
        }
        if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            builder.setIsStrongBoxBacked(true);
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
        generator.initialize(builder.build());
        generator.generateKeyPair();
    }

    private static byte[] uncompressed(PublicKey publicKey) {
        ECPoint point = ((ECPublicKey) publicKey).getW();
        byte[] out = new byte[65];
        out[0] = 0x04;
        copyFixed(point.getAffineX(), out, 1);
        copyFixed(point.getAffineY(), out, 33);
        return out;
    }

    private static void copyFixed(BigInteger value, byte[] out, int offset) {
        byte[] raw = value.toByteArray();
        int copy = Math.min(raw.length, 32);
        System.arraycopy(raw, raw.length - copy, out, offset + 32 - copy, copy);
    }

    /** The facts of a key, or null when there is no key with this id. Never asks for authentication. */
    public static Map<String, Object> info(String keyId) throws Exception {
        String alias = alias(keyId);
        KeyStore keyStore = VaultStoreAndroid.keyStore();
        if (!keyStore.containsAlias(alias)) {
            return null;
        }
        Certificate certificate = keyStore.getCertificate(alias);
        PrivateKey privateKey = (PrivateKey) keyStore.getKey(alias, null);
        if (certificate == null || privateKey == null) {
            return null;
        }
        KeyInfo keyInfo = KeyFactory.getInstance(privateKey.getAlgorithm(), KEYSTORE).getKeySpec(privateKey, KeyInfo.class);
        String hardware;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            switch (keyInfo.getSecurityLevel()) {
                case KeyProperties.SECURITY_LEVEL_STRONGBOX:
                    hardware = "strongBox";
                    break;
                case KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT:
                    hardware = "trustedEnvironment";
                    break;
                case KeyProperties.SECURITY_LEVEL_SOFTWARE:
                    hardware = "software";
                    break;
                default:
                    hardware = "unknown";
            }
        } else {
            hardware = legacyHardware(keyInfo);
        }
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("keyId", keyId);
        info.put("algorithm", "p256");
        info.put("purpose", (keyInfo.getPurposes() & KeyProperties.PURPOSE_SIGN) != 0 ? "sign" : "keyAgreement");
        info.put("requireAuthentication", keyInfo.isUserAuthenticationRequired());
        info.put("hardware", hardware);
        info.put("publicKey", libs.security.crypto.Crypto.BytesToHex(uncompressed(certificate.getPublicKey())));
        return info;
    }

    @SuppressWarnings("deprecation")
    private static String legacyHardware(KeyInfo keyInfo) {
        // before Android 12 the Keystore does not say which secure hardware holds the key
        return keyInfo.isInsideSecureHardware() ? "secureHardware" : "software";
    }

    public static boolean delete(String keyId) throws Exception {
        String alias = alias(keyId);
        KeyStore keyStore = VaultStoreAndroid.keyStore();
        if (!keyStore.containsAlias(alias)) {
            return false;
        }
        keyStore.deleteEntry(alias);
        return true;
    }

    public static List<String> list() throws Exception {
        List<String> ids = new ArrayList<>();
        Enumeration<String> aliases = VaultStoreAndroid.keyStore().aliases();
        while (aliases.hasMoreElements()) {
            String alias = aliases.nextElement();
            if (alias.startsWith(VaultStoreAndroid.KEY_ALIAS_PREFIX)) {
                ids.add(alias.substring(VaultStoreAndroid.KEY_ALIAS_PREFIX.length()));
            }
        }
        Collections.sort(ids);
        return ids;
    }

    private static PrivateKey usableKey(String operation, String keyId, String purpose) throws Exception {
        Map<String, Object> info = info(keyId);
        if (info == null) {
            throw new VaultStoreCore.Failure(VaultStoreCore.NOT_FOUND, operation + ": no key with this id");
        }
        if (!purpose.equals(info.get("purpose"))) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, operation + ": the key was made for another purpose");
        }
        return (PrivateKey) VaultStoreAndroid.keyStore().getKey(alias(keyId), null);
    }

    /**
     * ECDSA with the key. hash sha256: of the data; hash none: the data is a 32-byte digest.
     * format raw: r | s, 64 bytes; der: the ASN.1 form.
     */
    public static byte[] sign(String keyId, byte[] data, String hash, String format)
            throws Exception {
        if ("none".equals(hash) && data.length != 32) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, "data: with hash none, a 32-byte digest is required");
        }
        PrivateKey privateKey = usableKey("hardwareKeySign", keyId, "sign");
        Signature signature = Signature.getInstance("none".equals(hash) ? "NONEwithECDSA" : "SHA256withECDSA");
        try {
            signature.initSign(privateKey);
        } catch (UserNotAuthenticatedException error) {
            throw new VaultStoreCore.AuthenticationRequired(error);
        }
        signature.update(data);
        byte[] der = signature.sign();
        byte[] converted = CryptoPrimitives.convertEcdsaSignature(der, "der", format);
        if (converted == null) {
            throw new VaultStoreCore.Failure(VaultStoreCore.OPERATION_FAILED, "hardwareKeySign: the Keystore gave an unknown signature form");
        }
        return converted;
    }

    /** ECDH with the key and a P-256 public key (65 bytes, uncompressed): the 32-byte x coordinate. */
    public static byte[] agree(String keyId, byte[] peerPublicKey) throws Exception {
        if (!CryptoPrimitives.isP256PublicKey(peerPublicKey)) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT,
                    "publicKey: the 65-byte uncompressed point of the curve is required");
        }
        if (!hasKeyAgreement()) {
            throw new VaultStoreCore.Failure(VaultStoreCore.NOT_SUPPORTED,
                    "hardwareKeyAgreement: no key agreement with a hardware-bound key on this Android version");
        }
        PrivateKey privateKey = usableKey("hardwareKeyAgreement", keyId, "keyAgreement");
        ECPublicKey own = (ECPublicKey) VaultStoreAndroid.keyStore().getCertificate(alias(keyId)).getPublicKey();
        byte[] x = new byte[32];
        byte[] y = new byte[32];
        System.arraycopy(peerPublicKey, 1, x, 0, 32);
        System.arraycopy(peerPublicKey, 33, y, 0, 32);
        PublicKey peer = KeyFactory.getInstance("EC").generatePublic(
                new ECPublicKeySpec(new ECPoint(new BigInteger(1, x), new BigInteger(1, y)), own.getParams()));
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH", KEYSTORE);
        try {
            agreement.init(privateKey);
        } catch (UserNotAuthenticatedException error) {
            throw new VaultStoreCore.AuthenticationRequired(error);
        }
        agreement.doPhase(peer, true);
        byte[] shared = agreement.generateSecret();
        byte[] out = new byte[32];
        int copy = Math.min(shared.length, 32);
        System.arraycopy(shared, shared.length - copy, out, 32 - copy, copy);
        return out;
    }
}
