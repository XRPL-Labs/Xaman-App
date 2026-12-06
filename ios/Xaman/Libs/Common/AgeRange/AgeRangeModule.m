//
//  AgeRangeModule.m
//  Xaman
//
//  The age range of the user for JS: isAvailable, requestAgeRange. The work is in AgeRange.swift, see
//  docs/age-range.md.
//  React Native makes this module on the first JS call; it has no constants, no set-up and no events. Nothing
//  of it runs before that call.
//
//  requestAgeRange resolves { status: "shared" | "declined" | "notAvailable", ... } and rejects with an error
//  value as its code (INVALID_OPTIONS, IN_PROGRESS, NO_SCREEN, NETWORK, FAILED).
//

#import "AgeRangeModule.h"
#import "Xaman-Swift.h"

@implementation XamanAgeRangeModule

// The JS name. The class names have the prefix of the app.
RCT_EXPORT_MODULE(AgeRangeModule);

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_EXPORT_METHOD(isAvailable:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([XamanAgeRange isAvailable]));
}

// options: { ageGates: number[] }, one to three ages. Without ageGates: the one age 18.
RCT_EXPORT_METHOD(requestAgeRange:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [XamanAgeRange request:options
              completion:^(NSDictionary *result, NSString *code, NSString *message) {
    if (result != nil) {
      resolve(result);
      return;
    }
    reject(code ?: @"FAILED", message, nil);
  }];
}

@end
