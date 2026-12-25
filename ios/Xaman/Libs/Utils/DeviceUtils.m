#import "DeviceUtils.h"
#import "ScreenFacts/ScreenFactsLayoutRules.h"

#include <sys/types.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <errno.h>
#include <fcntl.h>
#include <stdatomic.h>
#include <time.h>
#include <unistd.h>
#import <sys/utsname.h>

#import <Foundation/Foundation.h>
#import <Security/Security.h>

@import UIKit;

#import <React/RCTView.h>
#import <React/RCTViewManager.h>
#import <React/RCTComponent.h>

// The edge on which iOS puts a vertical bar (the tab bar) for these traits: 0 none, 1 leading, 2 trailing.
// Only a phone that has such a bar gives another value than 0 (iPhone Duo, iOS 27.1 and later). Read by name, so
// this builds with every SDK.
static NSInteger XamanVerticalBarEdge(UITraitCollection *traits)
{
  SEL selector = NSSelectorFromString(@"verticalBarEdge");
  if (traits == nil || ![traits respondsToSelector:selector]) {
    return 0;
  }
  @try {
    NSInteger edge = [[traits valueForKey:@"verticalBarEdge"] integerValue];
    return (edge == 1 || edge == 2) ? edge : 0;
  } @catch (NSException *exception) {
    return 0;
  }
}

// The last edge that was seen for this process: it outlives a reload of the JavaScript side.
static NSInteger verticalBarEdgeSeen = 0;

@implementation DeviceUtilsModule

RCT_EXPORT_MODULE();

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

- (NSDictionary *)constantsToExport {
  return @{
    @"osVersion": [self getOSVersion],
    @"brand": @"Apple",
    @"model": [self getModel],
    @"layoutInsets": [self getLayoutInsets],
    @"verticalBarEdge": @([self getVerticalBarEdge]),
    @"isPadDevice": @([DeviceUtilsModule isPadDevice]),
    @"padLayout": [self getPadLayout],
    @"padWindow": [self getPadWindow],
    @"tabBarMetrics": [self getTabBarMetrics],
  };
}

// The app on an iPad (issue 553). The app is an iPhone app; an iPad runs it in a window of the system.
// - iPadOS 27 with "Windowed Apps" or "Stage Manager": the window is a real window. The user can make it larger
//   and smaller, and the app gets the real screen of the iPad. The app then keeps one phone layout, in a box that
//   is shown as large as the window lets it be (src/common/helpers/sideSafeArea.tsx).
// - older iPadOS, and iPadOS 27 with "Full Screen Apps": the app gets the screen of a phone, and the system scales
//   that. Nothing is different from a phone there, so no layout size is told.
+ (BOOL)isPadDevice
{
  static BOOL isPad = NO;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    // The model, not the interface idiom: the idiom of an iPhone app is "phone" on an iPad too.
    // Not a Mac that runs the iOS app: it also tells "iPad" as its model, and it was not looked at for this.
    isPad = [[UIDevice currentDevice].model hasPrefix:@"iPad"] && !NSProcessInfo.processInfo.isiOSAppOnMac;
  });
  return isPad;
}

// A screen with a short side of less than this is the screen of a phone (the largest iPhone is 440 pt wide, the
// smallest iPad 744 pt).
static const CGFloat XamanPadShortSideMin = 600.0;

+ (CGSize)padLayoutSize
{
  // An iPhone stops here, before the screen is read: the same steps as before issue 716.
  if (![DeviceUtilsModule isPadDevice]) {
    return CGSizeZero;
  }
  return [DeviceUtilsModule padLayoutSizeForPad:YES screen:UIScreen.mainScreen.bounds.size];
}

+ (CGSize)padLayoutSizeForPad:(BOOL)isPad screen:(CGSize)screen
{
  if (!isPad) {
    return CGSizeZero;
  }
  CGFloat shortSide = MIN(screen.width, screen.height);
  // JS can give the threshold and the size (ScreenFactsModule.setLayoutRules, docs/screen-facts.md). Until it does,
  // the values are those of this file.
  if (shortSide < [ScreenFactsLayoutRules padShortSideMinOr:XamanPadShortSideMin]) {
    return CGSizeZero;
  }
  CGSize sizeFromJS = CGSizeZero;
  if ([ScreenFactsLayoutRules padLayoutSize:&sizeFromJS]) {
    return sizeFromJS;
  }
  // The largest phone layout of the app: 430 x 932 (iPhone Pro Max), on every iPad. The JavaScript side makes the
  // layout of each start from it and from the window the app starts in: not wider than this, and with the shape of
  // that window (src/common/helpers/padLayout.ts, issue 706). The layout is then shown as a whole in the window,
  // made larger or smaller to fit, so its size does not have to fit on the screen of the iPad.
  return CGSizeMake(430.0, 932.0);
}

