//
//  ScreenFactsModule.m
//  Xaman
//

#import "ScreenFactsModule.h"
#import "ScreenFactsChangeGate.h"
#import "ScreenFactsLayoutRules.h"
#import "ScreenFactsReader.h"
#import "ScreenFactsSnapshot.h"

#import <React/RCTBridge.h>
#import <React/RCTUIManager.h>
#import <React/RCTUtils.h>

#import <QuartzCore/QuartzCore.h>
#import <dlfcn.h>
#import <objc/message.h>

static NSString *const kScreenFactsEvent = @"ScreenFactsChanged";

// Process wide: the sequence number goes up each time a snapshot differs from the one before it. It outlives a
// reload of the JS side.
static NSDictionary *lastBuilt = nil;
static NSUInteger sequence = 0;

// A second look after a change: some values settle after the call that told the change (an animation of the system).
static const NSTimeInterval kSettleDelay = 0.4;
// The least time between two looks: a window that the user drags changes its size at each frame.
static const NSTimeInterval kMinCheckInterval = 0.1;
// The hinge angle is a change from this many degrees.
static const double kHingeStepDegrees = 10.0;
// The longest time that getSnapshotSync keeps the JS thread.
static const NSTimeInterval kSyncLimit = 1.0;

static void *kGeometryContext = &kGeometryContext;

#pragma mark - the probe view

// A hidden view that fills the window of the app. UIKit tells a view when its safe area, its size or its traits
// change; the window has no notification for these. The view draws nothing and takes no touch.
@interface ScreenFactsProbeView : UIView
@property (nonatomic, copy) void (^onChange)(void);
@end

@implementation ScreenFactsProbeView

- (instancetype)initWithFrame:(CGRect)frame
{
  if ((self = [super initWithFrame:frame])) {
    self.hidden = YES;
    self.userInteractionEnabled = NO;
    self.isAccessibilityElement = NO;
    self.accessibilityElementsHidden = YES;
    self.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self useContainerCornerRadius];
  }
  return self;
}

// iOS 26: the corner radius of the view follows that of its container
// (UICornerConfiguration with UICornerRadius.containerConcentricRadius). The view is hidden: nothing is drawn.
// -effectiveRadiusForCorner: of this view then tells the radius (ScreenFactsSnapshot.m).
- (void)useContainerCornerRadius
{
  Class radiusClass = NSClassFromString(@"UICornerRadius");
  Class configurationClass = NSClassFromString(@"UICornerConfiguration");
  SEL radiusSelector = NSSelectorFromString(@"containerConcentricRadius");
  SEL configurationSelector = NSSelectorFromString(@"configurationWithRadius:");
  SEL setter = NSSelectorFromString(@"setCornerConfiguration:");
  // iOS 26 (UICornerConfiguration.h): + (UICornerRadius *)containerConcentricRadius;
  // + (instancetype)configurationWithRadius:(UICornerRadius *)radius; UIView: cornerConfiguration (setter)
  if (radiusClass == Nil || configurationClass == Nil ||
      ![ScreenFactsReader target:radiusClass hasMethod:radiusSelector returning:"@" arguments:""] ||
      ![ScreenFactsReader target:configurationClass hasMethod:configurationSelector returning:"@" arguments:"@"] ||
      ![ScreenFactsReader target:self hasMethod:setter returning:"v" arguments:"@"]) {
    return;
  }
  @try {
    id radius = ((id (*)(Class, SEL))objc_msgSend)(radiusClass, radiusSelector);
    if (radius == nil) {
      return;
    }
    id configuration = ((id (*)(Class, SEL, id))objc_msgSend)(configurationClass, configurationSelector, radius);
    if (configuration != nil) {
      ((void (*)(id, SEL, id))objc_msgSend)(self, setter, configuration);
    }
  } @catch (NSException *exception) {
    // the view then has no corner radius of its own
  }
}

- (void)changed
{
  if (self.onChange != nil) {
    self.onChange();
  }
}

- (void)safeAreaInsetsDidChange
{
  [super safeAreaInsetsDidChange];
  [self changed];
}

