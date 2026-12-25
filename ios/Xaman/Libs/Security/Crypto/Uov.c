//
//  Uov.c
//  Xaman
//
//  UOV signatures with run-time parameters (Uov.h).
//
//  One compilation unit for the vendored pqov files (vendor/pqov, byte for byte the upstream files; the
//  commit and the hashes are in vendor/README.md). They are compiled from here and are not members of the
//  Xcode target.
//
//  From pqov, unchanged: the field arithmetic (gf16.h, blas_u32.h, blas_u64.h), the constant-time matrix
//  functions (parallel_matrix_op.c, blas_matrix_ref.c: they take the sizes as arguments), SHAKE (fips202.c)
//  and the AES-128 code of the public key expander (aes128_4r_ffs.c).
//  Written here, as a copy of the steps of the pqov top level (ov_keypair.c, ov_keypair_computation.c, ov.c,
//  ov_publicmap.c, utils_prng.c, utils_hash.c) with run-time sizes in place of the macros of params.h:
//  everything below the line "The engine".
//
//  Build: the include paths vendor/pqov/src, vendor/pqov/src/ref, vendor/pqov/src/amd64, vendor/pqov/utils.
//

#include "Uov.h"

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// The prefix xaman_uov_ for the global functions of the vendored AES file (see UovSymbols.h).
#include "UovSymbols.h"

#if defined(__clang__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wconversion"
#pragma clang diagnostic ignored "-Wshorten-64-to-32"
#pragma clang diagnostic ignored "-Wsign-conversion"
#pragma clang diagnostic ignored "-Wsign-compare"
#pragma clang diagnostic ignored "-Wcomma"
#pragma clang diagnostic ignored "-Wunused-function"
#pragma clang diagnostic ignored "-Wunused-parameter"
#pragma clang diagnostic ignored "-Wstrict-prototypes"
#pragma clang diagnostic ignored "-Wcast-align"
#pragma clang diagnostic ignored "-Wcast-qual"
#pragma clang diagnostic ignored "-Wmissing-prototypes"
#pragma clang diagnostic ignored "-Wimplicit-int-conversion"
#endif

#pragma mark - pqov: SHAKE (fips202.c)

#include "vendor/pqov/utils/fips202.h"
// fips202.h gives its functions the prefix ov_fips202_ref_ through this macro; the app uses xaman_uov_.
#undef FIPS202_NAMESPACE
#define FIPS202_NAMESPACE(s) xaman_uov_##s
#include "vendor/pqov/utils/fips202.c"

#pragma mark - pqov: AES-128 with 10 and 4 rounds (aes128_4r_ffs.c)

#include "vendor/pqov/utils/aes128_4r_ffs.c"

#pragma mark - pqov: field arithmetic and matrix functions

// params.h wants one of its parameter sets. The matrix files use it for three things only: the choice of
// the field (_USE_GF16), the compile-time check "_V, _O, _O_BYTE fit in the fixed buffers", and the symbol
// prefix. The sizes that the functions work with are their arguments.
// The portable 64-bit code of pqov (blas_u64.h), not the 32-bit reference and not NEON / AVX2: the same C
// code on every device, with the same results.
#define _OV16_160_64
#define _BLAS_UINT64_
#include "vendor/pqov/src/params.h"
// params.h makes the prefix from the parameter set (pqov_uov_Is_ref_...); the app uses xaman_uov_.
#undef PQOV_NAMESPACE
#define PQOV_NAMESPACE(s) xaman_uov_##s

#include "vendor/pqov/src/config.h"
#include "vendor/pqov/utils/utils_malloc.h"
#include "vendor/pqov/src/blas_comm.h"
#include "vendor/pqov/src/blas.h"
#include "vendor/pqov/src/blas_matrix.h"
#include "vendor/pqov/src/parallel_matrix_op.h"

// First pass, _USE_GF16 is set: the GF(16) functions (fixed buffers: 64 oil, 96 vinegar variables).
#include "vendor/pqov/src/ref/blas_matrix_ref.c"
#include "vendor/pqov/src/blas_matrix.c"
#include "vendor/pqov/src/parallel_matrix_op.c"

// The fixed buffers of the vendored GF(16) code must be the limits of Uov.h. _SAVE_MEMORY_ makes the buffers
// of parallel_matrix_op.c as small as the parameter set of the compilation: never with run-time sizes.
#ifdef _SAVE_MEMORY_
#error "_SAVE_MEMORY_ makes the buffers of the vendored code too small for run-time sizes"
#endif
#if MAX_O != XAMAN_UOV_GF16_MAX_M || MAX_V != XAMAN_UOV_GF16_MAX_V || MAX_O_BYTE != XAMAN_UOV_GF16_MAX_M / 2
#error "the GF(16) limits of Uov.h are not the buffer sizes of parallel_matrix_op.c"
#endif

// Second pass, _USE_GF16 is not set: the GF(256) functions (fixed buffers: 96 oil, 163 vinegar variables).
// The headers have include guards and declare the functions of the two fields; the three .c files have
// one half for each field.
#undef _USE_GF16
#undef MAX_O
#undef MAX_O_BYTE
#undef MAX_V
#undef MAX_V_BYTE
#include "vendor/pqov/src/ref/blas_matrix_ref.c"
#include "vendor/pqov/src/blas_matrix.c"
#include "vendor/pqov/src/parallel_matrix_op.c"

#if MAX_O != XAMAN_UOV_GF256_MAX_M || MAX_V != XAMAN_UOV_GF256_MAX_V || MAX_O_BYTE != XAMAN_UOV_GF256_MAX_M
#error "the GF(256) limits of Uov.h are not the buffer sizes of parallel_matrix_op.c"
#endif

