// Runs ALL known-answer cases of build-mldsa-vectors.js (--host-cases) through the ML-DSA engine (Mldsa.c):
// the NIST ACVP files and the Wycheproof files.
//
// run.sh builds this program two times:
// - WITHOUT XAMAN_MLDSA_TEST_HOOKS, linked with the object of the engine as an app build compiles it (the code
//   that ships). The cases of the hedged variant cannot give their random bytes to that engine: its own
//   hedged signature is verified. A key generation case compares the public key only.
// - WITH XAMAN_MLDSA_TEST_HOOKS: also the hedged cases with the random bytes of the case, and the expanded
//   secret key of each key generation case.
//
//   kat <host cases file> <expected number of cases>
//
// Line formats (hex, "-" = empty):
//   K id set seed publicKey secretKey
//   S id set mode hash keyForm deterministic key context message rnd signature valid
//   V id set mode hash publicKey context message signature valid
//
// Exit 0: every case correct and exactly <expected number of cases> cases. Not part of the app.

#include "common.h"

#define MAX_FIELDS 13

static long failures = 0;
static long counts[3][3]; // [K, S, V][44, 65, 87]
// the cases whose result was compared byte for byte with the expected value, and the hedged cases that this
// build could only verify
static long exact = 0, verifiedOnly = 0;

static void fail(const char *id, const char *what) {
  failures++;
  if (failures <= 20) {
    printf("FAILED %s: %s\n", id, what);
  }
}

static int set_index(uint32_t set) {
  return set == 44 ? 0 : set == 65 ? 1 : 2;
}

static XamanMldsaRequest request_of(uint32_t set, uint32_t mode, uint32_t hash, const blob *context,
                                    const blob *message) {
  XamanMldsaRequest request;
  memset(&request, 0, sizeof(request));
  request.parameterSet = set;
  request.mode = mode;
  request.preHash = hash;
  request.context = context->length == 0 ? NULL : context->bytes;
  request.contextLength = context->length;
  request.message = message->length == 0 ? NULL : message->bytes;
  request.messageLength = message->length;
  return request;
}

static void run_keygen(char **f) {
  const char *id = f[1];
  const uint32_t set = (uint32_t)atoi(f[2]);
  blob seed = blob_hex(f[3]), publicKey = blob_hex(f[4]), secretKey = blob_hex(f[5]);
  XamanMldsaSizes sizes;
  if (XamanMldsaGetSizes(set, &sizes) != XAMAN_MLDSA_OK || publicKey.length != sizes.publicKeyBytes
      || secretKey.length != sizes.secretKeyBytes) {
    fail(id, "sizes");
  } else {
    blob pk = blob_new(sizes.publicKeyBytes), sk = blob_new(sizes.secretKeyBytes);
#if defined(XAMAN_MLDSA_TEST_HOOKS)
    // the key pair of the seed, with the expanded secret key
    if (XamanMldsaKeyPairForTests(set, seed.bytes, pk.bytes, pk.length, sk.bytes, sk.length) != XAMAN_MLDSA_OK
        || memcmp(pk.bytes, publicKey.bytes, pk.length) != 0 || memcmp(sk.bytes, secretKey.bytes, sk.length) != 0) {
      fail(id, "key pair");
    }
#endif
    exact++;
    // the function of the app: the public key of the seed, and of the expanded secret key
    memset(pk.bytes, 0xEE, pk.length);
    if (XamanMldsaPublicKey(set, XAMAN_MLDSA_KEY_SEED, seed.bytes, seed.length, pk.bytes, pk.length) != XAMAN_MLDSA_OK
        || memcmp(pk.bytes, publicKey.bytes, pk.length) != 0) {
      fail(id, "public key of the seed");
    }
    memset(pk.bytes, 0xEE, pk.length);
    if (XamanMldsaPublicKey(set, XAMAN_MLDSA_KEY_EXPANDED, secretKey.bytes, secretKey.length, pk.bytes, pk.length) != XAMAN_MLDSA_OK
        || memcmp(pk.bytes, publicKey.bytes, pk.length) != 0) {
      fail(id, "public key of the expanded key");
    }
    blob_free(&pk);
    blob_free(&sk);
  }
  counts[0][set_index(set)]++;
  blob_free(&seed);
  blob_free(&publicKey);
  blob_free(&secretKey);
}

