//
//  Uov.h
//  Xaman
//
//  UOV (Unbalanced Oil and Vinegar) signatures with run-time parameters, and the SHAKE functions.
//  For the crypto primitives (docs/crypto-module.md, "UOV"). The same file is compiled for iOS (a member of
//  the Xcode target) and for Android (android/app/src/main/cpp/CMakeLists.txt).
//
//  The algorithm and the constant-time matrix code are the ones of the pqov library (vendor/pqov, unchanged
//  files). Uov.c replaces only the top level of the library, which has the sizes as compile-time macros.
//

#ifndef XAMAN_UOV_H
#define XAMAN_UOV_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Hard limits. They are the sizes of the fixed buffers of the vendored matrix code (MAX_O, MAX_V in
   parallel_matrix_op.c, MAX_H in blas_matrix_ref.c) and of the buffers of Uov.c.
   One more rule, not a buffer size: the number of vinegar variables (v = n - m) must be above the number of oil
   variables (m). A set with v <= m is always broken (the secret oil space is found from the public key), and no
   set of the library has it. */
#define XAMAN_UOV_MIN_M 2
#define XAMAN_UOV_MIN_V 16
#define XAMAN_UOV_GF16_MAX_M 64
#define XAMAN_UOV_GF16_MAX_V 96
#define XAMAN_UOV_GF256_MAX_M 96
#define XAMAN_UOV_GF256_MAX_V 163
#define XAMAN_UOV_MAX_SALT_BYTES 64
#define XAMAN_UOV_MIN_SECRET_SEED_BYTES 16
#define XAMAN_UOV_MAX_SECRET_SEED_BYTES 64
/* the public seed is the key of AES-128 */
#define XAMAN_UOV_PUBLIC_SEED_BYTES 16
/* the heap memory of one call (8 MiB); the largest parameter set inside the limits above needs 4.8 MiB.
   Plain numbers, so that Swift can read the macros. */
#define XAMAN_UOV_MAX_MEMORY_BYTES 8388608
/* a signature tries at most this number of vinegar vectors (as the library).
   The host check builds the engine with 0 here, to run the path "no solution". */
#ifndef XAMAN_UOV_MAX_SIGN_ATTEMPTS
#define XAMAN_UOV_MAX_SIGN_ATTEMPTS 256
#endif
#define XAMAN_XOF_MAX_OUTPUT_BYTES 1048576

/* Results */
#define XAMAN_UOV_OK 0
/* a parameter or a length is not valid, or is outside a limit */
#define XAMAN_UOV_INVALID 1
/* malloc failed */
#define XAMAN_UOV_NO_MEMORY 2
/* sign: no vinegar vector gave a solution, or the signature did not verify with the public key */
#define XAMAN_UOV_FAILED 3
/* verify: the signature is not valid */
#define XAMAN_UOV_REJECTED 4
/* sign: the public key that the caller gave does not belong to the secret seed */
#define XAMAN_UOV_KEY_MISMATCH 5

typedef struct {
  uint32_t field;                /* 16 or 256 */
  uint32_t n;                    /* number of variables */
  uint32_t m;                    /* number of equations (oil variables) */
  uint32_t hashBits;             /* 128 (SHAKE128) or 256 (SHAKE256) */
  uint32_t expanderRounds;       /* AES-128 in counter mode with 10 or 4 rounds */
  uint32_t saltBytes;
  uint32_t secretSeedBytes;
  uint32_t publicSeedBytes;
  uint32_t compressedPublicKey;  /* 0: classic (P1 | P2 | P3), 1: compressed (public seed | P3) */
} XamanUovParams;

typedef struct {
  size_t publicKeyBytes;         /* in the key form of the parameters */
  size_t signatureBytes;         /* w | salt */
  size_t memoryBytes;            /* the heap memory of the largest call (sign) */
} XamanUovSizes;

/* XAMAN_UOV_OK and the sizes, or XAMAN_UOV_INVALID. sizes can be NULL. */
int XamanUovCheck(const XamanUovParams *params, XamanUovSizes *sizes);

/* The public key of a secret seed. publicKeyLength must be publicKeyBytes.
   ONE SEED, ONE PARAMETER SET: the key pair is a function of the seed only (as in the library: no parameter
   value goes into the hash of the seed). The same seed with two parameter sets (other n, m, field, hash or
   expander) gives related secret keys, and one of the two can give away the other. The caller must derive the
   seed for a set from its secret together with the parameters (docs/crypto-module.md, "UOV"). */
int XamanUovPublicKey(const XamanUovParams *params,
                      const uint8_t *secretSeed, size_t secretSeedLength,
                      uint8_t *publicKey, size_t publicKeyLength);

/* A signature (w | salt). The caller gives the salt: random bytes for each signature. (The wrappers of the two
   platforms make it from the random source of the system; no method for JS takes a salt.)
   The function verifies the signature with the public key before it returns it. publicKey is optional
   (NULL, 0): with it the function does not calculate the public key again; a key that does not belong to the
   seed gives XAMAN_UOV_KEY_MISMATCH. */
int XamanUovSign(const XamanUovParams *params,
                 const uint8_t *secretSeed, size_t secretSeedLength,
                 const uint8_t *message, size_t messageLength,
                 const uint8_t *salt, size_t saltLength,
                 const uint8_t *publicKey, size_t publicKeyLength,
                 uint8_t *signature, size_t signatureLength);

/* XAMAN_UOV_OK: valid. XAMAN_UOV_REJECTED: not valid (also for a signature of the wrong length). */
int XamanUovVerify(const XamanUovParams *params,
                   const uint8_t *publicKey, size_t publicKeyLength,
                   const uint8_t *message, size_t messageLength,
                   const uint8_t *signature, size_t signatureLength);

/* SHAKE128 (bits = 128) or SHAKE256 (bits = 256). outputLength 1 to XAMAN_XOF_MAX_OUTPUT_BYTES. */
int XamanXof(uint32_t bits, const uint8_t *input, size_t inputLength, uint8_t *output, size_t outputLength);

#ifdef __cplusplus
}
#endif

#endif /* XAMAN_UOV_H */