// The macros of the parameter set must not be used below this line.
#undef _V
#undef _O
#undef _V_BYTE
#undef _O_BYTE
#undef _PUB_N
#undef _PUB_M
#undef _PUB_N_BYTE
#undef _PUB_M_BYTE
#undef _GFSIZE
#undef _HASH_LEN
#undef _SALT_BYTE
#undef LEN_SKSEED
#undef LEN_PKSEED
#undef OV_SIGNATUREBYTES
#undef OV_PUBLICKEYBYTES
#undef OV_SECRETKEYBYTES

#if defined(__clang__)
#pragma clang diagnostic pop
#endif

// MAX_H of blas_matrix_ref.c (the linear system: 96 rows for GF(256), 64 for GF(16)) is a macro inside its
// functions, so it cannot be compared here: the numbers are stated.
#if XAMAN_UOV_GF256_MAX_M != 96 || XAMAN_UOV_GF16_MAX_M != 64
#error "the limits of Uov.h are not the MAX_H values of blas_matrix_ref.c"
#endif
// batch_quad_trimat_eval_gf256() of the library needs 15 or more vinegar variables.
#if XAMAN_UOV_MIN_V < 15 || XAMAN_UOV_MIN_M < 2
#error "the lower limits of Uov.h are below what the vendored code can take"
#endif
#if _BLAS_UNIT_LEN_ != 8
#error "Uov.c is written for the 64-bit vector unit of blas_u64.h"
#endif
// Every iOS and Android target is little endian, and the known answers were run on such targets only.
#if !defined(__BYTE_ORDER__) || __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error "the UOV engine is proven on little endian targets only"
#endif

#pragma mark - The engine

#define UOV_UNIT _BLAS_UNIT_LEN_
// n is at most 163 + 96 = 259; the vector functions can work on whole units
#define UOV_MAX_N 272
#define UOV_MAX_M_BYTE 96
// zero bytes after a public key in the buffers of this file: the public map reads whole units
#define UOV_PAD 32
#define UOV_AES_ROUND_KEY_WORDS 88
// the stack that one call of the engine can use below its API function, with a margin: the largest frames of
// the vendored code are 15.7 KB (tmp_Arow), 9.6 KB (the linear system) and 9.2 KB (row), never at the same time
#define UOV_STACK_SCRUB_BYTES (48 * 1024)

// The buffers of this file that are an exact fit for the limits of Uov.h.
_Static_assert(UOV_MAX_N >= ((XAMAN_UOV_GF256_MAX_M + XAMAN_UOV_GF256_MAX_V + UOV_UNIT - 1) / UOV_UNIT) * UOV_UNIT,
               "UOV_MAX_N is below the largest n, in whole units");
_Static_assert(UOV_MAX_N >= XAMAN_UOV_GF16_MAX_M + XAMAN_UOV_GF16_MAX_V, "UOV_MAX_N is below the largest GF(16) n");
_Static_assert(UOV_MAX_M_BYTE >= XAMAN_UOV_GF256_MAX_M && UOV_MAX_M_BYTE >= XAMAN_UOV_GF16_MAX_M / 2,
               "UOV_MAX_M_BYTE is below the largest m");
_Static_assert(UOV_PAD >= UOV_UNIT, "the padding after a public key is below one unit");
_Static_assert(XAMAN_UOV_PUBLIC_SEED_BYTES == 16, "the public seed is the AES-128 key");

typedef struct {
  unsigned gf16;
  unsigned n, v, o;
  unsigned nByte, vByte, oByte;
  unsigned hashBits, rounds, saltBytes, secretSeedBytes, publicSeedBytes, compressed;
  size_t oBytes;    // the matrix O: vByte x o
  size_t p1Bytes;   // oByte x v (v + 1) / 2
  size_t p2Bytes;   // oByte x v x o
  size_t p3Bytes;   // oByte x o (o + 1) / 2
  size_t publicKeyBytes;
  size_t signatureBytes;
  size_t memoryBytes;
} uov_ctx;

static void uov_wipe(void *pointer, size_t length) {
  volatile uint8_t *p = (volatile uint8_t *)pointer;
  while (length--) {
    *p++ = 0;
  }
}

// Sets the stack below the caller to zero: the functions of the library (and Keccak) keep secret values in
// their frames (the shifted copy of O, the vinegar values, the linear system, the hash state with the seed).
// Each API function that works with a secret is a thin wrapper: it calls its entry function (uov_..._entry), which is never
// inlined (UOV_NOINLINE), and then this function. So every frame with a secret, also of a function that the
// compiler inlined into the entry function, is below the wrapper and inside the range that is set to zero.
#if defined(__clang__) || defined(__GNUC__)
#define UOV_NOINLINE __attribute__((noinline))
#else
#error "the UOV engine needs a compiler with the noinline attribute (clang or gcc)"
#endif
UOV_NOINLINE static void uov_scrub_stack(void) {
  volatile uint8_t pad[UOV_STACK_SCRUB_BYTES];
  for (size_t i = 0; i < sizeof(pad); i++) {
    pad[i] = 0;
  }
}

static void uov_release(void *pointer, size_t length) {
  if (pointer != NULL) {
    uov_wipe(pointer, length);
    free(pointer);
  }
}

