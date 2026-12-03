//
//  ScreenFactsSnapshot.m
//  Xaman
//

#import "ScreenFactsSnapshot.h"
#import "ScreenFactsReader.h"
#import "ScreenFactsLayoutRules.h"
#import "../DeviceUtils.h"

#import <objc/message.h>
#import <objc/runtime.h>
#import <sys/utsname.h>

// API that came with iOS 26 and iOS 27 is called by name: the file then builds with an older SDK too, and a field
// is NSNull on an OS that does not have the API. Every name here is public API (UIKit headers of the iOS 27.2 SDK).
// Before each such call the method is checked: it exists, with the return type and the argument types of the header
// (ScreenFactsReader target:hasMethod:returning:arguments:).

static BOOL Has(id target, SEL selector, const char *returnType, const char *arguments)
{
  return [ScreenFactsReader target:target hasMethod:selector returning:returnType arguments:arguments];
}

#define SFNull [NSNull null]

static id OrNull(id value)
{
  return value ?: SFNull;
}

static id Reader(NSString *getter, id target)
{
  return [ScreenFactsReader valueOfGetter:getter from:target];
}

#pragma mark - layout regions (iOS 26), bar regions (iOS 27.1 / 27.2)

// +[UIViewLayoutRegion <factory>:] with one integer argument. nil when the OS does not have it.
static id LayoutRegion(NSString *factory, NSUInteger argument)
{
  Class cls = NSClassFromString(@"UIViewLayoutRegion");
  SEL selector = NSSelectorFromString(factory);
  // UIViewLayoutRegionAdaptivityAxis and UIRectEdge: NSInteger / NSUInteger
  if (cls == Nil || !(Has(cls, selector, "@", "q") || Has(cls, selector, "@", "Q"))) {
    return nil;
  }
  @try {
    return ((id (*)(Class, SEL, NSUInteger))objc_msgSend)(cls, selector, argument);
  } @catch (NSException *exception) {
    return nil;
  }
}

// -[UIView edgeInsetsForLayoutRegion:]. NSNull when the OS does not have it.
static id InsetsForRegion(UIView *view, id region)
{
  SEL selector = NSSelectorFromString(@"edgeInsetsForLayoutRegion:");
  if (view == nil || region == nil || !Has(view, selector, @encode(UIEdgeInsets), "@")) {
    return SFNull;
  }
  NSMethodSignature *signature = [view methodSignatureForSelector:selector];
  @try {
    NSInvocation *invocation = [NSInvocation invocationWithMethodSignature:signature];
    invocation.selector = selector;
    __unsafe_unretained id argument = region;
    [invocation setArgument:&argument atIndex:2];
    [invocation invokeWithTarget:view];
    UIEdgeInsets insets = UIEdgeInsetsZero;
    [invocation getReturnValue:&insets];
    return [ScreenFactsReader insets:insets];
  } @catch (NSException *exception) {
    return SFNull;
  }
}

// The insets of the three kinds of layout region, each for the three corner adaptations
// (UIViewLayoutRegionAdaptivityAxis: 0 none, 1 horizontal, 2 vertical).
static id LayoutRegions(UIView *view)
{
  if (NSClassFromString(@"UIViewLayoutRegion") == Nil) {
    return SFNull;
  }
  NSDictionary<NSString *, NSString *> *kinds = @{
    @"safeArea" : @"safeAreaLayoutRegionWithCornerAdaptation:",
    @"margins" : @"marginsLayoutRegionWithCornerAdaptation:",
    @"readableContent" : @"readableContentLayoutRegionWithCornerAdaptation:",
  };
  NSArray<NSString *> *axes = @[ @"none", @"horizontal", @"vertical" ];
  NSMutableDictionary *result = [NSMutableDictionary dictionary];
  for (NSString *kind in kinds) {
    NSMutableDictionary *perAxis = [NSMutableDictionary dictionary];
    for (NSUInteger axis = 0; axis < axes.count; axis++) {
      perAxis[axes[axis]] = InsetsForRegion(view, LayoutRegion(kinds[kind], axis));
    }
    result[kind] = perAxis;
  }
  return result;
}

