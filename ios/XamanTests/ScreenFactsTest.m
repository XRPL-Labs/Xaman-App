//
//  ScreenFactsTest.m
//  XamanTests
//
//  The screen facts module (docs/screen-facts.md): the conversion of values, the refusals of the read-by-name
//  function, the snapshot, the rules of the change event, and the layout rules that JS can give.
//  The same rules are checked on Android in android/app/src/test/java/libs/screenfacts/.
//

#import <XCTest/XCTest.h>

#import <React/RCTBridge.h>

#import "../Xaman/AppDelegate.h"
#import "../Xaman/SceneDelegate.h"
#import "../Xaman/Libs/Utils/DeviceUtils.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsChangeGate.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsLayoutRules.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsModule.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsReader.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsSnapshot.h"

// The methods that React Native makes of the module for JS.
@interface ScreenFactsModule (Test)
- (void)getSnapshot:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)getStats:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)measureView:(id)reactTag resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)read:(id)root name:(id)name resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end

// The identity of the launch that the layout rules see in a test.
static NSString *testLaunch = nil;

// An object with every kind of property and method the reader can meet. Each getter and method counts its calls:
// a refused name must not call anything.
@interface SFTestTarget : NSObject
@property (nonatomic, assign) NSInteger calls;

@property (nonatomic, readonly) NSInteger count;
@property (nonatomic, readonly) NSUInteger unsignedCount;
@property (nonatomic, readonly) int smallCount;
@property (nonatomic, readonly) CGFloat ratio;
@property (nonatomic, readonly) float single;
@property (nonatomic, readonly) CGFloat notANumber;
@property (nonatomic, readonly) CGFloat infinite;
@property (nonatomic, readonly, getter=isEnabled) BOOL enabled;
@property (nonatomic, readonly) NSString *title;
@property (nonatomic, readonly, nullable) NSString *missingTitle;
@property (nonatomic, readonly) NSNumber *boxed;
@property (nonatomic, readonly) CGRect frame;
@property (nonatomic, readonly) CGSize size;
@property (nonatomic, readonly) CGPoint point;
@property (nonatomic, readonly) UIEdgeInsets insets;
@property (nonatomic, readonly) NSDirectionalEdgeInsets directionalInsets;
@property (nonatomic, readonly) CGAffineTransform transform;
@property (nonatomic, readonly) NSOperatingSystemVersion version;

// not value types
@property (nonatomic, readonly) NSObject *child;
@property (nonatomic, readonly) id anything;
@property (nonatomic, readonly) NSArray *list;
@property (nonatomic, readonly) NSDictionary *map;
@property (nonatomic, readonly) Class kind;
@property (nonatomic, readonly) SEL selectorValue;
@property (nonatomic, readonly) void *pointer;
@property (nonatomic, readonly) void (^block)(void);
@property (nonatomic, readonly) NSRange range;

// a getter that raises an exception
@property (nonatomic, readonly) NSInteger broken;
// a property whose getter has a private name
@property (nonatomic, readonly, getter=_secretValue) NSInteger secret;

// methods that are not properties
- (BOOL)fire;
- (NSInteger)answer;
- (NSInteger)valueWith:(NSInteger)value;
- (void)reset;
- (BOOL)becomeActive;
- (NSString *)isNamed;

// public "properties" without a declaration at run time (the OS declares some in a category)
- (BOOL)isReady;
- (BOOL)hasContent;
- (BOOL)isiOSThing;
- (CGFloat)level;
- (void)setLevel:(CGFloat)level;
@end

@implementation SFTestTarget
- (NSInteger)count { self.calls += 1; return -42; }
- (NSUInteger)unsignedCount { self.calls += 1; return 42; }
- (int)smallCount { self.calls += 1; return 7; }
- (CGFloat)ratio { self.calls += 1; return 2.5; }
- (float)single { self.calls += 1; return 0.5f; }
- (CGFloat)notANumber { self.calls += 1; return NAN; }
- (CGFloat)infinite { self.calls += 1; return INFINITY; }
- (BOOL)isEnabled { self.calls += 1; return YES; }
- (NSString *)title { self.calls += 1; return @"a title"; }
- (NSString *)missingTitle { self.calls += 1; return nil; }
- (NSNumber *)boxed { self.calls += 1; return @(12.5); }
- (CGRect)frame { self.calls += 1; return CGRectMake(1, 2, 3, 4); }
- (CGSize)size { self.calls += 1; return CGSizeMake(5, 6); }
- (CGPoint)point { self.calls += 1; return CGPointMake(7, 8); }
- (UIEdgeInsets)insets { self.calls += 1; return UIEdgeInsetsMake(1, 2, 3, 4); }
- (NSDirectionalEdgeInsets)directionalInsets { self.calls += 1; return NSDirectionalEdgeInsetsMake(1, 2, 3, 4); }
- (CGAffineTransform)transform { self.calls += 1; return CGAffineTransformMake(1, 2, 3, 4, 5, 6); }
- (NSOperatingSystemVersion)version { self.calls += 1; return (NSOperatingSystemVersion){27, 2, 1}; }
- (NSObject *)child { self.calls += 1; return [NSObject new]; }
- (id)anything { self.calls += 1; return @"text"; }
- (NSArray *)list { self.calls += 1; return @[]; }
- (NSDictionary *)map { self.calls += 1; return @{}; }
- (Class)kind { self.calls += 1; return [NSObject class]; }
- (SEL)selectorValue { self.calls += 1; return @selector(description); }
- (void *)pointer { self.calls += 1; return NULL; }
- (void (^)(void))block { self.calls += 1; return nil; }
- (NSRange)range { self.calls += 1; return NSMakeRange(1, 2); }
- (NSInteger)broken { self.calls += 1; [NSException raise:@"SFTest" format:@"broken"]; return 0; }
- (NSInteger)_secretValue { self.calls += 1; return 99; }
- (BOOL)fire { self.calls += 1; return YES; }
- (NSInteger)answer { self.calls += 1; return 42; }
- (NSInteger)valueWith:(NSInteger)value { self.calls += 1; return value; }
- (void)reset { self.calls += 1; }
- (BOOL)becomeActive { self.calls += 1; return YES; }
- (NSString *)isNamed { self.calls += 1; return @"name"; }
- (BOOL)isReady { self.calls += 1; return YES; }
- (BOOL)hasContent { self.calls += 1; return NO; }
- (BOOL)isiOSThing { self.calls += 1; return YES; }
- (CGFloat)level { self.calls += 1; return 0.75; }
- (void)setLevel:(CGFloat)level { self.calls += 1; }
@end

@interface ScreenFactsTest : XCTestCase
@end

@implementation ScreenFactsTest {
  NSUserDefaults *_defaults;
  NSString *_suite;
}

- (void)setUp {
  _suite = [NSString stringWithFormat:@"ScreenFactsTest.%@", NSUUID.UUID.UUIDString];
  _defaults = [[NSUserDefaults alloc] initWithSuiteName:_suite];
  [ScreenFactsLayoutRules useDefaults:_defaults];
  // a launch of the bundle "update-a" on build 600 of an iPhone
  testLaunch = @"update-a|600|iPhone18,1";
  [ScreenFactsLayoutRules useLaunchIdentity:^NSString * {
    return testLaunch;
  }];
  [ScreenFactsLayoutRules resetProcessStateForTests];
  [ScreenFactsLayoutRules launchIsKnown];
}

- (void)tearDown {
  // nothing of a test stays on the scene of the host app
  [ScreenFactsLayoutRules set:nil];
  [ScreenFactsLayoutRules applyToScenes];
  [ScreenFactsLayoutRules useLaunchIdentity:nil];
  [ScreenFactsLayoutRules useDefaults:nil];
  [_defaults removePersistentDomainForName:_suite];
  // the host app again: its own launch, its own store
  [ScreenFactsLayoutRules resetProcessStateForTests];
  [ScreenFactsLayoutRules launchIsKnown];
}

// A launch of another bundle (or build, or device) in the same test.
- (void)launch:(NSString *)identity {
  testLaunch = identity;
  [ScreenFactsLayoutRules resetProcessStateForTests];
  [ScreenFactsLayoutRules launchIsKnown];
}

static void AssertRefused(NSDictionary *result, NSString *reason, NSString *what) {
  XCTAssertEqualObjects(result[@"available"], @NO, @"%@", what);
  XCTAssertEqualObjects(result[@"reason"], reason, @"%@", what);
  XCTAssertNil(result[@"value"], @"%@", what);
}

#pragma mark - conversion

- (void)testNumbersThatAreNotFiniteBecomeNull {
  XCTAssertEqualObjects([ScreenFactsReader number:1.5], @1.5);
  XCTAssertEqualObjects([ScreenFactsReader number:0], @0);
  XCTAssertEqualObjects([ScreenFactsReader number:NAN], [NSNull null]);
  XCTAssertEqualObjects([ScreenFactsReader number:INFINITY], [NSNull null]);
  XCTAssertEqualObjects([ScreenFactsReader number:-INFINITY], [NSNull null]);
  // the largest finite value is a number (the default maximum size of a scene)
  XCTAssertEqualObjects([ScreenFactsReader number:CGFLOAT_MAX], @(CGFLOAT_MAX));
}

- (void)testStructs {
  XCTAssertEqualObjects([ScreenFactsReader rect:CGRectMake(1, 2, 3, 4)],
                        (@{ @"x" : @1, @"y" : @2, @"width" : @3, @"height" : @4 }));
  XCTAssertEqualObjects([ScreenFactsReader size:CGSizeMake(5, 6)], (@{ @"width" : @5, @"height" : @6 }));
  XCTAssertEqualObjects([ScreenFactsReader point:CGPointMake(7, 8)], (@{ @"x" : @7, @"y" : @8 }));
  XCTAssertEqualObjects([ScreenFactsReader insets:UIEdgeInsetsMake(1, 2, 3, 4)],
                        (@{ @"top" : @1, @"left" : @2, @"bottom" : @3, @"right" : @4 }));
  XCTAssertEqualObjects([ScreenFactsReader directionalInsets:NSDirectionalEdgeInsetsMake(1, 2, 3, 4)],
                        (@{ @"top" : @1, @"leading" : @2, @"bottom" : @3, @"trailing" : @4 }));
  // a rect with a value that is not finite is still valid JSON
  NSDictionary *rect = [ScreenFactsReader rect:CGRectMake(INFINITY, NAN, CGFLOAT_MAX, 0)];
  XCTAssertTrue([NSJSONSerialization isValidJSONObject:rect]);
  XCTAssertEqualObjects(rect[@"x"], [NSNull null]);
  XCTAssertEqualObjects(rect[@"y"], [NSNull null]);
}