static int uov_setup(const XamanUovParams *p, uov_ctx *c) {
  if (p == NULL) {
    return XAMAN_UOV_INVALID;
  }
  memset(c, 0, sizeof(*c));
  if (p->field != 16 && p->field != 256) {
    return XAMAN_UOV_INVALID;
  }
  c->gf16 = p->field == 16;
  const uint32_t maxM = c->gf16 ? XAMAN_UOV_GF16_MAX_M : XAMAN_UOV_GF256_MAX_M;
  const uint32_t maxV = c->gf16 ? XAMAN_UOV_GF16_MAX_V : XAMAN_UOV_GF256_MAX_V;
  if (p->m < XAMAN_UOV_MIN_M || p->m > maxM || p->n <= p->m) {
    return XAMAN_UOV_INVALID;
  }
  const uint32_t v = p->n - p->m;
  if (v < XAMAN_UOV_MIN_V || v > maxV) {
    return XAMAN_UOV_INVALID;
  }
  // more vinegar than oil variables: a set with v <= m is always broken
  if (v <= p->m) {
    return XAMAN_UOV_INVALID;
  }
  // GF(16): two elements in one byte, and the matrix code works on pairs
  if (c->gf16 && ((p->m & 1) != 0 || (v & 1) != 0)) {
    return XAMAN_UOV_INVALID;
  }
  if (p->hashBits != 128 && p->hashBits != 256) {
    return XAMAN_UOV_INVALID;
  }
  if (p->expanderRounds != 10 && p->expanderRounds != 4) {
    return XAMAN_UOV_INVALID;
  }
  if (p->saltBytes > XAMAN_UOV_MAX_SALT_BYTES
      || p->secretSeedBytes < XAMAN_UOV_MIN_SECRET_SEED_BYTES
      || p->secretSeedBytes > XAMAN_UOV_MAX_SECRET_SEED_BYTES
      || p->publicSeedBytes != XAMAN_UOV_PUBLIC_SEED_BYTES
      || p->compressedPublicKey > 1) {
    return XAMAN_UOV_INVALID;
  }
  c->n = p->n;
  c->o = p->m;
  c->v = v;
  c->nByte = c->gf16 ? c->n / 2 : c->n;
  c->vByte = c->gf16 ? c->v / 2 : c->v;
  c->oByte = c->gf16 ? c->o / 2 : c->o;
  c->hashBits = p->hashBits;
  c->rounds = p->expanderRounds;
  c->saltBytes = p->saltBytes;
  c->secretSeedBytes = p->secretSeedBytes;
  c->publicSeedBytes = p->publicSeedBytes;
  c->compressed = p->compressedPublicKey;
  // with the limits above every product is below 2^22
  c->oBytes = (size_t)c->vByte * c->o;
  c->p1Bytes = (size_t)c->oByte * ((size_t)c->v * (c->v + 1) / 2);
  c->p2Bytes = (size_t)c->oByte * c->v * c->o;
  c->p3Bytes = (size_t)c->oByte * ((size_t)c->o * (c->o + 1) / 2);
  c->publicKeyBytes = c->compressed ? c->publicSeedBytes + c->p3Bytes : c->p1Bytes + c->p2Bytes + c->p3Bytes;
  c->signatureBytes = (size_t)c->nByte + c->saltBytes;
  // sign: O, the seed expansion (public seed | O), the public key (P1 | P2 | P3 | padding), a copy of P2
  c->memoryBytes = c->oBytes + (c->publicSeedBytes + c->oBytes)
                   + (c->p1Bytes + c->p2Bytes + c->p3Bytes + UOV_PAD) + c->p2Bytes;
  if (c->memoryBytes > XAMAN_UOV_MAX_MEMORY_BYTES) {
    return XAMAN_UOV_INVALID;
  }
  return XAMAN_UOV_OK;
}

#pragma mark Hash (as utils_hash.c, with the choice of SHAKE128 / SHAKE256 at run time)

typedef struct {
  keccak_state state;
  unsigned bits;
} uov_hash;

static void uov_hash_init(uov_hash *h, unsigned bits) {
  h->bits = bits;
  if (bits == 128) {
    shake128_init(&h->state);
  } else {
    shake256_init(&h->state);
  }
}

static void uov_hash_update(uov_hash *h, const uint8_t *data, size_t length) {
  if (length == 0) {
    return;
  }
  if (h->bits == 128) {
    shake128_absorb(&h->state, data, length);
  } else {
    shake256_absorb(&h->state, data, length);
  }
}

// Ends the input and gives the output. The state cannot be used again.
static void uov_hash_final(uov_hash *h, uint8_t *out, size_t length) {
  if (h->bits == 128) {
    shake128_finalize(&h->state);
    shake128_squeeze(out, length, &h->state);
  } else {
    shake256_finalize(&h->state);
    shake256_squeeze(out, length, &h->state);
  }
  uov_wipe(h, sizeof(*h));
}

#pragma mark Public key expander (as utils_prng.c: AES-128 in counter mode, 10 or 4 rounds)

// The stream of prng_gen_publicinputs(): block i is AES(key = public seed, 12 zero bytes | i as 32 bits, big
// endian), from i = 0. All inputs are public.
static void uov_expand(uint8_t *out, size_t length, const uint8_t *publicSeed, unsigned rounds) {
  uint32_t roundKeys[UOV_AES_ROUND_KEY_WORDS];
  uint8_t block0[16] = {0};
  uint8_t block1[16] = {0};
  uint8_t last[32];
  uint32_t counter = 0;
  if (rounds == 4) {
    aes128_4r_keyschedule_ffs_lut(roundKeys, publicSeed);
  } else {
    aes128_keyschedule_ffs_lut(roundKeys, publicSeed);
  }
  while (length > 0) {
    const uint32_t next = counter + 1;
    block0[12] = (uint8_t)(counter >> 24);
    block0[13] = (uint8_t)(counter >> 16);
    block0[14] = (uint8_t)(counter >> 8);
    block0[15] = (uint8_t)counter;
    block1[12] = (uint8_t)(next >> 24);
    block1[13] = (uint8_t)(next >> 16);
    block1[14] = (uint8_t)(next >> 8);
    block1[15] = (uint8_t)next;
    uint8_t *target = length >= 32 ? out : last;
    if (rounds == 4) {
      aes128_4r_encrypt_ffs(target, target + 16, block0, block1, roundKeys);
    } else {
      aes128_encrypt_ffs(target, target + 16, block0, block1, roundKeys);
    }
    if (length >= 32) {
      out += 32;
      length -= 32;
    } else {
      memcpy(out, last, length);
      length = 0;
    }
    counter += 2;
  }
}