// {width: 0, height: 0} when the app has no layout size of its own (every iPhone).
- (NSDictionary *) getPadLayout
{
  CGSize size = [DeviceUtilsModule padLayoutSize];
  return @{ @"width": @(size.width), @"height": @(size.height) };
}

// The window of the app on an iPad with a layout size (issue 716). JavaScript makes the layout of a start from the
// window (src/common/helpers/padLayout.ts). React Native gives the size of the whole screen as the window while the
// window of the app is not the key window yet (RCTGetDimensions); this is the app's own window, key or not: the
// window of the app delegate (set in AppDelegate.m before React Native starts), else the size of its scene.
+ (CGSize)padWindowSize
{
  if ([DeviceUtilsModule padLayoutSize].width <= 0.0) {
    return CGSizeZero;
  }
  UIWindow *window = nil;
  id<UIApplicationDelegate> delegate = UIApplication.sharedApplication.delegate;
  if ([delegate respondsToSelector:@selector(window)]) {
    window = delegate.window;
  }
  CGSize size = window.bounds.size;
  if (!(size.width > 0.0 && size.height > 0.0) && window.windowScene != nil) {
    size = window.windowScene.coordinateSpace.bounds.size;
  }
  if (!(size.width > 0.0 && size.height > 0.0)) {
    return CGSizeZero;
  }
  return size;
}

// {width: 0, height: 0} on every iPhone, and when the app has no window with a size yet.
- (NSDictionary *) getPadWindow
{
  CGSize size = [DeviceUtilsModule padWindowSize];
  return @{ @"width": @(size.width), @"height": @(size.height) };
}

- (NSString *) getOSVersion {
  UIDevice *currentDevice = [UIDevice currentDevice];
  return currentDevice.systemVersion;
}

- (NSString *) getModel {
  struct utsname systemInfo;
  uname(&systemInfo);
  NSString* deviceId = [NSString stringWithCString:systemInfo.machine
                                          encoding:NSUTF8StringEncoding];
  #if TARGET_IPHONE_SIMULATOR
    deviceId = [NSString stringWithFormat:@"%s", getenv("SIMULATOR_MODEL_IDENTIFIER")];
  #endif
  
  return deviceId;
}

// The safe area of the window as it was the last time it had one on a side (iPhone Duo). Process wide: it outlives
// a reload of the JavaScript side, where this module is made again.
static BOOL sideSafeAreaKnown = NO;
static UIEdgeInsets sideSafeArea;

// 0 on every phone that has no vertical bar: all phones but the iPhone Duo.
- (NSInteger) getVerticalBarEdge
{
  NSInteger edge = XamanVerticalBarEdge([self keyWindow].traitCollection);
  if (edge != 0) {
    verticalBarEdgeSeen = edge;
  }
  return verticalBarEdgeSeen;
}

- (NSDictionary *) getLayoutInsets
{
  UIWindow *window = [self keyWindow];

  UIEdgeInsets insets = window.safeAreaInsets;

  // iPhone Duo: the camera corner is a safe area on the right of a window that has a root view controller, but a
  // safe area at the top of a window that has none. A reload of the JavaScript side reads the insets in that second
  // state (react-native-navigation took the root away), and the app would lay out for the full width. So the insets
  // with a side safe area are kept, and they are the answer while the window has no root view controller.
  // On every other phone no side safe area is ever seen, and nothing here changes what is reported.
  if (insets.left > 0.0 || insets.right > 0.0) {
    sideSafeArea = insets;
    sideSafeAreaKnown = YES;
  } else if (sideSafeAreaKnown && (window == nil || window.rootViewController == nil)) {
    insets = sideSafeArea;
  }

  // Non-notch phones still have a 20pt status bar. keyWindow is often nil
  // at constantsToExport time on iOS 13+, which would report top=0.
  if (insets.top < 1.0 && !UIApplication.sharedApplication.isStatusBarHidden) {
    insets.top = 20.0;
  }

  // A safe area on a side of the screen while the app is in portrait: 0 on every phone, except one that has a part
  // of the system on a side (iPhone Duo: the status area and the tab bar are on the right). The app then keeps its
  // content out of that side (src/theme/sizes.ts, src/common/helpers/sideSafeArea.tsx).
  return @{
    @"top": @(insets.top),
    @"bottom": @(insets.bottom),
    @"left": @(MAX(0.0, insets.left)),
    @"right": @(MAX(0.0, insets.right))
  };
}

