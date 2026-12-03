// Host check of the failure paths of the UOV engine (ios/Xaman/Libs/Security/Crypto/Uov.c). Not part of the app.
// run.sh builds it two times, with Uov.c in the same compilation:
//
//   -DFAULT_ALLOC   every malloc / calloc of the engine goes through a counter: the Nth allocation gives NULL.
//                   For N = 1, 2, ... each API function must give XAMAN_UOV_NO_MEMORY (never a crash, and a
//                   signature buffer of zero bytes), until N is above the number of allocations of the call.
//   -DXAMAN_UOV_MAX_SIGN_ATTEMPTS=0   the sign loop ends without a solution: XAMAN_UOV_FAILED and a signature
//                   buffer of zero bytes (the end of the 256 attempts cannot be reached with a real set).
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef FAULT_ALLOC
static long fault_countdown = -1;   // -1: no fault
static long fault_calls = 0;
static void *fault_malloc(size_t size) {
  fault_calls++;
  if (fault_countdown > 0 && --fault_countdown == 0) return NULL;
  return malloc(size);
}
static void *fault_calloc(size_t count, size_t size) {
  fault_calls++;
  if (fault_countdown > 0 && --fault_countdown == 0) return NULL;
  return calloc(count, size);
}
#define malloc fault_malloc
#define calloc fault_calloc
#endif

#include "Uov.c"

#ifdef FAULT_ALLOC
#undef malloc
#undef calloc
#endif

static int all_zero(const uint8_t *p, size_t n) {
  int zero = 1;
  for (size_t i = 0; i < n; i++) zero &= p[i] == 0;
  return zero;
}

int main(void) {
  int bad = 0;
  const XamanUovParams sets[] = {
      {256, 119, 45, 256, 10, 16, 32, 16, 1}, {256, 119, 45, 128, 4, 16, 32, 16, 0}, {16, 160, 64, 256, 10, 16, 32, 16, 1},
      {256, 18, 2, 256, 10, 0, 16, 16, 1}, {256, 259, 96, 256, 10, 64, 64, 16, 0}};
  for (size_t s = 0; s < sizeof(sets) / sizeof(sets[0]); s++) {
    const XamanUovParams *p = &sets[s];
    XamanUovSizes z;
    if (XamanUovCheck(p, &z) != XAMAN_UOV_OK) { printf("set %zu refused\n", s); return 1; }
    uint8_t seed[64], salt[64], message[40];
    for (size_t i = 0; i < 64; i++) { seed[i] = (uint8_t)(i * 7 + s); salt[i] = (uint8_t)(i * 13 + 1); }
    memset(message, 0x5a, sizeof message);
    uint8_t *pk = malloc(z.publicKeyBytes), *sig = malloc(z.signatureBytes);
#ifdef FAULT_ALLOC
    // a call without a fault, to count its allocations and to have a key and a signature
    fault_countdown = -1; fault_calls = 0;
    if (XamanUovPublicKey(p, seed, p->secretSeedBytes, pk, z.publicKeyBytes) != 0) { printf("set %zu: public key\n", s); bad++; }
    const long keyAllocations = fault_calls; fault_calls = 0;
    if (XamanUovSign(p, seed, p->secretSeedBytes, message, sizeof message, salt, p->saltBytes, NULL, 0, sig, z.signatureBytes) != 0) { printf("set %zu: sign\n", s); bad++; }
    const long signAllocations = fault_calls; fault_calls = 0;
    if (XamanUovVerify(p, pk, z.publicKeyBytes, message, sizeof message, sig, z.signatureBytes) != 0) { printf("set %zu: verify\n", s); bad++; }
    const long verifyAllocations = fault_calls;
    uint8_t *out = malloc(z.publicKeyBytes), *sig2 = malloc(z.signatureBytes);
    for (long n = 1; n <= keyAllocations; n++) {
      fault_countdown = n;
      if (XamanUovPublicKey(p, seed, p->secretSeedBytes, out, z.publicKeyBytes) != XAMAN_UOV_NO_MEMORY) { printf("set %zu: public key with allocation %ld failing did not give NO_MEMORY\n", s, n); bad++; }
    }
    for (long n = 1; n <= signAllocations; n++) {
      fault_countdown = n; memset(sig2, 0xee, z.signatureBytes);
      int r = XamanUovSign(p, seed, p->secretSeedBytes, message, sizeof message, salt, p->saltBytes, NULL, 0, sig2, z.signatureBytes);
      if (r != XAMAN_UOV_NO_MEMORY || !all_zero(sig2, z.signatureBytes)) { printf("set %zu: sign with allocation %ld failing: %d\n", s, n, r); bad++; }
      // with the public key of the caller
      fault_countdown = n; memset(sig2, 0xee, z.signatureBytes);
      r = XamanUovSign(p, seed, p->secretSeedBytes, message, sizeof message, salt, p->saltBytes, pk, z.publicKeyBytes, sig2, z.signatureBytes);
      if (r != XAMAN_UOV_NO_MEMORY && r != XAMAN_UOV_OK) { printf("set %zu: sign (with key) with allocation %ld failing: %d\n", s, n, r); bad++; }
      if (r == XAMAN_UOV_NO_MEMORY && !all_zero(sig2, z.signatureBytes)) { printf("set %zu: sign (with key) left bytes in the buffer\n", s); bad++; }
    }
    for (long n = 1; n <= verifyAllocations; n++) {
      fault_countdown = n;
      if (XamanUovVerify(p, pk, z.publicKeyBytes, message, sizeof message, sig, z.signatureBytes) != XAMAN_UOV_NO_MEMORY) { printf("set %zu: verify with allocation %ld failing did not give NO_MEMORY\n", s, n); bad++; }
    }
    fault_countdown = -1;
    printf("set %zu: allocations public key %ld, sign %ld, verify %ld: each one failed in turn\n", s, keyAllocations, signAllocations, verifyAllocations);
    free(out); free(sig2);
#else
    memset(sig, 0xee, z.signatureBytes);
    int r = XamanUovSign(p, seed, p->secretSeedBytes, message, sizeof message, salt, p->saltBytes, NULL, 0, sig, z.signatureBytes);
    if (r != XAMAN_UOV_FAILED || !all_zero(sig, z.signatureBytes)) { printf("set %zu: sign without an attempt: %d\n", s, r); bad++; }
    if (XamanUovPublicKey(p, seed, p->secretSeedBytes, pk, z.publicKeyBytes) != 0) { printf("set %zu: public key\n", s); bad++; }
#endif
    free(pk); free(sig);
  }
#ifdef FAULT_ALLOC
  printf("faults (allocation): %d bad\n", bad);
#else
  printf("faults (no solution, XAMAN_UOV_MAX_SIGN_ATTEMPTS=%d): %d bad\n", XAMAN_UOV_MAX_SIGN_ATTEMPTS, bad);
#endif
  return bad != 0;
}