#pragma mark Field choice

static inline uint8_t uov_get(const uov_ctx *c, const uint8_t *a, unsigned i) {
  return c->gf16 ? gf16v_get_ele(a, i) : gf256v_get_ele(a, i);
}

static inline void uov_madd(const uov_ctx *c, uint8_t *accu, const uint8_t *a, uint8_t b, unsigned bytes) {
  if (c->gf16) {
    gf16v_madd(accu, a, b, bytes);
  } else {
    gf256v_madd(accu, a, b, bytes);
  }
}

static inline void uov_mat_prod(const uov_ctx *c, uint8_t *out, const uint8_t *mat, unsigned vecBytes,
                                unsigned width, const uint8_t *b) {
  if (c->gf16) {
    gf16mat_prod(out, mat, vecBytes, width, b);
  } else {
    gf256mat_prod(out, mat, vecBytes, width, b);
  }
}

#pragma mark Key pair (as ov_keypair.c and ov_keypair_computation.c)

// derive_sk_from_seed(): hash(secret seed) = public seed | O; expander(public seed) = P1 | P2.
static int uov_derive(const uov_ctx *c, const uint8_t *secretSeed, uint8_t *publicSeed, uint8_t *O,
                      uint8_t *p1p2) {
  const size_t length = c->publicSeedBytes + c->oBytes;
  uint8_t *buffer = (uint8_t *)malloc(length);
  if (buffer == NULL) {
    return XAMAN_UOV_NO_MEMORY;
  }
  uov_hash h;
  uov_hash_init(&h, c->hashBits);
  uov_hash_update(&h, secretSeed, c->secretSeedBytes);
  uov_hash_final(&h, buffer, length);
  memcpy(publicSeed, buffer, c->publicSeedBytes);
  memcpy(O, buffer + c->publicSeedBytes, c->oBytes);
  uov_release(buffer, length);
  uov_expand(p1p2, c->p1Bytes + c->p2Bytes, publicSeed, c->rounds);
  return XAMAN_UOV_OK;
}

// The P3 part of calculate_F2_P3(): P3 = upper triangle of O^T (P1 O + P2).
static int uov_p3(const uov_ctx *c, const uint8_t *O, const uint8_t *P1, const uint8_t *P2, uint8_t *P3) {
  uint8_t *S = (uint8_t *)malloc(c->p2Bytes);
  if (S == NULL) {
    return XAMAN_UOV_NO_MEMORY;
  }
  memcpy(S, P2, c->p2Bytes);
  if (c->gf16) {
    batch_trimat_madd_gf16(S, P1, O, c->v, c->vByte, c->o, c->oByte);
    batch_upper_matTr_x_mat_gf16(P3, O, c->v, c->vByte, c->o, S, c->o, c->oByte);
  } else {
    batch_trimat_madd_gf256(S, P1, O, c->v, c->vByte, c->o, c->oByte);
    batch_upper_matTr_x_mat_gf256(P3, O, c->v, c->vByte, c->o, S, c->o, c->oByte);
  }
  uov_release(S, c->p2Bytes);
  return XAMAN_UOV_OK;
}

#pragma mark Public map (as ov_publicmap.c)

#define UOV_TMPVEC_GF16 32
#define UOV_TMPVEC_GF256 128
_Static_assert(UOV_TMPVEC_GF16 >= XAMAN_UOV_GF16_MAX_M / 2, "the GF(16) accumulator is below the largest m");
_Static_assert(UOV_TMPVEC_GF256 >= ((XAMAN_UOV_GF256_MAX_M + UOV_UNIT - 1) / UOV_UNIT) * UOV_UNIT,
               "the GF(256) accumulator is below the largest m, in whole units");

