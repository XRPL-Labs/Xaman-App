#import "AppUtils.h"

#include <sys/types.h>
#include <sys/sysctl.h>

#import <Foundation/Foundation.h>

#import <AudioToolbox/AudioToolbox.h>
#import <AudioToolbox/AudioServices.h>

#import <React/RCTReloadCommand.h>
#import <React/RCTImageLoader.h>
#import <React/RCTConvert.h>

#import <RNFBMessaging/RNFBMessaging+UNUserNotificationCenter.h>

#import "../UI/ScreenshotCover/ScreenshotCover.h"

@import UIKit;
@import Darwin.sys.sysctl;


@implementation AppUtilsModule
{
  bool hasListeners;
}

RCT_EXPORT_MODULE();

// One value per place of a 32x32 grid: ARGB, not premultiplied. A point sample reads the image at its own
// size, so each value is one pixel of the image as it is, not a blend of its neighbours.
static NSArray<NSNumber *> *XamanImageSample(CGImageRef image, BOOL point)
{
  NSMutableArray<NSNumber *> *sample = [NSMutableArray arrayWithCapacity:1024];
  if (!image) return sample;
  size_t sourceWidth = CGImageGetWidth(image);
  size_t sourceHeight = CGImageGetHeight(image);
  BOOL exact = point && sourceWidth >= 32 && sourceHeight >= 32 && sourceWidth <= 1024 && sourceHeight <= 1024;
  size_t width = exact ? sourceWidth : 32;
  size_t height = exact ? sourceHeight : 32;
  uint8_t *bytes = calloc(width * height, 4);
  if (!bytes) return sample;
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(bytes, width, height, 8, width * 4, space,
      kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGColorSpaceRelease(space);
  if (context) {
    if (point) CGContextSetInterpolationQuality(context, kCGInterpolationNone);
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), image);
    CGContextRelease(context);
    for (size_t y = 0; y < 32; y++) {
      size_t row = exact ? MIN(height - 1, (size_t)((y + 0.5) * height / 32)) : y;
      for (size_t x = 0; x < 32; x++) {
        size_t column = exact ? MIN(width - 1, (size_t)((x + 0.5) * width / 32)) : x;
        const uint8_t *pixel = bytes + (row * width + column) * 4;
        uint32_t alpha = pixel[3];
        uint32_t red = alpha ? MIN(255, (pixel[0] * 255 + alpha / 2) / alpha) : 0;
        uint32_t green = alpha ? MIN(255, (pixel[1] * 255 + alpha / 2) / alpha) : 0;
        uint32_t blue = alpha ? MIN(255, (pixel[2] * 255 + alpha / 2) / alpha) : 0;
        [sample addObject:@((alpha << 24) | (red << 16) | (green << 8) | blue)];
      }
    }
  }
  free(bytes);
  return sample;
}

