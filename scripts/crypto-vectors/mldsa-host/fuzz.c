// Fuzz of the inputs of the ML-DSA engine (Mldsa.c): random parameter sets, modes, hash numbers, key forms,
// lengths and missing pointers, inside and outside the limits. Every buffer has exactly the stated length on
// the heap, so AddressSanitizer reports a read or write past it (run.sh builds this program with
// -fsanitize=address,undefined).
//
//   fuzz <iterations> [seed]
//
// Checked for each call: the result is one of the values of Mldsa.h; a call outside the limits gives
// XAMAN_MLDSA_INVALID; a refused signature leaves an all-zero buffer; a signature of the engine verifies, and
// does not verify after a change of one bit of the signature, the message, the context or the public key
// (the public key: not with external mu, see below).
// run.sh builds it with the test functions (half of the expanded keys are real keys) and without them (the
// code of an app build; every expanded key is random bytes). Not part of the app.

#include "common.h"

static long failures = 0;
static long calls = 0, refused = 0, signedOk = 0, invalidKeys = 0;

static void fail(const char *what, long iteration) {
  failures++;
  if (failures <= 20) {
    printf("FAILED at iteration %ld: %s\n", iteration, what);
  }
}

static uint32_t pick(uint32_t n) {
  return (uint32_t)(rng_next() >> 33) % n;
}

static const uint32_t SETS[] = {44, 65, 87, 0, 1, 43, 45, 64, 66, 86, 88, 128, 0xFFFFFFFFu};
static const size_t DIGEST[] = {0, 28, 32, 48, 64, 28, 32, 28, 32, 48, 64, 32, 64};

