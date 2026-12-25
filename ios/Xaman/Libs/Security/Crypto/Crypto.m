//
//  Crypto.m
//  Xaman
//
//  Created by XRPL-Labs on 05/09/2022.
//

#import <CommonCrypto/CommonCryptor.h>
#import <CommonCrypto/CommonDigest.h>
#import <CommonCrypto/CommonKeyDerivation.h>

#import <Security/Security.h>

#import "Crypto.h"
#import "Mldsa.h"
#import "Xaman-Swift.h"

// The random bytes of the platform layer for the ML-DSA engine (Mldsa.h): the engine calls this function for
// the 32 random bytes of a hedged signature. The generator of the system, as for the rest of the module; a
// failure is given back to the engine, which then gives no signature.
int XamanMldsaPlatformRandom(uint8_t *out, size_t length) {
  if (out == NULL || length == 0) {
    return -1;
  }
  return SecRandomCopyBytes(kSecRandomDefault, length, out) == errSecSuccess ? 0 : -1;
}


@implementation CryptoModule

RCT_EXPORT_MODULE()

RCT_EXPORT_METHOD(hmac256:(NSString *)input key:(NSString *)key
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSError *error;
  NSData *keyData = [Crypto HexToDataWithHexString:key error:&error];
  if (error != nil) {
    reject(@"HMAC256WithData", @"Invalid hex key", error);
    return;
  }
  NSData *data = [Crypto HMAC256WithData:[input dataUsingEncoding:NSUTF8StringEncoding] key:keyData];
  if (data == nil) {
    reject(@"HMAC256WithData", @"Hash error", nil);
  } else {
    resolve([Crypto DataToHexWithData:data]);
  }
}

RCT_EXPORT_METHOD(sha1:(NSString *)input
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data = [Crypto SHA1HashWithData:[input dataUsingEncoding:NSUTF8StringEncoding]];
  if (data == nil) {
    reject(@"SHA1HashWithData", @"Hash error", nil);
  } else {
    resolve([Crypto DataToHexWithData:data]);
  }
}

RCT_EXPORT_METHOD(sha256:(NSString *)input
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data = [Crypto SHA256HashWithData:[input dataUsingEncoding:NSUTF8StringEncoding]];
  if (data == nil) {
    reject(@"SHA256HashWithData", @"Hash error", nil);
  } else {
    resolve([Crypto DataToHexWithData:data]);
  }
}

RCT_EXPORT_METHOD(sha512:(NSString *)input
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data = [Crypto SHA512HashWithData:[input dataUsingEncoding:NSUTF8StringEncoding]];
  if (data == nil) {
    reject(@"SHA512HashWithData", @"Hash error", nil);
  } else {
    resolve([Crypto DataToHexWithData:data]);
  }
}


RCT_EXPORT_METHOD(randomKey:(NSInteger)length
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSError *error;
  NSData *data = [Crypto RandomBytesWithLength:length error:&error];
  if (data == nil) {
    reject(@"RandomBytesWithLength", @"Random error", error);
  } else {
    resolve([Crypto DataToHexWithData:data]);
  }
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(randomKeySync:(NSInteger)length) {
  NSError *error;
  NSData *data = [Crypto RandomBytesWithLength:length error:&error];
  if (data == nil) {
    return nil;
  } else {
    return [Crypto DataToHexWithData:data];
  }
}


#pragma mark - Crypto primitives (docs/crypto-module.md)

// Nothing below runs until JS calls one of these methods. The work is in CryptoPrimitives.swift.
// A failure rejects with code = the stable value (INVALID_INPUT, INVALID_KEY, NOT_SUPPORTED, DECRYPT_FAILED,
// OPERATION_FAILED) and the NSError of CryptoPrimitives: its userInfo holds the native facts for JS.

// One serial queue for the key derivation functions, the UOV functions and the ML-DSA engine: a key derivation
// or a UOV call can take seconds, an ML-DSA call uses up to 200 KiB of stack, and the method queue of this
// module also serves the hash calls of the app. Made at the first call.
static dispatch_queue_t XamanCryptoHeavyQueue(void) {
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    queue = dispatch_queue_create("app.xaman.crypto.kdf", DISPATCH_QUEUE_SERIAL);
  });
  return queue;
}

