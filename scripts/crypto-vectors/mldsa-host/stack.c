// Stack depth, stack residue and times of the ML-DSA engine (Mldsa.c). Not part of the app.
//
//   stack depth            (built with -DXAMAN_MLDSA_STACK_SCRUB_BYTES=64: the engine without its stack scrub)
//       Prints the deepest stack use of each operation and set, and "max-depth <bytes>".
//       Also the test of the wipes of the engine and of the library: without the scrub nothing clears the
//       stack after them, so a buffer with the seed or the secret key that is not wiped stays there. The mode
//       FAILS when it finds bytes of them (run.sh builds a copy of the engine without one wipe to prove that
//       this check can fail).
//   stack residue <max-depth>   (built as the app builds the engine)
//       Fails when the scrub of the engine does not cover <max-depth> + 16 KiB, or when a copy of the seed or
//       of the secret part of the expanded key is on the stack after a call.
//   stack time [runs]
//       Times of each operation and set.
//
// The engine uses no heap memory: its memory peak is the stack depth that "depth" prints.
// How the depth is measured: each call runs on a thread with its own stack, filled with a pattern before the
// call; the lowest changed byte gives the depth.

#include <pthread.h>
#include <sys/mman.h>
#include <time.h>

#include "common.h"

#define STACK_BYTES (2u * 1024u * 1024u)
#define PATTERN 0xA5

static const uint32_t SETS[3] = {44, 65, 87};

// the inputs of a call are on the heap, never on the measured stack
typedef struct {
  // 0 public key of a seed, 1 sign with a seed, 2 sign with the expanded key, 3 verify,
  // 4 sign a digest (HashML-DSA, SHA-512) with a context, 5 sign with external mu
  int operation;
  uint32_t set;
  uint8_t *seed, *secretKey, *publicKey, *signature, *message;
  XamanMldsaSizes sizes;
  int status;
} job;

static void *run_job(void *argument) {
  job *j = (job *)argument;
  XamanMldsaRequest request;
  memset(&request, 0, sizeof(request));
  request.parameterSet = j->set;
  request.mode = XAMAN_MLDSA_MODE_PURE;
  request.message = j->message;
  request.messageLength = 32;
  if (j->operation == 4) {
    request.mode = XAMAN_MLDSA_MODE_PREHASH;
    request.preHash = XAMAN_MLDSA_HASH_SHA2_512;
    request.messageLength = 64;
    request.context = j->message;
    request.contextLength = 17;
  } else if (j->operation == 5) {
    request.mode = XAMAN_MLDSA_MODE_EXTERNAL_MU;
    request.messageLength = 64;
  }
  switch (j->operation) {
    case 0:
      j->status = XamanMldsaPublicKey(j->set, XAMAN_MLDSA_KEY_SEED, j->seed, 32, j->publicKey, j->sizes.publicKeyBytes);
      break;
    case 1:
    case 4:
    case 5:
      j->status = XamanMldsaSign(&request, XAMAN_MLDSA_KEY_SEED, j->seed, 32, 0, j->signature, j->sizes.signatureBytes);
      break;
    case 2:
      j->status = XamanMldsaSign(&request, XAMAN_MLDSA_KEY_EXPANDED, j->secretKey, j->sizes.secretKeyBytes, 0, j->signature, j->sizes.signatureBytes);
      break;
    default:
      j->status = XamanMldsaVerify(&request, j->publicKey, j->sizes.publicKeyBytes, j->signature, j->sizes.signatureBytes);
      break;
  }
  return NULL;
}