// accu_eval_quad_gf16() and madd_reduce_gf16(). All values are public.
static void uov_publicmap_gf16(uint8_t *y, const uint8_t *trimat, const uint8_t *x, unsigned n, unsigned v,
                               unsigned vecBytes) {
  PQOV_ALIGN uint8_t accu[UOV_TMPVEC_GF16 * 16] = {0};
  PQOV_ALIGN uint8_t xixj[UOV_MAX_N] = {0};
  const unsigned o = n - v;

  // P1
  for (unsigned i = 0; i < v; i++) {
    const unsigned start = i - (i & (UOV_UNIT - 1));
    if (!x[i]) {
      trimat += (size_t)vecBytes * (v - i);
      continue;
    }
    for (unsigned j = i; j < v; j++) {
      xixj[j] = x[j];
    }
    gf16v_mul_scalar(xixj + start, x[i], v - start);
    for (unsigned j = i; j < v; j++) {
      const unsigned index = xixj[j];
      if (index) {
        gf256v_add(accu + UOV_TMPVEC_GF16 * index, trimat, vecBytes);
      }
      trimat += vecBytes;
    }
  }
  // P2
  for (unsigned i = 0; i < v; i++) {
    if (!x[i]) {
      trimat += (size_t)vecBytes * o;
      continue;
    }
    for (unsigned j = 0; j < o; j++) {
      xixj[j] = x[v + j];
    }
    gf16v_mul_scalar(xixj, x[i], o);
    for (unsigned j = 0; j < o; j++) {
      const unsigned index = xixj[j];
      if (index) {
        gf256v_add(accu + UOV_TMPVEC_GF16 * index, trimat, vecBytes);
      }
      trimat += vecBytes;
    }
  }
  // P3
  for (unsigned i = 0; i < o; i++) {
    const unsigned start = i - (i & (UOV_UNIT - 1));
    if (!x[v + i]) {
      trimat += (size_t)vecBytes * (o - i);
      continue;
    }
    for (unsigned j = i; j < o; j++) {
      xixj[j] = x[v + j];
    }
    gf16v_mul_scalar(xixj + start, x[v + i], o - start);
    for (unsigned j = i; j < o; j++) {
      const unsigned index = xixj[j];
      if (index) {
        gf256v_add(accu + UOV_TMPVEC_GF16 * index, trimat, vecBytes);
      }
      trimat += vecBytes;
    }
  }

  for (int i = 15; i > 8; i--) {
    gf256v_add(accu + UOV_TMPVEC_GF16 * 8, accu + UOV_TMPVEC_GF16 * i, vecBytes);
    gf256v_add(accu + UOV_TMPVEC_GF16 * (i - 8), accu + UOV_TMPVEC_GF16 * i, vecBytes);
  }
  for (int i = 7; i > 4; i--) {
    gf256v_add(accu + UOV_TMPVEC_GF16 * 4, accu + UOV_TMPVEC_GF16 * i, vecBytes);
    gf256v_add(accu + UOV_TMPVEC_GF16 * (i - 4), accu + UOV_TMPVEC_GF16 * i, vecBytes);
  }
  for (int i = 3; i > 2; i--) {
    gf256v_add(accu + UOV_TMPVEC_GF16 * 2, accu + UOV_TMPVEC_GF16 * i, vecBytes);
    gf256v_add(accu + UOV_TMPVEC_GF16 * (i - 2), accu + UOV_TMPVEC_GF16 * i, vecBytes);
  }
  memcpy(y, accu + UOV_TMPVEC_GF16, vecBytes);                  // x1
  gf16v_madd(y, accu + UOV_TMPVEC_GF16 * 2, 2, vecBytes);       // x2
  gf16v_madd(y, accu + UOV_TMPVEC_GF16 * 4, 4, vecBytes);       // x4
  gf16v_madd(y, accu + UOV_TMPVEC_GF16 * 8, 8, vecBytes);       // x8
}

static void uov_reduce_gf256(uint8_t *accu, unsigned unitBytes) {
  for (int i = 15; i > 8; i--) {
    gf256v_add(accu + UOV_TMPVEC_GF256 * 8, accu + UOV_TMPVEC_GF256 * i, unitBytes);
    gf256v_add(accu + UOV_TMPVEC_GF256 * (i - 8), accu + UOV_TMPVEC_GF256 * i, unitBytes);
  }
  for (int i = 7; i > 4; i--) {
    gf256v_add(accu + UOV_TMPVEC_GF256 * 4, accu + UOV_TMPVEC_GF256 * i, unitBytes);
    gf256v_add(accu + UOV_TMPVEC_GF256 * (i - 4), accu + UOV_TMPVEC_GF256 * i, unitBytes);
  }
  for (int i = 3; i > 2; i--) {
    gf256v_add(accu + UOV_TMPVEC_GF256 * 2, accu + UOV_TMPVEC_GF256 * i, unitBytes);
    gf256v_add(accu + UOV_TMPVEC_GF256 * (i - 2), accu + UOV_TMPVEC_GF256 * i, unitBytes);
  }
}

// accu_eval_quad_gf256() and madd_reduce_gf256(). All values are public.
// It reads whole units: up to 7 bytes after a vector of the public key. The caller gives a key with
// UOV_PAD bytes after it. (The library reads the last vector with its exact length; the padding does the
// same and is also correct for a small m, where the next vectors are shorter than a unit.)
static void uov_publicmap_gf256(uint8_t *y, const uint8_t *trimat, const uint8_t *x, unsigned n, unsigned v,
                                unsigned vecBytes) {
  PQOV_ALIGN uint8_t low[UOV_TMPVEC_GF256 * 16] = {0};
  PQOV_ALIGN uint8_t high[UOV_TMPVEC_GF256 * 16] = {0};
  PQOV_ALIGN uint8_t xixj[UOV_MAX_N] = {0};
  PQOV_ALIGN uint8_t result[UOV_TMPVEC_GF256] = {0};
  const unsigned o = n - v;
  const unsigned unitBytes = ((vecBytes + UOV_UNIT - 1) / UOV_UNIT) * UOV_UNIT;

  // P1
  for (unsigned i = 0; i < v; i++) {
    const unsigned start = i - (i & (UOV_UNIT - 1));
    for (unsigned j = i; j < v; j++) {
      xixj[j] = x[j];
    }
    gf256v_mul_scalar(xixj + start, x[i], v - start);
    for (unsigned j = i; j < v; j++) {
      const unsigned index = xixj[j];
      gf256v_add(low + UOV_TMPVEC_GF256 * (index & 0xf), trimat, unitBytes);
      gf256v_add(high + UOV_TMPVEC_GF256 * (index >> 4), trimat, unitBytes);
      trimat += vecBytes;
    }
  }
  // P2
  for (unsigned i = 0; i < v; i++) {
    for (unsigned j = 0; j < o; j++) {
      xixj[j] = x[v + j];
    }
    gf256v_mul_scalar(xixj, x[i], o);
    for (unsigned j = 0; j < o; j++) {
      const unsigned index = xixj[j];
      gf256v_add(low + UOV_TMPVEC_GF256 * (index & 0xf), trimat, unitBytes);
      gf256v_add(high + UOV_TMPVEC_GF256 * (index >> 4), trimat, unitBytes);
      trimat += vecBytes;
    }
  }
  // P3
  for (unsigned i = v; i < n; i++) {
    const unsigned start = i - (i & (UOV_UNIT - 1));
    for (unsigned j = i; j < n; j++) {
      xixj[j] = x[j];
    }
    gf256v_mul_scalar(xixj + start, x[i], n - start);
    for (unsigned j = i; j < n; j++) {
      const unsigned index = xixj[j];
      gf256v_add(low + UOV_TMPVEC_GF256 * (index & 0xf), trimat, unitBytes);
      gf256v_add(high + UOV_TMPVEC_GF256 * (index >> 4), trimat, unitBytes);
      trimat += vecBytes;
    }
  }

  uov_reduce_gf256(low, unitBytes);
  gf256v_add(result, low + UOV_TMPVEC_GF256, unitBytes);                 // x1
  gf256v_madd(result, low + UOV_TMPVEC_GF256 * 2, 2, unitBytes);         // x2
  gf256v_madd(result, low + UOV_TMPVEC_GF256 * 4, 4, unitBytes);         // x4
  gf256v_madd(result, low + UOV_TMPVEC_GF256 * 8, 8, unitBytes);         // x8
  uov_reduce_gf256(high, unitBytes);
  gf256v_madd(result, high + UOV_TMPVEC_GF256 * 1, 16, unitBytes);       // x16
  gf256v_madd(result, high + UOV_TMPVEC_GF256 * 2, 32, unitBytes);       // x32
  gf256v_madd(result, high + UOV_TMPVEC_GF256 * 4, 64, unitBytes);       // x64
  gf256v_madd(result, high + UOV_TMPVEC_GF256 * 8, 128, unitBytes);      // x128
  memcpy(y, result, vecBytes);
}

