//
//  Mldsa.c
//  Xaman
//
//  The ML-DSA engine (Mldsa.h). One compilation unit for the vendored mldsa-native library: its files are
//  compiled from here and are not members of the Xcode target.
//  The vendored files are byte for byte the upstream files (vendor/README.md has the commit and the hashes).
//  The file has no iOS code. iOS compiles it in this change (the app target); Android follows (the library
//  libxamancrypto.so), after the decision of the owner.
//
//  What this file adds to the library:
//  - one entry per operation with the parameter set as a run-time value (the library has one function per set);
//  - a check of every parameter against the limits of Mldsa.h before any buffer is read or written;
//  - the random bytes of a hedged signature: asked from the platform layer (XamanMldsaPlatformRandom) inside
//    the signing function, with the failure checked and no other source, and with no way for a caller to give
//    them (a Release build has no entry with caller-given random bytes);
//  - a verification of every new signature with the public key of the signing key;
//  - the wipe of every secret buffer of this file, and of the stack that the library used.
//

#include "Mldsa.h"

#include <string.h>

#if defined(XAMAN_MLDSA_TEST_HOOKS)
// for XamanMldsaStackDepthForTests only
#include <pthread.h>
#include <stdlib.h>
#include <sys/mman.h>
#endif

#pragma mark - The vendored library, three parameter sets

#define MLD_CONFIG_FILE "MldsaConfig.h"

#if defined(__clang__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"
#pragma clang diagnostic ignored "-Wconversion"
#pragma clang diagnostic ignored "-Wshorten-64-to-32"
#pragma clang diagnostic ignored "-Wcomma"
#pragma clang diagnostic ignored "-Wstrict-prototypes"
#pragma clang diagnostic ignored "-Wdocumentation"
#pragma clang diagnostic ignored "-Wunused-macros"
#elif defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#endif

// The way of the library for all sets in one compilation unit (its examples/monolithic_build_multilevel):
// the code that does not depend on the set comes with the first inclusion only.
#define MLD_CONFIG_MULTILEVEL_WITH_SHARED
#define MLD_CONFIG_MONOBUILD_KEEP_SHARED_HEADERS
#define MLD_CONFIG_PARAMETER_SET 44
#include "vendor/mldsa-native/mldsa/mldsa_native.c"
#undef MLD_CONFIG_PARAMETER_SET
#undef MLD_CONFIG_MULTILEVEL_WITH_SHARED

#define MLD_CONFIG_MULTILEVEL_NO_SHARED
#define MLD_CONFIG_PARAMETER_SET 65
#include "vendor/mldsa-native/mldsa/mldsa_native.c"
#undef MLD_CONFIG_PARAMETER_SET
#undef MLD_CONFIG_MONOBUILD_KEEP_SHARED_HEADERS

#define MLD_CONFIG_PARAMETER_SET 87
#include "vendor/mldsa-native/mldsa/mldsa_native.c"
#undef MLD_CONFIG_PARAMETER_SET
#undef MLD_CONFIG_MULTILEVEL_NO_SHARED

// The constants of the library (sizes, hash numbers), for the checks below. The declarations of its functions
// came with the three inclusions above.
#undef MLD_H
#define MLD_CONFIG_CONSTANTS_ONLY
#define MLD_CONFIG_PARAMETER_SET 44
#include "vendor/mldsa-native/mldsa/mldsa_native.h"
#undef MLD_CONFIG_PARAMETER_SET

#if defined(__clang__)
#pragma clang diagnostic pop
#elif defined(__GNUC__)
#pragma GCC diagnostic pop
#endif

#pragma mark - The values of Mldsa.h are the values of the library