// The insets of the bar layout region of the system on each edge (iOS 27.2: the default system bar extent).
static id BarRegions(UIView *view)
{
  NSDictionary<NSString *, NSNumber *> *edges = @{
    @"top" : @(UIRectEdgeTop),
    @"left" : @(UIRectEdgeLeft),
    @"bottom" : @(UIRectEdgeBottom),
    @"right" : @(UIRectEdgeRight),
  };
  NSMutableDictionary *result = [NSMutableDictionary dictionary];
  BOOL any = NO;
  for (NSString *edge in edges) {
    id region = LayoutRegion(@"layoutRegionForBarOnEdge:", edges[edge].unsignedIntegerValue);
    result[edge] = InsetsForRegion(view, region);
    any = any || region != nil;
  }
  return any ? result : SFNull;
}

#pragma mark - reserved regions (iOS 27.1)

// -[UIView reservedRegionsOfKind:options:] for a kind, with the regions that are not active too.
static id ReservedRegions(UIView *view, NSString *kindFactory)
{
  Class kindClass = NSClassFromString(@"UIViewReservedRegionKind");
  SEL kindSelector = NSSelectorFromString(kindFactory);
  SEL selector = NSSelectorFromString(@"reservedRegionsOfKind:options:");
  // + (UIViewReservedRegionKind *)occlusionRegionKind;
  // - (NSArray<UIViewReservedRegion *> *)reservedRegionsOfKind:(UIViewReservedRegionKind *)kind
  //                                                      options:(UIViewReservedRegionQueryOptions)options;
  if (view == nil || kindClass == Nil || !Has(kindClass, kindSelector, "@", "") ||
      !(Has(view, selector, "@", "@Q") || Has(view, selector, "@", "@q"))) {
    return SFNull;
  }
  @try {
    id kind = ((id (*)(Class, SEL))objc_msgSend)(kindClass, kindSelector);
    if (kind == nil) {
      return SFNull;
    }
    // UIViewReservedRegionQueryOptionsIncludeInactive = 1 << 0
    id regions = ((id (*)(id, SEL, id, NSUInteger))objc_msgSend)(view, selector, kind, (NSUInteger)1);
    if (![regions isKindOfClass:[NSArray class]]) {
      return SFNull;
    }
    NSMutableArray *result = [NSMutableArray array];
    for (id region in (NSArray *)regions) {
      [result addObject:@{
        @"frame" : Reader(@"frame", region),
        @"margins" : Reader(@"margins", region),
        @"active" : Reader(@"isActive", region),
      }];
    }
    return result;
  } @catch (NSException *exception) {
    return SFNull;
  }
}

#pragma mark - corner radii (iOS 26)

// -[UIView effectiveRadiusForCorner:] for each corner. NSNull when the OS does not have it.
static id CornerRadii(UIView *view)
{
  SEL selector = NSSelectorFromString(@"effectiveRadiusForCorner:");
  // - (CGFloat)effectiveRadiusForCorner:(UIRectCorner)corner;
  if (view == nil || !Has(view, selector, @encode(CGFloat), "Q")) {
    return SFNull;
  }
  NSDictionary<NSString *, NSNumber *> *corners = @{
    @"topLeft" : @(UIRectCornerTopLeft),
    @"topRight" : @(UIRectCornerTopRight),
    @"bottomLeft" : @(UIRectCornerBottomLeft),
    @"bottomRight" : @(UIRectCornerBottomRight),
  };
  NSMutableDictionary *result = [NSMutableDictionary dictionary];
  @try {
    for (NSString *corner in corners) {
      CGFloat radius = ((CGFloat (*)(id, SEL, NSUInteger))objc_msgSend)(view, selector, corners[corner].unsignedIntegerValue);
      result[corner] = [ScreenFactsReader number:radius];
    }
  } @catch (NSException *exception) {
    return SFNull;
  }
  return result;
}

#pragma mark - view controllers

// The tab bar controller of the window: the root, or a child of it (at most three levels down).
static UITabBarController *FindTabBarController(UIViewController *controller, int depth)
{
  if (controller == nil || depth > 3) {
    return nil;
  }
  if ([controller isKindOfClass:[UITabBarController class]]) {
    return (UITabBarController *)controller;
  }
  for (UIViewController *child in controller.childViewControllers) {
    UITabBarController *found = FindTabBarController(child, depth + 1);
    if (found != nil) {
      return found;
    }
  }
  return nil;
}

// The rectangle of a view (its bounds) in the coordinates of the screen of its window. NSNull without a window.
static id FrameOnScreen(UIView *view)
{
  UIWindow *window = [view isKindOfClass:[UIWindow class]] ? (UIWindow *)view : view.window;
  UIScreen *screen = window.windowScene.screen ?: window.screen;
  if (window == nil || screen == nil) {
    return SFNull;
  }
  return [ScreenFactsReader rect:[view convertRect:view.bounds toCoordinateSpace:screen.coordinateSpace]];
}