// ov_verify(): the public map of w must be hash(message | salt). publicKey = P1 | P2 | P3 | UOV_PAD bytes.
static int uov_verify_expanded(const uov_ctx *c, const uint8_t *publicKey, const uint8_t *message,
                               size_t messageLength, const uint8_t *signature) {
  PQOV_ALIGN uint8_t x[UOV_MAX_N] = {0};
  uint8_t digest[UOV_MAX_M_BYTE];
  uint8_t correct[UOV_MAX_M_BYTE];
  for (unsigned i = 0; i < c->n; i++) {
    x[i] = uov_get(c, signature, i);
  }
  if (c->gf16) {
    uov_publicmap_gf16(digest, publicKey, x, c->n, c->v, c->oByte);
  } else {
    uov_publicmap_gf256(digest, publicKey, x, c->n, c->v, c->oByte);
  }
  uov_hash h;
  uov_hash_init(&h, c->hashBits);
  uov_hash_update(&h, message, messageLength);
  uov_hash_update(&h, signature + c->nByte, c->saltBytes);
  uov_hash_final(&h, correct, c->oByte);
  uint8_t difference = 0;
  for (unsigned i = 0; i < c->oByte; i++) {
    difference |= (uint8_t)(digest[i] ^ correct[i]);
  }
  return difference == 0 ? XAMAN_UOV_OK : XAMAN_UOV_REJECTED;
}

#pragma mark Sign (as ov.c: ov_sign_core() with l1_mat_from_p2(), the path of ov_expand_and_sign())

typedef struct {
  uint8_t matrix[XAMAN_UOV_GF256_MAX_M * XAMAN_UOV_GF256_MAX_M];        // o x oByte
  uint8_t p1Vinegar[XAMAN_UOV_GF256_MAX_V * XAMAN_UOV_GF256_MAX_M];     // v x oByte
  uint8_t vinegar[XAMAN_UOV_GF256_MAX_V];
  uint8_t constant[UOV_MAX_M_BYTE];
  uint8_t y[UOV_MAX_N];
  uint8_t oil[UOV_MAX_M_BYTE];
  uov_hash messageSalt;
  uov_hash withSeed;
  uov_hash attempt;
} uov_sign_work;

