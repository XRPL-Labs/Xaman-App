//
//  Kdf.h
//  Xaman
//
//  Memory-hard key derivation for the crypto primitives (docs/crypto-module.md): scrypt and Argon2id.
//  iOS has no system implementation of either. Kdf.c compiles the reference implementations in vendor/
//  (see vendor/README.md for their origin, licences and what is not changed).
//

#ifndef XAMAN_KDF_H
#define XAMAN_KDF_H

#include <stddef.h>
#include <stdint.h>

/// scrypt (RFC 7914). Returns 0, or the errno value of the reference code (EINVAL, EFBIG, ENOMEM), or EIO when
/// the PBKDF2 of the system failed. N: a power of 2 above 1.
int XamanScrypt(const uint8_t *password, size_t passwordLength,
                const uint8_t *salt, size_t saltLength,
                uint64_t N, uint32_t r, uint32_t p,
                uint8_t *output, size_t outputLength);

/// Argon2id, version 1.3 (RFC 9106). Returns 0 (ARGON2_OK) or the error value of the reference code
/// (vendor/argon2/include/argon2.h: -22 = memory allocation, and so on). secret and associatedData can be
/// NULL with length 0. The lanes are computed one after the other (no threads): the result is the same.
int XamanArgon2id(const uint8_t *password, size_t passwordLength,
                  const uint8_t *salt, size_t saltLength,
                  const uint8_t *secret, size_t secretLength,
                  const uint8_t *associatedData, size_t associatedDataLength,
                  uint32_t iterations, uint32_t memoryKiB, uint32_t parallelism,
                  uint8_t *output, size_t outputLength);

#endif /* XAMAN_KDF_H */