static NSDictionary *ViewFacts(UIView *view)
{
  if (view == nil) {
    return @{ @"frame" : SFNull, @"frameInWindow" : SFNull, @"frameOnScreen" : SFNull, @"safeAreaInsets" : SFNull };
  }
  return @{
    @"frame" : [ScreenFactsReader rect:view.frame],
    // nil = the coordinates of the window
    @"frameInWindow" : view.window != nil ? [ScreenFactsReader rect:[view convertRect:view.bounds toView:nil]] : SFNull,
    @"frameOnScreen" : FrameOnScreen(view),
    @"safeAreaInsets" : [ScreenFactsReader insets:view.safeAreaInsets],
  };
}

static id RootViewControllerFacts(UIWindow *window)
{
  UIViewController *root = window.rootViewController;
  if (root == nil) {
    return SFNull;
  }
  NSMutableDictionary *facts = [NSMutableDictionary dictionary];
  facts[@"className"] = NSStringFromClass([root class]);
  facts[@"view"] = ViewFacts(root.viewIfLoaded);
  facts[@"additionalSafeAreaInsets"] = [ScreenFactsReader insets:root.additionalSafeAreaInsets];
  facts[@"supportedInterfaceOrientations"] = @(root.supportedInterfaceOrientations);
  facts[@"prefersStatusBarHidden"] = @(root.prefersStatusBarHidden);
  facts[@"preferredStatusBarStyle"] = @(root.preferredStatusBarStyle);
  facts[@"prefersHomeIndicatorAutoHidden"] = @(root.prefersHomeIndicatorAutoHidden);
  facts[@"preferredScreenEdgesDeferringSystemGestures"] = @(root.preferredScreenEdgesDeferringSystemGestures);
  // iOS 26: the controller keeps the orientation; iOS 27.1: the controller wants the vertical bar or not
  facts[@"prefersInterfaceOrientationLocked"] = Reader(@"prefersInterfaceOrientationLocked", root);
  facts[@"preferredVerticalBarBehavior"] = Reader(@"preferredVerticalBarBehavior", root);

  UIViewController *presented = root.presentedViewController;
  facts[@"presented"] = presented == nil ? SFNull : @{
    @"className" : NSStringFromClass([presented class]),
    @"modalPresentationStyle" : @(presented.modalPresentationStyle),
    @"view" : ViewFacts(presented.viewIfLoaded),
  };

  UITabBarController *tabs = FindTabBarController(root, 0);
  if (tabs == nil) {
    facts[@"tabBarController"] = SFNull;
    return facts;
  }
  UITabBar *tabBar = tabs.tabBar;
  UIViewController *selected = tabs.selectedViewController;
  facts[@"tabBarController"] = @{
    @"className" : NSStringFromClass([tabs class]),
    @"view" : ViewFacts(tabs.viewIfLoaded),
    @"selectedIndex" : tabs.selectedIndex == NSNotFound ? SFNull : @(tabs.selectedIndex),
    @"count" : @(tabs.viewControllers.count),
    @"selectedView" : selected == nil ? SFNull : ViewFacts(selected.viewIfLoaded),
    // iOS 26: UITabBarMinimizeBehavior
    @"tabBarMinimizeBehavior" : Reader(@"tabBarMinimizeBehavior", tabs),
    @"tabBar" : tabBar == nil ? SFNull : @{
      @"frame" : [ScreenFactsReader rect:tabBar.frame],
      @"frameInWindow" : tabBar.window != nil ? [ScreenFactsReader rect:[tabBar convertRect:tabBar.bounds toView:nil]] : SFNull,
      @"safeAreaInsets" : [ScreenFactsReader insets:tabBar.safeAreaInsets],
      @"hidden" : @(tabBar.isHidden),
      @"alpha" : [ScreenFactsReader number:tabBar.alpha],
      @"translucent" : @(tabBar.isTranslucent),
      @"itemCount" : @(tabBar.items.count),
      @"itemPositioning" : @(tabBar.itemPositioning),
    },
  };
  return facts;
}

#pragma mark - parts

static id StatusBarFacts(UIWindowScene *scene)
{
  UIStatusBarManager *manager = scene.statusBarManager;
  if (manager == nil) {
    return SFNull;
  }
  return @{
    @"frame" : [ScreenFactsReader rect:manager.statusBarFrame],
    @"hidden" : @(manager.isStatusBarHidden),
    @"style" : @(manager.statusBarStyle),
  };
}