- (void)layoutMarginsDidChange
{
  [super layoutMarginsDidChange];
  [self changed];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [self changed];
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self changed];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection
{
  [super traitCollectionDidChange:previousTraitCollection];
  [self changed];
}

@end

#pragma mark - the module

@implementation ScreenFactsModule {
  BOOL _observing;
  BOOL _orientationNotifications;
  ScreenFactsChangeGate *_gate;
  CFTimeInterval _checkSeconds;
  ScreenFactsProbeView *_probeView;
  id _hingeInteraction;
  id _hinge;
  __weak UIWindowScene *_observedScene;
}

RCT_EXPORT_MODULE();

- (instancetype)init
{
  if ((self = [super init])) {
    _gate = [[ScreenFactsChangeGate alloc] initWithMinimumInterval:kMinCheckInterval
                                                       settleDelay:kSettleDelay
                                                  hingeStepDegrees:kHingeStepDegrees];
  }
  return self;
}

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

// UIKit is read on the main thread.
- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (NSArray<NSString *> *)supportedEvents
{
  return @[ kScreenFactsEvent ];
}

- (void)startObserving
{
  [_gate setListening:YES];
  [self attach];
  // the first listener gets the snapshot of now (also after a reload of the JS side, and when a listener comes
  // again after the last one went)
  [self scheduleCheck];
}

- (void)stopObserving
{
  [_gate setListening:NO];
  [self detach];
  // nothing of the module stays in the window while nothing listens
  [self removeProbeView];
}

- (void)invalidate
{
  ScreenFactsChangeGate *gate = _gate;
  // the block keeps the module until the observers are gone
  RCTExecuteOnMainQueue(^{
    [gate setListening:NO];
    [self detach];
    [self removeProbeView];
  });
  [super invalidate];
}

- (void)dealloc
{
  // the observers hold no reference to the module; the scene is observed with key-value observing, which does
  UIWindowScene *scene = _observedScene;
  if (scene != nil) {
    @try {
      [scene removeObserver:self forKeyPath:@"effectiveGeometry" context:kGeometryContext];
    } @catch (NSException *exception) {
    }
  }
}

#pragma mark probe view, hinge

// The probe view in the window of the app. It is there while JS listens, and for the time of one snapshot when
// nothing listens; moved when the app has another window.
- (void)ensureProbeView
{
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  if (window == nil) {
    return;
  }
  if (_probeView == nil) {
    _probeView = [[ScreenFactsProbeView alloc] initWithFrame:window.bounds];
    __weak ScreenFactsModule *weakSelf = self;
    _probeView.onChange = ^{
      [weakSelf scheduleCheck];
    };
    [self addHingeInteraction];
  }
  if (_probeView.superview != window) {
    [_probeView removeFromSuperview];
    _probeView.frame = window.bounds;
    // behind every other view of the window
    [window insertSubview:_probeView atIndex:0];
    // only this view: the corner radius of a view is known after its layout
    [_probeView layoutIfNeeded];
  }
}

- (void)removeProbeView
{
  _probeView.onChange = nil;
  [_probeView removeFromSuperview];
  _probeView = nil;
  _hingeInteraction = nil;
  _hinge = nil;
}

// iOS 27.1 (UIHingeInteraction.h): UIHingeInteraction tells the state of the hinge of a fold phone to a handler.
// - (instancetype)initWithUpdateHandler:(void (^)(UIHingeInteraction *, UIHingeInteractionUpdate *))updateHandler;
// UIHingeInteractionUpdate: @property (readonly, copy, nullable) UIHinge *hinge;
- (void)addHingeInteraction
{
  Class interactionClass = NSClassFromString(@"UIHingeInteraction");
  SEL initializer = NSSelectorFromString(@"initWithUpdateHandler:");
  if (interactionClass == Nil || ![interactionClass instancesRespondToSelector:initializer] ||
      ![interactionClass conformsToProtocol:@protocol(UIInteraction)]) {
    return;
  }
  NSMethodSignature *signature = [interactionClass instanceMethodSignatureForSelector:initializer];
  if (signature == nil || signature.numberOfArguments != 3 || signature.methodReturnType[0] != '@' ||
      [signature getArgumentTypeAtIndex:2][0] != '@') {
    return;
  }
  __weak ScreenFactsModule *weakSelf = self;
  void (^handler)(id, id) = ^(id interaction, id update) {
    ScreenFactsModule *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    id hinge = nil;
    SEL hingeSelector = NSSelectorFromString(@"hinge");
    @try {
      if ([ScreenFactsReader target:update hasMethod:hingeSelector returning:"@" arguments:""]) {
        hinge = ((id (*)(id, SEL))objc_msgSend)(update, hingeSelector);
      }
    } @catch (NSException *exception) {
      hinge = nil;
    }
    strongSelf->_hinge = hinge;
    [strongSelf scheduleCheck];
  };
  @try {
    id interaction = ((id (*)(id, SEL, id))objc_msgSend)([interactionClass alloc], initializer, handler);
    if (interaction != nil) {
      _hingeInteraction = interaction;
      [_probeView addInteraction:(id<UIInteraction>)interaction];
    }
  } @catch (NSException *exception) {
    _hingeInteraction = nil;
  }
}