#pragma mark - read by name: values

- (void)testReadsValueProperties {
  SFTestTarget *target = [SFTestTarget new];
  NSDictionary<NSString *, id> *expected = @{
    @"count" : @(-42),
    @"unsignedCount" : @42,
    @"smallCount" : @7,
    @"ratio" : @2.5,
    @"single" : @0.5,
    @"notANumber" : [NSNull null],
    @"infinite" : [NSNull null],
    @"enabled" : @YES,
    @"isEnabled" : @YES,
    @"title" : @"a title",
    @"missingTitle" : [NSNull null],
    @"boxed" : @12.5,
    @"frame" : @{ @"x" : @1, @"y" : @2, @"width" : @3, @"height" : @4 },
    @"size" : @{ @"width" : @5, @"height" : @6 },
    @"point" : @{ @"x" : @7, @"y" : @8 },
    @"insets" : @{ @"top" : @1, @"left" : @2, @"bottom" : @3, @"right" : @4 },
    @"directionalInsets" : @{ @"top" : @1, @"leading" : @2, @"bottom" : @3, @"trailing" : @4 },
    @"transform" : @{ @"a" : @1, @"b" : @2, @"c" : @3, @"d" : @4, @"tx" : @5, @"ty" : @6 },
    @"version" : @{ @"majorVersion" : @27, @"minorVersion" : @2, @"patchVersion" : @1 },
  };
  for (NSString *name in expected) {
    NSDictionary *result = [ScreenFactsReader read:name from:target];
    XCTAssertEqualObjects(result[@"available"], @YES, @"%@", name);
    XCTAssertEqualObjects(result[@"value"], expected[name], @"%@", name);
    XCTAssertTrue([result[@"type"] isKindOfClass:[NSString class]], @"%@", name);
    XCTAssertTrue([NSJSONSerialization isValidJSONObject:result], @"%@", name);
  }
  XCTAssertEqual(target.calls, (NSInteger)expected.count);
}

#pragma mark - read by name: refusals

- (void)testRefusesNamesThatAreNotPlainPropertyNames {
  SFTestTarget *target = [SFTestTarget new];
  NSMutableString *tooLong = [NSMutableString string];
  for (int index = 0; index < 65; index++) {
    [tooLong appendString:@"a"];
  }
  NSArray *names = @[
    @"", @" ", @"count ", @" count", @"a.b", @"count.description", @"valueWith:", @"count:", @"a b", @"a-b", @"a+b",
    @"1count", @"cöunt", @"count\n", @"count\0", @"@count", @"@sum.count", @"#", @"count()", @"self.count", @"a_b",
    @"count_", tooLong, @42, @YES, [NSNull null], @[ @"count" ], @{ @"name" : @"count" },
  ];
  for (id name in names) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonInvalidName, [name description]);
  }
  AssertRefused([ScreenFactsReader read:nil from:target], ScreenFactsReasonInvalidName, @"nil");
  XCTAssertEqual(target.calls, 0);
}

- (void)testRefusesPrivateNames {
  SFTestTarget *target = [SFTestTarget new];
  for (NSString *name in @[ @"_count", @"_", @"__count", @"_secretValue", @"_calls", @"_ivarLayout" ]) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonPrivateName, name);
  }
  // a public name whose getter is private
  AssertRefused([ScreenFactsReader read:@"secret" from:target], ScreenFactsReasonNotAProperty, @"secret");
  XCTAssertEqual(target.calls, 0);
}

- (void)testRefusesWhatIsNotADeclaredProperty {
  SFTestTarget *target = [SFTestTarget new];
  NSArray<NSString *> *names = @[
    // methods of the class that are not properties: never called
    @"fire", @"answer", @"reset", @"valueWith", @"becomeActive", @"setLevel", @"active",
    // methods of NSObject
    @"init", @"new", @"alloc", @"copy", @"mutableCopy", @"dealloc", @"retain", @"release", @"autorelease", @"class",
    @"self", @"finalize", @"retainCount", @"zone",
    // names that do not exist
    @"unknown", @"Count", @"COUNT", @"isCount", @"isTitle", @"getCount", @"enabledd", @"isenabled",
  ];
  for (NSString *name in names) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonNotAProperty, name);
  }
  XCTAssertEqual(target.calls, 0);
}

// A getter that has no property declaration at run time is not read, whatever its name says, and with or without
// a setter. Nothing is called.
- (void)testRefusesGettersWithoutADeclaration {
  SFTestTarget *target = [SFTestTarget new];
  for (NSString *name in @[ @"isReady", @"ready", @"hasContent", @"content", @"isiOSThing", @"iOSThing", @"level",
                            @"isNamed", @"named" ]) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonNotAProperty, name);
  }
  XCTAssertEqual(target.calls, 0);
}

// Properties that NSObject declares (in the class, a category or its protocol) are no facts of an object of the
// screen. They are refused on every object, and nothing is called.
- (void)testRefusesPropertiesOfNSObject {
  SFTestTarget *target = [SFTestTarget new];
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  for (NSString *name in @[ @"description", @"debugDescription", @"hash", @"superclass", @"accessibilityLabel",
                            @"accessibilityValue", @"accessibilityHint", @"accessibilityLanguage" ]) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonNotAProperty, name);
    AssertRefused([ScreenFactsReader read:name from:window], ScreenFactsReasonNotAProperty, name);
    AssertRefused([ScreenFactsReader read:name from:window.traitCollection], ScreenFactsReasonNotAProperty, name);
  }
  XCTAssertEqual(target.calls, 0);
  // the properties of the class itself are still read
  XCTAssertEqualObjects([ScreenFactsReader read:@"count" from:target][@"value"], @(-42));
  XCTAssertEqualObjects([ScreenFactsReader read:@"title" from:target][@"value"], @"a title");
  XCTAssertEqualObjects([ScreenFactsReader read:@"bounds" from:window][@"value"], [ScreenFactsReader rect:window.bounds]);
}

// The check before a call by name: the method must be there with the return type and the arguments of the header.
- (void)testMethodCheckBeforeACallByName {
  SFTestTarget *target = [SFTestTarget new];
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(count) returning:"q" arguments:""]);
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(ratio) returning:@encode(CGFloat) arguments:""]);
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(insets) returning:@encode(UIEdgeInsets) arguments:""]);
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(title) returning:"@" arguments:""]);
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(block) returning:"@" arguments:""]);
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(valueWith:) returning:"q" arguments:"q"]);
  XCTAssertTrue([ScreenFactsReader target:target hasMethod:@selector(setLevel:) returning:"v" arguments:"d"]);
  XCTAssertTrue([ScreenFactsReader target:[NSString class] hasMethod:@selector(stringWithString:) returning:"@" arguments:"@"]);
  // another return type, another number of arguments, another argument type, no such method, no object
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(count) returning:"@" arguments:""]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(title) returning:"q" arguments:""]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(insets) returning:@encode(CGRect) arguments:""]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(count) returning:"q" arguments:"q"]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(valueWith:) returning:"q" arguments:""]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(valueWith:) returning:"q" arguments:"@"]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:@selector(valueWith:) returning:"q" arguments:"qq"]);
  XCTAssertFalse([ScreenFactsReader target:target hasMethod:NSSelectorFromString(@"notThere") returning:"q" arguments:""]);
  XCTAssertFalse([ScreenFactsReader target:nil hasMethod:@selector(count) returning:"q" arguments:""]);
  XCTAssertFalse([ScreenFactsReader target:[NSString class] hasMethod:@selector(length) returning:"Q" arguments:""]);
  XCTAssertEqual(target.calls, 0);
}

- (void)testRefusesPropertiesThatAreNotValueTypes {
  SFTestTarget *target = [SFTestTarget new];
  NSArray<NSString *> *names = @[
    @"child", @"anything", @"list", @"map", @"kind", @"selectorValue", @"pointer", @"block", @"range",
  ];
  for (NSString *name in names) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonUnsupportedType, name);
  }
  // nothing was called: the type comes from the declaration
  XCTAssertEqual(target.calls, 0);
}

- (void)testAGetterThatRaisesAnExceptionIsARefusal {
  SFTestTarget *target = [SFTestTarget new];
  AssertRefused([ScreenFactsReader read:@"broken" from:target], ScreenFactsReasonException, @"broken");
}

- (void)testNoObject {
  AssertRefused([ScreenFactsReader read:@"count" from:nil], ScreenFactsReasonNoObject, @"nil");
  AssertRefused([ScreenFactsReader read:@"count" from:[NSNull null]], ScreenFactsReasonNoObject, @"NSNull");
  XCTAssertEqualObjects([ScreenFactsReader valueOf:@"count" from:nil], [NSNull null]);
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"count" from:nil], [NSNull null]);
}

- (void)testValueOfGetterTakesAGetterThatIsNoProperty {
  SFTestTarget *target = [SFTestTarget new];
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"answer" from:target], @42);
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"isEnabled" from:target], @YES);
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"frame" from:target][@"width"], @3);
  // not there, with an argument, an object, no value, an exception, a name that is not valid: NSNull
  for (NSString *name in @[ @"unknown", @"valueWith:", @"child", @"title", @"reset", @"broken", @"a.b", @"_secretValue" ]) {
    XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:name from:target], [NSNull null], @"%@", name);
  }
}

