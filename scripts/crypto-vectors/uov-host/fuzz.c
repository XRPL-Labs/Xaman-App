// Host fuzz of the UOV engine (ios/Xaman/Libs/Security/Crypto/Uov.c): random parameter sets inside and outside
// the limits. run.sh builds it with ASan + UBSan. Not part of the app.
//
//   fuzz [rounds] [seed]
//
// Inside the limits: public key, sign, verify must work with buffers of the exact sizes; outside: every call
// must give XAMAN_UOV_INVALID.
#include "Uov.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint64_t state = 0x9E3779B97F4A7C15ull;
static uint32_t rnd(void) { state ^= state << 13; state ^= state >> 7; state ^= state << 17; return (uint32_t)(state >> 16); }
static uint32_t range(uint32_t lo, uint32_t hi) { return lo + rnd() % (hi - lo + 1); }
static void fill(uint8_t *p, size_t n) { while (n--) *p++ = (uint8_t)rnd(); }

int main(int argc, char **argv) {
  int rounds = argc > 1 ? atoi(argv[1]) : 300;
  if (argc > 2) state ^= (uint64_t)atoll(argv[2]) * 0x100000001B3ull;
  int valid = 0, refused = 0, signFailed = 0, bad = 0;
  for (int i = 0; i < rounds; i++) {
    XamanUovParams p;
    int edge = rnd() % 4;
    p.field = (rnd() & 1) ? 16 : 256;
    uint32_t maxM = p.field == 16 ? 64 : 96, maxV = p.field == 16 ? 96 : 163;
    uint32_t m = edge == 0 ? (rnd() & 1 ? 2 : maxM) : range(2, maxM);
    if (p.field == 16) { m &= ~1u; if (m < 2) m = 2; }
    // more vinegar than oil variables, and 16 or more
    uint32_t minV = m + 1 > 16 ? m + 1 : 16;
    if (p.field == 16 && (minV & 1)) minV++;
    uint32_t v = edge == 1 ? (rnd() & 1 ? minV : maxV) : range(minV, maxV);
    if (p.field == 16) { v &= ~1u; if (v < minV) v = minV; }
    p.m = m; p.n = m + v;
    p.hashBits = (rnd() & 1) ? 128 : 256;
    p.expanderRounds = (rnd() & 1) ? 4 : 10;
    p.saltBytes = range(0, 64);
    p.secretSeedBytes = range(16, 64);
    p.publicSeedBytes = 16;
    p.compressedPublicKey = rnd() & 1;
    // one time in 4: break one value
    int broken = (rnd() % 4) == 0;
    if (broken) {
      switch (rnd() % 13) {
        case 0: p.field = rnd() & 1 ? 2 : 65536; break;
        case 1: p.m = rnd() & 1 ? 0 : 1; break;
        case 2: p.m = maxM + 1 + (rnd() & 1); p.n = p.m + v; break;
        case 3: p.n = p.m + maxV + 1 + (rnd() & 1); break;
        case 4: p.n = p.m + (rnd() % 16); break;
        case 5: p.n = rnd() % (p.m + 1); break;
        case 6: p.hashBits = rnd() & 1 ? 0 : 512; break;
        case 7: p.expanderRounds = rnd() % 4; break;
        case 8: p.saltBytes = 65 + rnd() % 1000; break;
        case 9: p.secretSeedBytes = rnd() & 1 ? rnd() % 16 : 65 + rnd() % 1000; break;
        case 10: p.publicSeedBytes = rnd() & 1 ? 15 : 32; break;
        case 11: p.m = maxM - (p.field == 16 ? 2 * (rnd() % 20) : rnd() % 40); p.n = p.m + (p.m - (p.field == 16 ? 2 * (rnd() % 3) : rnd() % 3)); if (p.n - p.m < 16) p.n = p.m + 16; break;   // v <= m
        default: p.n = 0xffffffffu - (rnd() % 3); p.m = rnd() & 1 ? 0xfffffffeu : p.m; break;
      }
      if (p.field == 16 && (rnd() & 1)) { p.field = 16; }
    } else if (p.field == 16 && (rnd() % 8) == 0) {
      p.m |= 1; p.n = p.m + v; broken = 1;   // odd m in GF(16)
    } else if (p.field == 16 && (rnd() % 8) == 0) {
      p.n = p.m + (v | 1); broken = 1;       // odd v in GF(16)
    }
    XamanUovSizes z;
    int r = XamanUovCheck(&p, &z);
    if (broken) {
      uint8_t tiny[8] = {0};
      if (r != XAMAN_UOV_INVALID) { printf("broken params accepted: field %u n %u m %u hash %u rounds %u salt %u seed %u pkseed %u\n", p.field, p.n, p.m, p.hashBits, p.expanderRounds, p.saltBytes, p.secretSeedBytes, p.publicSeedBytes); bad++; }
      if (XamanUovPublicKey(&p, tiny, 8, tiny, 8) != XAMAN_UOV_INVALID || XamanUovSign(&p, tiny, 8, tiny, 8, tiny, 8, NULL, 0, tiny, 8) != XAMAN_UOV_INVALID
          || XamanUovVerify(&p, tiny, 8, tiny, 8, tiny, 8) != XAMAN_UOV_INVALID) { printf("broken params: a call did not refuse\n"); bad++; }
      refused++;
      continue;
    }
    if (r != XAMAN_UOV_OK) { printf("valid params refused: field %u n %u m %u\n", p.field, p.n, p.m); bad++; continue; }
    if (z.memoryBytes > XAMAN_UOV_MAX_MEMORY_BYTES) { printf("memory above the limit\n"); bad++; }
    valid++;
    uint8_t seed[64], salt[64], msg[300];
    size_t msgLen = rnd() % 300;
    fill(seed, sizeof seed); fill(salt, sizeof salt); fill(msg, sizeof msg);
    // exact-size heap buffers, so that ASan sees a read or write outside them
    uint8_t *pk = malloc(z.publicKeyBytes), *sig = malloc(z.signatureBytes), *sig2 = malloc(z.signatureBytes);
    uint8_t *xseed = malloc(p.secretSeedBytes), *xsalt = malloc(p.saltBytes ? p.saltBytes : 1), *xmsg = malloc(msgLen ? msgLen : 1);
    memcpy(xseed, seed, p.secretSeedBytes); memcpy(xsalt, salt, p.saltBytes); memcpy(xmsg, msg, msgLen);
    if (XamanUovPublicKey(&p, xseed, p.secretSeedBytes, pk, z.publicKeyBytes) != 0) { printf("public key failed\n"); bad++; }
    // wrong lengths
    if (XamanUovPublicKey(&p, xseed, p.secretSeedBytes - 1, pk, z.publicKeyBytes) != XAMAN_UOV_INVALID
        || XamanUovPublicKey(&p, xseed, p.secretSeedBytes, pk, z.publicKeyBytes - 1) != XAMAN_UOV_INVALID
        || XamanUovVerify(&p, pk, z.publicKeyBytes - 1, xmsg, msgLen, sig, z.signatureBytes) != XAMAN_UOV_INVALID) { printf("wrong length accepted\n"); bad++; }
    r = XamanUovSign(&p, xseed, p.secretSeedBytes, xmsg, msgLen, xsalt, p.saltBytes, NULL, 0, sig, z.signatureBytes);
    if (r == XAMAN_UOV_FAILED) {
      signFailed++;   // 256 vinegar vectors without a solution: not expected for any set inside the limits
      printf("sign failed: field %u n %u m %u\n", p.field, p.n, p.m); bad++;
    } else if (r != 0) { printf("sign error %d\n", r); bad++; }
    else {
      if (XamanUovVerify(&p, pk, z.publicKeyBytes, xmsg, msgLen, sig, z.signatureBytes) != 0) { printf("own signature refused: field %u n %u m %u c %u\n", p.field, p.n, p.m, p.compressedPublicKey); bad++; }
      r = XamanUovSign(&p, xseed, p.secretSeedBytes, xmsg, msgLen, xsalt, p.saltBytes, pk, z.publicKeyBytes, sig2, z.signatureBytes);
      if (r != 0 || memcmp(sig, sig2, z.signatureBytes)) { printf("sign with key differs (%d)\n", r); bad++; }
      // a changed signature: every bit of w counts, so this must be refused (chance of a miss: 2^-8 per byte of the digest)
      if (z.signatureBytes > p.saltBytes) {
        sig2[rnd() % (z.signatureBytes - p.saltBytes)] ^= (uint8_t)(1u << (rnd() % 8));
        int rr = XamanUovVerify(&p, pk, z.publicKeyBytes, xmsg, msgLen, sig2, z.signatureBytes);
        if (rr != XAMAN_UOV_REJECTED && p.m > 4) { printf("changed signature accepted (%d)\n", rr); bad++; }
      }
      if (XamanUovVerify(&p, pk, z.publicKeyBytes, xmsg, msgLen, sig, z.signatureBytes - 1) != XAMAN_UOV_REJECTED
          || XamanUovVerify(&p, pk, z.publicKeyBytes, xmsg, msgLen, sig, 0) != XAMAN_UOV_REJECTED) { printf("short signature accepted\n"); bad++; }
    }
    free(pk); free(sig); free(sig2); free(xseed); free(xsalt); free(xmsg);
  }
  // XOF
  uint8_t out[64];
  if (XamanXof(256, NULL, 0, out, 32) != 0 || XamanXof(128, NULL, 0, out, 32) != 0 || XamanXof(384, out, 1, out, 32) != XAMAN_UOV_INVALID
      || XamanXof(256, out, 1, out, 0) != XAMAN_UOV_INVALID || XamanXof(256, out, 1, NULL, 16) != XAMAN_UOV_INVALID) { printf("xof checks failed\n"); bad++; }
  printf("fuzz: %d valid sets (sign without a solution: %d), %d broken sets refused, %d bad (end state %016llx)\n", valid, signFailed,
         refused, bad, (unsigned long long)state);
  return bad != 0;
}
