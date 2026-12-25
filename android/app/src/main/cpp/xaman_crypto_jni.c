//
// The JNI layer of libxamancrypto.so for libs.security.crypto.Uov: the UOV engine and SHAKE of Uov.c.
// Every function gives the result value of the engine (Uov.h: 0 = OK); the Java code makes the error for JS.
// A Java exception is never thrown from here. No function writes a log line.
//

#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "Uov.h"

#define XAMAN_PARAM_COUNT 9

static void wipe(void *pointer, size_t length) {
  volatile uint8_t *p = (volatile uint8_t *)pointer;
  while (length--) {
    *p++ = 0;
  }
}

// The int[9] of Uov.java: field, n, m, hashBits, expanderRounds, saltBytes, secretSeedBytes, publicSeedBytes,
// compressedPublicKey.
static int readParams(JNIEnv *env, jintArray values, XamanUovParams *params) {
  jint raw[XAMAN_PARAM_COUNT];
  if (values == NULL || (*env)->GetArrayLength(env, values) != XAMAN_PARAM_COUNT) {
    return 0;
  }
  (*env)->GetIntArrayRegion(env, values, 0, XAMAN_PARAM_COUNT, raw);
  for (int i = 0; i < XAMAN_PARAM_COUNT; i++) {
    if (raw[i] < 0) {
      return 0;
    }
  }
  params->field = (uint32_t)raw[0];
  params->n = (uint32_t)raw[1];
  params->m = (uint32_t)raw[2];
  params->hashBits = (uint32_t)raw[3];
  params->expanderRounds = (uint32_t)raw[4];
  params->saltBytes = (uint32_t)raw[5];
  params->secretSeedBytes = (uint32_t)raw[6];
  params->publicSeedBytes = (uint32_t)raw[7];
  params->compressedPublicKey = (uint32_t)raw[8];
  return 1;
}

typedef struct {
  uint8_t *bytes;
  size_t length;
} buffer;

// A copy of a Java byte array. A null array gives an empty buffer. Returns 0 when malloc failed.
static int copyIn(JNIEnv *env, jbyteArray array, buffer *out) {
  out->bytes = NULL;
  out->length = 0;
  if (array == NULL) {
    return 1;
  }
  const jsize length = (*env)->GetArrayLength(env, array);
  if (length == 0) {
    return 1;
  }
  out->bytes = (uint8_t *)malloc((size_t)length);
  if (out->bytes == NULL) {
    return 0;
  }
  out->length = (size_t)length;
  (*env)->GetByteArrayRegion(env, array, 0, length, (jbyte *)out->bytes);
  return 1;
}