// The real objects: an action is never run, an object is never given, a public value is read.
- (void)testRealObjects {
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  XCTAssertNotNil(window);
  BOOL wasKey = window.isKeyWindow;
  BOOL wasHidden = window.isHidden;
  UIViewController *root = window.rootViewController;
  NSUInteger subviews = window.subviews.count;

  NSArray<NSString *> *refused = @[
    @"becomeFirstResponder", @"resignFirstResponder", @"removeFromSuperview", @"makeKeyAndVisible", @"makeKeyWindow",
    @"becomeKeyWindow", @"resignKeyWindow", @"layoutIfNeeded", @"setNeedsLayout", @"sizeToFit", @"dealloc", @"release",
    @"init", @"copy", @"layer", @"rootViewController", @"subviews", @"windowScene", @"screen", @"superview",
    @"backgroundColor", @"traitCollection", @"safeAreaLayoutGuide", @"keyboardLayoutGuide", @"gestureRecognizers",
  ];
  for (NSString *name in refused) {
    NSDictionary *result = [ScreenFactsReader read:name from:window];
    XCTAssertEqualObjects(result[@"available"], @NO, @"%@", name);
  }
  XCTAssertEqual(window.isKeyWindow, wasKey);
  XCTAssertEqual(window.isHidden, wasHidden);
  XCTAssertEqual(window.rootViewController, root);
  XCTAssertEqual(window.subviews.count, subviews);

  UIDevice *device = UIDevice.currentDevice;
  BOOL generating = device.isGeneratingDeviceOrientationNotifications;
  for (NSString *name in @[ @"playInputClick", @"beginGeneratingDeviceOrientationNotifications",
                            @"endGeneratingDeviceOrientationNotifications", @"identifierForVendor" ]) {
    XCTAssertEqualObjects([ScreenFactsReader read:name from:device][@"available"], @NO, @"%@", name);
  }
  XCTAssertEqual(device.isGeneratingDeviceOrientationNotifications, generating);

  UIScreen *screen = window.windowScene.screen ?: UIScreen.mainScreen;
  XCTAssertEqualObjects([ScreenFactsReader read:@"scale" from:screen][@"value"], @(screen.scale));
  XCTAssertEqualObjects([ScreenFactsReader read:@"nativeScale" from:screen][@"value"], @(screen.nativeScale));
  XCTAssertEqualObjects([ScreenFactsReader read:@"bounds" from:screen][@"value"], [ScreenFactsReader rect:screen.bounds]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"nativeBounds" from:screen][@"value"],
                        [ScreenFactsReader rect:screen.nativeBounds]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"maximumFramesPerSecond" from:screen][@"value"],
                        @(screen.maximumFramesPerSecond));
  XCTAssertEqualObjects([ScreenFactsReader read:@"safeAreaInsets" from:window][@"value"],
                        [ScreenFactsReader insets:window.safeAreaInsets]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"bounds" from:window][@"value"], [ScreenFactsReader rect:window.bounds]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"isKeyWindow" from:window][@"value"], @(window.isKeyWindow));
  XCTAssertEqualObjects([ScreenFactsReader read:@"windowLevel" from:window][@"value"], @(window.windowLevel));
  // The OS declares some public properties in a category, without a declaration at run time (UIView.hidden): such
  // a name is then refused as "not a property". With a declaration the value is the public one.
  NSDictionary<NSString *, NSNumber *> *maybe = @{
    @"hidden" : @(window.isHidden),
    @"isHidden" : @(window.isHidden),
    @"alpha" : @(window.alpha),
    @"isFirstResponder" : @(window.isFirstResponder),
    @"canBecomeFirstResponder" : @(window.canBecomeFirstResponder),
  };
  for (NSString *name in maybe) {
    NSDictionary *result = [ScreenFactsReader read:name from:window];
    if ([result[@"available"] boolValue]) {
      XCTAssertEqualObjects(result[@"value"], maybe[name], @"%@", name);
    } else {
      XCTAssertEqualObjects(result[@"reason"], ScreenFactsReasonNotAProperty, @"%@", name);
    }
  }
  UITraitCollection *traits = window.traitCollection;
  XCTAssertEqualObjects([ScreenFactsReader read:@"horizontalSizeClass" from:traits][@"value"], @(traits.horizontalSizeClass));
  XCTAssertEqualObjects([ScreenFactsReader read:@"userInterfaceStyle" from:traits][@"value"], @(traits.userInterfaceStyle));
  XCTAssertEqualObjects([ScreenFactsReader read:@"displayScale" from:traits][@"value"], @(traits.displayScale));
  XCTAssertEqualObjects([ScreenFactsReader read:@"preferredContentSizeCategory" from:traits][@"value"],
                        traits.preferredContentSizeCategory);
}

#pragma mark - roots

- (void)testRoots {
  BOOL known = YES;
  for (id root in @[ @"", @"unknown", @"Screen", @"screen ", @"_screen", @"keyWindow.screen", @"view", @42, [NSNull null],
                     @[ @"screen" ], @{},
                     // not objects of the screen, the window, the scene, the traits or the views
                     @"application", @"device", @"processInfo", @"rootViewController", @"tabBarController", @"hinge",
                     @"delegate", @"bundle", @"userDefaults", @"pasteboard", @"fileManager" ]) {
    known = YES;
    XCTAssertNil([ScreenFactsSnapshot objectForRoot:root known:&known], @"%@", root);
    XCTAssertFalse(known, @"%@", root);
  }
  XCTAssertNil([ScreenFactsSnapshot objectForRoot:nil known:&known]);
  XCTAssertFalse(known);

  NSArray<NSString *> *roots = [ScreenFactsSnapshot roots];
  NSSet<NSString *> *expected = [NSSet setWithArray:@[
    @"screen", @"screenMode", @"window", @"keyWindow", @"windowScene", @"sceneGeometry", @"sizeRestrictions",
    @"windowingBehaviors", @"statusBarManager", @"traitCollection", @"sceneTraitCollection", @"screenTraitCollection",
    @"rootView", @"tabBar",
  ]];
  XCTAssertEqual(roots.count, expected.count);
  XCTAssertEqualObjects([NSSet setWithArray:roots], expected);
  for (NSString *root in roots) {
    known = NO;
    id object = [ScreenFactsSnapshot objectForRoot:root known:&known];
    XCTAssertTrue(known, @"%@", root);
    // the object of a root is one of the classes of the screen, the window, the scene, the traits or a view
    if (object != nil) {
      BOOL expectedClass = NO;
      for (Class cls in @[ [UIScreen class], [UIScreenMode class], [UIView class], [UIWindowScene class],
                           [UIWindowSceneGeometry class], [UISceneSizeRestrictions class], [UISceneWindowingBehaviors class],
                           [UIStatusBarManager class], [UITraitCollection class] ]) {
        expectedClass = expectedClass || [object isKindOfClass:cls];
      }
      XCTAssertTrue(expectedClass, @"%@ is a %@", root, [object class]);
    }
    // any name on any root: a result, never an exception
    for (NSString *name in @[ @"bounds", @"frame", @"description", @"unknown", @"becomeFirstResponder", @"_private" ]) {
      NSDictionary *result = [ScreenFactsReader read:name from:object];
      XCTAssertNotNil(result[@"available"], @"%@.%@", root, name);
      XCTAssertTrue([NSJSONSerialization isValidJSONObject:result], @"%@.%@", root, name);
    }
    // what every object has is not given for any root (the texts hold pointer addresses)
    for (NSString *name in @[ @"description", @"debugDescription", @"hash", @"superclass" ]) {
      XCTAssertEqualObjects([ScreenFactsReader read:name from:object][@"available"], @NO, @"%@.%@", root, name);
    }
  }
  for (NSString *root in @[ @"screen", @"window", @"windowScene", @"traitCollection", @"statusBarManager" ]) {
    XCTAssertNotNil([ScreenFactsSnapshot objectForRoot:root known:&known], @"%@", root);
  }
}

// The module answers a root that is not in the list without a look at any object.
- (void)testModuleRefusesARootThatIsNotInTheList {
  ScreenFactsModule *module = [ScreenFactsModule new];
  for (id root in @[ @"application", @"device", @"processInfo", @"rootViewController", @"hinge", @42, [NSNull null] ]) {
    __block NSDictionary *answer = nil;
    [module read:root name:@"description" resolver:^(id result) {
      answer = result;
    } rejecter:^(NSString *code, NSString *message, NSError *error) {
      XCTFail(@"%@", root);
    }];
    AssertRefused(answer, ScreenFactsReasonUnknownRoot, [root description]);
  }
}

#pragma mark - snapshot

- (void)testSnapshot {
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  UIScreen *screen = window.windowScene.screen ?: UIScreen.mainScreen;
  NSDictionary *snapshot = [ScreenFactsSnapshot snapshotWithProbeView:nil hinge:nil];

  // what goes over the bridge must be JSON
  XCTAssertTrue([NSJSONSerialization isValidJSONObject:snapshot]);
  for (NSString *key in @[ @"platform", @"unit", @"window", @"scene", @"screen", @"statusBar", @"traits", @"sceneTraits",
                           @"screenTraits", @"verticalBar", @"rootViewController", @"hinge", @"device", @"process",
                           @"application", @"accessibility", @"infoPlist", @"layoutRules" ]) {
    XCTAssertNotNil(snapshot[key], @"%@", key);
  }
  XCTAssertEqualObjects(snapshot[@"platform"], @"ios");
  XCTAssertEqualObjects(snapshot[@"unit"], @"pt");
  XCTAssertEqualObjects(snapshot[@"hinge"], [NSNull null]);

  XCTAssertEqualObjects(snapshot[@"window"][@"safeAreaInsets"], [ScreenFactsReader insets:window.safeAreaInsets]);
  XCTAssertEqualObjects(snapshot[@"window"][@"bounds"], [ScreenFactsReader rect:window.bounds]);
  XCTAssertEqualObjects(snapshot[@"window"][@"containerCornerRadii"], [NSNull null]);
  XCTAssertEqualObjects(snapshot[@"screen"][@"bounds"], [ScreenFactsReader rect:screen.bounds]);
  // pixels have the unit in the name; no field of the first form stays
  XCTAssertEqualObjects(snapshot[@"screen"][@"nativeBoundsPx"], [ScreenFactsReader rect:screen.nativeBounds]);
  XCTAssertNil(snapshot[@"screen"][@"nativeBounds"]);
  XCTAssertEqualObjects(snapshot[@"screen"][@"currentMode"][@"sizePx"], [ScreenFactsReader size:screen.currentMode.size]);
  XCTAssertNil(snapshot[@"screen"][@"currentMode"][@"size"]);
  // the window in the coordinates of the screen
  XCTAssertEqualObjects(snapshot[@"window"][@"frameOnScreen"],
                        [ScreenFactsReader rect:[window convertRect:window.bounds toCoordinateSpace:screen.coordinateSpace]]);
  // the status bar: hidden and a rectangle, the same form as on Android
  XCTAssertEqualObjects(snapshot[@"statusBar"][@"frame"],
                        [ScreenFactsReader rect:window.windowScene.statusBarManager.statusBarFrame]);
  // API of Mac Catalyst is not in the snapshot
  XCTAssertNil(snapshot[@"scene"][@"isFullScreen"]);
  // (an iPhone has no size restrictions: NSNull)
  id restrictions = snapshot[@"scene"][@"sizeRestrictions"];
  if ([restrictions isKindOfClass:[NSDictionary class]]) {
    XCTAssertEqualObjects([NSSet setWithArray:[(NSDictionary *)restrictions allKeys]],
                          ([NSSet setWithArray:@[ @"minimumSize", @"maximumSize" ]]));
  } else {
    XCTAssertNil(window.windowScene.sizeRestrictions);
  }
  XCTAssertEqualObjects(snapshot[@"screen"][@"scale"], @(screen.scale));
  XCTAssertEqualObjects(snapshot[@"screen"][@"nativeScale"], @(screen.nativeScale));
  XCTAssertEqualObjects(snapshot[@"scene"][@"interfaceOrientation"], @(window.windowScene.interfaceOrientation));
  XCTAssertEqualObjects(snapshot[@"statusBar"][@"hidden"], @(window.windowScene.statusBarManager.isStatusBarHidden));
  XCTAssertEqualObjects(snapshot[@"traits"][@"horizontalSizeClass"], @(window.traitCollection.horizontalSizeClass));
  XCTAssertEqualObjects(snapshot[@"traits"][@"preferredContentSizeCategory"],
                        window.traitCollection.preferredContentSizeCategory);
  XCTAssertEqualObjects(snapshot[@"device"][@"systemVersion"], UIDevice.currentDevice.systemVersion);
  XCTAssertEqualObjects(snapshot[@"device"][@"model"], UIDevice.currentDevice.model);
  XCTAssertEqualObjects(snapshot[@"process"][@"isiOSAppOnMac"], @(NSProcessInfo.processInfo.isiOSAppOnMac));
  XCTAssertEqualObjects(snapshot[@"process"][@"thermalState"], @(NSProcessInfo.processInfo.thermalState));
  XCTAssertEqualObjects(snapshot[@"infoPlist"][@"UISupportedInterfaceOrientations"], @[ @"UIInterfaceOrientationPortrait" ]);
  XCTAssertEqualObjects(snapshot[@"layoutRules"][@"stored"], @{});

  // the vertical bar rule of the app reads the trait `verticalBarEdge` of the window: the snapshot has the same value
  SEL selector = NSSelectorFromString(@"verticalBarEdge");
  id expected = [NSNull null];
  if ([window.traitCollection respondsToSelector:selector]) {
    expected = [window.traitCollection valueForKey:@"verticalBarEdge"];
  }
  XCTAssertEqualObjects(snapshot[@"verticalBar"][@"windowEdge"], expected);
  // no name that is not public goes to JS
  id affecting = snapshot[@"verticalBar"][@"systemTraitsAffectingVerticalBarEdge"];
  if ([affecting isKindOfClass:[NSArray class]]) {
    for (NSString *name in (NSArray *)affecting) {
      XCTAssertFalse([name hasPrefix:@"_"], @"%@", name);
    }
  }
  XCTAssertEqualObjects(snapshot[@"traits"][@"verticalBarEdge"], expected);

  // two snapshots of the same state are equal: no change event without a change
  NSDictionary *again = [ScreenFactsSnapshot snapshotWithProbeView:nil hinge:nil];
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:snapshot to:again hingeStepDegrees:10.0], @[]);
}