static job job_new(uint32_t set) {
  job j;
  memset(&j, 0, sizeof(j));
  j.set = set;
  (void)XamanMldsaGetSizes(set, &j.sizes);
  j.seed = (uint8_t *)malloc(32);
  j.message = (uint8_t *)malloc(64);
  j.secretKey = (uint8_t *)malloc(j.sizes.secretKeyBytes);
  j.publicKey = (uint8_t *)malloc(j.sizes.publicKeyBytes);
  j.signature = (uint8_t *)malloc(j.sizes.signatureBytes);
  rng_fill(j.seed, 32);
  rng_fill(j.message, 64);
  if (XamanMldsaKeyPairForTests(set, j.seed, j.publicKey, j.sizes.publicKeyBytes, j.secretKey, j.sizes.secretKeyBytes) != XAMAN_MLDSA_OK) {
    fprintf(stderr, "key pair failed\n");
    exit(2);
  }
  return j;
}

static uint8_t *stack_memory;
// the part of the stack memory that the last thread did not change
static size_t stack_untouched;

// Runs the job on the painted stack. Returns the number of stack bytes that the thread changed.
static size_t run_on_painted_stack(job *j) {
  memset(stack_memory, PATTERN, STACK_BYTES);
  pthread_attr_t attributes;
  pthread_t thread;
  pthread_attr_init(&attributes);
  if (pthread_attr_setstack(&attributes, stack_memory, STACK_BYTES) != 0 || pthread_create(&thread, &attributes, run_job, j) != 0) {
    fprintf(stderr, "cannot start the thread\n");
    exit(2);
  }
  pthread_join(thread, NULL);
  pthread_attr_destroy(&attributes);
  size_t untouched = 0;
  while (untouched < STACK_BYTES && stack_memory[untouched] == PATTERN) {
    untouched++;
  }
  stack_untouched = untouched;
  return STACK_BYTES - untouched;
}

// The number of 8-byte windows of `secret` (one each 8 bytes) that are somewhere in the used part of the
// stack memory.
static long windows_on_stack(const uint8_t *secret, size_t length) {
  long found = 0;
  for (size_t at = 0; at + 8 <= length; at += 8) {
    if (memmem(stack_memory + stack_untouched, STACK_BYTES - stack_untouched, secret + at, 8) != NULL) {
      found++;
    }
  }
  return found;
}

static double now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)t.tv_sec * 1000.0 + (double)t.tv_nsec / 1e6;
}

static int compare_double(const void *a, const void *b) {
  const double x = *(const double *)a, y = *(const double *)b;
  return x < y ? -1 : x > y ? 1 : 0;
}

static const char *NAMES[6] = {"public key (seed)", "sign (seed)", "sign (expanded key)", "verify",
                               "sign (pre-hash, context)", "sign (external mu)"};

