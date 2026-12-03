// Times of the UOV engine (ios/Xaman/Libs/Security/Crypto/Uov.c) on the machine or device that runs this
// program, with one known answer as a check that the build is correct. Not part of the app.
//
//   timing <field> <n> <m> <compressed 0|1> <hash bits> <AES rounds> <seed hex> <message hex> <salt hex>
//          <expected signature hex> [iterations]
//
// The seed, message, salt and signature are one case of scripts/crypto-vectors/vectors-uov.json. Prints the
// median time of: the public key, a signature without the public key of the caller (the engine calculates the
// key for its check), a signature with the public key, a verification.
// On an Android device: build with the NDK compiler of the app (aarch64-linux-android26-clang -O2 -fwrapv),
// `adb push` to /data/local/tmp, run with `adb shell` (`taskset` chooses the processor core).
#include "Uov.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int nibble(char c) {
  return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

static size_t unhex(const char *text, uint8_t *out, size_t max) {
  size_t n = 0;
  while (n < max && nibble(text[0]) >= 0 && nibble(text[1]) >= 0) {
    out[n++] = (uint8_t)((nibble(text[0]) << 4) | nibble(text[1]));
    text += 2;
  }
  return n;
}

static double now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}

static int compare(const void *a, const void *b) {
  const double x = *(const double *)a, y = *(const double *)b;
  return x < y ? -1 : x > y;
}

static double median(double *values, int count) {
  qsort(values, (size_t)count, sizeof(double), compare);
  return values[count / 2];
}

int main(int argc, char **argv) {
  if (argc < 11) {
    fprintf(stderr, "usage: timing <field> <n> <m> <compressed> <hash bits> <AES rounds> <seed hex> <message hex> <salt hex> <signature hex> [iterations]\n");
    return 2;
  }
  static uint8_t seed[64], message[8192], salt[64], expected[512], signature[512];
  const size_t seedLength = unhex(argv[7], seed, sizeof seed);
  const size_t messageLength = unhex(argv[8], message, sizeof message);
  const size_t saltLength = unhex(argv[9], salt, sizeof salt);
  const size_t expectedLength = unhex(argv[10], expected, sizeof expected);
  int iterations = argc > 11 ? atoi(argv[11]) : 15;
  if (iterations < 1 || iterations > 1000) iterations = 15;
  XamanUovParams p = {(uint32_t)atoi(argv[1]), (uint32_t)atoi(argv[2]), (uint32_t)atoi(argv[3]), (uint32_t)atoi(argv[5]),
                      (uint32_t)atoi(argv[6]), (uint32_t)saltLength, (uint32_t)seedLength, 16, (uint32_t)atoi(argv[4])};
  XamanUovSizes sizes;
  if (XamanUovCheck(&p, &sizes) != XAMAN_UOV_OK || sizes.signatureBytes != expectedLength) {
    printf("parameters refused, or the signature has another length\n");
    return 1;
  }
  uint8_t *publicKey = malloc(sizes.publicKeyBytes);
  double *tKey = malloc(sizeof(double) * (size_t)iterations), *tSign = malloc(sizeof(double) * (size_t)iterations);
  double *tSignKey = malloc(sizeof(double) * (size_t)iterations), *tVerify = malloc(sizeof(double) * (size_t)iterations);
  int bad = 0;
  for (int i = 0; i < iterations; i++) {
    double t0 = now();
    int r1 = XamanUovPublicKey(&p, seed, seedLength, publicKey, sizes.publicKeyBytes);
    double t1 = now();
    int r2 = XamanUovSign(&p, seed, seedLength, message, messageLength, salt, saltLength, NULL, 0, signature, sizes.signatureBytes);
    double t2 = now();
    if (r1 != 0 || r2 != 0 || memcmp(signature, expected, expectedLength) != 0) bad++;
    int r3 = XamanUovSign(&p, seed, seedLength, message, messageLength, salt, saltLength, publicKey, sizes.publicKeyBytes, signature, sizes.signatureBytes);
    double t3 = now();
    if (r3 != 0 || memcmp(signature, expected, expectedLength) != 0) bad++;
    int r4 = XamanUovVerify(&p, publicKey, sizes.publicKeyBytes, message, messageLength, expected, expectedLength);
    double t4 = now();
    if (r4 != 0) bad++;
    tKey[i] = t1 - t0;
    tSign[i] = t2 - t1;
    tSignKey[i] = t3 - t2;
    tVerify[i] = t4 - t3;
  }
  expected[0] ^= 1;
  if (XamanUovVerify(&p, publicKey, sizes.publicKeyBytes, message, messageLength, expected, expectedLength) != XAMAN_UOV_REJECTED) bad++;
  printf("OV(%u,%u,%u) %s key, public key %zu bytes, signature %zu bytes, %d runs, known answer %s\n", p.field, p.n, p.m,
         p.compressedPublicKey ? "compressed" : "classic", sizes.publicKeyBytes, sizes.signatureBytes, iterations,
         bad == 0 ? "correct" : "WRONG");
  printf("median ms: publicKey %.1f, sign %.1f, sign with the public key %.1f, verify %.1f\n", median(tKey, iterations),
         median(tSign, iterations), median(tSignKey, iterations), median(tVerify, iterations));
  return bad != 0;
}