- (void)testMeasureOfAView {
  XCTAssertEqualObjects([ScreenFactsSnapshot measure:nil], @{ @"found" : @NO });

  UIWindow *window = [ScreenFactsSnapshot appWindow];
  UIView *view = [[UIView alloc] initWithFrame:CGRectMake(0, 0, window.bounds.size.width, 40)];
  view.hidden = YES;
  NSDictionary *detached = [ScreenFactsSnapshot measure:view];
  XCTAssertEqualObjects(detached[@"found"], @YES);
  XCTAssertEqualObjects(detached[@"attached"], @NO);
  XCTAssertEqualObjects(detached[@"frameInWindow"], [NSNull null]);
  XCTAssertTrue([NSJSONSerialization isValidJSONObject:detached]);

  // at the top of the window: the safe area of the window is over the top of the view, and over no other side
  [window addSubview:view];
  [view layoutIfNeeded];
  NSDictionary *measure = [ScreenFactsSnapshot measure:view];
  [view removeFromSuperview];
  XCTAssertEqualObjects(measure[@"attached"], @YES);
  XCTAssertEqualObjects(measure[@"frameInWindow"], [ScreenFactsReader rect:CGRectMake(0, 0, window.bounds.size.width, 40)]);
  XCTAssertEqualObjects(measure[@"windowBounds"], [ScreenFactsReader rect:window.bounds]);
  XCTAssertEqualObjects(measure[@"safeAreaInsets"], [ScreenFactsReader insets:UIEdgeInsetsMake(window.safeAreaInsets.top, 0, 0, 0)]);
  XCTAssertEqualObjects(measure[@"frameOnScreen"],
                        [ScreenFactsReader rect:[window convertRect:CGRectMake(0, 0, window.bounds.size.width, 40)
                                                  toCoordinateSpace:window.windowScene.screen.coordinateSpace]]);
  XCTAssertTrue([NSJSONSerialization isValidJSONObject:measure]);

  // the module: a tag that is no tag, or of no view, is "not found"
  ScreenFactsModule *module = [ScreenFactsModule new];
  for (id tag in @[ @0, @(-1), @1.5, @"41", @YES, [NSNull null], @{}, @999999999 ]) {
    __block NSDictionary *answer = nil;
    [module measureView:tag resolver:^(id result) {
      answer = result;
    } rejecter:^(NSString *code, NSString *message, NSError *error) {
      XCTFail(@"%@", tag);
    }];
    XCTAssertEqualObjects(answer, @{ @"found" : @NO }, @"%@", tag);
  }
}

- (void)testTraitsOfNil {
  XCTAssertEqualObjects([ScreenFactsSnapshot traits:nil], @{});
}

#pragma mark - change event

static NSDictionary *Facts(NSNumber *window, id hinge) {
  return @{ @"seq" : @1, @"window" : @{ @"a" : window }, @"traits" : @{ @"b" : @1 }, @"hinge" : hinge ?: [NSNull null] };
}

static NSDictionary *Hinge(double degrees) {
  return @{ @"status" : @2, @"angleDegrees" : @(degrees) };
}

- (ScreenFactsChangeGate *)gate {
  return [[ScreenFactsChangeGate alloc] initWithMinimumInterval:0.1 settleDelay:0.4 hingeStepDegrees:10.0];
}

- (void)testChangedGroups {
  NSDictionary *one = Facts(@1, Hinge(90));
  // the sequence number and the list of an event are not compared
  NSMutableDictionary *same = [Facts(@1, Hinge(90)) mutableCopy];
  same[@"seq"] = @9;
  same[@"changed"] = @[ @"window" ];
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:same hingeStepDegrees:10.0], @[]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@2, Hinge(90)) hingeStepDegrees:10.0], @[ @"window" ]);
  // no snapshot before: every group, sorted
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:nil to:one hingeStepDegrees:10.0],
                        (@[ @"hinge", @"traits", @"window" ]));
  // a group that one side does not have
  NSMutableDictionary *more = [one mutableCopy];
  more[@"scene"] = @{};
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:more hingeStepDegrees:10.0], @[ @"scene" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:more to:one hingeStepDegrees:10.0], @[ @"scene" ]);

  // the hinge: a move below the step is no change, from the step it is one, in both directions
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, Hinge(99.9)) hingeStepDegrees:10.0], @[]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, Hinge(80.1)) hingeStepDegrees:10.0], @[]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, Hinge(100)) hingeStepDegrees:10.0], @[ @"hinge" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, Hinge(80)) hingeStepDegrees:10.0], @[ @"hinge" ]);
  // another status, an angle that comes or goes, a hinge that comes or goes: a change
  NSDictionary *closed = @{ @"status" : @1, @"angleDegrees" : @90 };
  NSDictionary *noAngle = @{ @"status" : @2, @"angleDegrees" : [NSNull null] };
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, closed) hingeStepDegrees:10.0], @[ @"hinge" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, noAngle) hingeStepDegrees:10.0], @[ @"hinge" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:Facts(@1, noAngle) to:one hingeStepDegrees:10.0], @[ @"hinge" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:Facts(@1, noAngle) to:Facts(@1, noAngle) hingeStepDegrees:10.0], @[]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:one to:Facts(@1, nil) hingeStepDegrees:10.0], @[ @"hinge" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:Facts(@1, nil) to:one hingeStepDegrees:10.0], @[ @"hinge" ]);
  XCTAssertEqualObjects([ScreenFactsChangeGate changedGroupsFrom:Facts(@1, nil) to:Facts(@1, nil) hingeStepDegrees:10.0], @[]);
}

- (void)testGateWithoutAListenerDoesNothing {
  ScreenFactsChangeGate *gate = [self gate];
  XCTAssertLessThan([gate signalAt:1.0], 0.0);
  XCTAssertFalse([gate beginCheckAt:1.0]);
  XCTAssertFalse([gate planSettle]);
  XCTAssertFalse([gate beginSettleCheckAt:1.0]);
  XCTAssertNil([gate eventForSnapshot:Facts(@1, nil)]);
  XCTAssertEqual(gate.signals, (NSUInteger)1);
  XCTAssertEqual(gate.checks, (NSUInteger)0);
  XCTAssertEqual(gate.events, (NSUInteger)0);
}

- (void)testGateFirstListenerGetsAnEventAndTheSameSnapshotGivesNoSecond {
  ScreenFactsChangeGate *gate = [self gate];
  [gate setListening:YES];
  XCTAssertEqual([gate signalAt:1.0], 0.0);
  XCTAssertTrue([gate beginCheckAt:1.0]);
  NSDictionary *event = [gate eventForSnapshot:Facts(@1, nil)];
  XCTAssertEqualObjects(event[@"changed"], (@[ @"hinge", @"traits", @"window" ]));
  XCTAssertEqualObjects(event[@"window"], @{ @"a" : @1 });
  XCTAssertEqualObjects(event[@"seq"], @1);

  // the same facts again (another sequence number): no event
  NSMutableDictionary *again = [Facts(@1, nil) mutableCopy];
  again[@"seq"] = @2;
  XCTAssertNil([gate eventForSnapshot:again]);
  // a change: an event with the group that changed
  XCTAssertEqualObjects([gate eventForSnapshot:Facts(@2, nil)][@"changed"], @[ @"window" ]);
  XCTAssertNil([gate eventForSnapshot:Facts(@2, nil)]);
  XCTAssertEqual(gate.events, (NSUInteger)2);
}