// P1 | P2 are public; O, the vinegar values and all values of the work buffer are secret.
static int uov_sign_core(const uov_ctx *c, uov_sign_work *w, const uint8_t *secretSeed, const uint8_t *O,
                         const uint8_t *P1, const uint8_t *P2, const uint8_t *message, size_t messageLength,
                         const uint8_t *salt, uint8_t *signature) {
  // hash(message | salt) = the target y; hash(message | salt | secret seed | counter) = the vinegar values
  uov_hash_init(&w->messageSalt, c->hashBits);
  uov_hash_update(&w->messageSalt, message, messageLength);
  uov_hash_update(&w->messageSalt, salt, c->saltBytes);
  w->withSeed = w->messageSalt;
  uov_hash_final(&w->messageSalt, w->y, c->oByte);
  uov_hash_update(&w->withSeed, secretSeed, c->secretSeedBytes);

  unsigned attempts = 0;
  unsigned solved = 0;
  while (attempts < XAMAN_UOV_MAX_SIGN_ATTEMPTS) {
    const uint8_t counter = (uint8_t)(attempts & 0xff);
    attempts++;
    w->attempt = w->withSeed;
    uov_hash_update(&w->attempt, &counter, 1);
    uov_hash_final(&w->attempt, w->vinegar, c->vByte);

    // l1_mat_from_p2(): the matrix of the linear system, v^T ((P1 + P1^T) O + P2)
    uov_mat_prod(c, w->matrix, P2, c->o * c->oByte, c->v, w->vinegar);
    gf256v_set_zero(w->p1Vinegar, c->v * c->oByte);
    if (c->gf16) {
      batch_2trimat_madd_gf16(w->p1Vinegar, P1, w->vinegar, c->v, c->vByte, 1, c->oByte);
    } else {
      batch_2trimat_madd_gf256(w->p1Vinegar, P1, w->vinegar, c->v, c->vByte, 1, c->oByte);
    }
    for (unsigned i = 0; i < c->o; i++) {
      const uint8_t *oColumn = O + (size_t)i * c->vByte;
      uint8_t *column = w->matrix + (size_t)i * c->oByte;
      for (unsigned j = 0; j < c->v; j++) {
        uov_madd(c, column, w->p1Vinegar + (size_t)j * c->oByte, uov_get(c, oColumn, j), c->oByte);
      }
    }
    // the constant: y - (P1 at the vinegar values)
    if (c->gf16) {
      batch_quad_trimat_eval_gf16(w->constant, P1, w->vinegar, c->v, c->oByte);
    } else {
      batch_quad_trimat_eval_gf256(w->constant, P1, w->vinegar, c->v, c->oByte);
    }
    gf256v_add(w->constant, w->y, c->oByte);
    // solve; a singular matrix = the next vinegar vector (rejection sampling, as the library)
    if (c->gf16) {
      solved = gf16mat_gaussian_elim(w->matrix, w->constant, c->o);
      if (solved) {
        gf16mat_back_substitute(w->constant, w->matrix, c->o);
      }
    } else {
      solved = gf256mat_gaussian_elim(w->matrix, w->constant, c->o);
      if (solved) {
        gf256mat_back_substitute(w->constant, w->matrix, c->o);
      }
    }
    if (solved) {
      memcpy(w->oil, w->constant, c->oByte);
      break;
    }
  }
  uov_wipe(&w->withSeed, sizeof(w->withSeed));
  if (!solved) {
    return XAMAN_UOV_FAILED;
  }

  // w = (vinegar + O x oil) | oil, then the salt
  memcpy(signature, w->vinegar, c->vByte);
  memcpy(signature + c->vByte, w->oil, c->oByte);
  uov_mat_prod(c, w->y, O, c->vByte, c->o, w->oil);
  gf256v_add(signature, w->y, c->vByte);
  if (c->saltBytes > 0) {
    memcpy(signature + c->nByte, salt, c->saltBytes);
  }
  return XAMAN_UOV_OK;
}

#pragma mark - API

int XamanUovCheck(const XamanUovParams *params, XamanUovSizes *sizes) {
  uov_ctx c;
  const int status = uov_setup(params, &c);
  if (status != XAMAN_UOV_OK) {
    return status;
  }
  if (sizes != NULL) {
    sizes->publicKeyBytes = c.publicKeyBytes;
    sizes->signatureBytes = c.signatureBytes;
    sizes->memoryBytes = c.memoryBytes;
  }
  return XAMAN_UOV_OK;
}

UOV_NOINLINE static int uov_public_key_entry(const XamanUovParams *params,
                                            const uint8_t *secretSeed, size_t secretSeedLength,
                                            uint8_t *publicKey, size_t publicKeyLength) {
  uov_ctx c;
  int status = uov_setup(params, &c);
  if (status != XAMAN_UOV_OK) {
    return status;
  }
  if (secretSeed == NULL || publicKey == NULL || secretSeedLength != c.secretSeedBytes
      || publicKeyLength != c.publicKeyBytes) {
    return XAMAN_UOV_INVALID;
  }
  const size_t expandedBytes = c.p1Bytes + c.p2Bytes + c.p3Bytes;
  uint8_t publicSeed[XAMAN_UOV_PUBLIC_SEED_BYTES];
  uint8_t *O = (uint8_t *)malloc(c.oBytes);
  uint8_t *expanded = (uint8_t *)malloc(expandedBytes);
  if (O == NULL || expanded == NULL) {
    status = XAMAN_UOV_NO_MEMORY;
  }
  if (status == XAMAN_UOV_OK) {
    status = uov_derive(&c, secretSeed, publicSeed, O, expanded);
  }
  if (status == XAMAN_UOV_OK) {
    status = uov_p3(&c, O, expanded, expanded + c.p1Bytes, expanded + c.p1Bytes + c.p2Bytes);
  }
  if (status == XAMAN_UOV_OK) {
    if (c.compressed) {
      memcpy(publicKey, publicSeed, c.publicSeedBytes);
      memcpy(publicKey + c.publicSeedBytes, expanded + c.p1Bytes + c.p2Bytes, c.p3Bytes);
    } else {
      memcpy(publicKey, expanded, expandedBytes);
    }
  }
  uov_release(O, c.oBytes);
  if (expanded != NULL) {
    free(expanded);
  }
  uov_wipe(publicSeed, sizeof(publicSeed));
  return status;
}

int XamanUovPublicKey(const XamanUovParams *params,
                      const uint8_t *secretSeed, size_t secretSeedLength,
                      uint8_t *publicKey, size_t publicKeyLength) {
  const int status = uov_public_key_entry(params, secretSeed, secretSeedLength, publicKey, publicKeyLength);
  uov_scrub_stack();
  return status;
}