- (UIWindow *)keyWindow
{
  UIWindow *window = nil;
  if (@available(iOS 13.0, *)) {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
      if (scene.activationState != UISceneActivationStateForegroundActive) {
        continue;
      }
      if (![scene isKindOfClass:[UIWindowScene class]]) {
        continue;
      }
      UIWindowScene *windowScene = (UIWindowScene *)scene;
      for (UIWindow *candidate in windowScene.windows) {
        if (candidate.isKeyWindow) {
          window = candidate;
          break;
        }
      }
      if (!window) {
        // not a window that can never be the key window (the screenshot cover at the back)
        for (UIWindow *candidate in windowScene.windows) {
          if (candidate.canBecomeKeyWindow) {
            window = candidate;
            break;
          }
        }
      }
      if (window) {
        break;
      }
    }
  }
  if (!window) {
    window = UIApplication.sharedApplication.keyWindow;
  }
  return window;
}

- (NSDictionary *)getTabBarMetrics
{
  // Compact UITabBar item row is 49pt. Home indicator is extra chrome below it.
  CGFloat itemHeight = 49.0;
  UIWindow *window = [self keyWindow];
  if (!window) {
    return @{
      @"itemHeight": @(itemHeight),
      @"height": @(itemHeight),
    };
  }
  CGFloat bottom = window.safeAreaInsets.bottom;
  UIViewController *root = window.rootViewController;
  while (root.presentedViewController) {
    root = root.presentedViewController;
  }
  UITabBar *tabBar = nil;
  if ([root isKindOfClass:[UITabBarController class]]) {
    tabBar = [(UITabBarController *)root tabBar];
  } else if (root.tabBarController) {
    tabBar = root.tabBarController.tabBar;
  }
  CGFloat height = itemHeight + bottom;
  if (tabBar && tabBar.bounds.size.height > 1.0) {
    height = tabBar.bounds.size.height;
    itemHeight = MAX(49.0, height - bottom);
  }
  return @{
    @"itemHeight": @(itemHeight),
    @"height": @(height),
  };
}


- (NSArray *)pathsToCheck
{
  return @[
    @"/Applications/Cydia.app",
    @"/Library/MobileSubstrate/MobileSubstrate.dylib",
    @"/bin/bash",
    @"/usr/sbin/sshd",
    @"/etc/apt",
    @"/private/var/lib/apt",
    @"/usr/sbin/frida-server",
    @"/usr/bin/cycript",
    @"/usr/local/bin/cycript",
    @"/usr/lib/libcycript.dylib",
    @"/Applications/FakeCarrier.app",
    @"/Applications/Icy.app",
    @"/Applications/IntelliScreen.app",
    @"/Applications/MxTube.app",
    @"/Applications/RockApp.app",
    @"/Applications/SBSettings.app",
    @"/Applications/WinterBoard.app",
    @"/Applications/blackra1n.app",
    @"/Library/MobileSubstrate/DynamicLibraries/LiveClock.plist",
    @"/Library/MobileSubstrate/DynamicLibraries/Veency.plist",
    @"/System/Library/LaunchDaemons/com.ikey.bbot.plist",
    @"/System/Library/LaunchDaemons/com.saurik.Cydia.Startup.plist",
    @"/bin/sh",
    @"/etc/ssh/sshd_config",
    @"/private/var/lib/cydia",
    @"/private/var/mobile/Library/SBSettings/Themes",
    @"/private/var/stash",
    @"/private/var/tmp/cydia.log",
    @"/usr/bin/sshd",
    @"/usr/libexec/sftp-server",
    @"/usr/libexec/ssh-keysign",
    @"/var/cache/apt",
    @"/var/lib/apt",
    @"/var/lib/cydia",
  ];
}