#pragma mark observers

- (void)attach
{
  if (_observing) {
    return;
  }
  _observing = YES;
  [self ensureProbeView];

  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  NSMutableArray<NSNotificationName> *names = [NSMutableArray arrayWithArray:@[
    UIApplicationDidBecomeActiveNotification,
    UIApplicationWillEnterForegroundNotification,
    UISceneDidActivateNotification,
    UISceneWillEnterForegroundNotification,
    UISceneWillConnectNotification,
    UISceneDidDisconnectNotification,
    UIWindowDidBecomeKeyNotification,
    UIWindowDidBecomeVisibleNotification,
    UIDeviceOrientationDidChangeNotification,
    UIContentSizeCategoryDidChangeNotification,
    UIScreenModeDidChangeNotification,
    NSProcessInfoPowerStateDidChangeNotification,
    NSProcessInfoThermalStateDidChangeNotification,
    UIAccessibilityBoldTextStatusDidChangeNotification,
    UIAccessibilityReduceMotionStatusDidChangeNotification,
    UIAccessibilityReduceTransparencyStatusDidChangeNotification,
    UIAccessibilityDarkerSystemColorsStatusDidChangeNotification,
    UIAccessibilityInvertColorsStatusDidChangeNotification,
    UIAccessibilityGrayscaleStatusDidChangeNotification,
    UIAccessibilityVoiceOverStatusDidChangeNotification,
    UIAccessibilitySwitchControlStatusDidChangeNotification,
    UIAccessibilityAssistiveTouchStatusDidChangeNotification,
    UIAccessibilityShouldDifferentiateWithoutColorDidChangeNotification,
    UIAccessibilityOnOffSwitchLabelsDidChangeNotification,
    UIAccessibilityPrefersCrossFadeTransitionsStatusDidChangeNotification,
    UIAccessibilityGuidedAccessStatusDidChangeNotification,
  ]];
  // Deprecated for scenes, but the system still posts them when the status bar changes.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  [names addObject:UIApplicationDidChangeStatusBarFrameNotification];
  [names addObject:UIApplicationDidChangeStatusBarOrientationNotification];
#pragma clang diagnostic pop
  // iOS 27: looked up by its symbol, so that the file builds with an older SDK
  NSNotificationName __unsafe_unretained *reducedResourceUsage = (NSNotificationName __unsafe_unretained *)dlsym(
      RTLD_DEFAULT, "UIApplicationSystemPrefersReducedResourceUsageDidChangeNotification");
  if (reducedResourceUsage != NULL && *reducedResourceUsage != nil) {
    [names addObject:*reducedResourceUsage];
  }
  for (NSNotificationName name in names) {
    [center addObserver:self selector:@selector(somethingChanged:) name:name object:nil];
  }

  // The thermal state notification only comes after the state was read once.
  (void)NSProcessInfo.processInfo.thermalState;

  // UIDevice.orientation is "unknown" until the device generates orientation notifications. Nestable: this module
  // ends what it began (detach).
  [UIDevice.currentDevice beginGeneratingDeviceOrientationNotifications];
  _orientationNotifications = YES;

  [self observeScene];
}