static void release(buffer *b) {
  if (b->bytes != NULL) {
    wipe(b->bytes, b->length);
    free(b->bytes);
    b->bytes = NULL;
  }
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Uov_nativeLimits(JNIEnv *env, jclass type, jintArray out) {
  (void)type;
  const jint limits[] = {
      XAMAN_UOV_MIN_M, XAMAN_UOV_MIN_V, XAMAN_UOV_GF16_MAX_M, XAMAN_UOV_GF16_MAX_V, XAMAN_UOV_GF256_MAX_M,
      XAMAN_UOV_GF256_MAX_V, XAMAN_UOV_MAX_SALT_BYTES, XAMAN_UOV_MIN_SECRET_SEED_BYTES,
      XAMAN_UOV_MAX_SECRET_SEED_BYTES, XAMAN_UOV_PUBLIC_SEED_BYTES, XAMAN_UOV_MAX_MEMORY_BYTES,
      XAMAN_UOV_MAX_SIGN_ATTEMPTS, XAMAN_XOF_MAX_OUTPUT_BYTES,
  };
  const jsize count = (jsize)(sizeof(limits) / sizeof(limits[0]));
  if (out == NULL || (*env)->GetArrayLength(env, out) != count) {
    return XAMAN_UOV_INVALID;
  }
  (*env)->SetIntArrayRegion(env, out, 0, count, limits);
  return XAMAN_UOV_OK;
}

// sizes: long[3] = public key bytes, signature bytes, memory bytes
JNIEXPORT jint JNICALL Java_libs_security_crypto_Uov_nativeCheck(JNIEnv *env, jclass type, jintArray values,
                                                                  jlongArray sizes) {
  (void)type;
  XamanUovParams params;
  XamanUovSizes result;
  if (!readParams(env, values, &params) || sizes == NULL || (*env)->GetArrayLength(env, sizes) != 3) {
    return XAMAN_UOV_INVALID;
  }
  const int status = XamanUovCheck(&params, &result);
  if (status == XAMAN_UOV_OK) {
    const jlong out[3] = {(jlong)result.publicKeyBytes, (jlong)result.signatureBytes, (jlong)result.memoryBytes};
    (*env)->SetLongArrayRegion(env, sizes, 0, 3, out);
  }
  return status;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Uov_nativePublicKey(JNIEnv *env, jclass type, jintArray values,
                                                                      jbyteArray secretSeed, jbyteArray out) {
  (void)type;
  XamanUovParams params;
  XamanUovSizes sizes;
  if (!readParams(env, values, &params) || secretSeed == NULL || out == NULL) {
    return XAMAN_UOV_INVALID;
  }
  int status = XamanUovCheck(&params, &sizes);
  if (status != XAMAN_UOV_OK) {
    return status;
  }
  if ((size_t)(*env)->GetArrayLength(env, out) != sizes.publicKeyBytes) {
    return XAMAN_UOV_INVALID;
  }
  buffer seed;
  if (!copyIn(env, secretSeed, &seed)) {
    return XAMAN_UOV_NO_MEMORY;
  }
  uint8_t *publicKey = (uint8_t *)malloc(sizes.publicKeyBytes);
  if (publicKey == NULL) {
    status = XAMAN_UOV_NO_MEMORY;
  } else {
    status = XamanUovPublicKey(&params, seed.bytes, seed.length, publicKey, sizes.publicKeyBytes);
    if (status == XAMAN_UOV_OK) {
      (*env)->SetByteArrayRegion(env, out, 0, (jsize)sizes.publicKeyBytes, (const jbyte *)publicKey);
    }
    free(publicKey);
  }
  release(&seed);
  return status;
}

// publicKey can be null: the engine then calculates the public key for the check of the signature.
JNIEXPORT jint JNICALL Java_libs_security_crypto_Uov_nativeSign(JNIEnv *env, jclass type, jintArray values,
                                                                 jbyteArray secretSeed, jbyteArray message,
                                                                 jbyteArray salt, jbyteArray publicKey,
                                                                 jbyteArray out) {
  (void)type;
  XamanUovParams params;
  XamanUovSizes sizes;
  if (!readParams(env, values, &params) || secretSeed == NULL || message == NULL || salt == NULL || out == NULL) {
    return XAMAN_UOV_INVALID;
  }
  int status = XamanUovCheck(&params, &sizes);
  if (status != XAMAN_UOV_OK) {
    return status;
  }
  if ((size_t)(*env)->GetArrayLength(env, out) != sizes.signatureBytes
      || (publicKey != NULL && (size_t)(*env)->GetArrayLength(env, publicKey) != sizes.publicKeyBytes)) {
    return XAMAN_UOV_INVALID;
  }
  buffer seed, text, saltBytes, key;
  const int copied = copyIn(env, secretSeed, &seed) & copyIn(env, message, &text) & copyIn(env, salt, &saltBytes)
                     & copyIn(env, publicKey, &key);
  uint8_t signature[XAMAN_UOV_GF256_MAX_M + XAMAN_UOV_GF256_MAX_V + XAMAN_UOV_MAX_SALT_BYTES];
  if (!copied || sizes.signatureBytes > sizeof(signature)) {
    status = copied ? XAMAN_UOV_INVALID : XAMAN_UOV_NO_MEMORY;
  } else {
    status = XamanUovSign(&params, seed.bytes, seed.length, text.bytes, text.length, saltBytes.bytes,
                          saltBytes.length, publicKey == NULL ? NULL : key.bytes, key.length, signature,
                          sizes.signatureBytes);
    if (status == XAMAN_UOV_OK) {
      (*env)->SetByteArrayRegion(env, out, 0, (jsize)sizes.signatureBytes, (const jbyte *)signature);
    }
  }
  release(&seed);
  release(&text);
  release(&saltBytes);
  release(&key);
  return status;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Uov_nativeVerify(JNIEnv *env, jclass type, jintArray values,
                                                                   jbyteArray publicKey, jbyteArray message,
                                                                   jbyteArray signature) {
  (void)type;
  XamanUovParams params;
  if (!readParams(env, values, &params) || publicKey == NULL || message == NULL || signature == NULL) {
    return XAMAN_UOV_INVALID;
  }
  buffer key, text, sig;
  const int copied = copyIn(env, publicKey, &key) & copyIn(env, message, &text) & copyIn(env, signature, &sig);
  int status = XAMAN_UOV_NO_MEMORY;
  if (copied) {
    // an empty signature has no bytes to point at: the engine refuses the length before it reads the pointer
    static const uint8_t none = 0;
    status = XamanUovVerify(&params, key.bytes, key.length, text.bytes, text.length,
                            sig.bytes == NULL ? &none : sig.bytes, sig.length);
  }
  release(&key);
  release(&text);
  release(&sig);
  return status;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Uov_nativeXof(JNIEnv *env, jclass type, jint bits,
                                                                jbyteArray input, jbyteArray out) {
  (void)type;
  if (bits < 0 || input == NULL || out == NULL) {
    return XAMAN_UOV_INVALID;
  }
  const jsize length = (*env)->GetArrayLength(env, out);
  if (length <= 0 || (size_t)length > XAMAN_XOF_MAX_OUTPUT_BYTES) {
    return XAMAN_UOV_INVALID;
  }
  buffer data;
  if (!copyIn(env, input, &data)) {
    return XAMAN_UOV_NO_MEMORY;
  }
  int status = XAMAN_UOV_NO_MEMORY;
  uint8_t *output = (uint8_t *)malloc((size_t)length);
  if (output != NULL) {
    status = XamanXof((uint32_t)bits, data.bytes, data.length, output, (size_t)length);
    if (status == XAMAN_UOV_OK) {
      (*env)->SetByteArrayRegion(env, out, 0, length, (const jbyte *)output);
    }
    wipe(output, (size_t)length);
    free(output);
  }
  release(&data);
  return status;
}