static void XamanCryptoPerform(NSString *operation, NSDictionary *params,
                               RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject) {
  // A call from JS with an argument missing (the JS layer refuses that; a direct call of the native method can
  // do it) arrives with shifted arguments: the blocks can be nil and params can be a block. Nothing to answer.
  if (resolve == nil || reject == nil) {
    return;
  }
  if (params != nil && ![params isKindOfClass:[NSDictionary class]]) {
    params = nil;
  }
  dispatch_block_t work = ^{
    NSError *error = nil;
    id result = [CryptoPrimitives perform:operation params:params error:&error];
    if (result == nil || error != nil) {
      NSString *code = [error.userInfo[@"code"] isKindOfClass:[NSString class]] ? error.userInfo[@"code"] : @"OPERATION_FAILED";
      reject(code, error.localizedDescription ?: @"failed", error);
    } else {
      resolve(result);
    }
  };
  if ([CryptoPrimitives isHeavy:operation]) {
    dispatch_async(XamanCryptoHeavyQueue(), work);
  } else {
    work();
  }
}

RCT_EXPORT_METHOD(getCapabilities:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if (resolve == nil) {
    return;
  }
  resolve([CryptoPrimitives capabilities]);
}

#define XAMAN_CRYPTO_PRIMITIVE(name)                                                   \
  RCT_EXPORT_METHOD(name:(NSDictionary *)params                                        \
                    resolver:(RCTPromiseResolveBlock)resolve                           \
                    rejecter:(RCTPromiseRejectBlock)reject) {                          \
    XamanCryptoPerform(@#name, params, resolve, reject);                               \
  }

XAMAN_CRYPTO_PRIMITIVE(randomBytes)

// The blocking form of randomBytes, for crypto.getRandomValues in JS (that function has no promise).
// Returns the bytes as text (hex or base64), or nil (null in JS) for a parameter that is not valid and for a
// failure of the system generator: never a shorter or empty text for a length above 0.
// The callers are the JS functions of the app (global.ts, cryptoPrimitives.ts): they always give exactly two
// values, a number and a text. Keep it so: a Release build of React Native does not check the number of
// arguments of a call (one argument: the second value is not defined; three: the app stops).
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(randomBytesSync:(id)length encoding:(id)encoding) {
  return [CryptoPrimitives randomBytesTextOrNil:length encoding:encoding];
}

XAMAN_CRYPTO_PRIMITIVE(digest)
XAMAN_CRYPTO_PRIMITIVE(hmac)
XAMAN_CRYPTO_PRIMITIVE(aesEncrypt)
XAMAN_CRYPTO_PRIMITIVE(aesDecrypt)
XAMAN_CRYPTO_PRIMITIVE(pbkdf2)
XAMAN_CRYPTO_PRIMITIVE(hkdf)
XAMAN_CRYPTO_PRIMITIVE(scrypt)
XAMAN_CRYPTO_PRIMITIVE(argon2id)
XAMAN_CRYPTO_PRIMITIVE(generateKeyPair)
XAMAN_CRYPTO_PRIMITIVE(getPublicKey)
XAMAN_CRYPTO_PRIMITIVE(sign)
XAMAN_CRYPTO_PRIMITIVE(verify)
XAMAN_CRYPTO_PRIMITIVE(keyAgreement)
XAMAN_CRYPTO_PRIMITIVE(kemEncapsulate)
XAMAN_CRYPTO_PRIMITIVE(kemDecapsulate)
XAMAN_CRYPTO_PRIMITIVE(xof)
XAMAN_CRYPTO_PRIMITIVE(uovPublicKey)
XAMAN_CRYPTO_PRIMITIVE(uovSign)
XAMAN_CRYPTO_PRIMITIVE(uovVerify)
XAMAN_CRYPTO_PRIMITIVE(mldsaPublicKey)
XAMAN_CRYPTO_PRIMITIVE(mldsaSign)
XAMAN_CRYPTO_PRIMITIVE(mldsaVerify)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

@end