- (void)detach
{
  if (!_observing) {
    return;
  }
  _observing = NO;
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  if (_orientationNotifications) {
    _orientationNotifications = NO;
    [UIDevice.currentDevice endGeneratingDeviceOrientationNotifications];
  }
  [self unobserveScene];
}

// UIWindowScene.effectiveGeometry (iOS 16) is key-value observing compliant: it changes when the system gives the
// scene another size or orientation.
- (void)observeScene
{
  UIWindowScene *scene = [ScreenFactsSnapshot appWindow].windowScene;
  if (scene == _observedScene) {
    return;
  }
  [self unobserveScene];
  if (scene == nil) {
    return;
  }
  if (@available(iOS 16.0, *)) {
    [scene addObserver:self forKeyPath:@"effectiveGeometry" options:0 context:kGeometryContext];
    _observedScene = scene;
  }
}

- (void)unobserveScene
{
  UIWindowScene *scene = _observedScene;
  _observedScene = nil;
  if (scene != nil) {
    @try {
      [scene removeObserver:self forKeyPath:@"effectiveGeometry" context:kGeometryContext];
    } @catch (NSException *exception) {
    }
  }
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context
{
  if (context != kGeometryContext) {
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
    return;
  }
  __weak ScreenFactsModule *weakSelf = self;
  RCTExecuteOnMainQueue(^{
    [weakSelf scheduleCheck];
  });
}

- (void)somethingChanged:(NSNotification *)notification
{
  __weak ScreenFactsModule *weakSelf = self;
  RCTExecuteOnMainQueue(^{
    [weakSelf scheduleCheck];
  });
}

#pragma mark snapshot, change event

// The snapshot of now, with its sequence number.
- (NSDictionary *)buildSnapshot
{
  BOOL hadProbeView = _probeView != nil;
  [self ensureProbeView];
  NSDictionary *snapshot = [ScreenFactsSnapshot snapshotWithProbeView:_probeView hinge:_hinge];
  if (!hadProbeView && !_observing) {
    // nothing listens: the view was there for this snapshot only
    [self removeProbeView];
  }
  if (lastBuilt == nil ||
      [ScreenFactsChangeGate changedGroupsFrom:lastBuilt to:snapshot hingeStepDegrees:kHingeStepDegrees].count > 0) {
    lastBuilt = snapshot;
    sequence += 1;
  }
  NSMutableDictionary *result = [snapshot mutableCopy];
  result[@"seq"] = @(sequence);
  return result;
}

// Many signals come for one change (a turn of the device: size, safe area, traits, orientation). They are taken
// together: one look, at least kMinCheckInterval after the look before it, and one more after the values have
// settled (ScreenFactsChangeGate).
- (void)scheduleCheck
{
  NSTimeInterval wait = [_gate signalAt:CACurrentMediaTime()];
  if (wait < 0.0) {
    return;
  }
  __weak ScreenFactsModule *weakSelf = self;
  dispatch_block_t look = ^{
    ScreenFactsModule *strongSelf = weakSelf;
    if (strongSelf != nil && [strongSelf->_gate beginCheckAt:CACurrentMediaTime()]) {
      [strongSelf check];
      [strongSelf planSettle];
    }
  };
  if (wait == 0.0) {
    dispatch_async(dispatch_get_main_queue(), look);
  } else {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(wait * NSEC_PER_SEC)), dispatch_get_main_queue(), look);
  }
}

- (void)planSettle
{
  if (![_gate planSettle]) {
    return;
  }
  __weak ScreenFactsModule *weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(_gate.settleDelay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    ScreenFactsModule *strongSelf = weakSelf;
    if (strongSelf != nil && [strongSelf->_gate beginSettleCheckAt:CACurrentMediaTime()]) {
      [strongSelf check];
    }
  });
}

// One look. An exception here (an object of the system that goes away during the look) must not end the app:
// the look then gives no event.
- (void)check
{
  CFTimeInterval started = CACurrentMediaTime();
  @try {
    if (_observing) {
      // the app can have another window or scene now
      [self observeScene];
    }
    NSDictionary *event = [_gate eventForSnapshot:[self buildSnapshot]];
    if (event != nil && _gate.hasListeners) {
      [self sendEventWithName:kScreenFactsEvent body:event];
    }
  } @catch (NSException *exception) {
    // no event for this look
  }
  _checkSeconds += CACurrentMediaTime() - started;
}