- (NSArray *)schemesToCheck
{
  return @[
    @"cydia://package/com.example.package",
  ];
}

- (BOOL)checkPaths
{
  BOOL existsPath = NO;
  
  for (NSString *path in [self pathsToCheck]) {
    if ([[NSFileManager defaultManager] fileExistsAtPath:path]){
      existsPath = YES;
      break;
    }
  }
  
  return existsPath;
}

- (BOOL)checkSchemes
{
  BOOL canOpenScheme = NO;
  
  for (NSString *scheme in [self schemesToCheck]) {
    if([[UIApplication sharedApplication] canOpenURL:[NSURL URLWithString:scheme]]){
      canOpenScheme = YES;
      break;
    }
  }
  
  return canOpenScheme;
}

- (BOOL)canViolateSandbox{
  NSString *JMJailbreakTextFile = @"/private/jailbreak.txt";
  NSError *error;
  BOOL grantsToWrite = NO;
  NSString *stringToBeWritten = @"This is an anti-spoofing test.";
  [stringToBeWritten writeToFile:JMJailbreakTextFile atomically:YES
                        encoding:NSUTF8StringEncoding error:&error];
  if(!error){
    //Device is jailbroken
    grantsToWrite = YES;
  }
  
  [[NSFileManager defaultManager] removeItemAtPath:JMJailbreakTextFile error:nil];
  
  return grantsToWrite;
}


RCT_REMAP_METHOD(isJailBroken, jailbreak_resolver:(RCTPromiseResolveBlock)resolve  rejecter:(RCTPromiseRejectBlock)reject)
{
#if TARGET_IPHONE_SIMULATOR
  // the simulator sees the host filesystem (/bin/bash, /usr/sbin/sshd, ...) so the
  // path checks always flag it as jailbroken, hanging Release builds on the splash screen
  resolve(@NO);
#else
  if([self checkPaths] || [self checkSchemes] || [self canViolateSandbox]) {
    resolve(@YES);
  }
  else {
    resolve(@NO);
  }
#endif
}

+ (NSNumber *)elapsedRealtimeSeconds
{
  // CLOCK_MONOTONIC_RAW: the continuous time of the kernel. It goes on while the device sleeps and
  // has nothing to do with the date and time setting (the value from before was the wall clock
  // minus the boot time, which is wall-clock arithmetic).
  uint64_t nanoseconds = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW);
  if (nanoseconds == 0) {
    return nil;
  }
  return @(nanoseconds / NSEC_PER_SEC);
}

// The shared memory object of the app group that holds the identity of this run of the device.
// "group.app.xaman" is the app group of the entitlements; a name has 31 characters at most. The app
// is the only target with that group, and nothing else writes the object. It is never unlinked.
static NSString *const kRunMarkerName = @"group.app.xaman/run.identity";
enum { kRunMarkerBytes = sizeof(uint64_t) };

static BOOL RunMarkerHasItsSize(int fd)
{
  struct stat info;
  return fstat(fd, &info) == 0 && info.st_size >= (off_t)kRunMarkerBytes;
}

+ (NSString *)bootSessionId
{
  return [DeviceUtilsModule runMarkerNamed:kRunMarkerName];
}

