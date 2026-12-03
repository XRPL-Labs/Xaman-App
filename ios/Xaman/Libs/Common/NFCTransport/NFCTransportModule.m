//
//  NFCTransportModule.m
//  Xaman
//
//  NFC for JS: session, command APDUs, NDEF. The work is in NFCTransport.swift, see docs/nfc-transport.md.
//  React Native makes this module on the first JS call; it has no constants and no set-up.
//

#import <React/RCTBridge.h>

#import "NFCTransportModule.h"
#import "Xaman-Swift.h"

static NSString *const kNFCTransportEvent = @"NFCTransportEvent";

@implementation XamanNFCTransportModule {
  BOOL _hasListeners;
  BOOL _attached;
}

// The JS name. The class name has the prefix of the app: `NFC` is the prefix of Core NFC.
RCT_EXPORT_MODULE(NFCTransportModule);

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (NSArray<NSString *> *)supportedEvents {
  return @[kNFCTransportEvent];
}

- (void)startObserving {
  _hasListeners = YES;
}

- (void)stopObserving {
  _hasListeners = NO;
}

- (void)invalidate {
  // a reload: end the session of this module instance. Do not make the transport object for it.
  if (_attached) {
    _attached = NO;
    [[XamanNFCTransport shared] detachWithOwner:self];
  }
  [super invalidate];
}

// The Tangem module of this bridge when React Native has made it; nil when it was never used;
// NSNull when that cannot be told.
- (id)tangemModule {
  RCTBridge *bridge = self.bridge;
  Class moduleClass = NSClassFromString(@"RNTangemSdk");
  if (moduleClass == nil) {
    return nil;
  }
  if (bridge == nil) {
    return [NSNull null];
  }
  if (![bridge moduleIsInitialized:moduleClass]) {
    return nil;
  }
  return [bridge moduleForName:@"RNTangemSdk" lazilyLoadIfNecessary:NO] ?: [NSNull null];
}

- (XamanNFCTransport *)transport {
  XamanNFCTransport *transport = [XamanNFCTransport shared];
  if (!_attached) {
    _attached = YES;
    __weak XamanNFCTransportModule *weakSelf = self;
    [transport attachWithOwner:self eventSink:^(NSDictionary<NSString *, id> *event) {
      XamanNFCTransportModule *strongSelf = weakSelf;
      if (strongSelf != nil && strongSelf->_hasListeners) {
        [strongSelf sendEventWithName:kNFCTransportEvent body:event];
      }
    } tangemModuleProvider:^id {
      return [weakSelf tangemModule];
    }];
  }
  return transport;
}

// One form for all results: the value, or (code, message, facts). The facts go to JS as `userInfo`.
static void (^NFCTransportCompletion(RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject))(NSDictionary *, NSString *, NSString *, NSDictionary *) {
  return ^(NSDictionary *result, NSString *code, NSString *message, NSDictionary *facts) {
    if (result != nil) {
      resolve(result);
    } else {
      reject(code ?: @"NATIVE_ERROR", message ?: @"", [NSError errorWithDomain:@"NFCTransport" code:0 userInfo:facts ?: @{}]);
    }
  };
}

RCT_EXPORT_METHOD(getStatus:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] getStatus:NFCTransportCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(startSession:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] startSession:options ?: @{} completion:NFCTransportCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(transceive:(NSString *)apdu
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] transceive:apdu ?: @"" completion:NFCTransportCompletion(resolve, reject)];
}

// Blocking: the JS thread waits for the tag. For protocol code written for a synchronous transport.
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(transceiveSync:(NSString *)apdu)
{
  return [[self transport] transceiveSync:apdu ?: @""];
}

RCT_EXPORT_METHOD(setMessage:(NSString *)text
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] setMessage:text ?: @"" completion:^(NSDictionary *result, NSString *code, NSString *message, NSDictionary *facts) {
    if (result != nil) {
      resolve(@YES);
    } else {
      NFCTransportCompletion(resolve, reject)(nil, code, message, facts);
    }
  }];
}

RCT_EXPORT_METHOD(restartPolling:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] restartPolling:NFCTransportCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(endSession:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] endSession:options ?: @{} completion:NFCTransportCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(ndefRead:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] ndefRead:NFCTransportCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(ndefWrite:(NSArray *)records
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self transport] ndefWrite:records ?: @[] completion:NFCTransportCompletion(resolve, reject)];
}

@end