int main(int argc, char **argv) {
  const long iterations = argc > 1 ? atol(argv[1]) : 2000;
  if (argc > 2) {
    rng_state = strtoull(argv[2], NULL, 0) | 1;
  }
  for (long i = 0; i < iterations; i++) {
    // 3 of 4 runs start from a call inside the limits, then 0 to 2 values are changed
    const int wild = pick(4) == 0;
    uint32_t set = wild ? SETS[pick(13)] : SETS[pick(3)];
    uint32_t mode = wild ? pick(5) : pick(3);
    uint32_t hash = mode == XAMAN_MLDSA_MODE_PREHASH ? 1 + pick(12) : 0;
    uint32_t keyForm = wild ? pick(4) : pick(2);
    uint32_t deterministic = wild ? pick(4) : pick(2);
    XamanMldsaSizes sizes;
    const int knownSet = XamanMldsaGetSizes(set, &sizes) == XAMAN_MLDSA_OK;
    if (!knownSet) {
      (void)XamanMldsaGetSizes(SETS[pick(3)], &sizes);
    }
    size_t messageLength = mode == XAMAN_MLDSA_MODE_PREHASH ? DIGEST[hash] : mode == XAMAN_MLDSA_MODE_EXTERNAL_MU ? 64 : pick(4) == 0 ? 0 : pick(3000);
    size_t contextLength = mode == XAMAN_MLDSA_MODE_EXTERNAL_MU ? 0 : pick(3) == 0 ? 0 : pick(256);
    size_t keyLength = keyForm == XAMAN_MLDSA_KEY_SEED ? 32 : sizes.secretKeyBytes;
    size_t signatureLength = sizes.signatureBytes;
    size_t publicKeyLength = sizes.publicKeyBytes;
    int nullKey = 0, nullMessage = 0, nullContext = 0, nullSignature = 0, nullRequest = 0;
    const int changes = wild ? 1 + (int)pick(2) : (int)pick(3) == 0 ? 1 : 0;
    for (int c = 0; c < changes; c++) {
      switch (pick(12)) {
        case 0: messageLength += 1 + pick(40); break;
        case 1: messageLength = messageLength > 0 ? messageLength - 1 : 1; break;
        case 2: contextLength = 256 + pick(600); break;
        case 3: keyLength += pick(2) ? 1 : (size_t)-1; break;
        case 4: keyLength = pick(6000); break;
        case 5: signatureLength += pick(2) ? 1 : (size_t)-1; break;
        case 6: publicKeyLength += pick(2) ? 1 : (size_t)-1; break;
        case 7: hash = pick(20); break;
        case 8: nullKey = 1; break;
        case 9: nullMessage = 1; break;
        case 10: nullContext = 1; break;
        default: if (pick(2)) nullSignature = 1; else nullRequest = 1; break;
      }
    }
    // some messages above the limit of 8 MiB (the engine must refuse them before it reads them)
    const int hugeMessage = mode == XAMAN_MLDSA_MODE_PURE && pick(400) == 0;

    blob key = blob_new(keyLength), message = blob_new(messageLength), context = blob_new(contextLength);
    blob signature = blob_new(signatureLength), publicKey = blob_new(publicKeyLength);
    rng_fill(key.bytes, key.length);
    rng_fill(message.bytes, message.length);
    rng_fill(context.bytes, context.length);

    // an expanded key that is a real key in half of the runs (a random one is refused as not valid)
    blob seed = blob_new(32);
    rng_fill(seed.bytes, 32);
#if defined(XAMAN_MLDSA_TEST_HOOKS)
    if (knownSet && keyForm == XAMAN_MLDSA_KEY_EXPANDED && keyLength == sizes.secretKeyBytes && pick(2)) {
      blob pk = blob_new(sizes.publicKeyBytes);
      if (XamanMldsaKeyPairForTests(set, seed.bytes, pk.bytes, pk.length, key.bytes, key.length) != XAMAN_MLDSA_OK) {
        fail("key pair", i);
      }
      blob_free(&pk);
    }
#else
    // without the test functions there is no expanded key of a seed: the same random draw, and the expanded
    // keys of this build are random bytes (refused as not valid)
    if (knownSet && keyForm == XAMAN_MLDSA_KEY_EXPANDED && keyLength == sizes.secretKeyBytes) {
      (void)pick(2);
    }
#endif

    XamanMldsaRequest request;
    memset(&request, 0, sizeof(request));
    request.parameterSet = set;
    request.mode = mode;
    request.preHash = hash;
    request.context = (nullContext || contextLength == 0) ? NULL : context.bytes;
    request.contextLength = contextLength;
    request.message = (nullMessage || messageLength == 0) ? NULL : message.bytes;
    request.messageLength = hugeMessage ? (size_t)XAMAN_MLDSA_MAX_MESSAGE_BYTES + 1 + pick(1000) : messageLength;

    // what the limits of Mldsa.h say about this call
    int requestInside = !nullRequest && knownSet && contextLength <= 255 && !(nullContext && contextLength != 0)
                        && !(nullMessage && messageLength != 0) && !hugeMessage;
    if (requestInside) {
      if (mode == XAMAN_MLDSA_MODE_PURE) requestInside = hash == 0;
      else if (mode == XAMAN_MLDSA_MODE_PREHASH) requestInside = hash >= 1 && hash <= 12 && messageLength == DIGEST[hash];
      else if (mode == XAMAN_MLDSA_MODE_EXTERNAL_MU) requestInside = hash == 0 && contextLength == 0 && messageLength == 64;
      else requestInside = 0;
    }
    XamanMldsaSizes real;
    (void)XamanMldsaGetSizes(set, &real);
    const int keyInside = knownSet && !nullKey
                          && ((keyForm == XAMAN_MLDSA_KEY_SEED && keyLength == 32)
                              || (keyForm == XAMAN_MLDSA_KEY_EXPANDED && keyLength == real.secretKeyBytes));
    const int signInside = requestInside && keyInside && deterministic <= 1 && !nullSignature
                           && signatureLength == real.signatureBytes;

    const int status = XamanMldsaSign(nullRequest ? NULL : &request, keyForm, nullKey ? NULL : key.bytes, keyLength,
                                      deterministic, nullSignature ? NULL : signature.bytes, signatureLength);
    calls++;
    if (status < XAMAN_MLDSA_OK || status > XAMAN_MLDSA_REJECTED || status == XAMAN_MLDSA_REJECTED) {
      fail("sign: unknown result value", i);
    }
    if (signInside ? status == XAMAN_MLDSA_INVALID : status != XAMAN_MLDSA_INVALID) {
      fail(signInside ? "sign: a call inside the limits was refused as INVALID" : "sign: a call outside the limits was not refused", i);
    }
    if (status != XAMAN_MLDSA_OK) {
      refused++;
      if (status == XAMAN_MLDSA_INVALID_KEY) invalidKeys++;
      if (status == XAMAN_MLDSA_FAILED) fail("sign: FAILED", i);
      if (!nullSignature && signatureLength <= XAMAN_MLDSA_MAX_SIGNATURE_BYTES && !all_zero(signature.bytes, signature.length)) {
        fail("sign: the buffer is not zero after a refusal", i);
      }
    }

    // the public key: the same rule for the key
    const int publicStatus = XamanMldsaPublicKey(set, keyForm, nullKey ? NULL : key.bytes, keyLength, publicKey.bytes, publicKeyLength);
    calls++;
    const int publicInside = keyInside && publicKeyLength == real.publicKeyBytes;
    if (publicInside ? publicStatus == XAMAN_MLDSA_INVALID : publicStatus != XAMAN_MLDSA_INVALID) {
      fail("public key: limits", i);
    }
    if (status == XAMAN_MLDSA_OK && publicInside && publicStatus != XAMAN_MLDSA_OK) {
      fail("public key: no key for a key that signed", i);
    }

    if (status == XAMAN_MLDSA_OK && publicStatus == XAMAN_MLDSA_OK) {
      signedOk++;
      if (XamanMldsaVerify(&request, publicKey.bytes, publicKey.length, signature.bytes, signature.length) != XAMAN_MLDSA_OK) {
        fail("verify: the signature of the engine was refused", i);
      }
      calls++;
      // one changed bit: the signature, the message, the context, the public key
      // With external mu the public key is not part of what the engine hashes (the caller made mu with it):
      // a change of a low bit of t1 in the public key can then still verify. That is a property of ML-DSA,
      // so the public key is not changed in that mode.
      const uint32_t what = pick(mode == XAMAN_MLDSA_MODE_EXTERNAL_MU ? 3 : 4);
      blob *target = what == 0 ? &signature : what == 1 ? &message : what == 2 ? &context : &publicKey;
      if (target->length != 0) {
        const size_t at = pick((uint32_t)target->length);
        const uint8_t bit = (uint8_t)(1u << pick(8));
        target->bytes[at] ^= bit;
        const int changed = XamanMldsaVerify(&request, publicKey.bytes, publicKey.length, signature.bytes, signature.length);
        calls++;
        if (changed != XAMAN_MLDSA_REJECTED) {
          fail("verify: accepted after a change of one bit", i);
        }
        target->bytes[at] ^= bit;
      }
      // a signature of another length is REJECTED, a public key of another length is INVALID
      if (XamanMldsaVerify(&request, publicKey.bytes, publicKey.length, signature.bytes, signature.length - 1) != XAMAN_MLDSA_REJECTED
          || XamanMldsaVerify(&request, publicKey.bytes, publicKey.length - 1, signature.bytes, signature.length) != XAMAN_MLDSA_INVALID) {
        fail("verify: wrong length", i);
      }
      calls += 2;
    } else {
      // verify with random bytes as the signature and the public key: never a crash, never accepted
      rng_fill(signature.bytes, signature.length);
      rng_fill(publicKey.bytes, publicKey.length);
      const int verify = XamanMldsaVerify(nullRequest ? NULL : &request, publicKey.bytes, publicKeyLength,
                                          nullSignature ? NULL : signature.bytes, signatureLength);
      calls++;
      if (verify == XAMAN_MLDSA_OK || verify == XAMAN_MLDSA_FAILED || verify == XAMAN_MLDSA_INVALID_KEY) {
        fail("verify: random bytes gave an unexpected result", i);
      }
      const int verifyInside = requestInside && publicKeyLength == real.publicKeyBytes && !(nullSignature && signatureLength != 0);
      if (verifyInside ? verify != XAMAN_MLDSA_REJECTED : verify != XAMAN_MLDSA_INVALID) {
        fail("verify: limits", i);
      }
    }
    blob_free(&key);
    blob_free(&message);
    blob_free(&context);
    blob_free(&signature);
    blob_free(&publicKey);
    blob_free(&seed);
  }
  printf("iterations: %ld, calls: %ld, signatures made and verified: %ld, refusals: %ld (%ld keys not valid), failed: %ld\n",
         iterations, calls, signedOk, refused, invalidKeys, failures);
  if (signedOk < iterations / 10 || refused < iterations / 10) {
    printf("FAILED: the fuzz did not reach both the accepted and the refused calls\n");
    return 1;
  }
  return failures == 0 ? 0 : 1;
}
