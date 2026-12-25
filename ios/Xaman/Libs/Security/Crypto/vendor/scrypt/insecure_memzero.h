/*
 * NOT a file of the scrypt distribution. Written for Xaman.
 *
 * crypto_scrypt-ref.c clears its work memory with insecure_memzero(). The scrypt distribution implements it with
 * a volatile function pointer (libcperciva/util/insecure_memzero.c); here it is memset_s of the C library, which
 * the compiler does not remove.
 */
#ifndef XAMAN_SCRYPT_INSECURE_MEMZERO_H_
#define XAMAN_SCRYPT_INSECURE_MEMZERO_H_

#include <stddef.h>
#include <string.h>

static inline void insecure_memzero(volatile void *buf, size_t len) {
  if (len > 0) {
    memset_s((void *)buf, len, 0, len);
  }
}

#endif /* !XAMAN_SCRYPT_INSECURE_MEMZERO_H_ */