- (void)testGateLimitsTheLooks {
  ScreenFactsChangeGate *gate = [self gate];
  [gate setListening:YES];
  // a burst of signals in one moment: one look
  XCTAssertEqual([gate signalAt:10.0], 0.0);
  for (int index = 0; index < 50; index++) {
    XCTAssertLessThan([gate signalAt:10.0], 0.0);
  }
  XCTAssertTrue([gate beginCheckAt:10.0]);
  // a signal just after a look: the next look waits for the rest of the interval
  XCTAssertEqualWithAccuracy([gate signalAt:10.03], 0.07, 0.0001);
  XCTAssertLessThan([gate signalAt:10.05], 0.0);
  XCTAssertTrue([gate beginCheckAt:10.1]);
  // a signal long after a look: at once
  XCTAssertEqual([gate signalAt:20.0], 0.0);
  XCTAssertTrue([gate beginCheckAt:20.0]);

  // a signal at each frame for one second (a window that the user drags): at most one look per interval
  ScreenFactsChangeGate *dragged = [self gate];
  [dragged setListening:YES];
  NSTimeInterval lookAt = -1.0;
  for (int frame = 0; frame <= 60; frame++) {
    NSTimeInterval now = 100.0 + frame / 60.0;
    if (lookAt >= 0.0 && now >= lookAt) {
      XCTAssertTrue([dragged beginCheckAt:lookAt]);
      lookAt = -1.0;
    }
    NSTimeInterval wait = [dragged signalAt:now];
    if (wait >= 0.0) {
      lookAt = now + wait;
    }
  }
  XCTAssertEqual(dragged.signals, (NSUInteger)61);
  XCTAssertLessThanOrEqual(dragged.checks, (NSUInteger)11);
  XCTAssertGreaterThanOrEqual(dragged.checks, (NSUInteger)9);
}

- (void)testGateSettleLookComesOncePerBurst {
  ScreenFactsChangeGate *gate = [self gate];
  [gate setListening:YES];
  XCTAssertEqual(gate.settleDelay, 0.4);
  XCTAssertEqual([gate signalAt:1.0], 0.0);
  XCTAssertTrue([gate beginCheckAt:1.0]);
  XCTAssertTrue([gate planSettle]);
  // more looks before the settle look runs: no second settle look
  XCTAssertGreaterThanOrEqual([gate signalAt:1.2], 0.0);
  XCTAssertTrue([gate beginCheckAt:1.2]);
  XCTAssertFalse([gate planSettle]);
  XCTAssertTrue([gate beginSettleCheckAt:1.4]);
  XCTAssertEqual(gate.checks, (NSUInteger)3);
  // the settle look counts for the interval too
  XCTAssertEqualWithAccuracy([gate signalAt:1.45], 0.05, 0.0001);
  XCTAssertTrue([gate beginCheckAt:1.5]);
  XCTAssertTrue([gate planSettle]);
}

- (void)testGateAListenerThatComesAgainGetsAFirstEvent {
  ScreenFactsChangeGate *gate = [self gate];
  [gate setListening:YES];
  XCTAssertNotNil([gate eventForSnapshot:Facts(@1, nil)]);
  XCTAssertNil([gate eventForSnapshot:Facts(@1, nil)]);

  // the last listener goes: planned looks do nothing
  XCTAssertEqual([gate signalAt:5.0], 0.0);
  XCTAssertTrue([gate planSettle]);
  [gate setListening:NO];
  XCTAssertFalse([gate beginCheckAt:5.0]);
  XCTAssertFalse([gate beginSettleCheckAt:5.4]);
  XCTAssertNil([gate eventForSnapshot:Facts(@2, nil)]);

  // a listener comes again, with the same facts as the last event: a first event with every group
  [gate setListening:YES];
  XCTAssertGreaterThanOrEqual([gate signalAt:6.0], 0.0);
  XCTAssertTrue([gate beginCheckAt:6.0]);
  XCTAssertEqualObjects([gate eventForSnapshot:Facts(@1, nil)][@"changed"], (@[ @"hinge", @"traits", @"window" ]));
  XCTAssertNil([gate eventForSnapshot:Facts(@1, nil)]);
}

- (void)testGateHingeAngleInSteps {
  ScreenFactsChangeGate *gate = [self gate];
  [gate setListening:YES];
  XCTAssertNotNil([gate eventForSnapshot:Facts(@1, Hinge(90))]);
  // the angle moves around a value: no event (no flood at the edge of a step)
  for (NSNumber *degrees in @[ @89.9, @90.1, @95, @99.9, @85, @80.1, @90 ]) {
    XCTAssertNil([gate eventForSnapshot:Facts(@1, Hinge(degrees.doubleValue))], @"%@", degrees);
  }
  // a full step from the angle of the last hinge event: one event, and the next step counts from there
  XCTAssertEqualObjects([gate eventForSnapshot:Facts(@1, Hinge(100))][@"changed"], @[ @"hinge" ]);
  XCTAssertNil([gate eventForSnapshot:Facts(@1, Hinge(91))]);
  XCTAssertNil([gate eventForSnapshot:Facts(@1, Hinge(109))]);
  XCTAssertEqualObjects([gate eventForSnapshot:Facts(@1, Hinge(110))][@"hinge"], Hinge(110));

  // An event for another group has the angle of now, but the hinge still counts from the last hinge event: small
  // steps add up to a hinge change.
  NSDictionary *other = [gate eventForSnapshot:Facts(@2, Hinge(116))];
  XCTAssertEqualObjects(other[@"changed"], @[ @"window" ]);
  XCTAssertEqualObjects(other[@"hinge"], Hinge(116));
  XCTAssertNil([gate eventForSnapshot:Facts(@2, Hinge(119))]);
  XCTAssertEqualObjects([gate eventForSnapshot:Facts(@3, Hinge(120))][@"changed"], (@[ @"hinge", @"window" ]));
  // a phone that opens from 0 to 180 degrees in steps of 1: 18 events
  ScreenFactsChangeGate *opening = [self gate];
  [opening setListening:YES];
  XCTAssertNotNil([opening eventForSnapshot:Facts(@1, Hinge(0))]);
  for (int degrees = 1; degrees <= 180; degrees++) {
    [opening eventForSnapshot:Facts(@1, Hinge(degrees))];
  }
  XCTAssertEqual(opening.events, (NSUInteger)19);
}

#pragma mark - module

- (void)testModuleDoesNothingAtStart {
  XCTAssertFalse([ScreenFactsModule requiresMainQueueSetup]);
  // no constants: React Native has no reason to make the module before JS asks for it
  XCTAssertFalse([ScreenFactsModule instancesRespondToSelector:@selector(constantsToExport)]);
  XCTAssertEqualObjects(RCTBridgeModuleNameForClass([ScreenFactsModule class]), @"ScreenFactsModule");
  XCTAssertEqualObjects([[ScreenFactsModule new] supportedEvents], @[ @"ScreenFactsChanged" ]);
}

// The bridge of the app: that of the React root view of the screen it shows. By the name of its getter: the test
// bundle has its own copy of the React classes, so a class of React here is not the class of the object in the app.
static RCTBridge *HostBridge(UIView *view) {
  if ([view respondsToSelector:@selector(bridge)]) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-performSelector-leaks"
    id bridge = [view performSelector:@selector(bridge)];
#pragma clang diagnostic pop
    if (bridge != nil && [bridge respondsToSelector:@selector(moduleIsInitialized:)]) {
      return bridge;
    }
  }
  for (UIView *subview in view.subviews) {
    RCTBridge *bridge = HostBridge(subview);
    if (bridge != nil) {
      return bridge;
    }
  }
  return nil;
}

// The host app of the tests is the real app, started as on a phone. Nothing in it asks for the module: the bridge
// has no instance of it, the window has no view of it, and nothing is stored.
- (void)testTheRunningAppHasNoModuleInstance {
  // these hold with or without JS: no view of the module in the window, nothing stored
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  for (UIView *view in window.subviews) {
    XCTAssertFalse([NSStringFromClass([view class]) hasPrefix:@"ScreenFacts"], @"%@", [view class]);
  }
  XCTAssertNil([[NSUserDefaults standardUserDefaults] objectForKey:@"XamanScreenFactsLayoutRules"]);

  // the app is past its start: React Native runs and shows a screen (the tests begin while the app still starts)
  XCTestExpectation *loaded = [self expectationWithDescription:@"JS runs"];
  __block int tries = 0;
  __block __weak void (^weakPoll)(void);
  void (^poll)(void) = ^{
    RCTBridge *now = HostBridge([ScreenFactsSnapshot appWindow]);
    if ((now != nil && !now.isLoading) || ++tries > 240) {
      [loaded fulfill];
      return;
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), weakPoll);
  };
  weakPoll = poll;
  poll();
  [self waitForExpectations:@[ loaded ] timeout:150.0];
  if (HostBridge([ScreenFactsSnapshot appWindow]) == nil) {
    // Without a React screen there is no bridge to ask. Causes seen: a Debug build without a Metro server; app data
    // on the simulator that the app cannot open (it then shows a native alert). Uninstall the app and run again.
    XCTSkip(@"the host app shows no React screen after 2 minutes");
  }
  // the first screen of the app is complete a moment after its view is there
  [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:10.0]];
  RCTBridge *bridge = HostBridge([ScreenFactsSnapshot appWindow]);
  XCTAssertNotNil(bridge);
  XCTAssertTrue(bridge.isValid);
  XCTAssertFalse(bridge.isLoading);
  UIViewController *root = [ScreenFactsSnapshot appWindow].rootViewController;
  XCTAssertTrue([NSStringFromClass([root class]) hasPrefix:@"RNN"], @"the app shows a screen of its own: %@", [root class]);
  NSLog(@"ScreenFactsTest host app: bundle %@, root %@", bridge.bundleURL, [root class]);

  XCTAssertTrue([bridge moduleIsInitialized:[DeviceUtilsModule class]], @"a module that the app uses has an instance");
  XCTAssertFalse([bridge moduleIsInitialized:[ScreenFactsModule class]]);
  window = [ScreenFactsSnapshot appWindow];
  for (UIView *view in window.subviews) {
    XCTAssertFalse([NSStringFromClass([view class]) hasPrefix:@"ScreenFacts"], @"%@", [view class]);
  }
  XCTAssertNil([[NSUserDefaults standardUserDefaults] objectForKey:@"XamanScreenFactsLayoutRules"]);
}

- (BOOL)probeViewInWindow {
  for (UIView *view in [ScreenFactsSnapshot appWindow].subviews) {
    if ([NSStringFromClass([view class]) isEqualToString:@"ScreenFactsProbeView"]) {
      return YES;
    }
  }
  return NO;
}