static void run_sign(char **f) {
  const char *id = f[1];
  const uint32_t set = (uint32_t)atoi(f[2]), mode = (uint32_t)atoi(f[3]), hash = (uint32_t)atoi(f[4]);
  const uint32_t keyForm = (uint32_t)atoi(f[5]), deterministic = (uint32_t)atoi(f[6]);
  blob key = blob_hex(f[7]), context = blob_hex(f[8]), message = blob_hex(f[9]), rnd = blob_hex(f[10]);
  blob expected = blob_hex(f[11]);
  const int valid = atoi(f[12]);
  XamanMldsaSizes sizes;
  (void)XamanMldsaGetSizes(set, &sizes);
  const XamanMldsaRequest request = request_of(set, mode, hash, &context, &message);
  blob signature = blob_new(sizes.signatureBytes);
  int status;
  // 1: the signature must be the expected one. 0: a hedged case in a build without the test functions.
  int comparable = 1;
  const long callsBefore = platform_random_calls;
  if (!deterministic && rnd.length == 32) {
#if defined(XAMAN_MLDSA_TEST_HOOKS)
    status = XamanMldsaSignWithRandomForTests(&request, keyForm, key.bytes, key.length, rnd.bytes, signature.bytes, signature.length);
#else
    comparable = 0;
    status = XamanMldsaSign(&request, keyForm, key.bytes, key.length, 0, signature.bytes, signature.length);
#endif
  } else {
    status = XamanMldsaSign(&request, keyForm, key.bytes, key.length, 1, signature.bytes, signature.length);
    if (platform_random_calls != callsBefore) {
      fail(id, "a deterministic signature asked for random bytes");
    }
  }
  if (valid) {
    if (status != XAMAN_MLDSA_OK) {
      fail(id, "no signature");
    } else if (comparable && (expected.length != signature.length || memcmp(expected.bytes, signature.bytes, signature.length) != 0)) {
      fail(id, "another signature");
    } else if (!comparable && expected.length == signature.length && memcmp(expected.bytes, signature.bytes, signature.length) == 0) {
      fail(id, "a hedged signature without the random bytes of the case is the signature of the case");
    } else {
      if (comparable) exact++; else verifiedOnly++;
      // the signature verifies with the public key of the key, and a hedged signature of the app function
      // (new random bytes) is another signature that verifies too
      blob publicKey = blob_new(sizes.publicKeyBytes), hedged = blob_new(sizes.signatureBytes);
      if (XamanMldsaPublicKey(set, keyForm, key.bytes, key.length, publicKey.bytes, publicKey.length) != XAMAN_MLDSA_OK
          || XamanMldsaVerify(&request, publicKey.bytes, publicKey.length, signature.bytes, signature.length) != XAMAN_MLDSA_OK) {
        fail(id, "the signature does not verify");
      }
      if (XamanMldsaSign(&request, keyForm, key.bytes, key.length, 0, hedged.bytes, hedged.length) != XAMAN_MLDSA_OK
          || memcmp(hedged.bytes, signature.bytes, hedged.length) == 0
          || XamanMldsaVerify(&request, publicKey.bytes, publicKey.length, hedged.bytes, hedged.length) != XAMAN_MLDSA_OK) {
        fail(id, "hedged signature");
      }
      blob_free(&publicKey);
      blob_free(&hedged);
    }
  } else if (status == XAMAN_MLDSA_OK || status == XAMAN_MLDSA_FAILED) {
    // a refusal is XAMAN_MLDSA_INVALID or XAMAN_MLDSA_INVALID_KEY
    fail(id, "expected a refusal");
  } else if (!all_zero(signature.bytes, signature.length)) {
    fail(id, "the signature buffer is not zero after a refusal");
  } else {
    exact++;
  }
  counts[1][set_index(set)]++;
  blob_free(&key);
  blob_free(&context);
  blob_free(&message);
  blob_free(&rnd);
  blob_free(&expected);
  blob_free(&signature);
}

static void run_verify(char **f) {
  const char *id = f[1];
  const uint32_t set = (uint32_t)atoi(f[2]), mode = (uint32_t)atoi(f[3]), hash = (uint32_t)atoi(f[4]);
  blob publicKey = blob_hex(f[5]), context = blob_hex(f[6]), message = blob_hex(f[7]), signature = blob_hex(f[8]);
  const int valid = atoi(f[9]);
  const XamanMldsaRequest request = request_of(set, mode, hash, &context, &message);
  const int status = XamanMldsaVerify(&request, publicKey.bytes, publicKey.length,
                                      signature.length == 0 ? NULL : signature.bytes, signature.length);
  if (valid ? status != XAMAN_MLDSA_OK : (status != XAMAN_MLDSA_REJECTED && status != XAMAN_MLDSA_INVALID)) {
    fail(id, valid ? "a valid signature was refused" : "a signature that is not valid was accepted");
  }
  exact++;
  counts[2][set_index(set)]++;
  blob_free(&publicKey);
  blob_free(&context);
  blob_free(&message);
  blob_free(&signature);
}

