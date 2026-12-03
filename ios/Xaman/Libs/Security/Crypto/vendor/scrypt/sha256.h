/*
 * NOT a file of the scrypt distribution. Written for Xaman.
 *
 * crypto_scrypt-ref.c includes "sha256.h" for one function, PBKDF2_SHA256. The scrypt distribution has its own
 * SHA-256 code for it (libcperciva/alg/sha256.c). This app uses CommonCrypto for PBKDF2-HMAC-SHA256, so only
 * the declaration is here; the function is in ../../Kdf.c (static: the two are one compilation unit).
 */
#ifndef XAMAN_SCRYPT_SHA256_H_
#define XAMAN_SCRYPT_SHA256_H_

#include <stddef.h>
#include <stdint.h>

/**
 * PBKDF2_SHA256(passwd, passwdlen, salt, saltlen, c, buf, dkLen):
 * Compute PBKDF2(passwd, salt, c, dkLen) using HMAC-SHA256 as the PRF, and
 * write the output to buf.
 */
static void PBKDF2_SHA256(const uint8_t *, size_t, const uint8_t *, size_t, uint64_t, uint8_t *, size_t);

#endif /* !XAMAN_SCRYPT_SHA256_H_ */
