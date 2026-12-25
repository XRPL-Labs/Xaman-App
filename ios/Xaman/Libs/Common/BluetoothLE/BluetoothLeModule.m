//
//  BluetoothLeModule.m
//  Xaman
//
//  Bluetooth LE for JS: state, permission, central role, peripheral role. The work is in BluetoothLe.swift,
//  see docs/bluetooth-le.md.
//  React Native makes this module on the first JS call; it has no constants and no set-up. The Swift object
//  with the rules is made at the first method call, and the Core Bluetooth managers later still (a manager
//  shows the permission question of iOS when it is made).
//

#import "BluetoothLeModule.h"
#import "Xaman-Swift.h"

static NSString *const kBluetoothLeEvent = @"BluetoothLeEvent";

@implementation XamanBluetoothLeModule {
  BOOL _hasListeners;
  BOOL _invalidated;
  // One object for each module object: a reload ends this one and cannot touch the one of the new JS.
  XamanBluetoothLe *_core;
  NSLock *_coreLock;
}

// The JS name. The class names have the prefix of the app.
RCT_EXPORT_MODULE(BluetoothLeModule);

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (instancetype)init {
  if (self = [super init]) {
    _coreLock = [NSLock new];
  }
  return self;
}

- (NSArray<NSString *> *)supportedEvents {
  return @[kBluetoothLeEvent];
}

- (void)startObserving {
  _hasListeners = YES;
}

- (void)stopObserving {
  _hasListeners = NO;
}

- (void)invalidate {
  // A reload: end everything this module object started. Do not make the Swift object for it. The object
  // stays: a call that still comes for this module object gets STOPPED from it and starts nothing.
  [_coreLock lock];
  _invalidated = YES;
  XamanBluetoothLe *core = _core;
  [_coreLock unlock];
  [core invalidate];
  [super invalidate];
}

- (XamanBluetoothLe *)core {
  [_coreLock lock];
  if (_core == nil) {
    _core = [XamanBluetoothLe new];
    __weak XamanBluetoothLeModule *weakSelf = self;
    [_core setEventSink:^(NSDictionary<NSString *, id> *event) {
      XamanBluetoothLeModule *strongSelf = weakSelf;
      if (strongSelf != nil && strongSelf->_hasListeners) {
        [strongSelf sendEventWithName:kBluetoothLeEvent body:event];
      }
    }];
    if (_invalidated) {
      [_core invalidate];
    }
  }
  XamanBluetoothLe *core = _core;
  [_coreLock unlock];
  return core;
}

// One form for all results: the value, or (code, message, facts). The facts go to JS as `userInfo`.
static void (^BluetoothLeCompletion(RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject))(NSDictionary *, NSString *, NSString *, NSDictionary *) {
  return ^(NSDictionary *result, NSString *code, NSString *message, NSDictionary *facts) {
    if (result != nil) {
      resolve(result);
    } else {
      reject(code ?: @"NATIVE_ERROR", message ?: @"", [NSError errorWithDomain:@"BluetoothLe" code:0 userInfo:facts ?: @{}]);
    }
  };
}

#pragma mark - State and permission

RCT_EXPORT_METHOD(getState:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] getState:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(getPermissionStatus:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] getPermissionStatus:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(requestPermission:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] requestPermission:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(stopAll:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] stopAll:BluetoothLeCompletion(resolve, reject)];
}

#pragma mark - Central role

RCT_EXPORT_METHOD(startScan:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] startScan:options ?: @{} completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(stopScan:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] stopScan:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(connect:(NSString *)deviceId
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] connect:deviceId ?: @"" options:options ?: @{} completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(disconnect:(NSString *)deviceId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] disconnect:deviceId ?: @"" completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(discover:(NSString *)deviceId
                  options:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] discover:deviceId ?: @"" options:options ?: @{} completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(read:(NSString *)deviceId
                  service:(NSString *)service
                  characteristic:(NSString *)characteristic
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] read:deviceId ?: @"" service:service ?: @"" characteristic:characteristic ?: @""
         completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(write:(NSString *)deviceId
                  service:(NSString *)service
                  characteristic:(NSString *)characteristic
                  value:(NSString *)value
                  withResponse:(BOOL)withResponse
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] write:deviceId ?: @"" service:service ?: @"" characteristic:characteristic ?: @"" value:value ?: @""
        withResponse:withResponse completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(setNotify:(NSString *)deviceId
                  service:(NSString *)service
                  characteristic:(NSString *)characteristic
                  enabled:(BOOL)enabled
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] setNotify:deviceId ?: @"" service:service ?: @"" characteristic:characteristic ?: @"" enabled:enabled
              completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(requestMtu:(NSString *)deviceId
                  mtu:(double)mtu
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] requestMtu:deviceId ?: @"" mtu:(NSInteger)mtu completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(readRssi:(NSString *)deviceId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] readRssi:deviceId ?: @"" completion:BluetoothLeCompletion(resolve, reject)];
}

#pragma mark - Peripheral role

RCT_EXPORT_METHOD(addService:(NSDictionary *)service
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] addService:service ?: @{} completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(removeAllServices:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] removeAllServices:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(startAdvertising:(NSDictionary *)options
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] startAdvertising:options ?: @{} completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(stopAdvertising:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] stopAdvertising:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(respond:(double)requestId
                  status:(double)status
                  value:(NSString *)value
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] respond:(NSInteger)requestId status:(NSInteger)status value:value ?: @""
            completion:BluetoothLeCompletion(resolve, reject)];
}

RCT_EXPORT_METHOD(notify:(NSString *)service
                  characteristic:(NSString *)characteristic
                  value:(NSString *)value
                  centralId:(NSString *)centralId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[self core] notify:service ?: @"" characteristic:characteristic ?: @"" value:value ?: @"" centralId:centralId
           completion:BluetoothLeCompletion(resolve, reject)];
}

@end