static id SceneFacts(UIWindowScene *scene, UIWindow *window)
{
  if (scene == nil) {
    return SFNull;
  }
  NSMutableDictionary *facts = [NSMutableDictionary dictionary];
  facts[@"activationState"] = @(scene.activationState);
  facts[@"sessionRole"] = OrNull(scene.session.role);
  facts[@"windowCount"] = @(scene.windows.count);
  facts[@"keyWindowIsAppWindow"] = scene.keyWindow == nil ? SFNull : (scene.keyWindow == window ? @YES : @NO);
  // iOS has no safe area for a scene: the safe area is that of a view (see window.safeAreaInsets)
  facts[@"bounds"] = [ScreenFactsReader rect:scene.coordinateSpace.bounds];
  facts[@"interfaceOrientation"] = @(scene.interfaceOrientation);

  facts[@"effectiveGeometry"] = SFNull;
  facts[@"windowingBehaviors"] = SFNull;
  if (@available(iOS 16.0, *)) {
    UIWindowSceneGeometry *geometry = scene.effectiveGeometry;
    if (geometry != nil) {
      id space = nil;
      SEL spaceSelector = NSSelectorFromString(@"coordinateSpace");
      // iOS 26: @property (readonly) id<UICoordinateSpace> coordinateSpace;
      if (Has(geometry, spaceSelector, "@", "")) {
        @try {
          space = ((id (*)(id, SEL))objc_msgSend)(geometry, spaceSelector);
        } @catch (NSException *exception) {
          space = nil;
        }
      }
      facts[@"effectiveGeometry"] = @{
        @"interfaceOrientation" : @(geometry.interfaceOrientation),
        @"bounds" : [space conformsToProtocol:@protocol(UICoordinateSpace)]
            ? [ScreenFactsReader rect:[(id<UICoordinateSpace>)space bounds]] : SFNull,
        @"isInterfaceOrientationLocked" : Reader(@"isInterfaceOrientationLocked", geometry),
        @"isInteractivelyResizing" : Reader(@"isInteractivelyResizing", geometry),
      };
    }
    UISceneWindowingBehaviors *behaviors = scene.windowingBehaviors;
    if (behaviors != nil) {
      facts[@"windowingBehaviors"] = @{
        @"closable" : @(behaviors.isClosable),
        @"miniaturizable" : @(behaviors.isMiniaturizable),
      };
    }
  }

  UISceneSizeRestrictions *restrictions = scene.sizeRestrictions;
  facts[@"sizeRestrictions"] = restrictions == nil ? SFNull : @{
    @"minimumSize" : [ScreenFactsReader size:restrictions.minimumSize],
    @"maximumSize" : [ScreenFactsReader size:restrictions.maximumSize],
  };

  return facts;
}

static NSDictionary *ScreenFacts(UIScreen *screen)
{
  UIScreenMode *mode = screen.currentMode;
  return @{
    @"bounds" : [ScreenFactsReader rect:screen.bounds],
    // pixels
    @"nativeBoundsPx" : [ScreenFactsReader rect:screen.nativeBounds],
    @"scale" : [ScreenFactsReader number:screen.scale],
    @"nativeScale" : [ScreenFactsReader number:screen.nativeScale],
    @"maximumFramesPerSecond" : @(screen.maximumFramesPerSecond),
    @"fixedBounds" : [ScreenFactsReader rect:screen.fixedCoordinateSpace.bounds],
    @"currentMode" : mode == nil ? SFNull : @{
      // pixels
      @"sizePx" : [ScreenFactsReader size:mode.size],
      @"pixelAspectRatio" : [ScreenFactsReader number:mode.pixelAspectRatio],
    },
    @"referenceDisplayModeStatus" : Reader(@"referenceDisplayModeStatus", screen),
    @"potentialEDRHeadroom" : Reader(@"potentialEDRHeadroom", screen),
    @"isMainScreen" : screen == UIScreen.mainScreen ? @YES : @NO,
  };
}