- (NSDictionary *)statsOf:(ScreenFactsModule *)module {
  __block NSDictionary *stats = nil;
  [module getStats:^(id result) {
    stats = result;
  } rejecter:^(NSString *code, NSString *message, NSError *error) {
  }];
  return stats;
}

// What the module leaves in the app: a view in the window only while something listens.
- (void)testModuleLeavesNothingInTheWindowWithoutAListener {
  ScreenFactsModule *module = [ScreenFactsModule new];
  XCTAssertFalse([self probeViewInWindow]);

  // one snapshot: the view is there for the snapshot only (the corner radius of the display needs it, iOS 26)
  __block NSDictionary *snapshot = nil;
  [module getSnapshot:^(id result) {
    snapshot = result;
  } rejecter:^(NSString *code, NSString *message, NSError *error) {
    XCTFail(@"%@", message);
  }];
  XCTAssertEqualObjects(snapshot[@"platform"], @"ios");
  XCTAssertNotNil(snapshot[@"seq"]);
  if (@available(iOS 26.0, *)) {
    XCTAssertTrue([snapshot[@"window"][@"containerCornerRadii"] isKindOfClass:[NSDictionary class]]);
  }
  XCTAssertFalse([self probeViewInWindow]);
  XCTAssertEqualObjects([self statsOf:module][@"probeViewInWindow"], @NO);
  XCTAssertEqualObjects([self statsOf:module][@"observing"], @NO);

  // a listener: the view is there; the last listener goes: it is gone, and so are the observers
  BOOL generating = UIDevice.currentDevice.isGeneratingDeviceOrientationNotifications;
  [module startObserving];
  XCTAssertTrue([self probeViewInWindow]);
  XCTAssertEqualObjects([self statsOf:module][@"listening"], @YES);
  XCTAssertEqualObjects([self statsOf:module][@"observing"], @YES);
  [module stopObserving];
  XCTAssertFalse([self probeViewInWindow]);
  XCTAssertEqualObjects([self statsOf:module][@"listening"], @NO);
  XCTAssertEqualObjects([self statsOf:module][@"observing"], @NO);
  XCTAssertEqual(UIDevice.currentDevice.isGeneratingDeviceOrientationNotifications, generating);
  XCTAssertEqualObjects([self statsOf:module][@"events"], @0);

  // again, then the module ends (a reload of the JS side)
  [module startObserving];
  XCTAssertTrue([self probeViewInWindow]);
  [module invalidate];
  XCTAssertFalse([self probeViewInWindow]);
  XCTAssertEqualObjects([self statsOf:module][@"listening"], @NO);
  XCTAssertEqual(UIDevice.currentDevice.isGeneratingDeviceOrientationNotifications, generating);
}

#pragma mark - layout rules

- (void)testNothingStoredMeansTheNativeValues {
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
  CGSize size = CGSizeMake(-1, -1);
  XCTAssertFalse([ScreenFactsLayoutRules padLayoutSize:&size]);
  XCTAssertEqual(size.width, -1);
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0);
  UIWindowScene *scene = [ScreenFactsSnapshot appWindow].windowScene;
  CGSize minimum = scene.sizeRestrictions.minimumSize;
  CGSize maximum = scene.sizeRestrictions.maximumSize;
  [ScreenFactsLayoutRules restoreSceneSizeRestrictions:scene];
  [ScreenFactsLayoutRules applySceneSizeRestrictions:scene];
  [ScreenFactsLayoutRules restoreSceneSizeRestrictions:nil];
  [ScreenFactsLayoutRules applySceneSizeRestrictions:nil];
  [ScreenFactsLayoutRules applyToScenes];
  [SceneDelegate keepPadWindowSize:scene];
  XCTAssertTrue(CGSizeEqualToSize(scene.sizeRestrictions.minimumSize, minimum));
  XCTAssertTrue(CGSizeEqualToSize(scene.sizeRestrictions.maximumSize, maximum));
}

#pragma mark layout rules: the bundle that wrote them

// The values belong to the JS bundle that wrote them. Another bundle (an update, a rollback to the bundle of the
// build), another build of the app, or another device model: they do not apply, and they are removed.
- (void)testRulesOfAnotherLaunchDoNotApply {
  NSDictionary *rules = @{
    @"padShortSideMin" : @0,
    @"padLayoutSize" : @{ @"width" : @402, @"height" : @874 },
    @"orientationMask" : @(UIInterfaceOrientationMaskAll),
    @"sceneMaximumSize" : @{ @"width" : @430, @"height" : @932 },
  };
  for (NSString *other in @[
         @"embedded|600|iPhone18,1",   // the update was rolled back: the bundle of the build runs
         @"update-b|600|iPhone18,1",   // another update
         @"update-a|601|iPhone18,1",   // a new build of the app
         @"update-a|600|iPad16,3",     // a back-up put on another model
         @"",                          // no identity
       ]) {
    [self launch:@"update-a|600|iPhone18,1"];
    XCTAssertEqualObjects([ScreenFactsLayoutRules set:rules], rules, @"%@", other);
    XCTAssertEqual([ScreenFactsLayoutRules orientationMask], UIInterfaceOrientationMaskAll);
    XCTAssertNotNil([_defaults objectForKey:@"XamanScreenFactsLayoutRules"]);

    // the same bundle starts again: the values apply
    [self launch:@"update-a|600|iPhone18,1"];
    XCTAssertEqualObjects([ScreenFactsLayoutRules stored], rules, @"%@", other);

    [self launch:other];
    XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{}, @"%@", other);
    XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0, @"%@", other);
    XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0, @"%@", other);
    CGSize size = CGSizeZero;
    XCTAssertFalse([ScreenFactsLayoutRules padLayoutSize:&size], @"%@", other);
    // removed: the first bundle does not get them back at a later start
    XCTAssertNil([_defaults objectForKey:@"XamanScreenFactsLayoutRules"], @"%@", other);
    [self launch:@"update-a|600|iPhone18,1"];
    XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{}, @"%@", other);
  }
}

// The rules run before the app knows which bundle starts (the window size request at scene connect). Nothing of
// JS applies there, and nothing is removed there.
- (void)testNothingAppliesBeforeTheLaunchIsKnown {
  NSDictionary *rules = @{ @"orientationMask" : @(UIInterfaceOrientationMaskAll), @"padShortSideMin" : @0 };
  XCTAssertEqualObjects([ScreenFactsLayoutRules set:rules], rules);
  id record = [_defaults objectForKey:@"XamanScreenFactsLayoutRules"];

  [ScreenFactsLayoutRules resetProcessStateForTests];
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0);
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
  XCTAssertEqualObjects([_defaults objectForKey:@"XamanScreenFactsLayoutRules"], record);

  [ScreenFactsLayoutRules launchIsKnown];
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], rules);
}

// A record without the launch that wrote it (the first form of the store, or something else under the key).
- (void)testARecordWithoutItsWriterIsNotUsed {
  NSDictionary *rules = @{ @"orientationMask" : @(UIInterfaceOrientationMaskAll) };
  for (id record in @[ rules, @{ @"rules" : rules }, @{ @"rules" : rules, @"writer" : @"" }, @{ @"rules" : rules, @"writer" : @42 },
                       @{ @"writer" : @"update-a|600|iPhone18,1" }, @{ @"rules" : @"text", @"writer" : @"update-a|600|iPhone18,1" } ]) {
    [_defaults setObject:record forKey:@"XamanScreenFactsLayoutRules"];
    XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{}, @"%@", record);
    XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0, @"%@", record);
  }
  [_defaults setObject:rules forKey:@"XamanScreenFactsLayoutRules"];
  [self launch:@"update-a|600|iPhone18,1"];
  XCTAssertNil([_defaults objectForKey:@"XamanScreenFactsLayoutRules"]);
}

// The observer for the start of the JS side acts only when another launch runs (a reload into an update).
- (void)testLaunchChangedOnlyForAnotherLaunch {
  [self launch:@"update-a|600|iPhone18,1"];
  XCTAssertFalse([ScreenFactsLayoutRules launchChanged]);
  XCTAssertFalse([ScreenFactsLayoutRules launchChanged]);
  // a reload starts another bundle: the launch of now is not the one that was seen
  testLaunch = @"update-b|600|iPhone18,1";
  XCTAssertTrue([ScreenFactsLayoutRules launchChanged]);
  [ScreenFactsLayoutRules launchIsKnown];
  XCTAssertFalse([ScreenFactsLayoutRules launchChanged]);
  // before the launch is known at all
  [ScreenFactsLayoutRules resetProcessStateForTests];
  XCTAssertTrue([ScreenFactsLayoutRules launchChanged]);
}

