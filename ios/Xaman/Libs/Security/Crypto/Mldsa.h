//
//  Mldsa.h
//  Xaman
//
//  The ML-DSA engine of the crypto primitives (docs/crypto-module.md, "ML-DSA"): FIPS 204 signatures for the
//  parameter sets ML-DSA-44, 65 and 87, the set chosen with each call.
//
//  One C source without platform code, for iOS and Android: Mldsa.c compiles the vendored
//  mldsa-native library (vendor/mldsa-native,
//  see vendor/README.md) as one compilation unit. No function here writes a log line or keeps state.
//
//  Every function checks all its parameters against the limits below before it reads or writes a buffer, and
//  gives XAMAN_MLDSA_INVALID for a value outside them.
//

#ifndef XAMAN_MLDSA_H
#define XAMAN_MLDSA_H

#include <stddef.h>
#include <stdint.h>

// The test functions at the end of this file exist in a test build only: the host programs and the host
// library of the Android unit tests set XAMAN_MLDSA_TEST_HOOKS; a DEBUG build of the iOS app (XamanTests runs
// one) gets it here. A Release build of the iOS app and every build of the Android app do not have them.
#if !defined(XAMAN_MLDSA_TEST_HOOKS) && defined(__APPLE__) && defined(DEBUG) && DEBUG
#define XAMAN_MLDSA_TEST_HOOKS 1
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Result values */
#define XAMAN_MLDSA_OK 0
/// A parameter is missing or outside its limits.
#define XAMAN_MLDSA_INVALID 1
/// The expanded secret key is not a valid key of the parameter set.
#define XAMAN_MLDSA_INVALID_KEY 2
/// The engine failed: no signature after the largest number of attempts, or the new signature did not verify.
#define XAMAN_MLDSA_FAILED 3
/// XamanMldsaVerify: the signature is not valid.
#define XAMAN_MLDSA_REJECTED 4

/* Limits and sizes (FIPS 204) */
#define XAMAN_MLDSA_SEED_BYTES 32
#define XAMAN_MLDSA_MU_BYTES 64
#define XAMAN_MLDSA_MAX_CONTEXT_BYTES 255
/// The largest message: maxDataBytes of the crypto primitives (8 MiB).
#define XAMAN_MLDSA_MAX_MESSAGE_BYTES (8u * 1024u * 1024u)
#define XAMAN_MLDSA_MAX_PUBLIC_KEY_BYTES 2592
#define XAMAN_MLDSA_MAX_SECRET_KEY_BYTES 4896
#define XAMAN_MLDSA_MAX_SIGNATURE_BYTES 4627

/* What `message` is */
/// ML-DSA (FIPS 204, algorithms 2 and 3): the message.
#define XAMAN_MLDSA_MODE_PURE 0
/// HashML-DSA (algorithms 4 and 5): the digest PH(M) of the message, made by the caller with the hash `preHash`.
#define XAMAN_MLDSA_MODE_PREHASH 1
/// "External mu": the 64-byte message representative mu, made by the caller. No context, no pre-hash.
#define XAMAN_MLDSA_MODE_EXTERNAL_MU 2

/* The pre-hash functions of FIPS 204 for XAMAN_MLDSA_MODE_PREHASH (digest length in bytes) */
#define XAMAN_MLDSA_HASH_SHA2_224 1      /* 28 */
#define XAMAN_MLDSA_HASH_SHA2_256 2      /* 32 */
#define XAMAN_MLDSA_HASH_SHA2_384 3      /* 48 */
#define XAMAN_MLDSA_HASH_SHA2_512 4      /* 64 */
#define XAMAN_MLDSA_HASH_SHA2_512_224 5  /* 28 */
#define XAMAN_MLDSA_HASH_SHA2_512_256 6  /* 32 */
#define XAMAN_MLDSA_HASH_SHA3_224 7      /* 28 */
#define XAMAN_MLDSA_HASH_SHA3_256 8      /* 32 */
#define XAMAN_MLDSA_HASH_SHA3_384 9      /* 48 */
#define XAMAN_MLDSA_HASH_SHA3_512 10     /* 64 */
#define XAMAN_MLDSA_HASH_SHAKE_128 11    /* 32 */
#define XAMAN_MLDSA_HASH_SHAKE_256 12    /* 64 */

/* The form of the signing key */
/// The 32-byte seed (xi of FIPS 204, ML-DSA.KeyGen_internal).
#define XAMAN_MLDSA_KEY_SEED 0
/// The expanded secret key (skEncode of FIPS 204): 2560 / 4032 / 4896 bytes.
#define XAMAN_MLDSA_KEY_EXPANDED 1

typedef struct {
  size_t publicKeyBytes;
  size_t secretKeyBytes;
  size_t signatureBytes;
} XamanMldsaSizes;