static NSDictionary *DeviceFacts(void)
{
  UIDevice *device = UIDevice.currentDevice;
  struct utsname systemInfo;
  uname(&systemInfo);
  NSString *machine = [NSString stringWithCString:systemInfo.machine encoding:NSUTF8StringEncoding];
  const char *simulatorModel = getenv("SIMULATOR_MODEL_IDENTIFIER");
  return @{
    // the hardware identifier ("iPhone18,1"); on a simulator the machine of the Mac
    @"machine" : OrNull(machine),
    // a simulator only: the identifier of the device it stands for
    @"simulatorModelIdentifier" : simulatorModel != NULL ? OrNull([NSString stringWithUTF8String:simulatorModel]) : SFNull,
    @"model" : OrNull(device.model),
    @"localizedModel" : OrNull(device.localizedModel),
    @"systemName" : OrNull(device.systemName),
    @"systemVersion" : OrNull(device.systemVersion),
    @"userInterfaceIdiom" : @(device.userInterfaceIdiom),
    // 0 (unknown) while the device does not generate orientation notifications
    @"orientation" : @(device.orientation),
    @"isGeneratingDeviceOrientationNotifications" : @(device.isGeneratingDeviceOrientationNotifications),
    @"isMultitaskingSupported" : @(device.isMultitaskingSupported),
  };
}

static NSDictionary *ProcessFacts(void)
{
  NSProcessInfo *info = NSProcessInfo.processInfo;
  NSOperatingSystemVersion version = info.operatingSystemVersion;
  return @{
    @"isiOSAppOnMac" : @(info.isiOSAppOnMac),
    @"isMacCatalystApp" : @(info.isMacCatalystApp),
    @"isLowPowerModeEnabled" : @(info.isLowPowerModeEnabled),
    @"thermalState" : @(info.thermalState),
    @"operatingSystemVersion" : @{
      @"majorVersion" : @(version.majorVersion),
      @"minorVersion" : @(version.minorVersion),
      @"patchVersion" : @(version.patchVersion),
    },
    @"operatingSystemVersionString" : OrNull(info.operatingSystemVersionString),
    @"processorCount" : @(info.processorCount),
    @"activeProcessorCount" : @(info.activeProcessorCount),
    @"physicalMemory" : @(info.physicalMemory),
  };
}

static NSDictionary *ApplicationFacts(UIWindow *window)
{
  UIApplication *application = UIApplication.sharedApplication;
  id<UIApplicationDelegate> delegate = application.delegate;
  id mask = SFNull;
  // the orientations the app answers for its window (AppDelegate)
  if ([delegate respondsToSelector:@selector(application:supportedInterfaceOrientationsForWindow:)]) {
    mask = @([delegate application:application supportedInterfaceOrientationsForWindow:window]);
  }
  return @{
    @"applicationState" : @(application.applicationState),
    @"supportsMultipleScenes" : @(application.supportsMultipleScenes),
    @"connectedSceneCount" : @(application.connectedScenes.count),
    @"preferredContentSizeCategory" : OrNull(application.preferredContentSizeCategory),
    @"userInterfaceLayoutDirection" : @(application.userInterfaceLayoutDirection),
    @"supportedInterfaceOrientationsForWindow" : mask,
    // iOS 27
    @"systemPrefersReducedResourceUsage" : Reader(@"systemPrefersReducedResourceUsage", application),
  };
}

static NSDictionary *AccessibilityFacts(void)
{
  return @{
    @"isBoldTextEnabled" : @(UIAccessibilityIsBoldTextEnabled()),
    @"isReduceMotionEnabled" : @(UIAccessibilityIsReduceMotionEnabled()),
    @"isReduceTransparencyEnabled" : @(UIAccessibilityIsReduceTransparencyEnabled()),
    @"isDarkerSystemColorsEnabled" : @(UIAccessibilityDarkerSystemColorsEnabled()),
    @"isInvertColorsEnabled" : @(UIAccessibilityIsInvertColorsEnabled()),
    @"isGrayscaleEnabled" : @(UIAccessibilityIsGrayscaleEnabled()),
    @"isVoiceOverRunning" : @(UIAccessibilityIsVoiceOverRunning()),
    @"isSwitchControlRunning" : @(UIAccessibilityIsSwitchControlRunning()),
    @"isAssistiveTouchRunning" : @(UIAccessibilityIsAssistiveTouchRunning()),
    @"shouldDifferentiateWithoutColor" : @(UIAccessibilityShouldDifferentiateWithoutColor()),
    @"isOnOffSwitchLabelsEnabled" : @(UIAccessibilityIsOnOffSwitchLabelsEnabled()),
    @"prefersCrossFadeTransitions" : @(UIAccessibilityPrefersCrossFadeTransitions()),
    @"isGuidedAccessEnabled" : @(UIAccessibilityIsGuidedAccessEnabled()),
  };
}