// The random bytes of a hedged signature: a failure of the platform function, and a "success" that gives 32
// zero bytes, both give XAMAN_MLDSA_FAILED and a zero buffer; there is no other source. A deterministic
// signature does not ask for random bytes.
static void random_source_checks(void) {
  static const uint32_t sets[3] = {44, 65, 87};
  for (int s = 0; s < 3; s++) {
    XamanMldsaSizes sizes;
    (void)XamanMldsaGetSizes(sets[s], &sizes);
    blob seed = blob_new(32), message = blob_new(16), none = blob_new(0), signature = blob_new(sizes.signatureBytes);
    const XamanMldsaRequest request = request_of(sets[s], XAMAN_MLDSA_MODE_PURE, 0, &none, &message);
    for (int mode = 1; mode <= 2; mode++) {
      platform_random_fail = mode;
      const long before = platform_random_calls;
      if (XamanMldsaSign(&request, XAMAN_MLDSA_KEY_SEED, seed.bytes, 32, 0, signature.bytes, signature.length) != XAMAN_MLDSA_FAILED
          || !all_zero(signature.bytes, signature.length) || platform_random_calls != before + 1) {
        fail("random source", mode == 1 ? "a failure of the random source gave a signature" : "32 zero bytes as random bytes gave a signature");
      }
      if (XamanMldsaSign(&request, XAMAN_MLDSA_KEY_SEED, seed.bytes, 32, 1, signature.bytes, signature.length) != XAMAN_MLDSA_OK
          || platform_random_calls != before + 1) {
        fail("random source", "the deterministic variant needs the random source");
      }
    }
    platform_random_fail = 0;
    const long before = platform_random_calls;
    if (XamanMldsaSign(&request, XAMAN_MLDSA_KEY_SEED, seed.bytes, 32, 0, signature.bytes, signature.length) != XAMAN_MLDSA_OK
        || platform_random_calls != before + 1) {
      fail("random source", "a hedged signature must ask for random bytes one time");
    }
    blob_free(&seed);
    blob_free(&message);
    blob_free(&none);
    blob_free(&signature);
  }
}

int main(int argc, char **argv) {
  if (argc != 3) {
    fprintf(stderr, "usage: kat <host cases file> <expected number of cases>\n");
    return 2;
  }
  FILE *file = fopen(argv[1], "r");
  if (file == NULL) {
    fprintf(stderr, "cannot read %s\n", argv[1]);
    return 2;
  }
  const long least = atol(argv[2]);
  char *line = NULL;
  size_t capacity = 0;
  ssize_t length;
  long total = 0;
  while ((length = getline(&line, &capacity, file)) > 0) {
    char *f[MAX_FIELDS];
    int count = 0;
    for (char *token = strtok(line, " \n"); token != NULL && count < MAX_FIELDS; token = strtok(NULL, " \n")) {
      f[count++] = token;
    }
    if (count == 0) {
      continue;
    }
    const uint32_t set = count > 2 ? (uint32_t)atoi(f[2]) : 0;
    if (set != 44 && set != 65 && set != 87) {
      fprintf(stderr, "bad line\n");
      return 2;
    }
    if (f[0][0] == 'K' && count == 6) {
      run_keygen(f);
    } else if (f[0][0] == 'S' && count == 13) {
      run_sign(f);
    } else if (f[0][0] == 'V' && count == 10) {
      run_verify(f);
    } else {
      fprintf(stderr, "bad line: %s with %d fields\n", f[0], count);
      return 2;
    }
    total++;
  }
  free(line);
  fclose(file);
  const char *names[3] = {"key generation", "sign", "verify"};
  for (int kind = 0; kind < 3; kind++) {
    printf("%-14s ML-DSA-44 %ld, ML-DSA-65 %ld, ML-DSA-87 %ld\n", names[kind], counts[kind][0], counts[kind][1], counts[kind][2]);
    for (int set = 0; set < 3; set++) {
      if (counts[kind][set] == 0) {
        printf("FAILED: no %s case of a parameter set\n", names[kind]);
        failures++;
      }
    }
  }
  random_source_checks();
#if defined(XAMAN_MLDSA_TEST_HOOKS)
  printf("engine: %s, WITH the test functions\n", XamanMldsaEngine());
#else
  printf("engine: %s, without the test functions (the code of an app build)\n", XamanMldsaEngine());
#endif
  printf("cases: %ld (compared with the expected value: %ld; hedged, own signature verified: %ld), failed: %ld (expected: %ld cases)\n",
         total, exact, verifiedOnly, failures, least);
  if (total != least) {
    printf("FAILED: the number of cases is not the expected number\n");
    return 1;
  }
  if (failures == 0 && exact + verifiedOnly != total) {
    printf("FAILED: %ld cases were not checked\n", total - exact - verifiedOnly);
    return 1;
  }
  return failures == 0 ? 0 : 1;
}