// Separate the ink from its white paper once, so the same PNG works on every card colour.
static NSString *XamanAccountLogo(UIImage *image)
{
  if (!image.CGImage) return nil;
  const size_t side = 180;
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(NULL, side, side, 8, side * 4, space,
      kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGColorSpaceRelease(space);
  if (!context) return nil;
  CGRect rect = CGRectMake(0, 0, side, side);
  CGContextSetRGBFillColor(context, 1, 1, 1, 1);
  CGContextFillRect(context, rect);
  CGContextTranslateCTM(context, 0, side);
  CGContextScaleCTM(context, 1, -1);
  UIGraphicsPushContext(context);
  [image drawInRect:rect];
  UIGraphicsPopContext();

  // In premultiplied RGBA subtracting the common white component from all four
  // channels removes the matte and retains fractional coverage at the edges.
  uint8_t *pixel = CGBitmapContextGetData(context);
  for (size_t i = 0; i < side * side; i++, pixel += 4) {
    uint8_t white = MIN(pixel[0], MIN(pixel[1], pixel[2]));
    pixel[0] -= white;
    pixel[1] -= white;
    pixel[2] -= white;
    pixel[3] = 255 - white;
  }
  CGImageRef logo = CGBitmapContextCreateImage(context);
  CGContextRelease(context);
  if (!logo) return nil;
  NSData *data = UIImagePNGRepresentation([UIImage imageWithCGImage:logo]);
  CGImageRelease(logo);
  return data.length ? [@"data:image/png;base64," stringByAppendingString:[data base64EncodedStringWithOptions:0]] : nil;
}

// Use React Native's image loader/cache; never fetch or decode on the UI thread.
// A fixed 32x32 sRGB ARGB sample keeps bridge work small and platform-independent.
- (void)sampleImage:(NSString *)uri point:(BOOL)point asLogo:(BOOL)asLogo resolver:(RCTPromiseResolveBlock)resolve
{
  NSURLRequest *request = [RCTConvert NSURLRequest:uri];
  RCTImageLoader *loader = [self.bridge moduleForClass:RCTImageLoader.class];
  if (!request || !loader) { resolve(asLogo ? nil : @[]); return; }
  NSObject *lock = [NSObject new];
  __block BOOL finished = NO;
  RCTImageLoaderCancellationBlock cancel = [loader loadImageWithURLRequest:request
      size:(point ? CGSizeZero : CGSizeMake(32, 32)) scale:1 clipped:YES resizeMode:RCTResizeModeStretch
      progressBlock:nil partialLoadBlock:nil completionBlock:^(NSError *error, UIImage *image) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
      @autoreleasepool {
        id result;
        if (asLogo) result = error ? nil : XamanAccountLogo(image);
        else result = error ? @[] : XamanImageSample(image.CGImage, point);
        @synchronized(lock) { if (finished) return; finished = YES; }
        resolve(result);
      }
    });
  }];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 8 * NSEC_PER_SEC),
      dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    @synchronized(lock) { if (finished) return; finished = YES; }
    if (cancel) cancel();
    resolve(asLogo ? nil : @[]);
  });
}

RCT_EXPORT_METHOD(getImageSample:(NSString *)uri
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [self sampleImage:uri point:NO asLogo:NO resolver:resolve];
}

// The exact colours of flat artwork, the same on both platforms.
RCT_EXPORT_METHOD(getImagePointSample:(NSString *)uri
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [self sampleImage:uri point:YES asLogo:NO resolver:resolve];
}

RCT_EXPORT_METHOD(getAccountLogo:(NSString *)uri
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [self sampleImage:uri point:YES asLogo:YES resolver:resolve];
}

- (NSArray<NSString *> *)supportedEvents
{
  return @[@"Utils.timeout"];;
}

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}


+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

// Will be called when this module's first listener is added.
-(void)startObserving {
  hasListeners = YES;
}

// Will be called when this module's last listener is removed, or on dealloc.
-(void)stopObserving {
  hasListeners = NO;
}


- (NSDictionary *)constantsToExport {
  return @{
    @"appVersion": [self getAppVersion],
    @"buildNumber": [self getBuildNumber],
    @"isDebug": @(self.isDebug),
    @"isTestFlight": @(self.isTestFlight),
    // NO: this iOS cannot keep the app out of a screenshot, and the setting for it is not shown
    @"screenshotCover": @([ScreenshotCover shared].isSupported),
  };
}