// What the build says about the window of the app (Info.plist). Fixed for a build.
static NSDictionary *InfoPlistFacts(void)
{
  NSDictionary *info = NSBundle.mainBundle.infoDictionary ?: @{};
  NSDictionary *sceneManifest = [info[@"UIApplicationSceneManifest"] isKindOfClass:[NSDictionary class]]
      ? info[@"UIApplicationSceneManifest"] : @{};
  id (^plain)(id) = ^id(id value) {
    if ([value isKindOfClass:[NSString class]] || [value isKindOfClass:[NSNumber class]]) {
      return value;
    }
    if ([value isKindOfClass:[NSArray class]]) {
      NSMutableArray *items = [NSMutableArray array];
      for (id item in (NSArray *)value) {
        if ([item isKindOfClass:[NSString class]] || [item isKindOfClass:[NSNumber class]]) {
          [items addObject:item];
        }
      }
      return items;
    }
    return SFNull;
  };
  return @{
    @"UISupportedInterfaceOrientations" : plain(info[@"UISupportedInterfaceOrientations"]),
    @"UISupportedInterfaceOrientationsIPad" : plain(info[@"UISupportedInterfaceOrientations~ipad"]),
    @"UIRequiresFullScreen" : plain(info[@"UIRequiresFullScreen"]),
    @"UIDeviceFamily" : plain(info[@"UIDeviceFamily"]),
    @"UIViewControllerBasedStatusBarAppearance" : plain(info[@"UIViewControllerBasedStatusBarAppearance"]),
    @"UIStatusBarHidden" : plain(info[@"UIStatusBarHidden"]),
    @"UILaunchStoryboardName" : plain(info[@"UILaunchStoryboardName"]),
    @"UIApplicationSupportsMultipleScenes" : plain(sceneManifest[@"UIApplicationSupportsMultipleScenes"]),
    @"DTSDKName" : plain(info[@"DTSDKName"]),
    @"DTPlatformVersion" : plain(info[@"DTPlatformVersion"]),
    @"MinimumOSVersion" : plain(info[@"MinimumOSVersion"]),
  };
}

// The names of the trait definitions (classes) in an array of UITrait. The OS can have traits of its own in the
// array: a name that starts with an underscore is not public and is left out.
static id TraitNames(id traits)
{
  if (![traits isKindOfClass:[NSArray class]]) {
    return SFNull;
  }
  NSMutableArray<NSString *> *names = [NSMutableArray array];
  for (id trait in (NSArray *)traits) {
    if (object_isClass(trait)) {
      NSString *name = NSStringFromClass(trait);
      if (![name hasPrefix:@"_"]) {
        [names addObject:name];
      }
    }
  }
  return [names sortedArrayUsingSelector:@selector(compare:)];
}

static id TraitCount(id traits)
{
  return [traits isKindOfClass:[NSArray class]] ? @([(NSArray *)traits count]) : SFNull;
}

// What the vertical bar rule of the app reads (DeviceUtils.m, XamanVerticalBarEdge): the trait `verticalBarEdge`
// (iOS 27.1; UIVerticalBarEdge: 0 unspecified, 1 leading, 2 trailing) of the window. Here as the raw values of the
// window, the scene and the screen, with the traits that the OS says it depends on.
static NSDictionary *VerticalBarFacts(UIWindow *window, UIWindowScene *scene, UIScreen *screen)
{
  id affecting = SFNull;
  id affectingCount = SFNull;
  SEL selector = NSSelectorFromString(@"systemTraitsAffectingVerticalBarEdge");
  // iOS 27.1: @property (class, readonly) NSArray<UITrait> *systemTraitsAffectingVerticalBarEdge;
  if (Has([UITraitCollection class], selector, "@", "")) {
    @try {
      id traits = ((id (*)(Class, SEL))objc_msgSend)([UITraitCollection class], selector);
      affecting = TraitNames(traits);
      affectingCount = TraitCount(traits);
    } @catch (NSException *exception) {
      affecting = SFNull;
      affectingCount = SFNull;
    }
  }
  return @{
    @"windowEdge" : Reader(@"verticalBarEdge", window.traitCollection),
    @"sceneEdge" : Reader(@"verticalBarEdge", scene.traitCollection),
    @"screenEdge" : Reader(@"verticalBarEdge", screen.traitCollection),
    @"rootViewEdge" : Reader(@"verticalBarEdge", window.rootViewController.viewIfLoaded.traitCollection),
    // the public names, and how many traits the OS gave (it also gives traits that have no public name)
    @"systemTraitsAffectingVerticalBarEdge" : affecting,
    @"systemTraitsAffectingVerticalBarEdgeCount" : affectingCount,
  };
}

