// Host check of the UOV engine (ios/Xaman/Libs/Security/Crypto/Uov.c) against one response file of the KAT
// program of the pqov library (scripts/crypto-vectors/README.md, "UOV"). Not part of the app.
//
//   kat_check <response file> <field> <n> <m> <compressed 0|1> <hash bits> <AES rounds> <seed bytes> <salt bytes> [limit]
//
// For every case of the file: the public key of the seed, the signature with the salt of the file (with and
// without the public key of the caller) and the verification must give the values of the file; a changed
// signature, a changed message, a short signature and the public key of the case before must be refused.
#include "Uov.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int nib(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; }
static size_t unhex(const char *s, uint8_t *out) {
  size_t n = 0;
  while (nib(s[0]) >= 0 && nib(s[1]) >= 0) { out[n++] = (uint8_t)((nib(s[0]) << 4) | nib(s[1])); s += 2; }
  return n;
}
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

int main(int argc, char **argv) {
  if (argc < 10) { fprintf(stderr, "usage: kat_check <response file> <field> <n> <m> <compressed> <hash bits> <AES rounds> <seed bytes> <salt bytes> [limit]\n"); return 2; }
  XamanUovParams p = { (uint32_t)atoi(argv[2]), (uint32_t)atoi(argv[3]), (uint32_t)atoi(argv[4]),
                       (uint32_t)atoi(argv[6]), (uint32_t)atoi(argv[7]), (uint32_t)atoi(argv[9]), (uint32_t)atoi(argv[8]), 16, (uint32_t)atoi(argv[5]) };
  const size_t SALT = p.saltBytes, SEED = p.secretSeedBytes;
  int limit = argc > 10 ? atoi(argv[10]) : 0;
  XamanUovSizes z;
  if (XamanUovCheck(&p, &z) != 0) { printf("params refused\n"); return 1; }
  FILE *f = fopen(argv[1], "r");
  if (!f) { printf("no file\n"); return 1; }
  size_t cap = 16 * 1024 * 1024;
  char *line = malloc(cap);
  uint8_t *msg = malloc(8192), *pk = malloc(4 * 1024 * 1024), *sk = malloc(4 * 1024 * 1024), *sm = malloc(16384);
  uint8_t *prevpk = malloc(4 * 1024 * 1024); uint8_t *mypk = malloc(z.publicKeyBytes), *mysig = malloc(z.signatureBytes);
  size_t msgLen = 0, pkLen = 0, skLen = 0, smLen = 0;
  int count = 0, bad = 0;
  double tk = 0, ts = 0, tsp = 0, tv = 0;
  while (fgets(line, (int)cap, f)) {
    if (!strncmp(line, "msg = ", 6)) msgLen = unhex(line + 6, msg);
    else if (!strncmp(line, "pk = ", 5)) pkLen = unhex(line + 5, pk);
    else if (!strncmp(line, "sk = ", 5)) skLen = unhex(line + 5, sk);
    else if (!strncmp(line, "sm = ", 5)) {
      smLen = unhex(line + 5, sm);
      const uint8_t *sig = sm + msgLen;
      size_t sigLen = smLen - msgLen;
      const uint8_t *salt = sig + sigLen - SALT;
      int ok = 1;
      if (pkLen != z.publicKeyBytes || sigLen != z.signatureBytes || skLen < SEED) { printf("#%d size mismatch pk %zu/%zu sig %zu/%zu\n", count, pkLen, z.publicKeyBytes, sigLen, z.signatureBytes); ok = 0; }
      else {
        double t0 = now();
        int r = XamanUovPublicKey(&p, sk, SEED, mypk, z.publicKeyBytes);
        double t1 = now();
        if (r != 0 || memcmp(mypk, pk, pkLen)) { printf("#%d public key differs (r=%d)\n", count, r); ok = 0; }
        r = XamanUovSign(&p, sk, SEED, msg, msgLen, salt, SALT, NULL, 0, mysig, z.signatureBytes);
        double t2 = now();
        if (r != 0 || memcmp(mysig, sig, sigLen)) { printf("#%d signature differs (r=%d)\n", count, r); ok = 0; }
        r = XamanUovSign(&p, sk, SEED, msg, msgLen, salt, SALT, pk, pkLen, mysig, z.signatureBytes);
        double t3 = now();
        if (r != 0 || memcmp(mysig, sig, sigLen)) { printf("#%d signature with key differs (r=%d)\n", count, r); ok = 0; }
        r = XamanUovVerify(&p, pk, pkLen, msg, msgLen, sig, sigLen);
        double t4 = now();
        if (r != 0) { printf("#%d verify refused (r=%d)\n", count, r); ok = 0; }
        tk += t1 - t0; ts += t2 - t1; tsp += t3 - t2; tv += t4 - t3;
        // negative cases
        memcpy(mysig, sig, sigLen); mysig[count % sigLen] ^= 1;
        if (XamanUovVerify(&p, pk, pkLen, msg, msgLen, mysig, sigLen) != XAMAN_UOV_REJECTED) { printf("#%d changed signature accepted\n", count); ok = 0; }
        msg[0] ^= 1;
        if (XamanUovVerify(&p, pk, pkLen, msg, msgLen, sig, sigLen) != XAMAN_UOV_REJECTED) { printf("#%d changed message accepted\n", count); ok = 0; }
        msg[0] ^= 1;
        if (count > 0) {
          if (XamanUovVerify(&p, prevpk, pkLen, msg, msgLen, sig, sigLen) != XAMAN_UOV_REJECTED) { printf("#%d other key accepted\n", count); ok = 0; }
          if (XamanUovSign(&p, sk, SEED, msg, msgLen, salt, SALT, prevpk, pkLen, mysig, z.signatureBytes) != XAMAN_UOV_KEY_MISMATCH) { printf("#%d sign with another key did not fail\n", count); ok = 0; }
        }
        memcpy(prevpk, pk, pkLen);
        // the correct public seed (or P1 | P2) with another P3: no signature is given, and the buffer is zero
        {
          const size_t p3 = (p.field == 16 ? p.m / 2 : p.m) * ((size_t)p.m * (p.m + 1) / 2);
          // a different change for each byte: the same change for all bytes (for example ^ 0xff) adds one value
          // times the sum of the oil products to every equation, and that sum is zero for 1 signature in 256
          for (size_t i = pkLen - p3; i < pkLen; i++) pk[i] ^= (uint8_t)(((i * 31u + 7u) & 0xff) | 1u);
          int rr = XamanUovSign(&p, sk, SEED, msg, msgLen, salt, SALT, pk, pkLen, mysig, z.signatureBytes);
          int zero = 1;
          for (size_t i = 0; i < z.signatureBytes; i++) zero &= mysig[i] == 0;
          // a digest of 1 or 2 bytes can be the same by chance
          if ((rr != XAMAN_UOV_KEY_MISMATCH || !zero) && p.m > 4) { printf("#%d sign with another P3: %d, zero %d\n", count, rr, zero); ok = 0; }
          for (size_t i = pkLen - p3; i < pkLen; i++) pk[i] ^= (uint8_t)(((i * 31u + 7u) & 0xff) | 1u);
        }
        if (XamanUovVerify(&p, pk, pkLen, msg, msgLen, sig, sigLen - 1) != XAMAN_UOV_REJECTED) { printf("#%d short signature accepted\n", count); ok = 0; }
      }
      if (!ok) bad++;
      count++;
      if (limit && count >= limit) break;
    }
  }
  printf("%s: %d cases, %d bad; ms each: publicKey %.2f, sign %.2f, sign(with key) %.2f, verify %.2f\n", argv[1], count, bad, 1000 * tk / count, 1000 * ts / count, 1000 * tsp / count, 1000 * tv / count);
  return bad != 0 || count == 0;
}
