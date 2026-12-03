//
//  Secp256k1.h
//  Xaman
//
//  secp256k1 for the crypto primitives (docs/crypto-module.md).
//  A thin layer over libsecp256k1 (Bitcoin Core, MIT licence): the copy that is compiled as part of the
//  vendored Tangem SDK pod (vendor/tangem/ios). No other copy of the library is added to the app.
//

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface XamanSecp256k1 : NSObject

/// YES for a 32-byte value from 1 to n - 1.
+ (BOOL)isValidPrivateKey:(NSData *)privateKey;

/// The public key (33 bytes compressed or 65 bytes uncompressed). nil when the private key is not valid.
+ (nullable NSData *)publicKeyForPrivateKey:(NSData *)privateKey compressed:(BOOL)compressed;

/// YES for a 33-byte (02 / 03) or 65-byte (04) point of the curve.
+ (BOOL)isValidPublicKey:(NSData *)publicKey;

/// ECDSA of a 32-byte digest: 64 bytes r | s, nonce of RFC 6979, low S. nil when the key or digest is not valid.
+ (nullable NSData *)signDigest:(NSData *)digest privateKey:(NSData *)privateKey;

/// YES only for a correct signature (64 bytes r | s) with low S. NO for every other input.
+ (BOOL)verifyDigest:(NSData *)digest signature:(NSData *)signature publicKey:(NSData *)publicKey;

/// The 32-byte x coordinate of privateKey * publicKey. nil when a key is not valid.
+ (nullable NSData *)sharedSecretWithPrivateKey:(NSData *)privateKey publicKey:(NSData *)publicKey;

@end

NS_ASSUME_NONNULL_END
