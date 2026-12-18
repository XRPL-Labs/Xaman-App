//
//  ScreenshotCoverTest.m
//  XamanTests
//

#import <XCTest/XCTest.h>

#import "../Xaman/Libs/UI/ScreenshotCover/ScreenshotCover.h"

// What a capture shows can only be seen in a capture (a system screenshot). These tests check what the class does
// to the windows of the app, and that it gives all of it back.
@interface ScreenshotCover (Test)
- (void)sceneDidEnterBackground:(NSNotification *)notification;
- (void)sceneWillEnterForeground:(NSNotification *)notification;
@end

@interface ScreenshotCoverTest : XCTestCase
@end

@implementation ScreenshotCoverTest {
  ScreenshotCover *_cover;
  UIWindow *_appWindow;
  UIColor *_appBackground;
}

- (void)setUp {
  _cover = [ScreenshotCover shared];
  [_cover setEnabled:NO];
  _appWindow = UIApplication.sharedApplication.delegate.window;
  _appBackground = _appWindow.backgroundColor;
  _appWindow.backgroundColor = nil;
}

- (void)tearDown {
  [_cover setEnabled:NO];
  _appWindow.backgroundColor = _appBackground;
}

- (void)testThisSystemHasWhatTheCoverNeeds {
  XCTAssertTrue(_cover.isSupported);
}

- (void)testOffIsTheStart {
  XCTAssertFalse(_cover.isEnabled);
  XCTAssertNil(_cover.coverWindow);
  XCTAssertEqual(_cover.leftOutWindows.count, 0u);
}

- (void)testOnPutsAWindowBehindTheAppThatNothingCanUse {
  XCTAssertNotNil(_appWindow.windowScene);
  [_cover setTitle:@"TITLE" hint:@"HINT"];
  [_cover setEnabled:YES];

  UIWindow *behind = _cover.coverWindow;
  XCTAssertTrue(_cover.isEnabled);
  XCTAssertNotNil(behind);
  XCTAssertFalse(behind.hidden);
  XCTAssertEqual(behind.windowScene, _appWindow.windowScene);
  XCTAssertLessThan(behind.windowLevel, _appWindow.windowLevel);
  XCTAssertFalse(behind.canBecomeKeyWindow);
  XCTAssertFalse(behind.isKeyWindow);
  XCTAssertFalse(behind.userInteractionEnabled);
  XCTAssertTrue(behind.accessibilityElementsHidden);
  XCTAssertTrue(CGRectEqualToRect(behind.frame, _appWindow.frame));
  XCTAssertEqual(_cover.showsText, _appWindow.windowScene.activationState != UISceneActivationStateBackground);
}

- (void)testOnLeavesTheWindowsOfTheAppOutAndNotTheWindowBehind {
  [_cover setEnabled:YES];

  XCTAssertTrue([_cover.leftOutWindows containsObject:_appWindow]);
  XCTAssertFalse([_cover.leftOutWindows containsObject:_cover.coverWindow]);
  // no part of the app window is see-through: the window behind it never shows on the screen
  XCTAssertEqualObjects(_appWindow.backgroundColor, UIColor.blackColor);
}

- (void)testTheLayersStayWhereTheyAre {
  CALayer *layer = _appWindow.layer;
  CALayer *above = layer.superlayer;
  NSArray<CALayer *> *below = [layer.sublayers copy];
  NSArray<UIView *> *views = [_appWindow.subviews copy];
  id contents = layer.contents;
  CGRect bounds = layer.bounds;
  CGPoint position = layer.position;
  float opacity = layer.opacity;
  BOOL hidden = layer.hidden;
  BOOL masks = layer.masksToBounds;

  [_cover setEnabled:YES];
  [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];

  XCTAssertEqual(layer.contents, contents);
  XCTAssertTrue(CGRectEqualToRect(layer.bounds, bounds));
  XCTAssertTrue(CGPointEqualToPoint(layer.position, position));
  XCTAssertEqual(layer.opacity, opacity);
  XCTAssertEqual(layer.hidden, hidden);
  XCTAssertEqual(layer.masksToBounds, masks);
  XCTAssertEqual(_appWindow.layer, layer);
  XCTAssertEqual(layer.superlayer, above);
  XCTAssertEqualObjects(layer.sublayers, below);
  XCTAssertEqualObjects(_appWindow.subviews, views);
  XCTAssertEqual(layer.delegate, (id)_appWindow);
}

- (void)testAWindowThatShowsLaterIsLeftOutToo {
  [_cover setEnabled:YES];

  UIWindow *later = [[UIWindow alloc] initWithWindowScene:_appWindow.windowScene];
  later.rootViewController = [UIViewController new];
  later.hidden = NO;
  XCTAssertTrue([_cover.leftOutWindows containsObject:later]);
  later.hidden = YES;
}

- (void)testAWindowThatShowsWhileTheCoverIsOffIsNotTouched {
  UIWindow *window = [[UIWindow alloc] initWithWindowScene:_appWindow.windowScene];
  window.rootViewController = [UIViewController new];
  window.hidden = NO;
  XCTAssertEqual(_cover.leftOutWindows.count, 0u);
  XCTAssertNil(_cover.coverWindow);
  window.hidden = YES;
}

- (void)testOffGivesAllOfItBack {
  [_cover setEnabled:YES];
  [_cover setEnabled:NO];

  XCTAssertFalse(_cover.isEnabled);
  XCTAssertNil(_cover.coverWindow);
  XCTAssertEqual(_cover.leftOutWindows.count, 0u);
  XCTAssertNil(_appWindow.backgroundColor);
}

- (void)testABackgroundOfTheAppWindowIsKept {
  _appWindow.backgroundColor = UIColor.redColor;
  [_cover setEnabled:YES];
  XCTAssertEqualObjects(_appWindow.backgroundColor, UIColor.redColor);
  [_cover setEnabled:NO];
  XCTAssertEqualObjects(_appWindow.backgroundColor, UIColor.redColor);
}

- (void)testInTheBackgroundThePictureHasNoText {
  [_cover setEnabled:YES];
  UIScene *scene = _appWindow.windowScene;

  [_cover sceneDidEnterBackground:[NSNotification notificationWithName:UISceneDidEnterBackgroundNotification
                                                               object:scene]];
  XCTAssertFalse(_cover.showsText);
  [_cover sceneWillEnterForeground:[NSNotification notificationWithName:UISceneWillEnterForegroundNotification
                                                                object:scene]];
  XCTAssertTrue(_cover.showsText);
}

- (void)testOnTwiceIsOnOnce {
  [_cover setEnabled:YES];
  UIWindow *behind = _cover.coverWindow;
  NSUInteger count = _cover.leftOutWindows.count;
  [_cover setEnabled:YES];
  XCTAssertEqual(_cover.coverWindow, behind);
  XCTAssertEqual(_cover.leftOutWindows.count, count);
}

@end