- (void)testTheRealLaunchIdentity {
  [ScreenFactsLayoutRules useLaunchIdentity:nil];
  NSString *identity = [ScreenFactsLayoutRules launchIdentity];
  NSArray<NSString *> *parts = [identity componentsSeparatedByString:@"|"];
  XCTAssertEqual(parts.count, (NSUInteger)3, @"%@", identity);
  // the bundle of the build (the tests do not run an update), the build number, the hardware
  XCTAssertEqualObjects(parts[0], @"embedded");
  XCTAssertEqualObjects(parts[1], [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleVersion"]);
  XCTAssertGreaterThan(parts[2].length, (NSUInteger)0);
}

#pragma mark layout rules: the window size request

// The scene of the host app. The rule of SceneDelegate.m runs with the values of JS, and without them again.
- (void)testWindowSizeRequestWithValuesFromJS {
  UIWindowScene *scene = [ScreenFactsSnapshot appWindow].windowScene;
  UISceneSizeRestrictions *restrictions = scene.sizeRestrictions;
  if (restrictions == nil) {
    XCTSkip(@"this device has no window size request (an iPhone): run this test on an iPad simulator");
  }
  // what the app has without values from JS (the rule of SceneDelegate.m ran at the start)
  [SceneDelegate keepPadWindowSize:scene];
  CGSize nativeMinimum = restrictions.minimumSize;
  CGSize nativeMaximum = restrictions.maximumSize;

  // both sides from JS
  [ScreenFactsLayoutRules set:@{
    @"sceneMinimumSize" : @{ @"width" : @320, @"height" : @480 },
    @"sceneMaximumSize" : @{ @"width" : @500, @"height" : @900 },
  }];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, CGSizeMake(320, 480)));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, CGSizeMake(500, 900)));
  // the rule runs again (the scene becomes active): the same result
  [SceneDelegate keepPadWindowSize:scene];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, CGSizeMake(320, 480)));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, CGSizeMake(500, 900)));

  // only the maximum from JS: the minimum is the native one again (not the one JS gave before)
  [ScreenFactsLayoutRules set:@{ @"sceneMaximumSize" : @{ @"width" : @5000, @"height" : @5000 } }];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, CGSizeMake(5000, 5000)));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, nativeMinimum));

  // only the minimum from JS: the maximum is the native one again
  [ScreenFactsLayoutRules set:@{ @"sceneMinimumSize" : @{ @"width" : @100, @"height" : @100 } }];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, CGSizeMake(100, 100)));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, nativeMaximum));

  // one side from JS that crosses the other side: the two sides agree afterwards
  [ScreenFactsLayoutRules set:@{ @"sceneMinimumSize" : @{ @"width" : @9000, @"height" : @9000 } }];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, CGSizeMake(9000, 9000)));
  XCTAssertGreaterThanOrEqual(restrictions.maximumSize.width, restrictions.minimumSize.width);
  XCTAssertGreaterThanOrEqual(restrictions.maximumSize.height, restrictions.minimumSize.height);

  // Both sides from JS, each pair far from the pair before it (below the present minimum, then above the present
  // maximum, then below again): the system takes each pair as given, and the two sides never cross on the way.
  NSArray<NSArray<NSNumber *> *> *pairs = @[
    @[ @120, @130, @140, @150 ], @[ @6000, @6100, @7000, @7100 ], @[ @200, @210, @200, @210 ], @[ @3000, @400, @3100, @9000 ],
    @[ @150, @5000, @9000, @5100 ],
  ];
  for (NSArray<NSNumber *> *pair in pairs) {
    CGSize minimum = CGSizeMake(pair[0].doubleValue, pair[1].doubleValue);
    CGSize maximum = CGSizeMake(pair[2].doubleValue, pair[3].doubleValue);
    [ScreenFactsLayoutRules set:@{
      @"sceneMinimumSize" : @{ @"width" : pair[0], @"height" : pair[1] },
      @"sceneMaximumSize" : @{ @"width" : pair[2], @"height" : pair[3] },
    }];
    [ScreenFactsLayoutRules applyToScenes];
    XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, minimum), @"%@: %@", pair, NSStringFromCGSize(restrictions.minimumSize));
    XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, maximum), @"%@: %@", pair, NSStringFromCGSize(restrictions.maximumSize));
    // the rule runs again (the scene becomes active): the native rule first, then the pair of JS, the same result
    [SceneDelegate keepPadWindowSize:scene];
    XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, minimum), @"%@", pair);
    XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, maximum), @"%@", pair);
  }

  // reset: the native result at once, also on a device without a layout size of its own
  [ScreenFactsLayoutRules set:@{}];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, nativeMinimum));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, nativeMaximum));

  // values of another bundle: the rule gives the native result
  [ScreenFactsLayoutRules set:@{ @"sceneMaximumSize" : @{ @"width" : @500, @"height" : @900 } }];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, CGSizeMake(500, 900)));
  [self launch:@"embedded|600|iPhone18,1"];
  [ScreenFactsLayoutRules applyToScenes];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, nativeMinimum));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, nativeMaximum));
}

- (void)testStoresOnlyValidValues {
  NSDictionary *rules = @{
    @"padShortSideMin" : @700,
    @"padLayoutSize" : @{ @"width" : @402, @"height" : @874 },
    @"orientationMask" : @(UIInterfaceOrientationMaskAllButUpsideDown),
    @"sceneMinimumSize" : @{ @"width" : @320, @"height" : @568 },
    @"sceneMaximumSize" : @{ @"width" : @430, @"height" : @932 },
    @"unknown" : @"left out",
  };
  NSDictionary *stored = [ScreenFactsLayoutRules set:rules];
  NSMutableDictionary *expected = [rules mutableCopy];
  [expected removeObjectForKey:@"unknown"];
  XCTAssertEqualObjects(stored, expected);
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], expected);
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 700.0);
  CGSize size = CGSizeZero;
  XCTAssertTrue([ScreenFactsLayoutRules padLayoutSize:&size]);
  XCTAssertTrue(CGSizeEqualToSize(size, CGSizeMake(402, 874)));
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], UIInterfaceOrientationMaskAllButUpsideDown);

  // an empty object removes everything
  XCTAssertEqualObjects([ScreenFactsLayoutRules set:@{}], @{});
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0);
}

- (void)testRefusesValuesThatAreNotValid {
  NSArray *badSizes = @[
    @"402x874", @402, @[ @402, @874 ], [NSNull null], @{}, @{ @"width" : @402 }, @{ @"width" : @"402", @"height" : @874 },
    @{ @"width" : @0, @"height" : @874 }, @{ @"width" : @(-402), @"height" : @874 }, @{ @"width" : @99, @"height" : @874 },
    @{ @"width" : @402, @"height" : @10001 }, @{ @"width" : @(NAN), @"height" : @874 },
    @{ @"width" : @(INFINITY), @"height" : @874 }, @{ @"width" : @YES, @"height" : @874 },
  ];
  for (id bad in badSizes) {
    for (NSString *key in @[ @"padLayoutSize", @"sceneMinimumSize", @"sceneMaximumSize" ]) {
      XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ key : bad }], @{}, @"%@ %@", key, bad);
    }
  }
  for (id bad in @[ @"600", @(-1), @(NAN), @(INFINITY), @100001, @YES, [NSNull null], @{}, @[] ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"padShortSideMin" : bad }], @{}, @"%@", bad);
  }
  // 0 is a valid threshold: every iPad screen is then at or above it
  XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"padShortSideMin" : @0 }], @{ @"padShortSideMin" : @0 });
  // the orientation bits are 2, 4, 8 and 16
  for (id bad in @[ @0, @1, @3, @31, @32, @64, @(-2), @(2.5), @(NAN), @"30", @YES, [NSNull null] ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"orientationMask" : bad }], @{}, @"%@", bad);
  }
  // A mask without portrait is not valid: the screens of the app are portrait screens, and UIKit raises an
  // exception for a screen that has no orientation in common with the app.
  for (NSNumber *bad in @[ @4, @8, @16, @12, @20, @24, @28 ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"orientationMask" : bad }], @{}, @"%@", bad);
  }
  for (NSNumber *good in @[ @2, @6, @10, @18, @26, @30 ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"orientationMask" : good }], @{ @"orientationMask" : good });
  }
  // a minimum above the maximum (one side is enough) is no size request: both are left out
  NSDictionary *small = @{ @"width" : @320, @"height" : @480 };
  NSDictionary *large = @{ @"width" : @500, @"height" : @900 };
  NSDictionary *wide = @{ @"width" : @600, @"height" : @400 };
  XCTAssertEqualObjects(([ScreenFactsLayoutRules validated:@{ @"sceneMinimumSize" : large, @"sceneMaximumSize" : small }]), @{});
  XCTAssertEqualObjects(([ScreenFactsLayoutRules validated:@{ @"sceneMinimumSize" : wide, @"sceneMaximumSize" : large }]), @{});
  XCTAssertEqualObjects(([ScreenFactsLayoutRules validated:@{ @"sceneMinimumSize" : large, @"sceneMaximumSize" : small,
                                                              @"padShortSideMin" : @700 }]),
                        @{ @"padShortSideMin" : @700 });
  NSDictionary *both = @{ @"sceneMinimumSize" : small, @"sceneMaximumSize" : large };
  XCTAssertEqualObjects([ScreenFactsLayoutRules validated:both], both);
  NSDictionary *equal = @{ @"sceneMinimumSize" : large, @"sceneMaximumSize" : large };
  XCTAssertEqualObjects([ScreenFactsLayoutRules validated:equal], equal);
  for (id bad in @[ @"rules", @42, @[], [NSNull null] ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:bad], @{}, @"%@", bad);
    XCTAssertEqualObjects([ScreenFactsLayoutRules set:bad], @{}, @"%@", bad);
  }
  XCTAssertEqualObjects([ScreenFactsLayoutRules validated:nil], @{});

  // a value that got into the store in another way is not used, also under the launch of now
  [_defaults setObject:@{
    @"writer" : testLaunch,
    @"rules" : @{
      @"padShortSideMin" : @"700",
      @"orientationMask" : @(UIInterfaceOrientationMaskLandscape),
      @"padLayoutSize" : @{ @"width" : @1 },
      @"sceneMinimumSize" : @{ @"width" : @500, @"height" : @900 },
      @"sceneMaximumSize" : @{ @"width" : @320, @"height" : @480 },
    },
  }
                forKey:@"XamanScreenFactsLayoutRules"];
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0);
  [_defaults setObject:@"not a dictionary" forKey:@"XamanScreenFactsLayoutRules"];
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
}

#pragma mark issue 706: the window and the size of the scene

// The window takes the size of the scene only while UIKit did not lay it out yet. On an iPad that gives the app
// the screen of a phone and is held in landscape, the scene has a landscape size for a moment at the start, and a
// window that was set to that size stayed 844 x 390 in a portrait area of 390 x 844.
- (void)testWindowTakesSceneBoundsOnlyBeforeUIKitLaidItOut {
  UIWindow *window = [[UIWindow alloc] initWithFrame:CGRectMake(0, 0, 390, 844)];
  // no root view controller yet
  XCTAssertTrue([AppDelegate windowTakesSceneBounds:window newInScene:YES]);
  XCTAssertTrue([AppDelegate windowTakesSceneBounds:window newInScene:NO]);
  window.rootViewController = [UIViewController new];
  // new in its scene (made for it, or moved to it)
  XCTAssertTrue([AppDelegate windowTakesSceneBounds:window newInScene:YES]);
  // laid out by UIKit in its scene: it keeps its size
  XCTAssertFalse([AppDelegate windowTakesSceneBounds:window newInScene:NO]);
}

// The start call of the app delegate, a second time (it runs again when the over-the-air check is done): the
// window of the running app keeps the size it has, also when that is not the size the scene tells.
- (void)testSecondStartCallKeepsTheWindowAsUIKitLaidItOut {
  AppDelegate *delegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  UIWindowScene *scene = window.windowScene;
  if (window == nil || scene == nil || window != delegate.window || window.rootViewController == nil) {
    XCTSkip(@"the host app has no window with a root view controller in a scene");
  }
  CGRect before = window.frame;
  // The window of the host app gets its own frame back after this test, also when an assertion fails or a call
  // raises (issue 716): the tests after this one run in that window.
  [self addTeardownBlock:^{
    window.frame = before;
  }];
  // the size the scene would tell in the fault: the two sides the other way round
  CGRect other = CGRectMake(before.origin.x, before.origin.y, before.size.height, before.size.width);
  window.frame = other;
  [delegate startReactNativeForScene:scene connectionOptions:nil];
  XCTAssertTrue(CGRectEqualToRect(window.frame, other), @"%@", NSStringFromCGRect(window.frame));
  window.frame = before;
  [delegate startReactNativeForScene:scene connectionOptions:nil];
  XCTAssertTrue(CGRectEqualToRect(window.frame, before), @"%@", NSStringFromCGRect(window.frame));
}

