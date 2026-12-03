//
// The JNI layer of libxamancrypto.so for libs.security.crypto.Mldsa: the ML-DSA engine of Mldsa.c.
// Every function gives the result value of the engine (Mldsa.h: 0 = OK); the Java code makes the error for JS.
// A Java exception is never thrown from here. No function writes a log line.
//
// Every length is checked against the limits of Mldsa.h before a byte of a Java array is copied; the engine
// checks all of them again. Each copy of an input is wiped before its memory is given back.
//

#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "Mldsa.h"

// The random bytes of the platform layer for the engine (Mldsa.h): java.security.SecureRandom, the generator
// that the rest of the module uses. The engine calls this function on the thread of the JNI call that is in
// progress (a thread of the Java VM), so the VM gives the JNIEnv of that thread. The VM pointer is the same
// for the whole process; nativeSign stores it before it calls the engine. (No thread-local variable: on
// Android below API 29 that needs the emulated TLS of the compiler, with one more exported symbol.)
// Every failure (no VM, no JNIEnv, an exception, a missing class) is given back to the engine, which then
// gives no signature: there is no other source.
static JavaVM *javaVm = NULL;

static void wipe(void *pointer, size_t length);

int XamanMldsaPlatformRandom(uint8_t *out, size_t length) {
  JavaVM *vm = javaVm;
  JNIEnv *env = NULL;
  if (vm == NULL || out == NULL || length == 0 || length > 1024
      || (*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK || env == NULL) {
    return -1;
  }
  int status = -1;
  jclass type = (*env)->FindClass(env, "java/security/SecureRandom");
  jmethodID constructor = type == NULL ? NULL : (*env)->GetMethodID(env, type, "<init>", "()V");
  jmethodID nextBytes = type == NULL ? NULL : (*env)->GetMethodID(env, type, "nextBytes", "([B)V");
  jobject generator = (constructor == NULL || nextBytes == NULL) ? NULL : (*env)->NewObject(env, type, constructor);
  jbyteArray bytes = generator == NULL ? NULL : (*env)->NewByteArray(env, (jsize)length);
  if (bytes != NULL) {
    (*env)->CallVoidMethod(env, generator, nextBytes, bytes);
    if (!(*env)->ExceptionCheck(env)) {
      (*env)->GetByteArrayRegion(env, bytes, 0, (jsize)length, (jbyte *)out);
      status = (*env)->ExceptionCheck(env) ? -1 : 0;
      // the Java array held the random bytes: zeros before it goes back to the collector
      uint8_t zeros[64] = {0};
      for (size_t at = 0; at < length; at += sizeof(zeros)) {
        const size_t part = length - at < sizeof(zeros) ? length - at : sizeof(zeros);
        (*env)->SetByteArrayRegion(env, bytes, (jsize)at, (jsize)part, (const jbyte *)zeros);
      }
    }
  }
  if ((*env)->ExceptionCheck(env)) {
    (*env)->ExceptionClear(env);
    status = -1;
  }
  if (status != 0) {
    wipe(out, length);
  }
  if (bytes != NULL) (*env)->DeleteLocalRef(env, bytes);
  if (generator != NULL) (*env)->DeleteLocalRef(env, generator);
  if (type != NULL) (*env)->DeleteLocalRef(env, type);
  return status;
}

static void wipe(void *pointer, size_t length) {
  volatile uint8_t *p = (volatile uint8_t *)pointer;
  while (length--) {
    *p++ = 0;
  }
}

typedef struct {
  uint8_t *bytes;
  size_t length;
} buffer;

// The length of a Java byte array that is not null and has at most `most` bytes, or -1.
static jsize lengthOf(JNIEnv *env, jbyteArray array, size_t most) {
  if (array == NULL) {
    return -1;
  }
  const jsize length = (*env)->GetArrayLength(env, array);
  return (length < 0 || (size_t)length > most) ? -1 : length;
}

// A copy of a Java byte array of `length` bytes (checked before). Returns 0 when malloc failed.
static int copyIn(JNIEnv *env, jbyteArray array, jsize length, buffer *out) {
  out->bytes = NULL;
  out->length = 0;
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
  b->length = 0;
}

// The request of the engine from the values of Java. The numbers are checked by the engine.
static XamanMldsaRequest requestOf(jint parameterSet, jint mode, jint preHash, const buffer *context,
                                   const buffer *message) {
  XamanMldsaRequest request;
  memset(&request, 0, sizeof(request));
  request.parameterSet = (uint32_t)parameterSet;
  request.mode = (uint32_t)mode;
  request.preHash = (uint32_t)preHash;
  request.context = context->bytes;
  request.contextLength = context->length;
  request.message = message->bytes;
  request.messageLength = message->length;
  return request;
}

JNIEXPORT jstring JNICALL Java_libs_security_crypto_Mldsa_nativeEngine(JNIEnv *env, jclass type) {
  (void)type;
  return (*env)->NewStringUTF(env, XamanMldsaEngine());
}

// sizes: int[3] = public key bytes, secret key bytes, signature bytes
JNIEXPORT jint JNICALL Java_libs_security_crypto_Mldsa_nativeSizes(JNIEnv *env, jclass type, jint parameterSet,
                                                                    jintArray sizes) {
  (void)type;
  XamanMldsaSizes result;
  if (parameterSet < 0 || sizes == NULL || (*env)->GetArrayLength(env, sizes) != 3) {
    return XAMAN_MLDSA_INVALID;
  }
  const int status = XamanMldsaGetSizes((uint32_t)parameterSet, &result);
  if (status == XAMAN_MLDSA_OK) {
    const jint out[3] = {(jint)result.publicKeyBytes, (jint)result.secretKeyBytes, (jint)result.signatureBytes};
    (*env)->SetIntArrayRegion(env, sizes, 0, 3, out);
  }
  return status;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Mldsa_nativeDigestBytes(JNIEnv *env, jclass type, jint preHash) {
  (void)env;
  (void)type;
  return preHash < 0 ? 0 : (jint)XamanMldsaDigestBytes((uint32_t)preHash);
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Mldsa_nativePublicKey(JNIEnv *env, jclass type, jint parameterSet,
                                                                        jint keyForm, jbyteArray key,
                                                                        jbyteArray out) {
  (void)type;
  XamanMldsaSizes sizes;
  if (parameterSet < 0 || keyForm < 0 || XamanMldsaGetSizes((uint32_t)parameterSet, &sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  const jsize keyLength = lengthOf(env, key, XAMAN_MLDSA_MAX_SECRET_KEY_BYTES);
  if (keyLength <= 0 || lengthOf(env, out, sizes.publicKeyBytes) != (jsize)sizes.publicKeyBytes) {
    return XAMAN_MLDSA_INVALID;
  }
  buffer keyCopy;
  if (!copyIn(env, key, keyLength, &keyCopy)) {
    return XAMAN_MLDSA_FAILED;
  }
  uint8_t publicKey[XAMAN_MLDSA_MAX_PUBLIC_KEY_BYTES];
  const int status = XamanMldsaPublicKey((uint32_t)parameterSet, (uint32_t)keyForm, keyCopy.bytes, keyCopy.length,
                                         publicKey, sizes.publicKeyBytes);
  release(&keyCopy);
  if (status == XAMAN_MLDSA_OK) {
    (*env)->SetByteArrayRegion(env, out, 0, (jsize)sizes.publicKeyBytes, (const jbyte *)publicKey);
  }
  return status;
}

// The checks and the copies that sign and verify share. Returns XAMAN_MLDSA_OK with the two copies made.
static int messageIn(JNIEnv *env, jbyteArray context, jbyteArray message, buffer *contextCopy,
                     buffer *messageCopy) {
  const jsize contextLength = lengthOf(env, context, XAMAN_MLDSA_MAX_CONTEXT_BYTES);
  const jsize messageLength = lengthOf(env, message, XAMAN_MLDSA_MAX_MESSAGE_BYTES);
  if (contextLength < 0 || messageLength < 0) {
    return XAMAN_MLDSA_INVALID;
  }
  if (!copyIn(env, context, contextLength, contextCopy)) {
    return XAMAN_MLDSA_FAILED;
  }
  if (!copyIn(env, message, messageLength, messageCopy)) {
    release(contextCopy);
    return XAMAN_MLDSA_FAILED;
  }
  return XAMAN_MLDSA_OK;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Mldsa_nativeSign(JNIEnv *env, jclass type, jint parameterSet,
                                                                   jint mode, jint preHash, jbyteArray context,
                                                                   jbyteArray message, jint keyForm, jbyteArray key,
                                                                   jboolean deterministic, jbyteArray out) {
  (void)type;
  XamanMldsaSizes sizes;
  if (parameterSet < 0 || mode < 0 || preHash < 0 || keyForm < 0
      || XamanMldsaGetSizes((uint32_t)parameterSet, &sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  const jsize keyLength = lengthOf(env, key, XAMAN_MLDSA_MAX_SECRET_KEY_BYTES);
  if (keyLength <= 0 || lengthOf(env, out, sizes.signatureBytes) != (jsize)sizes.signatureBytes) {
    return XAMAN_MLDSA_INVALID;
  }
  buffer contextCopy, messageCopy, keyCopy;
  int status = messageIn(env, context, message, &contextCopy, &messageCopy);
  if (status != XAMAN_MLDSA_OK) {
    return status;
  }
  if (!copyIn(env, key, keyLength, &keyCopy)) {
    release(&contextCopy);
    release(&messageCopy);
    return XAMAN_MLDSA_FAILED;
  }
  const XamanMldsaRequest request = requestOf(parameterSet, mode, preHash, &contextCopy, &messageCopy);
  uint8_t signature[XAMAN_MLDSA_MAX_SIGNATURE_BYTES];
  if (javaVm == NULL) {
    JavaVM *vm = NULL;
    if ((*env)->GetJavaVM(env, &vm) == JNI_OK) {
      javaVm = vm;
    }
  }
  status = XamanMldsaSign(&request, (uint32_t)keyForm, keyCopy.bytes, keyCopy.length, deterministic ? 1 : 0,
                          signature, sizes.signatureBytes);
  release(&keyCopy);
  release(&contextCopy);
  release(&messageCopy);
  if (status == XAMAN_MLDSA_OK) {
    (*env)->SetByteArrayRegion(env, out, 0, (jsize)sizes.signatureBytes, (const jbyte *)signature);
  }
  return status;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_Mldsa_nativeVerify(JNIEnv *env, jclass type, jint parameterSet,
                                                                     jint mode, jint preHash, jbyteArray context,
                                                                     jbyteArray message, jbyteArray publicKey,
                                                                     jbyteArray signature) {
  (void)type;
  XamanMldsaSizes sizes;
  if (parameterSet < 0 || mode < 0 || preHash < 0 || signature == NULL
      || XamanMldsaGetSizes((uint32_t)parameterSet, &sizes) != XAMAN_MLDSA_OK) {
    return XAMAN_MLDSA_INVALID;
  }
  if (lengthOf(env, publicKey, sizes.publicKeyBytes) != (jsize)sizes.publicKeyBytes) {
    return XAMAN_MLDSA_INVALID;
  }
  buffer contextCopy, messageCopy, keyCopy, signatureCopy;
  int status = messageIn(env, context, message, &contextCopy, &messageCopy);
  if (status != XAMAN_MLDSA_OK) {
    return status;
  }
  // a signature of another length is not valid: the engine gets its length and no byte of it
  const jsize signatureLength = (*env)->GetArrayLength(env, signature);
  const int sized = signatureLength == (jsize)sizes.signatureBytes;
  if (!copyIn(env, publicKey, (jsize)sizes.publicKeyBytes, &keyCopy)) {
    release(&contextCopy);
    release(&messageCopy);
    return XAMAN_MLDSA_FAILED;
  }
  if (!copyIn(env, signature, sized ? signatureLength : 0, &signatureCopy)) {
    release(&contextCopy);
    release(&messageCopy);
    release(&keyCopy);
    return XAMAN_MLDSA_FAILED;
  }
  const XamanMldsaRequest request = requestOf(parameterSet, mode, preHash, &contextCopy, &messageCopy);
  static const uint8_t none = 0;
  status = XamanMldsaVerify(&request, keyCopy.bytes, keyCopy.length, sized ? signatureCopy.bytes : &none,
                            sized ? signatureCopy.length : (size_t)(signatureLength == 0 ? 0 : sizes.signatureBytes + 1));
  release(&keyCopy);
  release(&signatureCopy);
  release(&contextCopy);
  release(&messageCopy);
  return status;
}

#if defined(XAMAN_MLDSA_TEST_HOOKS)

// TEST BUILDS ONLY: the host library of the JVM unit tests (scripts/crypto-vectors/build-uov-host-library.sh).
// The class libs.security.crypto.MldsaTestHooks is in the test sources of the app module, not in the app.

JNIEXPORT jint JNICALL Java_libs_security_crypto_MldsaTestHooks_nativeSignWithRandom(
    JNIEnv *env, jclass type, jint parameterSet, jint mode, jint preHash, jbyteArray context, jbyteArray message,
    jint keyForm, jbyteArray key, jbyteArray rnd, jbyteArray out) {
  (void)type;
  XamanMldsaSizes sizes;
  if (XamanMldsaGetSizes((uint32_t)parameterSet, &sizes) != XAMAN_MLDSA_OK || lengthOf(env, rnd, 32) != 32
      || lengthOf(env, out, sizes.signatureBytes) != (jsize)sizes.signatureBytes) {
    return XAMAN_MLDSA_INVALID;
  }
  const jsize keyLength = lengthOf(env, key, XAMAN_MLDSA_MAX_SECRET_KEY_BYTES);
  if (keyLength <= 0) {
    return XAMAN_MLDSA_INVALID;
  }
  buffer contextCopy, messageCopy, keyCopy, rndCopy;
  int status = messageIn(env, context, message, &contextCopy, &messageCopy);
  if (status != XAMAN_MLDSA_OK) {
    return status;
  }
  if (!copyIn(env, key, keyLength, &keyCopy) || !copyIn(env, rnd, 32, &rndCopy)) {
    return XAMAN_MLDSA_FAILED;
  }
  const XamanMldsaRequest request = requestOf(parameterSet, mode, preHash, &contextCopy, &messageCopy);
  uint8_t signature[XAMAN_MLDSA_MAX_SIGNATURE_BYTES];
  status = XamanMldsaSignWithRandomForTests(&request, (uint32_t)keyForm, keyCopy.bytes, keyCopy.length, rndCopy.bytes,
                                            signature, sizes.signatureBytes);
  release(&keyCopy);
  release(&rndCopy);
  release(&contextCopy);
  release(&messageCopy);
  if (status == XAMAN_MLDSA_OK) {
    (*env)->SetByteArrayRegion(env, out, 0, (jsize)sizes.signatureBytes, (const jbyte *)signature);
  }
  return status;
}

JNIEXPORT jint JNICALL Java_libs_security_crypto_MldsaTestHooks_nativeKeyPair(JNIEnv *env, jclass type,
                                                                               jint parameterSet, jbyteArray seed,
                                                                               jbyteArray publicKey,
                                                                               jbyteArray secretKey) {
  (void)type;
  XamanMldsaSizes sizes;
  uint8_t seedBytes[32], pk[XAMAN_MLDSA_MAX_PUBLIC_KEY_BYTES], sk[XAMAN_MLDSA_MAX_SECRET_KEY_BYTES];
  if (XamanMldsaGetSizes((uint32_t)parameterSet, &sizes) != XAMAN_MLDSA_OK || lengthOf(env, seed, 32) != 32
      || lengthOf(env, publicKey, sizes.publicKeyBytes) != (jsize)sizes.publicKeyBytes
      || lengthOf(env, secretKey, sizes.secretKeyBytes) != (jsize)sizes.secretKeyBytes) {
    return XAMAN_MLDSA_INVALID;
  }
  (*env)->GetByteArrayRegion(env, seed, 0, 32, (jbyte *)seedBytes);
  const int status = XamanMldsaKeyPairForTests((uint32_t)parameterSet, seedBytes, pk, sizes.publicKeyBytes, sk,
                                               sizes.secretKeyBytes);
  if (status == XAMAN_MLDSA_OK) {
    (*env)->SetByteArrayRegion(env, publicKey, 0, (jsize)sizes.publicKeyBytes, (const jbyte *)pk);
    (*env)->SetByteArrayRegion(env, secretKey, 0, (jsize)sizes.secretKeyBytes, (const jbyte *)sk);
  }
  wipe(seedBytes, sizeof(seedBytes));
  wipe(sk, sizeof(sk));
  return status;
}

#endif /* XAMAN_MLDSA_TEST_HOOKS */