UOV_NOINLINE static int uov_sign_entry(const XamanUovParams *params,
                                       const uint8_t *secretSeed, size_t secretSeedLength,
                                      const uint8_t *message, size_t messageLength,
                                      const uint8_t *salt, size_t saltLength,
                                      const uint8_t *publicKey, size_t publicKeyLength,
                                      uint8_t *signature, size_t signatureLength) {
  uov_ctx c;
  int status = uov_setup(params, &c);
  if (status != XAMAN_UOV_OK) {
    return status;
  }
  if (secretSeed == NULL || signature == NULL || secretSeedLength != c.secretSeedBytes
      || saltLength != c.saltBytes || signatureLength != c.signatureBytes
      || (message == NULL && messageLength != 0) || (salt == NULL && saltLength != 0)
      || (publicKey == NULL && publicKeyLength != 0)
      || (publicKey != NULL && publicKeyLength != c.publicKeyBytes)) {
    return XAMAN_UOV_INVALID;
  }
  const size_t expandedBytes = c.p1Bytes + c.p2Bytes + c.p3Bytes;
  uint8_t publicSeed[XAMAN_UOV_PUBLIC_SEED_BYTES];
  uint8_t *O = (uint8_t *)malloc(c.oBytes);
  uint8_t *expanded = (uint8_t *)calloc(1, expandedBytes + UOV_PAD);
  uov_sign_work *work = (uov_sign_work *)calloc(1, sizeof(uov_sign_work));
  if (O == NULL || expanded == NULL || work == NULL) {
    status = XAMAN_UOV_NO_MEMORY;
  }
  if (status == XAMAN_UOV_OK) {
    status = uov_derive(&c, secretSeed, publicSeed, O, expanded);
  }
  const uint8_t *P1 = expanded;
  const uint8_t *P2 = expanded == NULL ? NULL : expanded + c.p1Bytes;
  uint8_t *P3 = expanded == NULL ? NULL : expanded + c.p1Bytes + c.p2Bytes;
  if (status == XAMAN_UOV_OK) {
    status = uov_sign_core(&c, work, secretSeed, O, P1, P2, message, messageLength, salt, signature);
  }
  // The public key for the check of the signature: P1 | P2 of the seed, and P3 of the seed or of the caller.
  if (status == XAMAN_UOV_OK) {
    if (publicKey == NULL) {
      status = uov_p3(&c, O, P1, P2, P3);
    } else if (c.compressed) {
      if (memcmp(publicKey, publicSeed, c.publicSeedBytes) != 0) {
        status = XAMAN_UOV_KEY_MISMATCH;
      } else {
        memcpy(P3, publicKey + c.publicSeedBytes, c.p3Bytes);
      }
    } else {
      if (memcmp(publicKey, expanded, c.p1Bytes + c.p2Bytes) != 0) {
        status = XAMAN_UOV_KEY_MISMATCH;
      } else {
        memcpy(P3, publicKey + c.p1Bytes + c.p2Bytes, c.p3Bytes);
      }
    }
  }
  if (status == XAMAN_UOV_OK) {
    if (uov_verify_expanded(&c, expanded, message, messageLength, signature) != XAMAN_UOV_OK) {
      status = publicKey == NULL ? XAMAN_UOV_FAILED : XAMAN_UOV_KEY_MISMATCH;
    }
  }
  if (status != XAMAN_UOV_OK) {
    uov_wipe(signature, signatureLength);
  }
  uov_release(O, c.oBytes);
  uov_release(work, sizeof(uov_sign_work));
  if (expanded != NULL) {
    free(expanded);
  }
  return status;
}

int XamanUovSign(const XamanUovParams *params,
                 const uint8_t *secretSeed, size_t secretSeedLength,
                 const uint8_t *message, size_t messageLength,
                 const uint8_t *salt, size_t saltLength,
                 const uint8_t *publicKey, size_t publicKeyLength,
                 uint8_t *signature, size_t signatureLength) {
  const int status = uov_sign_entry(params, secretSeed, secretSeedLength, message, messageLength, salt, saltLength,
                                    publicKey, publicKeyLength, signature, signatureLength);
  uov_scrub_stack();
  return status;
}

int XamanUovVerify(const XamanUovParams *params,
                   const uint8_t *publicKey, size_t publicKeyLength,
                   const uint8_t *message, size_t messageLength,
                   const uint8_t *signature, size_t signatureLength) {
  uov_ctx c;
  const int status = uov_setup(params, &c);
  if (status != XAMAN_UOV_OK) {
    return status;
  }
  if (publicKey == NULL || publicKeyLength != c.publicKeyBytes || (message == NULL && messageLength != 0)) {
    return XAMAN_UOV_INVALID;
  }
  if (signature == NULL || signatureLength != c.signatureBytes) {
    return XAMAN_UOV_REJECTED;
  }
  const size_t expandedBytes = c.p1Bytes + c.p2Bytes + c.p3Bytes;
  uint8_t *expanded = (uint8_t *)calloc(1, expandedBytes + UOV_PAD);
  if (expanded == NULL) {
    return XAMAN_UOV_NO_MEMORY;
  }
  if (c.compressed) {
    // expand_pk(): expander(public seed) = P1 | P2, then P3 of the key
    uov_expand(expanded, c.p1Bytes + c.p2Bytes, publicKey, c.rounds);
    memcpy(expanded + c.p1Bytes + c.p2Bytes, publicKey + c.publicSeedBytes, c.p3Bytes);
  } else {
    memcpy(expanded, publicKey, expandedBytes);
  }
  const int result = uov_verify_expanded(&c, expanded, message, messageLength, signature);
  free(expanded);
  return result;
}

UOV_NOINLINE static int uov_xof_entry(uint32_t bits, const uint8_t *input, size_t inputLength, uint8_t *output,
                                     size_t outputLength) {
  if ((bits != 128 && bits != 256) || output == NULL || outputLength == 0
      || outputLength > XAMAN_XOF_MAX_OUTPUT_BYTES || (input == NULL && inputLength != 0)) {
    return XAMAN_UOV_INVALID;
  }
  uov_hash h;
  uov_hash_init(&h, bits);
  uov_hash_update(&h, input, inputLength);
  uov_hash_final(&h, output, outputLength);
  return XAMAN_UOV_OK;
}

int XamanXof(uint32_t bits, const uint8_t *input, size_t inputLength, uint8_t *output, size_t outputLength) {
  // the input can be a secret (a seed rule of JS)
  const int status = uov_xof_entry(bits, input, inputLength, output, outputLength);
  uov_scrub_stack();
  return status;
}