/// What is signed or verified, and how.
typedef struct {
  /// 44, 65 or 87
  uint32_t parameterSet;
  /// XAMAN_MLDSA_MODE_...
  uint32_t mode;
  /// XAMAN_MLDSA_HASH_... with XAMAN_MLDSA_MODE_PREHASH; 0 with the other modes
  uint32_t preHash;
  /// The context string: 0 to 255 bytes; must be empty with XAMAN_MLDSA_MODE_EXTERNAL_MU. NULL with length 0.
  const uint8_t *context;
  size_t contextLength;
  /// PURE: the message (0 to XAMAN_MLDSA_MAX_MESSAGE_BYTES). PREHASH: the digest, with the length of the
  /// hash. EXTERNAL_MU: 64 bytes. NULL with length 0.
  const uint8_t *message;
  size_t messageLength;
} XamanMldsaRequest;

/// The sizes of a parameter set. XAMAN_MLDSA_INVALID for a value that is not 44, 65 or 87.
int XamanMldsaGetSizes(uint32_t parameterSet, XamanMldsaSizes *sizes);

/// The digest length of a pre-hash function, or 0 for a value that is not one of XAMAN_MLDSA_HASH_...
size_t XamanMldsaDigestBytes(uint32_t preHash);

/// The public key of a seed (keyForm XAMAN_MLDSA_KEY_SEED, 32 bytes) or of an expanded secret key
/// (XAMAN_MLDSA_KEY_EXPANDED; XAMAN_MLDSA_INVALID_KEY when the key is not consistent).
/// publicKeyLength must be the public key size of the set.
int XamanMldsaPublicKey(uint32_t parameterSet, uint32_t keyForm, const uint8_t *key, size_t keyLength,
                        uint8_t *publicKey, size_t publicKeyLength);

/// A signature. deterministic 1: the deterministic variant of FIPS 204 (rnd = 32 zero bytes). deterministic 0:
/// the hedged variant; the 32 random bytes come from XamanMldsaPlatformRandom inside this function, and no
/// caller can give them; when that function fails the result is XAMAN_MLDSA_FAILED (there is no other source).
/// The function verifies the new signature with the public key of the signing key before it returns it.
/// signatureLength must be the signature size of the set.
/// On every result that is not XAMAN_MLDSA_OK the signature buffer is all zero, when the buffer is usable
/// (not NULL, and signatureLength at most XAMAN_MLDSA_MAX_SIGNATURE_BYTES; a longer buffer is not written).
int XamanMldsaSign(const XamanMldsaRequest *request, uint32_t keyForm, const uint8_t *key, size_t keyLength,
                   uint32_t deterministic, uint8_t *signature, size_t signatureLength);

/// XAMAN_MLDSA_OK: the signature is valid. XAMAN_MLDSA_REJECTED: it is not (also for a signature of the wrong
/// length). XAMAN_MLDSA_INVALID: a parameter outside its limits (also a public key of the wrong length).
int XamanMldsaVerify(const XamanMldsaRequest *request, const uint8_t *publicKey, size_t publicKeyLength,
                     const uint8_t *signature, size_t signatureLength);

/// The name and version of the engine, for getCapabilities(): "mldsa-native v2.1.0 (C)".
const char *XamanMldsaEngine(void);

/// NOT part of the engine: the platform layer gives this function, one for each platform, and the engine calls
/// it for the 32 random bytes of a hedged signature. iOS: SecRandomCopyBytes (Crypto.m). Android:
/// java.security.SecureRandom through JNI (xaman_mldsa_jni.c). Returns 0 when `out` holds `length` new random
/// bytes of the system generator, another value when it could not get them.
int XamanMldsaPlatformRandom(uint8_t *out, size_t length);

#if defined(XAMAN_MLDSA_TEST_HOOKS)
/// TEST BUILDS ONLY (the host test programs, the host library of the Android unit tests, a DEBUG build of the
/// iOS app). The same as XamanMldsaSign, with the 32 bytes `rnd` of the caller in place of new random bytes:
/// for the known-answer vectors of the hedged variant. Not compiled into a Release build;
/// scripts/crypto-vectors/check-mldsa-symbols.sh fails when a binary has it.
int XamanMldsaSignWithRandomForTests(const XamanMldsaRequest *request, uint32_t keyForm, const uint8_t *key,
                                     size_t keyLength, const uint8_t *rnd, uint8_t *signature,
                                     size_t signatureLength);

/// TEST BUILDS ONLY. The key pair of a seed, with the expanded secret key: for the key generation vectors.
int XamanMldsaKeyPairForTests(uint32_t parameterSet, const uint8_t *seed, uint8_t *publicKey,
                              size_t publicKeyLength, uint8_t *secretKey, size_t secretKeyLength);

/// TEST BUILDS ONLY. The number of bytes that the engine clears below its frame after a call.
size_t XamanMldsaStackScrubBytesForTests(void);

/// TEST BUILDS ONLY. The stack bytes that one signature with a seed uses (key expansion, signature and
/// verification, without the scrub), measured on a thread with a stack of its own that is filled with a
/// pattern before the call. 0 when the measurement failed. The scrub must cover this value with a margin.
size_t XamanMldsaStackDepthForTests(uint32_t parameterSet);
#endif

#ifdef __cplusplus
}
#endif

#endif /* XAMAN_MLDSA_H */
