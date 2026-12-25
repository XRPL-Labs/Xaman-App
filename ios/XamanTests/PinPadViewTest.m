#import <XCTest/XCTest.h>
#import <ReactNativeNavigation/RNNOverlayManager.h>
#import <React/UIView+React.h>
#import "../Xaman/SceneDelegate.h"

@interface SceneDelegate (Testing)
+ (Class)overlayWindowClass;
@end

@interface RNNOverlayManager (Testing)
- (void)applyAccessibilityModal;
@end
#import "../Xaman/Libs/UI/PinPadView/PinPadViewManager.h"

// UIKit creates UIKey objects. Test the input delivered to the responder after UIKit decodes the key.
@interface XamanPinPadView (Testing)
- (BOOL)handleCharacters:(NSString *)value code:(UIKeyboardHIDUsage)code modifiers:(UIKeyModifierFlags)modifiers;
@end

@interface PinPadViewTest : XCTestCase
@end

@implementation PinPadViewTest {
  UIWindow *_original;
  UIWindow *_window;
  XamanPinPadView *_pad;
  NSMutableArray *_events;
}

- (void)setUp
{
  [super setUp];
  UIWindowScene *scene = UIApplication.sharedApplication.delegate.window.windowScene;
  _original = scene.keyWindow;
  _window = [[UIWindow alloc] initWithWindowScene:scene];
  _window.rootViewController = [UIViewController new];
  [_window makeKeyAndVisible];
  _pad = [[XamanPinPadView alloc] initWithFrame:CGRectMake(0, 60, 200, 200)];
  NSMutableArray *events = [NSMutableArray new];
  _events = events;
  _pad.onPinKey = ^(NSDictionary *event) { [events addObject:event]; };
  [_window.rootViewController.view addSubview:_pad];
}

- (void)tearDown
{
  [_pad removeFromSuperview];
  _window.hidden = YES;
  [_original makeKeyWindow];
  _window = nil;
  _original = nil;
  [super tearDown];
}

- (void)testDigitsAndDeleteOnly
{
  XCTAssertTrue([_pad handleCharacters:@"0" code:UIKeyboardHIDUsageKeypad0 modifiers:UIKeyModifierNumericPad]);
  XCTAssertTrue([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:UIKeyModifierShift]);
  XCTAssertTrue([_pad handleCharacters:@"" code:UIKeyboardHIDUsageKeyboardDeleteOrBackspace modifiers:0]);
  for (NSString *text in @[@"", @"!", @"a", @"12", @"\t", @" ", @"\r"]) {
    XCTAssertFalse([_pad handleCharacters:text code:0 modifiers:0]);
  }
  for (NSNumber *flags in @[@(UIKeyModifierControl), @(UIKeyModifierCommand), @(UIKeyModifierAlternate)]) {
    XCTAssertFalse([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:flags.integerValue]);
  }
  NSArray *expected = @[@{ @"key" : @"0" }, @{ @"key" : @"1" }, @{ @"key" : @"Backspace" }];
  XCTAssertEqualObjects(_events, expected);
}

- (void)testOnlyTheVisiblePadReceivesInput
{
  UIView *cover = [[UIView alloc] initWithFrame:_pad.frame];
  [_pad.superview addSubview:cover];
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  [cover removeFromSuperview];
  _window.userInteractionEnabled = NO;
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  _window.userInteractionEnabled = YES;
  [_pad removeFromSuperview];
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  XCTAssertEqual(_events.count, 0);
}

- (void)testHitTestUsesTheKeysWhenTheDotsHaveFocus
{
  UIView *dots = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 200, 30)];
  UIView *keys = [[UIView alloc] initWithFrame:CGRectMake(0, 110, 200, 90)];
  keys.nativeID = @"passcode-keys";
  [_pad addSubview:dots];
  [_pad addSubview:keys];
  XCTAssertTrue([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:0]);
  UIView *cover = [[UIView alloc] initWithFrame:[keys convertRect:keys.bounds toView:_pad.superview]];
  [_pad.superview addSubview:cover];
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  XCTAssertEqual(_events.count, 1);
}