_Static_assert(XAMAN_MLDSA_SEED_BYTES == MLDSA_SEEDBYTES, "seed");
_Static_assert(XAMAN_MLDSA_MU_BYTES == MLDSA_CRHBYTES, "mu");
_Static_assert(XAMAN_MLDSA_MAX_PUBLIC_KEY_BYTES == MLDSA87_PUBLICKEYBYTES, "public key");
_Static_assert(XAMAN_MLDSA_MAX_SECRET_KEY_BYTES == MLDSA87_SECRETKEYBYTES, "secret key");
_Static_assert(XAMAN_MLDSA_MAX_SIGNATURE_BYTES == MLDSA87_BYTES, "signature");
_Static_assert(MLDSA_RNDBYTES == 32, "rnd");
_Static_assert(XAMAN_MLDSA_HASH_SHA2_224 == MLD_PREHASH_SHA2_224, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA2_256 == MLD_PREHASH_SHA2_256, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA2_384 == MLD_PREHASH_SHA2_384, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA2_512 == MLD_PREHASH_SHA2_512, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA2_512_224 == MLD_PREHASH_SHA2_512_224, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA2_512_256 == MLD_PREHASH_SHA2_512_256, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA3_224 == MLD_PREHASH_SHA3_224, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA3_256 == MLD_PREHASH_SHA3_256, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA3_384 == MLD_PREHASH_SHA3_384, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHA3_512 == MLD_PREHASH_SHA3_512, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHAKE_128 == MLD_PREHASH_SHAKE_128, "hash");
_Static_assert(XAMAN_MLDSA_HASH_SHAKE_256 == MLD_PREHASH_SHAKE_256, "hash");
_Static_assert(MLD_PREHASH_NONE == 0, "hash");
// the prefix of ML-DSA: 0x00 | context length | context
_Static_assert(MLD_DOMAIN_SEPARATION_MAX_BYTES >= 2 + XAMAN_MLDSA_MAX_CONTEXT_BYTES, "prefix");

#pragma mark - Helpers

