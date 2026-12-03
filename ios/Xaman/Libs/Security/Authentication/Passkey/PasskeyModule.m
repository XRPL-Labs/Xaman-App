//
//  PasskeyModule.m
//  Xaman
//
//  Passkeys for JS: isSupported, isPrfSupported, isLargeBlobSupported, create, get, cancel. The work is in
//  Passkey.swift.
//  React Native makes this module on the first JS call; it has no constants and no set-up.
//
//  A rejection has the error value as its code. When the system gave the error, its raw values are in
//  userInfo (the shape is in docs/passkeys.md), so that JS can correct the error value. When the module itself
//  ended the request (cancel, the time limit), userInfo has endedBy "module" and JS keeps the value.
//

#import "PasskeyModule.h"
#import "Xaman-Swift.h"

static NSString *const PasskeyRawErrorDomain = @"PasskeyModule";

@implementation PasskeyModule

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

// A reload of JS ends this module instance. A request that this instance started then has nobody to answer: its
// sheet is closed and the request is ended (within 1 second), so that the new JS is not blocked by it. A request
// of another instance (the new JS) is not touched.
- (void)invalidate {
  [Passkey invalidate:self];
}

static void PasskeyFinish(RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject,
                          NSString *response, NSString *code, NSString *message, NSDictionary *native) {
  if (response != nil) {
    resolve(response);
    return;
  }
  NSError *error = native != nil ? [NSError errorWithDomain:PasskeyRawErrorDomain code:0 userInfo:native] : nil;
  reject(code ?: @"FAILED", message, error);
}

RCT_EXPORT_METHOD(isSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([Passkey isSupported]));
}

RCT_EXPORT_METHOD(isPrfSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([Passkey isPrfSupported]));
}

RCT_EXPORT_METHOD(isLargeBlobSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([Passkey isLargeBlobSupported]));
}

// options: { force: boolean }. "force" is for Android 9 to 13; iOS can always close its sheet.
// Resolves "ENDED" or "NOTHING_OPEN".
RCT_EXPORT_METHOD(cancel:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey cancel:^(NSString *result) {
    resolve(result);
  }];
}

RCT_EXPORT_METHOD(create:(NSString *)requestJson
                  settings:(NSDictionary *)settings
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey create:requestJson ?: @""
         settings:settings
            owner:self
       completion:^(NSString *response, NSString *code, NSString *message, NSDictionary *native) {
    PasskeyFinish(resolve, reject, response, code, message, native);
  }];
}

RCT_EXPORT_METHOD(get:(NSString *)requestJson
                  settings:(NSDictionary *)settings
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey get:requestJson ?: @""
      settings:settings
         owner:self
    completion:^(NSString *response, NSString *code, NSString *message, NSDictionary *native) {
    PasskeyFinish(resolve, reject, response, code, message, native);
  }];
}

@end