// An iPad with a window of its own: the largest phone layout, on every iPad. Any other device: no layout size.
// The expected values are written out (issue 716: the test before this one made its expectation with the rule of
// the code itself, so a wrong rule passed). Screens in points, as UIScreen gives them.
- (void)testPadLayoutSizeIsTheLargestPhoneLayout {
  CGSize large = CGSizeMake(430, 932);
  NSArray *cases = @[
    // name, is an iPad, screen, layout size
    @[ @"iPhone 17 Pro", @NO, [NSValue valueWithCGSize:CGSizeMake(402, 874)], [NSValue valueWithCGSize:CGSizeZero] ],
    @[ @"iPhone 17 Pro Max", @NO, [NSValue valueWithCGSize:CGSizeMake(440, 956)], [NSValue valueWithCGSize:CGSizeZero] ],
    @[ @"iPhone SE", @NO, [NSValue valueWithCGSize:CGSizeMake(375, 667)], [NSValue valueWithCGSize:CGSizeZero] ],
    // a screen of iPad size on a device that is no iPad (an iPhone never gets a layout size)
    @[ @"no iPad, large screen", @NO, [NSValue valueWithCGSize:CGSizeMake(1024, 1366)], [NSValue valueWithCGSize:CGSizeZero] ],
    @[ @"iPad Pro 12.9", @YES, [NSValue valueWithCGSize:CGSizeMake(1024, 1366)], [NSValue valueWithCGSize:large] ],
    @[ @"iPad Pro 12.9, landscape", @YES, [NSValue valueWithCGSize:CGSizeMake(1366, 1024)], [NSValue valueWithCGSize:large] ],
    @[ @"iPad Pro 13", @YES, [NSValue valueWithCGSize:CGSizeMake(1032, 1376)], [NSValue valueWithCGSize:large] ],
    @[ @"iPad (A16)", @YES, [NSValue valueWithCGSize:CGSizeMake(820, 1180)], [NSValue valueWithCGSize:large] ],
    @[ @"iPad mini", @YES, [NSValue valueWithCGSize:CGSizeMake(744, 1133)], [NSValue valueWithCGSize:large] ],
    // an iPad whose system gives the app the screen of a phone (iPadOS 26, iPadOS 27 "Full Screen Apps")
    @[ @"iPad, phone screen 390 x 844", @YES, [NSValue valueWithCGSize:CGSizeMake(390, 844)], [NSValue valueWithCGSize:CGSizeZero] ],
    @[ @"iPad, phone screen 375 x 667", @YES, [NSValue valueWithCGSize:CGSizeMake(375, 667)], [NSValue valueWithCGSize:CGSizeZero] ],
    @[ @"iPad, phone screen in landscape", @YES, [NSValue valueWithCGSize:CGSizeMake(844, 390)], [NSValue valueWithCGSize:CGSizeZero] ],
    // the threshold: a short side of 600 is an iPad screen, less is a phone screen
    @[ @"short side 600", @YES, [NSValue valueWithCGSize:CGSizeMake(600, 900)], [NSValue valueWithCGSize:large] ],
    @[ @"short side 599.5", @YES, [NSValue valueWithCGSize:CGSizeMake(599.5, 900)], [NSValue valueWithCGSize:CGSizeZero] ],
    @[ @"no screen", @YES, [NSValue valueWithCGSize:CGSizeZero], [NSValue valueWithCGSize:CGSizeZero] ],
  ];
  for (NSArray *item in cases) {
    CGSize size = [DeviceUtilsModule padLayoutSizeForPad:[item[1] boolValue] screen:[item[2] CGSizeValue]];
    XCTAssertTrue(CGSizeEqualToSize(size, [item[3] CGSizeValue]), @"%@: %@", item[0], NSStringFromCGSize(size));
  }

  // this device: the rule above with its own values
  CGSize size = [DeviceUtilsModule padLayoutSize];
  CGSize screen = UIScreen.mainScreen.bounds.size;
  NSLog(@"[issue716] model %@, isPadDevice %d, screen %@, padLayoutSize %@", UIDevice.currentDevice.model,
        [DeviceUtilsModule isPadDevice], NSStringFromCGSize(screen), NSStringFromCGSize(size));
  CGSize expected = [DeviceUtilsModule padLayoutSizeForPad:[DeviceUtilsModule isPadDevice] screen:screen];
  XCTAssertTrue(CGSizeEqualToSize(size, expected), @"%@", NSStringFromCGSize(size));
  // an iPhone: never a layout size
  if (![UIDevice.currentDevice.model hasPrefix:@"iPad"]) {
    XCTAssertTrue(CGSizeEqualToSize(size, CGSizeZero), @"%@", NSStringFromCGSize(size));
  }
}

// The window for the layout of a start (issue 716): the app's own window, not the screen. React Native gives the
// size of the screen as the window while the window of the app is not the key window yet.
- (void)testPadWindowIsTheWindowOfTheApp {
  CGSize padWindow = [DeviceUtilsModule padWindowSize];
  NSDictionary *constant = [[DeviceUtilsModule new] constantsToExport][@"padWindow"];
  XCTAssertEqualObjects(constant, (@{ @"width" : @(padWindow.width), @"height" : @(padWindow.height) }));
  UIWindow *window = UIApplication.sharedApplication.delegate.window;
  CGSize screen = UIScreen.mainScreen.bounds.size;
  NSLog(@"[issue716] screen %@, window of the app %@, padWindow %@", NSStringFromCGSize(screen),
        NSStringFromCGSize(window.bounds.size), NSStringFromCGSize(padWindow));
  if ([DeviceUtilsModule padLayoutSize].width <= 0.0) {
    // every iPhone, and an iPad that gives the app the screen of a phone: nothing
    XCTAssertTrue(CGSizeEqualToSize(padWindow, CGSizeZero), @"%@", NSStringFromCGSize(padWindow));
    return;
  }
  if (window == nil) {
    XCTSkip(@"the host app has no window");
  }
  XCTAssertTrue(CGSizeEqualToSize(padWindow, window.bounds.size), @"%@", NSStringFromCGSize(padWindow));
  // a window of its own on an iPad: never wider than half of the screen for an iPhone app
  CGFloat longSide = MAX(screen.width, screen.height);
  XCTAssertLessThan(padWindow.width, longSide);
  XCTAssertFalse(CGSizeEqualToSize(padWindow, screen), @"%@", NSStringFromCGSize(padWindow));
}

// The app asks for no window size of its own: with nothing from JS, the limits of the scene are those of the system.
- (void)testNoWindowSizeRequestWithoutValuesFromJS {
  UIWindowScene *scene = [ScreenFactsSnapshot appWindow].windowScene;
  UISceneSizeRestrictions *restrictions = scene.sizeRestrictions;
  if (restrictions == nil) {
    XCTSkip(@"this device has no window size request (an iPhone): run this test on an iPad simulator");
  }
  [ScreenFactsLayoutRules set:nil];
  [SceneDelegate keepPadWindowSize:scene];
  CGSize minimum = restrictions.minimumSize;
  CGSize maximum = restrictions.maximumSize;
  // not the size of the phone layout (the request of before issue 706)
  XCTAssertFalse(CGSizeEqualToSize(maximum, CGSizeMake(430, 932)), @"%@", NSStringFromCGSize(maximum));
  XCTAssertFalse(CGSizeEqualToSize(minimum, CGSizeMake(430, 932)), @"%@", NSStringFromCGSize(minimum));
  // and the rule changes nothing when it runs again
  [SceneDelegate keepPadWindowSize:scene];
  XCTAssertTrue(CGSizeEqualToSize(restrictions.minimumSize, minimum));
  XCTAssertTrue(CGSizeEqualToSize(restrictions.maximumSize, maximum));
}

// The rules of the app without a value from JS, and with one.
- (void)testNativeRulesUseTheValuesFromJS {
  UIApplication *application = UIApplication.sharedApplication;
  id<UIApplicationDelegate> delegate = application.delegate;
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  BOOL pad = [DeviceUtilsModule isPadDevice];
  CGSize padLayout = [DeviceUtilsModule padLayoutSize];
  UIInterfaceOrientationMask mask = [delegate application:application supportedInterfaceOrientationsForWindow:window];

  // nothing stored: the rule of AppDelegate.m
  XCTAssertEqual(mask, padLayout.width > 0.0 ? UIInterfaceOrientationMaskAll : UIInterfaceOrientationMaskPortrait);
  if (!pad) {
    XCTAssertTrue(CGSizeEqualToSize(padLayout, CGSizeZero));
  }

  [ScreenFactsLayoutRules set:@{
    @"orientationMask" : @(UIInterfaceOrientationMaskAllButUpsideDown),
    @"padLayoutSize" : @{ @"width" : @402, @"height" : @874 },
    @"padShortSideMin" : @0,
  }];
  XCTAssertEqual([delegate application:application supportedInterfaceOrientationsForWindow:window],
                 UIInterfaceOrientationMaskAllButUpsideDown);
  // a mask without portrait is not taken: the rule of AppDelegate.m stays
  [ScreenFactsLayoutRules set:@{ @"orientationMask" : @(UIInterfaceOrientationMaskLandscape) }];
  XCTAssertEqual([delegate application:application supportedInterfaceOrientationsForWindow:window], mask);
  [ScreenFactsLayoutRules set:@{
    @"padLayoutSize" : @{ @"width" : @402, @"height" : @874 },
    @"padShortSideMin" : @0,
  }];
  if (pad) {
    XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], CGSizeMake(402, 874)));
  } else {
    // an iPhone never has a layout size of its own, whatever JS gave
    XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], CGSizeZero));
  }
  // a threshold above the screen: no layout size on an iPad
  [ScreenFactsLayoutRules set:@{ @"padShortSideMin" : @100000 }];
  XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], CGSizeZero));

  [ScreenFactsLayoutRules set:nil];
  XCTAssertEqual([delegate application:application supportedInterfaceOrientationsForWindow:window], mask);
  XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], padLayout));
}

@end
