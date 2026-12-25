//
//  Kdf.c
//  Xaman
//
//  One compilation unit for the two reference implementations in vendor/. Their files are compiled from here
//  and are not members of the Xcode target, so the project file names only this file.
//  The vendored files are byte for byte the upstream files (vendor/README.md has the commits and hashes).
//

#include "Kdf.h"

#include <CommonCrypto/CommonCryptoError.h>
#include <CommonCrypto/CommonKeyDerivation.h>
#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// After the system headers, before the vendored files: the prefix xaman_kdf_ for every global function of the
// vendored code (see KdfSymbols.h).
#include "KdfSymbols.h"

#pragma mark - scrypt (Tarsnap reference implementation, BSD 2-clause)

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wconversion"
#pragma clang diagnostic ignored "-Wshorten-64-to-32"
#pragma clang diagnostic ignored "-Wcomma"
#pragma clang diagnostic ignored "-Wunused-function"
#pragma clang diagnostic ignored "-Wstrict-prototypes"

#include "vendor/scrypt/crypto_scrypt-ref.c"

// Set when CommonCrypto refused a PBKDF2 call of the scrypt code (PBKDF2_SHA256 has no return value).
static _Thread_local int XamanScryptPbkdf2Status;

// The one function that crypto_scrypt-ref.c needs from "sha256.h": PBKDF2-HMAC-SHA256, here from CommonCrypto.
// static: sha256.h is a file of this app, and the function is used in this compilation unit only.
static void PBKDF2_SHA256(const uint8_t *passwd, size_t passwdlen, const uint8_t *salt, size_t saltlen,
                   uint64_t c, uint8_t *buf, size_t dkLen) {
  static const uint8_t empty = 0;
  int status = CCKeyDerivationPBKDF(kCCPBKDF2, (const char *)passwd, passwdlen,
                                    saltlen == 0 ? &empty : salt, saltlen,
                                    kCCPRFHmacAlgSHA256, (unsigned int)c, buf, dkLen);
  if (status != kCCSuccess) {
    XamanScryptPbkdf2Status = status;
    memset(buf, 0, dkLen);
  }
}

int XamanScrypt(const uint8_t *password, size_t passwordLength,
                const uint8_t *salt, size_t saltLength,
                uint64_t N, uint32_t r, uint32_t p,
                uint8_t *output, size_t outputLength) {
  XamanScryptPbkdf2Status = 0;
  errno = 0;
  if (crypto_scrypt(password, passwordLength, salt, saltLength, N, r, p, output, outputLength) != 0) {
    return errno != 0 ? errno : EINVAL;
  }
  if (XamanScryptPbkdf2Status != 0) {
    memset_s(output, outputLength, 0, outputLength);
    return EIO;
  }
  return 0;
}

#pragma mark - Argon2 (reference implementation, CC0 1.0 / Apache 2.0)

// No threads: the lanes are computed one after the other, with the same result.
#define ARGON2_NO_THREADS 1

#include "vendor/argon2/src/blake2/blake2b.c"
#include "vendor/argon2/src/core.c"
#include "vendor/argon2/src/ref.c"
#include "vendor/argon2/src/encoding.c"
#include "vendor/argon2/src/thread.c"
#include "vendor/argon2/src/argon2.c"

#pragma clang diagnostic pop

int XamanArgon2id(const uint8_t *password, size_t passwordLength,
                  const uint8_t *salt, size_t saltLength,
                  const uint8_t *secret, size_t secretLength,
                  const uint8_t *associatedData, size_t associatedDataLength,
                  uint32_t iterations, uint32_t memoryKiB, uint32_t parallelism,
                  uint8_t *output, size_t outputLength) {
  if (passwordLength > UINT32_MAX || saltLength > UINT32_MAX || secretLength > UINT32_MAX
      || associatedDataLength > UINT32_MAX || outputLength > UINT32_MAX) {
    return ARGON2_INCORRECT_PARAMETER;
  }
  argon2_context context;
  memset(&context, 0, sizeof(context));
  context.out = output;
  context.outlen = (uint32_t)outputLength;
  // the reference code does not write to these buffers (ARGON2_DEFAULT_FLAGS: no clearing of the inputs)
  context.pwd = (uint8_t *)password;
  context.pwdlen = (uint32_t)passwordLength;
  context.salt = (uint8_t *)salt;
  context.saltlen = (uint32_t)saltLength;
  context.secret = (uint8_t *)secret;
  context.secretlen = (uint32_t)secretLength;
  context.ad = (uint8_t *)associatedData;
  context.adlen = (uint32_t)associatedDataLength;
  context.t_cost = iterations;
  context.m_cost = memoryKiB;
  context.lanes = parallelism;
  context.threads = 1;
  context.version = ARGON2_VERSION_13;
  context.allocate_cbk = NULL;
  context.free_cbk = NULL;
  context.flags = ARGON2_DEFAULT_FLAGS;
  return argon2id_ctx(&context);
}