static id HingeFacts(id hinge)
{
  if (hinge == nil) {
    return SFNull;
  }
  // UIHinge.angle is in radians; the snapshot has degrees on both platforms
  id radians = Reader(@"angle", hinge);
  return @{
    // UIHingeStatus: 0 unknown, 1 closed, 2 partially open, 3 fully open
    @"status" : Reader(@"status", hinge),
    @"angleDegrees" : [radians isKindOfClass:[NSNumber class]]
        ? [ScreenFactsReader number:[(NSNumber *)radians doubleValue] * 180.0 / M_PI] : SFNull,
  };
}

static NSDictionary *LayoutRulesFacts(void)
{
  CGSize padLayout = [DeviceUtilsModule padLayoutSize];
  return @{
    // what JS gave (setLayoutRules); empty when nothing was given
    @"stored" : [ScreenFactsLayoutRules stored],
    // what the native code uses now
    @"isPadDevice" : @([DeviceUtilsModule isPadDevice]),
    @"padLayoutSize" : [ScreenFactsReader size:padLayout],
  };
}

@implementation ScreenFactsSnapshot

+ (UIWindow *)appWindow
{
  UIApplication *application = UIApplication.sharedApplication;
  id<UIApplicationDelegate> delegate = application.delegate;
  UIWindow *window = [delegate respondsToSelector:@selector(window)] ? delegate.window : nil;
  if (window != nil) {
    return window;
  }
  for (UIScene *scene in application.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) {
      continue;
    }
    UIWindowScene *windowScene = (UIWindowScene *)scene;
    window = windowScene.keyWindow ?: windowScene.windows.firstObject;
    if (window != nil && scene.activationState == UISceneActivationStateForegroundActive) {
      return window;
    }
  }
  return window;
}

+ (NSDictionary *)traits:(UITraitCollection *)traits
{
  if (traits == nil) {
    return @{};
  }
  NSMutableDictionary *facts = [NSMutableDictionary dictionary];
  // each one a public property of UITraitCollection; NSNull on an OS that does not have it
  NSArray<NSString *> *names = @[
    @"userInterfaceIdiom", @"userInterfaceStyle", @"layoutDirection", @"displayScale", @"horizontalSizeClass",
    @"verticalSizeClass", @"forceTouchCapability", @"displayGamut", @"accessibilityContrast", @"userInterfaceLevel",
    @"legibilityWeight", @"activeAppearance", @"imageDynamicRange", @"sceneCaptureState", @"listEnvironment",
    @"tabAccessoryEnvironment", @"splitViewControllerLayoutEnvironment", @"hdrHeadroomUsageLimit",
    @"resolvesNaturalAlignmentWithBaseWritingDirection", @"systemPrefersReducedResourceUsage", @"verticalBarEdge",
  ];
  for (NSString *name in names) {
    facts[name] = Reader(name, traits);
  }
  facts[@"preferredContentSizeCategory"] = OrNull(traits.preferredContentSizeCategory);
  facts[@"typesettingLanguage"] = [ScreenFactsReader valueOf:@"typesettingLanguage" from:traits];
  return facts;
}