- (NSString *) getAppVersion {
  return [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
}

- (NSString *) getBuildNumber {
  return [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleVersion"];
}

- (BOOL) isDebug {
  #if DEBUG
    return YES;
  #else
    return NO;
  #endif
}

// TestFlight installs use a sandbox App Store receipt. App Store installs do not.
- (BOOL) isTestFlight {
  NSURL *receiptURL = [[NSBundle mainBundle] appStoreReceiptURL];
  return [receiptURL.lastPathComponent isEqualToString:@"sandboxReceipt"];
}

// Screenshots, screen recordings and mirrored screens show the launch picture with a text in place of the app
// (Libs/UI/ScreenshotCover). Same names as on Android, where the system does it (FLAG_SECURE).
RCT_EXPORT_METHOD(setFlagSecure:(BOOL)enable
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [[ScreenshotCover shared] setEnabled:enable];
  resolve(@([ScreenshotCover shared].isEnabled));
}

RCT_EXPORT_METHOD(isFlagSecure:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([ScreenshotCover shared].isEnabled));
}

RCT_EXPORT_METHOD(setScreenshotCoverText:(NSString *)title hint:(NSString *)hint)
{
  [[ScreenshotCover shared] setTitle:title hint:hint];
}

RCT_EXPORT_METHOD(restartBundle) {
  if ([NSThread isMainThread]) {
    // clear initialNotification from RNF messaging
    [RNFBMessagingUNUserNotificationCenter sharedInstance].initialNotification = nil;
    RCTTriggerReloadCommandListeners(@"Manual restartBundle");
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      [RNFBMessagingUNUserNotificationCenter sharedInstance].initialNotification = nil;
      RCTTriggerReloadCommandListeners(@"Manual restartBundle");
    });
  }
  return;
}

RCT_EXPORT_METHOD(exitApp)
{
  exit(0);
}

// Closes the alerts of React Native (the alert and the prompt of the app's JavaScript) that are on
// the screen: the app calls this when it locks, because such an alert is in a window over every
// window of the app, also over the lock screen. No button answer goes to JavaScript.
//
// Only that class: an alert of another owner (a page in a web view, WebKit, a library) has a
// handler that must run, and it is closed by its owner only. An action sheet of the app is closed
// from JavaScript with React Native's own call.
RCT_EXPORT_METHOD(closeOpenDialogs:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    NSInteger closed = 0;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
      if (![scene isKindOfClass:[UIWindowScene class]]) {
        continue;
      }
      for (UIWindow *window in [((UIWindowScene *)scene).windows copy]) {
        UIViewController *top = window.rootViewController;
        while (top.presentedViewController != nil) {
          top = top.presentedViewController;
        }
        Class alertOfReactNative = NSClassFromString(@"RCTAlertController");
        if (alertOfReactNative == nil || ![top isKindOfClass:alertOfReactNative]) {
          continue;
        }
        [top dismissViewControllerAnimated:NO completion:nil];
        // an alert of React Native is in a window of its own: that window goes too
        SEL hide = NSSelectorFromString(@"hide");
        if ([top respondsToSelector:hide]) {
          ((void (*)(id, SEL))[top methodForSelector:hide])(top, hide);
        }
        closed += 1;
      }
    }
    resolve(@(closed));
  });
}


// The pages of the web views can / can not show a dialog (alert(), confirm(), the camera question).
// Not while the app is locked: such a dialog comes over the lock screen. The web view library has
// the switch (see its patch); it is found by name, so this file has no import of that library.
RCT_EXPORT_METHOD(refuseWebDialogs:(BOOL)refuse)
{
  Class webView = NSClassFromString(@"RNCWebViewImpl");
  SEL selector = NSSelectorFromString(@"xamanRefuseDialogs:");
  if (webView != nil && [webView respondsToSelector:selector]) {
    ((void (*)(id, SEL, BOOL))[webView methodForSelector:selector])(webView, selector, refuse);
  }
}

RCT_EXPORT_METHOD(timeoutEvent:(NSString *)timeoutId timeout:(int)timeout
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  __block UIBackgroundTaskIdentifier task = [[UIApplication sharedApplication] beginBackgroundTaskWithName:@"AppUtilsModule" expirationHandler:^{
    [[UIApplication sharedApplication] endBackgroundTask:task];
  }];
  
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, timeout * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
    if ([self bridge] != nil && self->hasListeners) {
      [self sendEventWithName:@"Utils.timeout" body:timeoutId];
    }
    
    [[UIApplication sharedApplication] endBackgroundTask:task];
  });
  resolve([NSNumber numberWithBool:YES]);
}

@end
