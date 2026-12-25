// Helpers of the host test programs of the ML-DSA engine. Not part of the app.
#ifndef XAMAN_MLDSA_HOST_COMMON_H
#define XAMAN_MLDSA_HOST_COMMON_H

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "Mldsa.h"

// A buffer with exactly `length` bytes on the heap (0 bytes: a 1-byte block that no code may read), so that
// AddressSanitizer sees a read or a write of one byte too many.
typedef struct {
  uint8_t *bytes;
  size_t length;
} blob;

__attribute__((unused)) static blob blob_new(size_t length) {
  blob b;
  b.length = length;
  b.bytes = (uint8_t *)malloc(length == 0 ? 1 : length);
  if (b.bytes == NULL) {
    fprintf(stderr, "no memory\n");
    exit(2);
  }
  if (length != 0) {
    memset(b.bytes, 0xEE, length);
  }
  return b;
}

__attribute__((unused)) static void blob_free(blob *b) {
  free(b->bytes);
  b->bytes = NULL;
  b->length = 0;
}

__attribute__((unused)) static int nibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

// "-" is the empty value
__attribute__((unused)) static blob blob_hex(const char *text) {
  if (strcmp(text, "-") == 0) {
    return blob_new(0);
  }
  const size_t count = strlen(text);
  if (count % 2 != 0) {
    fprintf(stderr, "odd hex length\n");
    exit(2);
  }
  blob b = blob_new(count / 2);
  for (size_t i = 0; i < count / 2; i++) {
    const int high = nibble(text[2 * i]);
    const int low = nibble(text[2 * i + 1]);
    if (high < 0 || low < 0) {
      fprintf(stderr, "not hex\n");
      exit(2);
    }
    b.bytes[i] = (uint8_t)((high << 4) | low);
  }
  return b;
}

__attribute__((unused)) static int all_zero(const uint8_t *bytes, size_t length) {
  uint8_t any = 0;
  for (size_t i = 0; i < length; i++) {
    any |= bytes[i];
  }
  return any == 0;
}

// xorshift64*: the fuzz and the timing programs need the same values in every run
static uint64_t rng_state = 0x9E3779B97F4A7C15ull;
__attribute__((unused)) static uint64_t rng_next(void) {
  rng_state ^= rng_state >> 12;
  rng_state ^= rng_state << 25;
  rng_state ^= rng_state >> 27;
  return rng_state * 0x2545F4914F6CDD1Dull;
}
__attribute__((unused)) static void rng_fill(uint8_t *out, size_t length) {
  for (size_t i = 0; i < length; i++) {
    out[i] = (uint8_t)(rng_next() >> 32);
  }
}

// The random bytes of the platform layer (Mldsa.h), for the host programs: the generator of this machine.
// platform_random_fail makes it fail (the failure test); platform_random_calls counts the calls.
static int platform_random_fail = 0;
static long platform_random_calls = 0;
int XamanMldsaPlatformRandom(uint8_t *out, size_t length) {
  platform_random_calls++;
  if (platform_random_fail == 1) {
    return -1;
  }
  if (platform_random_fail == 2) {
    // "success" without bytes: the engine must refuse 32 zero bytes
    memset(out, 0, length);
    return 0;
  }
  arc4random_buf(out, length);
  return 0;
}

#endif