int main(int argc, char **argv) {
  const char *mode = argc > 1 ? argv[1] : "";
  stack_memory = (uint8_t *)mmap(NULL, STACK_BYTES, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  if (stack_memory == MAP_FAILED) {
    fprintf(stderr, "no memory\n");
    return 2;
  }
  const size_t scrub = XamanMldsaStackScrubBytesForTests();

  if (strcmp(mode, "depth") == 0 || strcmp(mode, "residue") == 0) {
    const int residue = strcmp(mode, "residue") == 0;
    const size_t engineDepth = residue && argc > 2 ? (size_t)atol(argv[2]) : 0;
    if (residue && (engineDepth < 20000 || scrub < 4096)) {
      printf("FAILED: residue needs the max-depth of a 'depth' run, and the engine with its scrub\n");
      return 1;
    }
    if (!residue && scrub > 4096) {
      printf("FAILED: 'depth' needs a build with -DXAMAN_MLDSA_STACK_SCRUB_BYTES=64\n");
      return 1;
    }
    size_t deepest = 0;
    long leftSeed = 0, leftKey = 0, runs = 0;
    for (int s = 0; s < 3; s++) {
      for (int operation = 0; operation < 6; operation++) {
        size_t depth = 0;
        // sign: the number of attempts depends on the message and the random bytes, so more runs
        for (int run = 0; run < (operation == 0 || operation == 3 ? 4 : 30); run++) {
          job j = job_new(SETS[s]);
          if (operation == 3) {
            j.operation = 1;
            (void)run_on_painted_stack(&j);
          }
          j.operation = operation;
          const size_t used = run_on_painted_stack(&j);
          if (j.status != XAMAN_MLDSA_OK) {
            printf("FAILED: ML-DSA-%u %s gave %d\n", SETS[s], NAMES[operation], j.status);
            return 1;
          }
          depth = used > depth ? used : depth;
          runs++;
          if (operation != 3) {
            leftSeed += windows_on_stack(j.seed, 32);
            // K (bytes 32 to 64) and the packed s1, s2, t0 (from byte 128); rho and tr are public values
            leftKey += windows_on_stack(j.secretKey + 32, 32);
            leftKey += windows_on_stack(j.secretKey + 128, j.sizes.secretKeyBytes - 128);
          }
          free(j.seed); free(j.message); free(j.secretKey); free(j.publicKey); free(j.signature);
        }
        printf("ML-DSA-%u %-24s stack %zu bytes\n", SETS[s], NAMES[operation], depth);
        deepest = depth > deepest ? depth : deepest;
      }
    }
    printf("runs: %ld; 8-byte windows of the seed left on the stack: %ld; of the secret key: %ld\n", runs, leftSeed, leftKey);
    if (!residue) {
      printf("max-depth %zu\n", deepest);
      if (leftSeed != 0 || leftKey != 0) {
        printf("FAILED: secret bytes are on the stack after a call without the scrub: a wipe is missing\n");
        return 1;
      }
      return 0;
    }
    printf("scrub of the engine: %zu bytes; deepest stack use without the scrub: %zu bytes; margin: %zu bytes\n", scrub, engineDepth,
           scrub > engineDepth ? scrub - engineDepth : 0);
    // the measurement of the engine's own test function (the one that the tests of the two platforms use)
    for (int s = 0; s < 3; s++) {
      const size_t own = XamanMldsaStackDepthForTests(SETS[s]);
      printf("ML-DSA-%u XamanMldsaStackDepthForTests: %zu bytes\n", SETS[s], own);
      if (own < 20000 || own + 16 * 1024 > scrub) {
        printf("FAILED: the test function of the engine gives a depth outside the expected range\n");
        return 1;
      }
    }
    if (scrub < engineDepth + 16 * 1024) {
      printf("FAILED: the scrub does not cover the stack use + 16 KiB\n");
      return 1;
    }
    if (leftSeed != 0 || leftKey != 0) {
      printf("FAILED: secret bytes are on the stack after a call\n");
      return 1;
    }
    return 0;
  }

  if (strcmp(mode, "time") == 0) {
    const int runs = argc > 2 ? atoi(argv[2]) : 200;
    double *times = (double *)malloc(sizeof(double) * (size_t)runs);
    printf("%d runs each; milliseconds: median / 95th percentile / largest\n", runs);
    for (int s = 0; s < 3; s++) {
      for (int operation = 0; operation < 4; operation++) {
        job j = job_new(SETS[s]);
        j.operation = 1;
        run_job(&j);
        j.operation = operation;
        for (int run = 0; run < runs; run++) {
          if (operation != 3) {
            rng_fill(j.message, 32);
          }
          const double start = now_ms();
          run_job(&j);
          times[run] = now_ms() - start;
          if (j.status != XAMAN_MLDSA_OK) {
            printf("FAILED: status %d\n", j.status);
            return 1;
          }
        }
        qsort(times, (size_t)runs, sizeof(double), compare_double);
        printf("ML-DSA-%u %-20s %7.3f / %7.3f / %7.3f\n", SETS[s], NAMES[operation], times[runs / 2], times[runs * 95 / 100], times[runs - 1]);
      }
    }
    return 0;
  }
  fprintf(stderr, "usage: stack depth | residue <max-depth> | time [runs]\n");
  return 2;
}
