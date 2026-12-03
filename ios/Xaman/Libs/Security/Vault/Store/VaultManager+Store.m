//
//  VaultManager+Store.m
//  Xaman
//
//  The methods of the secure key-value store and of the hardware-bound keys that VaultManagerModule exports to
//  JS (docs/vault-store.md). The work is in VaultStore.swift; the vault code in VaultManager.m is not used here.
//
//  Nothing here runs until JS calls one of these methods. A failure rejects with code = the stable value
//  (INVALID_INPUT, NOT_FOUND, ALREADY_EXISTS, NOT_SUPPORTED, AUTH_CANCELLED, AUTH_FAILED, AUTH_NOT_AVAILABLE,
//  OPERATION_FAILED) and the NSError of VaultStore: its userInfo holds the native facts for JS.
//

#import "VaultManager.h"

#import "Xaman-Swift.h"

// One serial queue for the store: a read of an item that needs authentication waits for the user, and the
// method queue of the vault module must stay free for the vault calls. Made at the first call.
static dispatch_queue_t XamanVaultStoreQueue(void) {
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    queue = dispatch_queue_create("app.xaman.vaultstore", DISPATCH_QUEUE_SERIAL);
  });
  return queue;
}

static void XamanVaultStorePerform(NSString *operation, NSArray *arguments,
                                   RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject) {
  dispatch_async(XamanVaultStoreQueue(), ^{
    NSError *error = nil;
    id result = [VaultStore perform:operation arguments:arguments error:&error];
    if (result == nil || error != nil) {
      NSString *code = [error.userInfo[@"code"] isKindOfClass:[NSString class]] ? error.userInfo[@"code"] : @"OPERATION_FAILED";
      reject(code, error.localizedDescription ?: @"failed", error);
    } else {
      // NSNull: no item / no key with this name
      resolve(result == [NSNull null] ? nil : result);
    }
  });
}

#define XAMAN_ARGUMENT(value) ((value) ?: (id)[NSNull null])

@implementation VaultManagerModule (Store)

RCT_EXPORT_METHOD(storeGetInfo:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"storeGetInfo", @[], resolve, reject);
}

RCT_EXPORT_METHOD(storeSetItem:(NSString *)key
                  value:(NSString *)value
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"storeSetItem", @[XAMAN_ARGUMENT(key), XAMAN_ARGUMENT(value), XAMAN_ARGUMENT(options)], resolve, reject);
}

RCT_EXPORT_METHOD(storeGetItem:(NSString *)key
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"storeGetItem", @[XAMAN_ARGUMENT(key), XAMAN_ARGUMENT(options)], resolve, reject);
}

RCT_EXPORT_METHOD(storeRemoveItem:(NSString *)key
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"storeRemoveItem", @[XAMAN_ARGUMENT(key)], resolve, reject);
}

RCT_EXPORT_METHOD(storeHasItem:(NSString *)key
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"storeHasItem", @[XAMAN_ARGUMENT(key)], resolve, reject);
}

RCT_EXPORT_METHOD(storeListKeys:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"storeListKeys", @[], resolve, reject);
}

RCT_EXPORT_METHOD(hardwareKeyCreate:(NSString *)keyId
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"hardwareKeyCreate", @[XAMAN_ARGUMENT(keyId), XAMAN_ARGUMENT(options)], resolve, reject);
}

RCT_EXPORT_METHOD(hardwareKeyGetInfo:(NSString *)keyId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"hardwareKeyGetInfo", @[XAMAN_ARGUMENT(keyId)], resolve, reject);
}

RCT_EXPORT_METHOD(hardwareKeySign:(NSString *)keyId
                  data:(NSString *)data
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"hardwareKeySign", @[XAMAN_ARGUMENT(keyId), XAMAN_ARGUMENT(data), XAMAN_ARGUMENT(options)], resolve, reject);
}

RCT_EXPORT_METHOD(hardwareKeyAgreement:(NSString *)keyId
                  publicKey:(NSString *)publicKey
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"hardwareKeyAgreement", @[XAMAN_ARGUMENT(keyId), XAMAN_ARGUMENT(publicKey), XAMAN_ARGUMENT(options)], resolve, reject);
}

RCT_EXPORT_METHOD(hardwareKeyDelete:(NSString *)keyId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"hardwareKeyDelete", @[XAMAN_ARGUMENT(keyId)], resolve, reject);
}

RCT_EXPORT_METHOD(hardwareKeyList:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  XamanVaultStorePerform(@"hardwareKeyList", @[], resolve, reject);
}

@end