// One call of the library for the parameter set `set` (44, 65 or 87; checked before).
#define XAMAN_MLDSA_CALL(set, name, arguments)                 \
  ((set) == 44 ? xaman_mldsa44_##name arguments                \
               : (set) == 65 ? xaman_mldsa65_##name arguments  \
                             : xaman_mldsa87_##name arguments)

// The stack that one call of the library can use is below 160 KiB for every set (the working buffers of the
// largest set are 107,200 bytes: MLD_TOTAL_ALLOC_87_SIGN; scripts/crypto-vectors/mldsa-host/stack.c measures
// the real depth and fails when it comes near this value). The engine clears this number of bytes below its
// frame after each call with a secret. Only that test program sets another value (to measure the depth).
// The depth depends on the optimization level: iOS compiles this file with -O2 in every build type (a
// per-file flag in the Xcode project); an Android build must do the same. Do not remove that flag without a
// new measurement.
#if !defined(XAMAN_MLDSA_STACK_SCRUB_BYTES)
#define XAMAN_MLDSA_STACK_SCRUB_BYTES (192u * 1024u)
#endif

#if defined(__GNUC__) || defined(__clang__)
#define XAMAN_MLDSA_NOINLINE __attribute__((noinline))
#else
#define XAMAN_MLDSA_NOINLINE
#endif

// memset that the compiler cannot remove (the same barrier as the library uses)
static void xaman_mldsa_wipe(void *pointer, size_t length) {
  memset(pointer, 0, length);
  __asm__ __volatile__("" : : "r"(pointer) : "memory");
}

// Clears the stack below the frame of the caller: the library wipes its own buffers, but the compiler can
// leave copies of secret values in the frames of its functions.
XAMAN_MLDSA_NOINLINE static void xaman_mldsa_scrub_stack(void) {
  uint8_t pad[XAMAN_MLDSA_STACK_SCRUB_BYTES];
  xaman_mldsa_wipe(pad, sizeof(pad));
}

// 32 new random bytes from the platform layer (Mldsa.h). Returns 0 only when the platform function gave them;
// 32 zero bytes are refused too, because they would make the signature the deterministic one without a sign
// of it. There is no fallback to another source.
static int xaman_mldsa_random(uint8_t out[MLDSA_RNDBYTES]) {
  uint8_t any = 0;
  memset(out, 0, MLDSA_RNDBYTES);
  if (XamanMldsaPlatformRandom(out, MLDSA_RNDBYTES) != 0) {
    memset(out, 0, MLDSA_RNDBYTES);
    return -1;
  }
  for (size_t i = 0; i < MLDSA_RNDBYTES; i++) {
    any |= out[i];
  }
  return any != 0 ? 0 : -1;
}

static const uint8_t xaman_mldsa_empty[1] = {0};

#pragma mark - Sizes

int XamanMldsaGetSizes(uint32_t parameterSet, XamanMldsaSizes *sizes) {
  if (sizes == NULL) {
    return XAMAN_MLDSA_INVALID;
  }
  switch (parameterSet) {
    case 44:
      sizes->publicKeyBytes = MLDSA44_PUBLICKEYBYTES;
      sizes->secretKeyBytes = MLDSA44_SECRETKEYBYTES;
      sizes->signatureBytes = MLDSA44_BYTES;
      return XAMAN_MLDSA_OK;
    case 65:
      sizes->publicKeyBytes = MLDSA65_PUBLICKEYBYTES;
      sizes->secretKeyBytes = MLDSA65_SECRETKEYBYTES;
      sizes->signatureBytes = MLDSA65_BYTES;
      return XAMAN_MLDSA_OK;
    case 87:
      sizes->publicKeyBytes = MLDSA87_PUBLICKEYBYTES;
      sizes->secretKeyBytes = MLDSA87_SECRETKEYBYTES;
      sizes->signatureBytes = MLDSA87_BYTES;
      return XAMAN_MLDSA_OK;
    default:
      sizes->publicKeyBytes = 0;
      sizes->secretKeyBytes = 0;
      sizes->signatureBytes = 0;
      return XAMAN_MLDSA_INVALID;
  }
}

size_t XamanMldsaDigestBytes(uint32_t preHash) {
  switch (preHash) {
    case XAMAN_MLDSA_HASH_SHA2_224:
    case XAMAN_MLDSA_HASH_SHA2_512_224:
    case XAMAN_MLDSA_HASH_SHA3_224:
      return 28;
    case XAMAN_MLDSA_HASH_SHA2_256:
    case XAMAN_MLDSA_HASH_SHA2_512_256:
    case XAMAN_MLDSA_HASH_SHA3_256:
    case XAMAN_MLDSA_HASH_SHAKE_128:
      return 32;
    case XAMAN_MLDSA_HASH_SHA2_384:
    case XAMAN_MLDSA_HASH_SHA3_384:
      return 48;
    case XAMAN_MLDSA_HASH_SHA2_512:
    case XAMAN_MLDSA_HASH_SHA3_512:
    case XAMAN_MLDSA_HASH_SHAKE_256:
      return 64;
    default:
      return 0;
  }
}

const char *XamanMldsaEngine(void) {
  return "mldsa-native v2.1.0 (C)";
}

#pragma mark - Checks

// The request: every value inside its limits, and no pointer missing for a length above 0. No buffer is read.
static int xaman_mldsa_check_request(const XamanMldsaRequest *request, XamanMldsaSizes *sizes) {
  if (request == NULL || XamanMldsaGetSizes(request->parameterSet, sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  if (request->contextLength > XAMAN_MLDSA_MAX_CONTEXT_BYTES
      || (request->contextLength != 0 && request->context == NULL)
      || (request->messageLength != 0 && request->message == NULL)) {
    return XAMAN_MLDSA_INVALID;
  }
  switch (request->mode) {
    case XAMAN_MLDSA_MODE_PURE:
      if (request->preHash != 0 || request->messageLength > XAMAN_MLDSA_MAX_MESSAGE_BYTES) {
        return XAMAN_MLDSA_INVALID;
      }
      return XAMAN_MLDSA_OK;
    case XAMAN_MLDSA_MODE_PREHASH: {
      const size_t digestBytes = XamanMldsaDigestBytes(request->preHash);
      if (digestBytes == 0 || request->messageLength != digestBytes) {
        return XAMAN_MLDSA_INVALID;
      }
      return XAMAN_MLDSA_OK;
    }
    case XAMAN_MLDSA_MODE_EXTERNAL_MU:
      if (request->preHash != 0 || request->contextLength != 0
          || request->messageLength != XAMAN_MLDSA_MU_BYTES) {
        return XAMAN_MLDSA_INVALID;
      }
      return XAMAN_MLDSA_OK;
    default:
      return XAMAN_MLDSA_INVALID;
  }
}

static int xaman_mldsa_check_key(uint32_t keyForm, const uint8_t *key, size_t keyLength,
                                 const XamanMldsaSizes *sizes) {
  if (key == NULL) {
    return XAMAN_MLDSA_INVALID;
  }
  if (keyForm == XAMAN_MLDSA_KEY_SEED) {
    return keyLength == XAMAN_MLDSA_SEED_BYTES ? XAMAN_MLDSA_OK : XAMAN_MLDSA_INVALID;
  }
  if (keyForm == XAMAN_MLDSA_KEY_EXPANDED) {
    return keyLength == sizes->secretKeyBytes ? XAMAN_MLDSA_OK : XAMAN_MLDSA_INVALID;
  }
  return XAMAN_MLDSA_INVALID;
}

#pragma mark - Keys

// The expanded secret key and the public key of the signing key. The caller wipes secretKey.
// The parameters were checked before.
static int xaman_mldsa_expand_key(uint32_t parameterSet, uint32_t keyForm, const uint8_t *key, size_t keyLength,
                                  uint8_t *publicKey, uint8_t *secretKey) {
  if (keyForm == XAMAN_MLDSA_KEY_SEED) {
    return XAMAN_MLDSA_CALL(parameterSet, keypair_internal, (publicKey, secretKey, key)) == 0
             ? XAMAN_MLDSA_OK
             : XAMAN_MLDSA_FAILED;
  }
  memcpy(secretKey, key, keyLength);
  // checks the key (the ranges of s1 and s2, t0 and tr against the values calculated again) and gives its
  // public key
  return XAMAN_MLDSA_CALL(parameterSet, pk_from_sk, (publicKey, secretKey)) == 0 ? XAMAN_MLDSA_OK
                                                                                : XAMAN_MLDSA_INVALID_KEY;
}

XAMAN_MLDSA_NOINLINE static int xaman_mldsa_public_key(uint32_t parameterSet, uint32_t keyForm,
                                                       const uint8_t *key, size_t keyLength,
                                                       uint8_t *publicKey) {
  uint8_t secretKey[XAMAN_MLDSA_MAX_SECRET_KEY_BYTES];
  uint8_t result[XAMAN_MLDSA_MAX_PUBLIC_KEY_BYTES];
  XamanMldsaSizes sizes;
  (void)XamanMldsaGetSizes(parameterSet, &sizes);
  const int status = xaman_mldsa_expand_key(parameterSet, keyForm, key, keyLength, result, secretKey);
  if (status == XAMAN_MLDSA_OK) {
    memcpy(publicKey, result, sizes.publicKeyBytes);
  }
  xaman_mldsa_wipe(secretKey, sizeof(secretKey));
  xaman_mldsa_wipe(result, sizeof(result));
  return status;
}

int XamanMldsaPublicKey(uint32_t parameterSet, uint32_t keyForm, const uint8_t *key, size_t keyLength,
                        uint8_t *publicKey, size_t publicKeyLength) {
  XamanMldsaSizes sizes;
  if (XamanMldsaGetSizes(parameterSet, &sizes) != XAMAN_MLDSA_OK || publicKey == NULL
      || publicKeyLength != sizes.publicKeyBytes
      || xaman_mldsa_check_key(keyForm, key, keyLength, &sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  memset(publicKey, 0, publicKeyLength);
  const int status = xaman_mldsa_public_key(parameterSet, keyForm, key, keyLength, publicKey);
  xaman_mldsa_scrub_stack();
  return status;
}

#pragma mark - Verify

// The parameters were checked before; the signature has the length of the set.
static int xaman_mldsa_verify(const XamanMldsaRequest *request, const uint8_t *publicKey,
                              const uint8_t *signature) {
  const uint32_t set = request->parameterSet;
  const uint8_t *message = request->messageLength == 0 ? xaman_mldsa_empty : request->message;
  const uint8_t *context = request->contextLength == 0 ? xaman_mldsa_empty : request->context;
  int status;
  switch (request->mode) {
    case XAMAN_MLDSA_MODE_PURE:
      status = XAMAN_MLDSA_CALL(set, verify,
                                (signature, message, request->messageLength, context, request->contextLength,
                                 publicKey));
      break;
    case XAMAN_MLDSA_MODE_PREHASH:
      status = XAMAN_MLDSA_CALL(set, verify_pre_hash_internal,
                                (signature, message, request->messageLength, context, request->contextLength,
                                 publicKey, (int)request->preHash));
      break;
    default:
      status = XAMAN_MLDSA_CALL(set, verify_extmu, (signature, message, publicKey));
      break;
  }
  return status == 0 ? XAMAN_MLDSA_OK : XAMAN_MLDSA_REJECTED;
}

int XamanMldsaVerify(const XamanMldsaRequest *request, const uint8_t *publicKey, size_t publicKeyLength,
                     const uint8_t *signature, size_t signatureLength) {
  XamanMldsaSizes sizes;
  if (xaman_mldsa_check_request(request, &sizes) != XAMAN_MLDSA_OK || publicKey == NULL
      || publicKeyLength != sizes.publicKeyBytes || (signatureLength != 0 && signature == NULL)) {
    return XAMAN_MLDSA_INVALID;
  }
  if (signatureLength != sizes.signatureBytes) {
    return XAMAN_MLDSA_REJECTED;
  }
  return xaman_mldsa_verify(request, publicKey, signature);
}

#pragma mark - Sign

// The parameters were checked before. testRandom exists in a test build only: a Release build has no
// parameter for random bytes of the caller.
XAMAN_MLDSA_NOINLINE static int xaman_mldsa_sign(const XamanMldsaRequest *request, uint32_t keyForm,
                                                 const uint8_t *key, size_t keyLength, uint32_t deterministic,
#if defined(XAMAN_MLDSA_TEST_HOOKS)
                                                 const uint8_t *testRandom,
#endif
                                                 uint8_t *signature, const XamanMldsaSizes *sizes) {
  const uint32_t set = request->parameterSet;
  uint8_t secretKey[XAMAN_MLDSA_MAX_SECRET_KEY_BYTES];
  uint8_t publicKey[XAMAN_MLDSA_MAX_PUBLIC_KEY_BYTES];
  uint8_t result[XAMAN_MLDSA_MAX_SIGNATURE_BYTES];
  uint8_t prefix[MLD_DOMAIN_SEPARATION_MAX_BYTES];
  uint8_t random[MLDSA_RNDBYTES];
  const uint8_t *message = request->messageLength == 0 ? xaman_mldsa_empty : request->message;
  const uint8_t *context = request->contextLength == 0 ? xaman_mldsa_empty : request->context;

  int status = xaman_mldsa_expand_key(set, keyForm, key, keyLength, publicKey, secretKey);
  if (status == XAMAN_MLDSA_OK) {
    // FIPS 204: rnd is 32 zero bytes for the deterministic variant, 32 new random bytes for the hedged one
    memset(random, 0, sizeof(random));
#if defined(XAMAN_MLDSA_TEST_HOOKS)
    if (testRandom != NULL) {
      memcpy(random, testRandom, sizeof(random));
    } else
#endif
    if (!deterministic && xaman_mldsa_random(random) != 0) {
      status = XAMAN_MLDSA_FAILED;
    }
  }
  if (status == XAMAN_MLDSA_OK) {
    int engine;
    switch (request->mode) {
      case XAMAN_MLDSA_MODE_PURE: {
        const size_t prefixLength = XAMAN_MLDSA_CALL(
            set, prepare_domain_separation_prefix,
            (prefix, NULL, 0, context, request->contextLength, MLD_PREHASH_NONE));
        engine = prefixLength == 0
                   ? -1
                   : XAMAN_MLDSA_CALL(set, signature_internal,
                                      (result, message, request->messageLength, prefix, prefixLength, random,
                                       secretKey, 0));
        break;
      }
      case XAMAN_MLDSA_MODE_PREHASH:
        engine = XAMAN_MLDSA_CALL(set, signature_pre_hash_internal,
                                  (result, message, request->messageLength, context, request->contextLength,
                                   random, secretKey, (int)request->preHash));
        break;
      default:
        engine = XAMAN_MLDSA_CALL(set, signature_internal,
                                  (result, message, XAMAN_MLDSA_MU_BYTES, NULL, 0, random, secretKey, 1));
        break;
    }
    // every new signature must verify with the public key of the signing key before it leaves this function
    if (engine != 0 || xaman_mldsa_verify(request, publicKey, result) != XAMAN_MLDSA_OK) {
      status = XAMAN_MLDSA_FAILED;
    } else {
      memcpy(signature, result, sizes->signatureBytes);
    }
  }
  xaman_mldsa_wipe(secretKey, sizeof(secretKey));
  xaman_mldsa_wipe(random, sizeof(random));
  xaman_mldsa_wipe(result, sizeof(result));
  xaman_mldsa_wipe(publicKey, sizeof(publicKey));
  xaman_mldsa_wipe(prefix, sizeof(prefix));
  return status;
}

// The checks of XamanMldsaSign. The signature buffer is all zero after this function when it is usable.
static int xaman_mldsa_check_sign(const XamanMldsaRequest *request, uint32_t keyForm, const uint8_t *key,
                                  size_t keyLength, uint32_t deterministic, uint8_t *signature,
                                  size_t signatureLength, XamanMldsaSizes *sizes) {
  if (signature != NULL && signatureLength <= XAMAN_MLDSA_MAX_SIGNATURE_BYTES) {
    memset(signature, 0, signatureLength);
  }
  if (xaman_mldsa_check_request(request, sizes) != XAMAN_MLDSA_OK || signature == NULL
      || signatureLength != sizes->signatureBytes || deterministic > 1
      || xaman_mldsa_check_key(keyForm, key, keyLength, sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  return XAMAN_MLDSA_OK;
}

int XamanMldsaSign(const XamanMldsaRequest *request, uint32_t keyForm, const uint8_t *key, size_t keyLength,
                   uint32_t deterministic, uint8_t *signature, size_t signatureLength) {
  XamanMldsaSizes sizes;
  if (xaman_mldsa_check_sign(request, keyForm, key, keyLength, deterministic, signature, signatureLength,
                             &sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  const int status = xaman_mldsa_sign(request, keyForm, key, keyLength, deterministic,
#if defined(XAMAN_MLDSA_TEST_HOOKS)
                                      NULL,
#endif
                                      signature, &sizes);
  xaman_mldsa_scrub_stack();
  return status;
}

#pragma mark - Test builds only

#if defined(XAMAN_MLDSA_TEST_HOOKS)

// A text that only a binary with the test functions has: scripts/crypto-vectors/check-mldsa-symbols.sh looks
// for it in a Release binary.
static const char xaman_mldsa_test_marker[] = "XAMAN_MLDSA_TEST_HOOKS_PRESENT";

static void xaman_mldsa_touch_marker(void) {
  const volatile char *marker = xaman_mldsa_test_marker;
  (void)*marker;
}

int XamanMldsaSignWithRandomForTests(const XamanMldsaRequest *request, uint32_t keyForm, const uint8_t *key,
                                     size_t keyLength, const uint8_t *rnd, uint8_t *signature,
                                     size_t signatureLength) {
  XamanMldsaSizes sizes;
  xaman_mldsa_touch_marker();
  if (rnd == NULL || xaman_mldsa_check_sign(request, keyForm, key, keyLength, 0, signature, signatureLength,
                                            &sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  const int status = xaman_mldsa_sign(request, keyForm, key, keyLength, 0, rnd, signature, &sizes);
  xaman_mldsa_scrub_stack();
  return status;
}

int XamanMldsaKeyPairForTests(uint32_t parameterSet, const uint8_t *seed, uint8_t *publicKey,
                              size_t publicKeyLength, uint8_t *secretKey, size_t secretKeyLength) {
  XamanMldsaSizes sizes;
  xaman_mldsa_touch_marker();
  if (XamanMldsaGetSizes(parameterSet, &sizes) != XAMAN_MLDSA_OK || seed == NULL || publicKey == NULL
      || secretKey == NULL || publicKeyLength != sizes.publicKeyBytes
      || secretKeyLength != sizes.secretKeyBytes) {
    return XAMAN_MLDSA_INVALID;
  }
  const int status = XAMAN_MLDSA_CALL(parameterSet, keypair_internal, (publicKey, secretKey, seed)) == 0
                       ? XAMAN_MLDSA_OK
                       : XAMAN_MLDSA_FAILED;
  xaman_mldsa_scrub_stack();
  return status;
}

size_t XamanMldsaStackScrubBytesForTests(void) {
  xaman_mldsa_touch_marker();
  return XAMAN_MLDSA_STACK_SCRUB_BYTES;
}

// The measurement of XamanMldsaStackDepthForTests: the signing function (without the scrub) on a thread whose
// stack is this file's own memory, filled with a pattern before the call.
#define XAMAN_MLDSA_TEST_STACK_BYTES (1024u * 1024u)

typedef struct {
  uint32_t parameterSet;
  int status;
  uint8_t seed[XAMAN_MLDSA_SEED_BYTES];
  uint8_t message[32];
  uint8_t signature[XAMAN_MLDSA_MAX_SIGNATURE_BYTES];
} xaman_mldsa_depth_job;

static void *xaman_mldsa_depth_thread(void *argument) {
  xaman_mldsa_depth_job *job = (xaman_mldsa_depth_job *)argument;
  XamanMldsaRequest request;
  XamanMldsaSizes sizes;
  memset(&request, 0, sizeof(request));
  request.parameterSet = job->parameterSet;
  request.mode = XAMAN_MLDSA_MODE_PURE;
  request.message = job->message;
  request.messageLength = sizeof(job->message);
  (void)XamanMldsaGetSizes(job->parameterSet, &sizes);
  job->status = xaman_mldsa_sign(&request, XAMAN_MLDSA_KEY_SEED, job->seed, sizeof(job->seed), 1, NULL,
                                 job->signature, &sizes);
  return NULL;
}

size_t XamanMldsaStackDepthForTests(uint32_t parameterSet) {
  XamanMldsaSizes sizes;
  xaman_mldsa_touch_marker();
  if (XamanMldsaGetSizes(parameterSet, &sizes) != XAMAN_MLDSA_OK) {
    return 0;
  }
  uint8_t *stack = (uint8_t *)mmap(NULL, XAMAN_MLDSA_TEST_STACK_BYTES, PROT_READ | PROT_WRITE,
                                   MAP_PRIVATE | MAP_ANON, -1, 0);
  xaman_mldsa_depth_job *job = (xaman_mldsa_depth_job *)calloc(1, sizeof(xaman_mldsa_depth_job));
  size_t depth = 0;
  if (stack != MAP_FAILED && job != NULL) {
    pthread_attr_t attributes;
    pthread_t thread;
    job->parameterSet = parameterSet;
    job->status = -1;
    memset(job->seed, 0x5A, sizeof(job->seed));
    memset(job->message, 0xC3, sizeof(job->message));
    memset(stack, 0xA5, XAMAN_MLDSA_TEST_STACK_BYTES);
    if (pthread_attr_init(&attributes) == 0) {
      if (pthread_attr_setstack(&attributes, stack, XAMAN_MLDSA_TEST_STACK_BYTES) == 0
          && pthread_create(&thread, &attributes, xaman_mldsa_depth_thread, job) == 0) {
        pthread_join(thread, NULL);
        if (job->status == XAMAN_MLDSA_OK) {
          size_t untouched = 0;
          while (untouched < XAMAN_MLDSA_TEST_STACK_BYTES && stack[untouched] == 0xA5) {
            untouched++;
          }
          depth = XAMAN_MLDSA_TEST_STACK_BYTES - untouched;
        }
      }
      pthread_attr_destroy(&attributes);
    }
  }
  if (stack != MAP_FAILED) {
    munmap(stack, XAMAN_MLDSA_TEST_STACK_BYTES);
  }
  free(job);
  return depth;
}

#endif /* XAMAN_MLDSA_TEST_HOOKS */