- (RNNOverlayWindow *)showOverlay:(RNNOverlayManager *)manager modal:(BOOL)modal
{
  // Use the host's navigation class, even if CocoaPods linked another copy into XCTest.
  RNNOverlayWindow *overlay = [[SceneDelegate.overlayWindowClass alloc] initWithWindowScene:_window.windowScene];
  overlay.rootViewController = [UIViewController new];
  [manager showOverlayWindowAsKeyWindow:overlay];
  if (modal) {
    overlay.accessibilityModal = YES;
    [manager applyAccessibilityModal];
  }
  return overlay;
}

- (void)waitForFocusUpdates
{
  XCTestExpectation *settled = [self expectationWithDescription:@"Window and responder observers ran"];
  dispatch_async(dispatch_get_main_queue(), ^{
    dispatch_async(dispatch_get_main_queue(), ^{ [settled fulfill]; });
  });
  [self waitForExpectationsWithTimeout:2 handler:nil];
}

- (void)testClosingAnOlderOverlayDoesNotTakeFocusFromTheLock
{
  RNNOverlayManager *manager = [RNNOverlayManager new];
  RNNOverlayWindow *older = [self showOverlay:manager modal:NO];
  older.previousWindow = _window;
  RNNOverlayWindow *lock = [self showOverlay:manager modal:YES];
  XCTAssertFalse(UIApplication.sharedApplication.delegate.window.canBecomeKeyWindow);
  lock.previousWindow = older;
  RNNOverlayWindow *prompt = [self showOverlay:manager modal:NO];
  [manager dismissOverlay:older.rootViewController];
  [self waitForFocusUpdates];
  XCTAssertTrue(prompt.isKeyWindow);
  [manager dismissOverlay:prompt.rootViewController];
  [self waitForFocusUpdates];
  XCTAssertTrue(lock.isKeyWindow);
  XCTAssertEqual(lock.previousWindow, _window);
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  [manager dismissOverlay:lock.rootViewController];
  [self waitForFocusUpdates];
  XCTAssertTrue(_window.isKeyWindow);
  XCTAssertTrue(UIApplication.sharedApplication.delegate.window.canBecomeKeyWindow);
  XCTAssertTrue(_pad.isFirstResponder);
  XCTAssertTrue([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  XCTAssertEqual(_events.count, 1);
}

// The test window is under the lock (same level, made before it): its key status is repaired.
- (void)testKeyLossIsRepairedOnceAndAHiddenWindowIsIgnored
{
  RNNOverlayManager *manager = [RNNOverlayManager new];
  RNNOverlayWindow *lock = [self showOverlay:manager modal:YES];
  [lock.rootViewController.view addSubview:_pad];
  RNNOverlayWindow *hidden = [self showOverlay:manager modal:NO];
  [manager dismissOverlay:hidden.rootViewController];
  [self waitForFocusUpdates];
  __block NSInteger repairs = 0;
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  id observer = [center addObserverForName:UIWindowDidBecomeKeyNotification object:lock queue:nil
                                usingBlock:^(NSNotification *note) { repairs++; }];
  [_window makeKeyWindow];
  XCTAssertTrue(_window.isKeyWindow);
  [center postNotificationName:UIApplicationDidBecomeActiveNotification object:UIApplication.sharedApplication];
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  [center removeObserver:observer];
  XCTAssertTrue(lock.isKeyWindow);
  XCTAssertTrue(_pad.isFirstResponder);
  XCTAssertEqual(repairs, 1);
  XCTAssertTrue([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:0]);
  [manager dismissOverlay:lock.rootViewController];
}

// A window of the app at alert level over the lock that presents an alert, as React Native does.
- (void)testAWindowOverTheLockKeepsTheKeyWindowUntilItHides
{
  RNNOverlayManager *manager = [RNNOverlayManager new];
  RNNOverlayWindow *lock = [self showOverlay:manager modal:YES];
  [lock.rootViewController.view addSubview:_pad];
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  XCTAssertTrue(lock.isKeyWindow);
  XCTAssertTrue([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:0]);

  UIWindow *alert = [[UIWindow alloc] initWithWindowScene:_window.windowScene];
  alert.windowLevel = UIWindowLevelAlert;
  alert.rootViewController = [UIViewController new];
  __block NSInteger lockBecameKey = 0;
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  id observer = [center addObserverForName:UIWindowDidBecomeKeyNotification object:lock queue:nil
                                usingBlock:^(NSNotification *note) { lockBecameKey++; }];
  [alert makeKeyAndVisible];
  UIAlertController *error = [UIAlertController alertControllerWithTitle:@"Error" message:nil
                                                          preferredStyle:UIAlertControllerStyleAlert];
  [alert.rootViewController presentViewController:error animated:NO completion:nil];
  [self waitForFocusUpdates];
  [center postNotificationName:UIApplicationDidBecomeActiveNotification object:UIApplication.sharedApplication];
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  XCTAssertTrue(alert.isKeyWindow);
  XCTAssertFalse(lock.isKeyWindow);
  XCTAssertEqual(lockBecameKey, 0);
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);

  alert.hidden = YES;
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  [center removeObserver:observer];
  XCTAssertTrue(lock.isKeyWindow);
  XCTAssertEqual(lockBecameKey, 1);
  XCTAssertTrue(_pad.isFirstResponder);
  XCTAssertTrue([_pad handleCharacters:@"3" code:UIKeyboardHIDUsageKeyboard3 modifiers:0]);
  XCTAssertEqual(_events.count, 2);
  [manager dismissOverlay:lock.rootViewController];
  [self waitForFocusUpdates];
}

// The alert of React Native comes back while the lock closes: navigation gives the key
// window to the overlay under the lock, the alert gets it back.
- (void)testAnAlertOverAClosingLockGetsTheKeyWindowBack
{
  RNNOverlayManager *manager = [RNNOverlayManager new];
  RNNOverlayWindow *prompt = [self showOverlay:manager modal:NO];
  [prompt.rootViewController.view addSubview:_pad];
  RNNOverlayWindow *lock = [self showOverlay:manager modal:YES];
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  XCTAssertTrue(lock.isKeyWindow);

  UIWindow *alert = [[UIWindow alloc] initWithWindowScene:_window.windowScene];
  alert.windowLevel = UIWindowLevelAlert + 1;
  alert.rootViewController = [UIViewController new];
  [alert makeKeyAndVisible];
  UIAlertController *error = [UIAlertController alertControllerWithTitle:@"Error" message:nil
                                                          preferredStyle:UIAlertControllerStyleAlert];
  [alert.rootViewController presentViewController:error animated:NO completion:nil];
  [manager dismissOverlay:lock.rootViewController];
  XCTAssertTrue(alert.isKeyWindow);
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  XCTAssertTrue(alert.isKeyWindow);
  XCTAssertFalse(prompt.isKeyWindow);
  XCTAssertFalse([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:0]);

  [alert.rootViewController dismissViewControllerAnimated:NO completion:nil];
  alert.hidden = YES;
  alert.windowScene = nil;
  [self waitForFocusUpdates];
  [self waitForFocusUpdates];
  XCTAssertTrue(prompt.isKeyWindow);
  XCTAssertTrue([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  XCTAssertEqual(_events.count, 1);
  [manager dismissOverlay:prompt.rootViewController];
  [self waitForFocusUpdates];
}

- (void)testUnrelatedDismissalAndMissingReturnWindow
{
  RNNOverlayManager *manager = [RNNOverlayManager new];
  RNNOverlayWindow *older = [self showOverlay:manager modal:NO];
  older.previousWindow = _window;
  RNNOverlayWindow *lock = [self showOverlay:manager modal:YES];
  lock.previousWindow = nil;
  [manager dismissOverlay:older.rootViewController];
  [self waitForFocusUpdates];
  XCTAssertTrue(lock.isKeyWindow);
  [manager dismissOverlay:lock.rootViewController];
  [self waitForFocusUpdates];
  XCTAssertTrue(UIApplication.sharedApplication.delegate.window.isKeyWindow);
}

@end