+ (NSDictionary *)snapshotWithProbeView:(UIView *)probeView hinge:(id)hinge
{
  UIWindow *window = [self appWindow];
  UIWindowScene *scene = window.windowScene;
  UIScreen *screen = scene.screen ?: window.screen ?: UIScreen.mainScreen;

  id windowFacts = SFNull;
  if (window != nil) {
    windowFacts = @{
      @"bounds" : [ScreenFactsReader rect:window.bounds],
      @"frame" : [ScreenFactsReader rect:window.frame],
      // the window in the coordinates of its screen
      @"frameOnScreen" : FrameOnScreen(window),
      @"safeAreaInsets" : [ScreenFactsReader insets:window.safeAreaInsets],
      @"layoutMargins" : [ScreenFactsReader insets:window.layoutMargins],
      @"isKeyWindow" : @(window.isKeyWindow),
      @"isHidden" : @(window.isHidden),
      @"windowLevel" : [ScreenFactsReader number:window.windowLevel],
      @"hasRootViewController" : window.rootViewController != nil ? @YES : @NO,
      @"layoutRegions" : LayoutRegions(window),
      @"barRegions" : BarRegions(window),
      @"reservedRegions" : NSClassFromString(@"UIViewReservedRegionKind") == Nil ? SFNull : @{
        @"occlusion" : ReservedRegions(window, @"occlusionRegionKind"),
        @"division" : ReservedRegions(window, @"divisionRegionKind"),
      },
      // of the window itself, and of a view that fills the window and asks for the radius of its container
      @"cornerRadii" : CornerRadii(window),
      @"containerCornerRadii" : CornerRadii(probeView.window == window ? probeView : nil),
    };
  }

  return @{
    @"platform" : @"ios",
    // points
    @"unit" : @"pt",
    @"window" : windowFacts,
    @"scene" : SceneFacts(scene, window),
    @"screen" : ScreenFacts(screen),
    @"statusBar" : StatusBarFacts(scene),
    @"traits" : [self traits:window.traitCollection],
    @"sceneTraits" : [self traits:scene.traitCollection],
    @"screenTraits" : [self traits:screen.traitCollection],
    @"verticalBar" : VerticalBarFacts(window, scene, screen),
    @"rootViewController" : window == nil ? SFNull : RootViewControllerFacts(window),
    @"hinge" : HingeFacts(hinge),
    @"device" : DeviceFacts(),
    @"process" : ProcessFacts(),
    @"application" : ApplicationFacts(window),
    @"accessibility" : AccessibilityFacts(),
    @"infoPlist" : InfoPlistFacts(),
    @"layoutRules" : LayoutRulesFacts(),
  };
}

+ (NSArray<NSString *> *)roots
{
  // only objects of the screen, the window, the scene, the traits and the views
  return @[
    @"screen", @"screenMode", @"window", @"keyWindow", @"windowScene", @"sceneGeometry", @"sizeRestrictions",
    @"windowingBehaviors", @"statusBarManager", @"traitCollection", @"sceneTraitCollection", @"screenTraitCollection",
    @"rootView", @"tabBar",
  ];
}

+ (id)objectForRoot:(id)root known:(BOOL *)known
{
  *known = [root isKindOfClass:[NSString class]] && [[self roots] containsObject:root];
  if (!*known) {
    return nil;
  }
  NSString *name = (NSString *)root;
  UIWindow *window = [self appWindow];
  UIWindowScene *scene = window.windowScene;
  UIScreen *screen = scene.screen ?: window.screen ?: UIScreen.mainScreen;
  if ([name isEqualToString:@"screen"]) return screen;
  if ([name isEqualToString:@"screenMode"]) return screen.currentMode;
  if ([name isEqualToString:@"window"]) return window;
  if ([name isEqualToString:@"keyWindow"]) return scene.keyWindow;
  if ([name isEqualToString:@"windowScene"]) return scene;
  if ([name isEqualToString:@"sceneGeometry"]) {
    if (@available(iOS 16.0, *)) return scene.effectiveGeometry;
    return nil;
  }
  if ([name isEqualToString:@"sizeRestrictions"]) return scene.sizeRestrictions;
  if ([name isEqualToString:@"windowingBehaviors"]) {
    if (@available(iOS 16.0, *)) return scene.windowingBehaviors;
    return nil;
  }
  if ([name isEqualToString:@"statusBarManager"]) return scene.statusBarManager;
  if ([name isEqualToString:@"traitCollection"]) return window.traitCollection;
  if ([name isEqualToString:@"sceneTraitCollection"]) return scene.traitCollection;
  if ([name isEqualToString:@"screenTraitCollection"]) return screen.traitCollection;
  if ([name isEqualToString:@"rootView"]) return window.rootViewController.viewIfLoaded;
  if ([name isEqualToString:@"tabBar"]) return FindTabBarController(window.rootViewController, 0).tabBar;
  return nil;
}

+ (NSDictionary *)measure:(UIView *)view
{
  if (view == nil) {
    return @{ @"found" : @NO };
  }
  UIWindow *window = view.window;
  return @{
    @"found" : @YES,
    @"attached" : window != nil ? @YES : @NO,
    @"frameInWindow" : window != nil ? [ScreenFactsReader rect:[view convertRect:view.bounds toView:nil]] : SFNull,
    @"frameOnScreen" : FrameOnScreen(view),
    // the part of the view on each side that the safe area of the window covers
    @"safeAreaInsets" : [ScreenFactsReader insets:view.safeAreaInsets],
    @"windowBounds" : window != nil ? [ScreenFactsReader rect:window.bounds] : SFNull,
  };
}

@end
