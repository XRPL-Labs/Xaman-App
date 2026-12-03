//
//  Secp256k1.m
//  Xaman
//

#import "Secp256k1.h"

#import <Security/Security.h>

// The headers of the libsecp256k1 copy inside the vendored Tangem SDK pod. The pod compiles and links the
// library; its headers are not public headers of the pod, so they are named by path here.
#import "../../../../../vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/Crypto/secp256k1/src/include/tangem_secp256k1.h"
#import "../../../../../vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/Crypto/secp256k1/src/include/secp256k1_ecdh.h"

@implementation XamanSecp256k1

// One context for the process, made at the first call (not at app start) and read-only after that.
+ (const secp256k1_context *)context {
  static secp256k1_context *context;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    context = secp256k1_context_create(SECP256K1_CONTEXT_SIGN | SECP256K1_CONTEXT_VERIFY);
    unsigned char seed[32];
    if (context != NULL && SecRandomCopyBytes(kSecRandomDefault, sizeof(seed), seed) == errSecSuccess) {
      // blinding of the secret-key operations, as the library recommends
      (void)secp256k1_context_randomize(context, seed);
    }
    memset_s(seed, sizeof(seed), 0, sizeof(seed));
  });
  return context;
}

+ (BOOL)isValidPrivateKey:(NSData *)privateKey {
  const secp256k1_context *context = [self context];
  if (context == NULL || privateKey.length != 32) {
    return NO;
  }
  return secp256k1_ec_seckey_verify(context, privateKey.bytes) == 1;
}

+ (BOOL)parsePublicKey:(NSData *)publicKey into:(secp256k1_pubkey *)parsed {
  const secp256k1_context *context = [self context];
  if (context == NULL) {
    return NO;
  }
  const unsigned char *bytes = publicKey.bytes;
  BOOL compressed = publicKey.length == 33 && (bytes[0] == 0x02 || bytes[0] == 0x03);
  BOOL uncompressed = publicKey.length == 65 && bytes[0] == 0x04;
  if (!compressed && !uncompressed) {
    // the library also takes the hybrid form (06 / 07): not accepted here
    return NO;
  }
  return secp256k1_ec_pubkey_parse(context, parsed, bytes, publicKey.length) == 1;
}

+ (BOOL)isValidPublicKey:(NSData *)publicKey {
  secp256k1_pubkey parsed;
  return [self parsePublicKey:publicKey into:&parsed];
}

+ (nullable NSData *)publicKeyForPrivateKey:(NSData *)privateKey compressed:(BOOL)compressed {
  if (![self isValidPrivateKey:privateKey]) {
    return nil;
  }
  const secp256k1_context *context = [self context];
  secp256k1_pubkey publicKey;
  if (secp256k1_ec_pubkey_create(context, &publicKey, privateKey.bytes) != 1) {
    return nil;
  }
  unsigned char output[65];
  size_t length = sizeof(output);
  if (secp256k1_ec_pubkey_serialize(context, output, &length, &publicKey,
                                    compressed ? SECP256K1_EC_COMPRESSED : SECP256K1_EC_UNCOMPRESSED) != 1) {
    return nil;
  }
  return [NSData dataWithBytes:output length:length];
}

// value mod n for a 32-byte big-endian value: it is below 2n, so one subtraction of n is enough
+ (void)reduceModOrder:(const unsigned char *)value into:(unsigned char *)output {
  static const unsigned char order[32] = {
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFE,
    0xBA, 0xAE, 0xDC, 0xE6, 0xAF, 0x48, 0xA0, 0x3B, 0xBF, 0xD2, 0x5E, 0x8C, 0xD0, 0x36, 0x41, 0x41,
  };
  // difference = value - n, with the borrow of the last byte: no borrow = value is n or above
  unsigned char difference[32];
  int borrow = 0;
  for (int i = 31; i >= 0; i--) {
    int d = (int)value[i] - (int)order[i] - borrow;
    borrow = d < 0 ? 1 : 0;
    difference[i] = (unsigned char)(d & 0xFF);
  }
  // constant time choice: the digest of a signature is not always public
  unsigned char mask = (unsigned char)(borrow - 1);  // 0xFF when value >= n, 0x00 when below
  for (int i = 0; i < 32; i++) {
    output[i] = (unsigned char)((difference[i] & mask) | (value[i] & (unsigned char)~mask));
  }
  memset_s(difference, sizeof(difference), 0, sizeof(difference));
}

+ (nullable NSData *)signDigest:(NSData *)digest privateKey:(NSData *)privateKey {
  if (digest.length != 32 || ![self isValidPrivateKey:privateKey]) {
    return nil;
  }
  const secp256k1_context *context = [self context];
  // RFC 6979 makes the nonce from the digest reduced mod n (bits2octets). The nonce function of the library
  // takes the 32 bytes as they are, so a digest of n or above is reduced here: the signature is for the same
  // number, and its bytes are then the same as those of the other RFC 6979 implementations.
  unsigned char message[32];
  [XamanSecp256k1 reduceModOrder:digest.bytes into:message];
  secp256k1_ecdsa_signature signature;
  // nonce function NULL = RFC 6979 (HMAC-SHA256); the result always has low S
  int signedOk = secp256k1_ecdsa_sign(context, &signature, message, privateKey.bytes, NULL, NULL);
  memset_s(message, sizeof(message), 0, sizeof(message));
  if (signedOk != 1) {
    return nil;
  }
  unsigned char output[64];
  secp256k1_ecdsa_signature_serialize_compact(context, output, &signature);
  return [NSData dataWithBytes:output length:sizeof(output)];
}

+ (BOOL)verifyDigest:(NSData *)digest signature:(NSData *)signature publicKey:(NSData *)publicKey {
  if (digest.length != 32 || signature.length != 64) {
    return NO;
  }
  secp256k1_pubkey parsedKey;
  if (![self parsePublicKey:publicKey into:&parsedKey]) {
    return NO;
  }
  const secp256k1_context *context = [self context];
  secp256k1_ecdsa_signature parsedSignature;
  // fails for r or s of n and above
  if (secp256k1_ecdsa_signature_parse_compact(context, &parsedSignature, signature.bytes) != 1) {
    return NO;
  }
  // fails for a signature with high S, and for r or s of zero
  return secp256k1_ecdsa_verify(context, &parsedSignature, digest.bytes, &parsedKey) == 1;
}

+ (nullable NSData *)sharedSecretWithPrivateKey:(NSData *)privateKey publicKey:(NSData *)publicKey {
  if (![self isValidPrivateKey:privateKey]) {
    return nil;
  }
  secp256k1_pubkey parsedKey;
  if (![self parsePublicKey:publicKey into:&parsedKey]) {
    return nil;
  }
  unsigned char output[32];
  // This copy of the library (changed by Tangem, modules/ecdh/ecdh_main_impl.h) gives the x coordinate when the
  // hash function is NULL, and SHA-256 of the compressed point for every other value: a hash function that is
  // passed here is not called. The known-answer vectors of the tests show which of the two a build gives.
  if (secp256k1_ecdh([self context], output, &parsedKey, privateKey.bytes, NULL, NULL) != 1) {
    return nil;
  }
  NSData *result = [NSData dataWithBytes:output length:sizeof(output)];
  memset_s(output, sizeof(output), 0, sizeof(output));
  return result;
}

@end