#pragma mark JS API

RCT_EXPORT_METHOD(getSnapshot:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  @try {
    resolve([self buildSnapshot]);
  } @catch (NSException *exception) {
    reject(@"SNAPSHOT_FAILED", exception.reason ?: @"", nil);
  }
}

// The snapshot as the answer of the call itself: for code that runs while the JS bundle loads. The JS thread waits
// for the main thread here, for kSyncLimit at most: null when the main thread did not answer in that time.
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(getSnapshotSync)
{
  NSDictionary * (^build)(void) = ^NSDictionary * {
    @try {
      return [self buildSnapshot];
    } @catch (NSException *exception) {
      return nil;
    }
  };
  if ([NSThread isMainThread]) {
    return build() ?: (id)kCFNull;
  }
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  NSMutableArray *holder = [NSMutableArray array];
  dispatch_async(dispatch_get_main_queue(), ^{
    NSDictionary *snapshot = build();
    @synchronized(holder) {
      if (snapshot != nil) {
        [holder addObject:snapshot];
      }
    }
    dispatch_semaphore_signal(done);
  });
  if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kSyncLimit * NSEC_PER_SEC))) != 0) {
    return (id)kCFNull;
  }
  @synchronized(holder) {
    return holder.firstObject ?: (id)kCFNull;
  }
}

RCT_EXPORT_METHOD(getRoots:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve([ScreenFactsSnapshot roots]);
}

// One public property of one of the roots, by its name. Always resolves: { available, value, type } or
// { available: NO, reason }.
RCT_EXPORT_METHOD(read:(id)root
                  name:(id)name
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  BOOL known = NO;
  id target = [ScreenFactsSnapshot objectForRoot:root known:&known];
  if (!known) {
    resolve(@{ @"available" : @NO, @"reason" : ScreenFactsReasonUnknownRoot });
    return;
  }
  resolve([ScreenFactsReader read:name from:target]);
}

RCT_EXPORT_METHOD(getLayoutRules:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@{ @"supported" : @YES, @"stored" : [ScreenFactsLayoutRules stored] });
}

// Values from JS for rules that native code decides (docs/screen-facts.md, "Layout rules"). The valid part of
// `rules` takes the place of what was stored; an empty object removes everything.
RCT_EXPORT_METHOD(setLayoutRules:(id)rules
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *stored = [ScreenFactsLayoutRules set:[rules isKindOfClass:[NSDictionary class]] ? rules : nil];
  // the window size request and the orientations are used at once (with nothing stored: the native rule again);
  // the iPad layout size at the next start of JS
  [ScreenFactsLayoutRules applyToScenes];
  [self scheduleCheck];
  resolve(@{ @"supported" : @YES, @"stored" : stored });
}

// One view of the app, by its React tag: its rectangle in the window and on the screen, and the part of each side
// that the safe area covers. { found: NO } when there is no such view.
RCT_EXPORT_METHOD(measureView:(id)reactTag
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  UIView *view = nil;
  @try {
    if ([reactTag isKindOfClass:[NSNumber class]] && CFGetTypeID((__bridge CFTypeRef)reactTag) != CFBooleanGetTypeID() &&
        [reactTag doubleValue] == floor([reactTag doubleValue]) && [reactTag doubleValue] > 0.0) {
      view = [self.bridge.uiManager viewForReactTag:(NSNumber *)reactTag];
    }
    resolve([ScreenFactsSnapshot measure:view]);
  } @catch (NSException *exception) {
    resolve(@{ @"found" : @NO });
  }
}

// How much work the change event was: the signals of the system, the looks, the events, the time of the looks.
RCT_EXPORT_METHOD(getStats:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@{
    @"signals" : @(_gate.signals),
    @"checks" : @(_gate.checks),
    @"events" : @(_gate.events),
    @"checkMilliseconds" : @(round(_checkSeconds * 1000.0)),
    @"listening" : _gate.hasListeners ? @YES : @NO,
    @"observing" : _observing ? @YES : @NO,
    @"probeViewInWindow" : _probeView.superview != nil ? @YES : @NO,
  });
}

@end