+ (NSString *)runMarkerNamed:(NSString *)name
{
  const char *path = name.UTF8String;
  if (path == NULL || path[0] == '\0') {
    return nil;
  }
  @synchronized ([DeviceUtilsModule class]) {
    // The kernel keeps a POSIX shared memory object until it is unlinked or the device starts again:
    // an object that is there was made in this run of the device.
    int fd = shm_open(path, O_RDWR | O_CREAT | O_EXCL, 0600);
    if (fd < 0) {
      if (errno != EEXIST) {
        return nil;
      }
      fd = shm_open(path, O_RDWR, 0600);
      if (fd < 0) {
        return nil;
      }
    }
    // The size is set one time (the kernel refuses a second time), by the first caller that gets
    // here: the maker, or a later caller when the maker stopped before this line. After a refusal
    // the size that is there counts.
    if (!RunMarkerHasItsSize(fd) && ftruncate(fd, (off_t)kRunMarkerBytes) != 0 && !RunMarkerHasItsSize(fd)) {
      close(fd);
      return nil;
    }
    void *memory = mmap(NULL, kRunMarkerBytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    close(fd);
    if (memory == MAP_FAILED) {
      return nil;
    }
    // New memory is all zero, and zero is "no value yet". The value goes in with one atomic step:
    // a reader never sees a part of it, and of two writers at the same time the first one sets it
    // and the other one takes that value.
    _Atomic(uint64_t) *slot = (_Atomic(uint64_t) *)memory;
    uint64_t value = atomic_load(slot);
    if (value == 0) {
      uint64_t fresh = 0;
      if (SecRandomCopyBytes(kSecRandomDefault, sizeof(fresh), (uint8_t *)&fresh) != errSecSuccess) {
        munmap(memory, kRunMarkerBytes);
        return nil;
      }
      if (fresh == 0) {
        fresh = 1;
      }
      uint64_t expected = 0;
      value = atomic_compare_exchange_strong(slot, &expected, fresh) ? fresh : expected;
    }
    munmap(memory, kRunMarkerBytes);
    return value != 0 ? [NSString stringWithFormat:@"%016llx", (unsigned long long)value] : nil;
  }
}

static _Atomic(uint64_t) sFrontLeaves = 0;
static _Atomic(int64_t) sFrontLastLeaveAt = -1;
static _Atomic(int64_t) sFrontLastLeaveAsleep = -1;

// At the load of the app's code, before any bridge: every leave of the process is counted, also one
// while the JavaScript is not there yet or is loaded again.
__attribute__((constructor)) static void XamanWatchTheFront(void)
{
  [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidEnterBackgroundNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock:^(NSNotification *note) {
    [DeviceUtilsModule noteTheAppLeftTheFront];
  }];
}

+ (int64_t)asleepMillisecondsWithContinuous:(uint64_t)continuous uptime:(uint64_t)uptime
{
  // (the two clocks are read one after the other: a small negative difference is "not asleep")
  return continuous > uptime ? (int64_t)((continuous - uptime) / NSEC_PER_MSEC) : 0;
}

+ (int64_t)asleepMilliseconds
{
  return [DeviceUtilsModule asleepMillisecondsWithContinuous:clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
                                                      uptime:clock_gettime_nsec_np(CLOCK_UPTIME_RAW)];
}

+ (void)noteTheAppLeftTheFront
{
  NSNumber *seconds = [DeviceUtilsModule elapsedRealtimeSeconds];
  // the times first: a reader that sees the new count sees its times too
  atomic_store(&sFrontLastLeaveAt, seconds != nil ? (int64_t)seconds.unsignedLongLongValue : -1);
  atomic_store(&sFrontLastLeaveAsleep, [DeviceUtilsModule asleepMilliseconds]);
  atomic_fetch_add(&sFrontLeaves, 1);
}

+ (NSDictionary<NSString *, NSNumber *> *)frontRecord
{
  uint64_t leaves = atomic_load(&sFrontLeaves);
  int64_t lastLeaveAt = atomic_load(&sFrontLastLeaveAt);
  NSNumber *now = [DeviceUtilsModule elapsedRealtimeSeconds];
  return @{
    @"leaves" : @(leaves),
    @"lastLeaveAt" : @(lastLeaveAt),
    @"lastLeaveAsleep" : @(atomic_load(&sFrontLastLeaveAsleep)),
    @"now" : now != nil ? now : @(-1),
    @"asleep" : @([DeviceUtilsModule asleepMilliseconds]),
  };
}

RCT_EXPORT_METHOD(getElapsedRealtime: (RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  NSNumber *seconds = [DeviceUtilsModule elapsedRealtimeSeconds];
  // "-1": no value (JS takes a negative value as "no answer of the clock")
  resolve(seconds != nil ? [NSString stringWithFormat:@"%llu", seconds.unsignedLongLongValue] : @"-1");
}

// The identity of this run of the device (see the header). Resolves null when the system gives none.
RCT_EXPORT_METHOD(getBootId: (RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  NSString *identity = [DeviceUtilsModule bootSessionId];
  resolve(identity != nil ? identity : [NSNull null]);
}

// The leaves of the front that the native side saw (see the header).
RCT_EXPORT_METHOD(getFrontRecord: (RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve([DeviceUtilsModule frontRecord]);
}


RCT_EXPORT_METHOD(getTimeZone:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  @try{
    NSTimeZone *timeZone = [NSTimeZone localTimeZone];
    resolve(timeZone.name);
  }
  @catch(NSException *exception){
    NSMutableDictionary * info = [NSMutableDictionary dictionary];
    [info setValue:exception.name forKey:@"ExceptionName"];
    [info setValue:exception.reason forKey:@"ExceptionReason"];
    [info setValue:exception.userInfo forKey:@"ExceptionUserInfo"];
    NSError *error = [[NSError alloc] initWithDomain:@"getTimeZone Module" code:0 userInfo:info];
    reject(@"failed to execute",@"",error);
  }
}

RCT_EXPORT_METHOD(getLocalSetting:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  @try{
    NSLocale *locale = [NSLocale currentLocale];
    NSString *languageCode = [[NSLocale preferredLanguages] objectAtIndex:0];
    
    resolve(@{
      @"locale": [locale localeIdentifier],
      @"languageCode": [languageCode lowercaseString],
      @"separator": [locale objectForKey:NSLocaleDecimalSeparator],
      @"delimiter": [locale objectForKey:NSLocaleGroupingSeparator],
    });
  }
  @catch(NSException *exception){
    NSMutableDictionary * info = [NSMutableDictionary dictionary];
    [info setValue:exception.name forKey:@"ExceptionName"];
    [info setValue:exception.reason forKey:@"ExceptionReason"];
    [info setValue:exception.userInfo forKey:@"ExceptionUserInfo"];
    NSError *error = [[NSError alloc] initWithDomain:@"getLocalSetting Module" code:0 userInfo:info];
    reject(@"failed to execute",@"",error);
  }
}

@end

#pragma mark - SideSafeAreaView

// A view that tells the JavaScript side its own safe area on the left and right, its width and height, and the edge
// of the vertical bar, each time one of them changes. Only made on a phone with a vertical bar (iPhone Duo): there these
// change while the app runs (the phone is opened or closed, the app goes to one half of the screen), and they are
// not the same for every view (in one half the tab bar is in the safe area of a tab, not in that of the window).
// See src/common/helpers/sideSafeArea.tsx.
@interface SideSafeAreaView : RCTView
@property (nonatomic, copy) RCTDirectEventBlock onSideSafeAreaChange;
@end

@implementation SideSafeAreaView {
  BOOL _reported;
  CGFloat _left;
  CGFloat _right;
  CGFloat _width;
  CGFloat _height;
  NSInteger _edge;
}

- (void)setOnSideSafeAreaChange:(RCTDirectEventBlock)onSideSafeAreaChange
{
  _onSideSafeAreaChange = [onSideSafeAreaChange copy];
  _reported = NO;
  [self report];
}

- (void)safeAreaInsetsDidChange
{
  [super safeAreaInsetsDidChange];
  [self report];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [self report];
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self report];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection
{
  [super traitCollectionDidChange:previousTraitCollection];
  [self report];
}

- (void)report
{
  if (_onSideSafeAreaChange == nil || self.window == nil) {
    return;
  }
  UIEdgeInsets insets = self.safeAreaInsets;
  CGFloat left = MAX(0.0, insets.left);
  CGFloat right = MAX(0.0, insets.right);
  CGFloat width = self.bounds.size.width;
  CGFloat height = self.bounds.size.height;
  NSInteger edge = XamanVerticalBarEdge(self.traitCollection);
  if (edge == 0) {
    edge = XamanVerticalBarEdge(self.window.traitCollection);
  }
  if (width <= 0.0) {
    return;
  }
  if (_reported && ABS(left - _left) < 0.5 && ABS(right - _right) < 0.5 && ABS(width - _width) < 0.5 &&
      ABS(height - _height) < 0.5 && edge == _edge) {
    return;
  }
  _reported = YES;
  _left = left;
  _right = right;
  _width = width;
  _height = height;
  _edge = edge;
  _onSideSafeAreaChange(
      @{ @"left" : @(left), @"right" : @(right), @"width" : @(width), @"height" : @(height), @"edge" : @(edge) });
}

@end

@interface SideSafeAreaViewManager : RCTViewManager
@end

@implementation SideSafeAreaViewManager

RCT_EXPORT_MODULE(SideSafeAreaView)

RCT_EXPORT_VIEW_PROPERTY(onSideSafeAreaChange, RCTDirectEventBlock)

- (UIView *)view
{
  return [SideSafeAreaView new];
}

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

@end
