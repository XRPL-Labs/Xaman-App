//
//  TextInputAutoFillGuardTest.m
//  XamanTests
//
//  The edit menu of the app's text inputs has no "AutoFill" item (TextInputAutoFillGuard).
//

#import <UIKit/UIKit.h>
#import <XCTest/XCTest.h>
#import <objc/runtime.h>

#import "../Xaman/Libs/UI/TextInputAutoFillGuard/TextInputAutoFillGuard.h"

// A menu builder that records what a text input removes from its edit menu.
@interface RecordingMenuBuilder : NSObject <UIMenuBuilder>
@property (nonatomic, strong) NSMutableArray<UIMenuIdentifier> *removed;
@end

@implementation RecordingMenuBuilder
- (instancetype)init {
  if (self = [super init]) {
    _removed = [NSMutableArray array];
  }
  return self;
}
- (UIMenuSystem *)system { return UIMenuSystem.contextSystem; }
- (nullable UIMenu *)menuForIdentifier:(UIMenuIdentifier)identifier { return nil; }
- (nullable UIAction *)actionForIdentifier:(UIActionIdentifier)identifier { return nil; }
- (nullable UICommand *)commandForAction:(SEL)action propertyList:(nullable id)propertyList { return nil; }
- (void)replaceMenuForIdentifier:(UIMenuIdentifier)replacedIdentifier withMenu:(UIMenu *)replacementMenu {}
- (void)replaceChildrenOfMenuForIdentifier:(UIMenuIdentifier)parentIdentifier
                         fromChildrenBlock:(NSArray<UIMenuElement *> *(NS_NOESCAPE ^)(NSArray<UIMenuElement *> *))childrenBlock {}
- (void)insertSiblingMenu:(UIMenu *)siblingMenu beforeMenuForIdentifier:(UIMenuIdentifier)siblingIdentifier {}
- (void)insertSiblingMenu:(UIMenu *)siblingMenu afterMenuForIdentifier:(UIMenuIdentifier)siblingIdentifier {}
- (void)insertChildMenu:(UIMenu *)childMenu atStartOfMenuForIdentifier:(UIMenuIdentifier)parentIdentifier {}
- (void)insertChildMenu:(UIMenu *)childMenu atEndOfMenuForIdentifier:(UIMenuIdentifier)parentIdentifier {}
- (void)removeMenuForIdentifier:(UIMenuIdentifier)removedIdentifier { [self.removed addObject:removedIdentifier]; }
@end

@interface TextInputAutoFillGuardTest : XCTestCase
@end

@implementation TextInputAutoFillGuardTest

- (void)testBothTextInputClassesOfReactNativeAreGuarded {
  XCTAssertEqualObjects([TextInputAutoFillGuard guardedClasses], (@[@"RCTUITextField", @"RCTUITextView"]));
  XCTAssertTrue([TextInputAutoFillGuard isGuarded:NSClassFromString(@"RCTUITextField")]);
  XCTAssertTrue([TextInputAutoFillGuard isGuarded:NSClassFromString(@"RCTUITextView")]);
  XCTAssertFalse([TextInputAutoFillGuard isGuarded:[UITextField class]]);
}

// The guard is a method of the React Native classes only: a plain UIKit text field keeps its menu.
- (void)testTheGuardIsOnTheReactNativeClassesOnly {
  SEL selector = @selector(buildMenuWithBuilder:);
  for (NSString *name in @[@"RCTUITextField", @"RCTUITextView"]) {
    Class textInputClass = NSClassFromString(name);
    XCTAssertNotNil(textInputClass, @"%@", name);
    IMP own = class_getMethodImplementation(textInputClass, selector);
    IMP ofUIKit = class_getMethodImplementation(class_getSuperclass(textInputClass), selector);
    XCTAssertTrue(own != ofUIKit, @"%@ has no edit menu method of its own", name);
  }
}

- (void)testTheEditMenuOfATextInputLosesAutoFill {
  if (@available(iOS 17.0, *)) {
    for (NSString *name in @[@"RCTUITextField", @"RCTUITextView"]) {
      UIResponder *input = [[NSClassFromString(name) alloc] initWithFrame:CGRectMake(0, 0, 200, 40)];
      RecordingMenuBuilder *builder = [RecordingMenuBuilder new];
      [input buildMenuWithBuilder:builder];
      // AutoFill goes, and nothing else: Paste, Select and the rest of the menu stay
      XCTAssertEqualObjects(builder.removed, (@[UIMenuAutoFill]), @"%@", name);
    }

    // a text field of UIKit itself is not touched
    RecordingMenuBuilder *builder = [RecordingMenuBuilder new];
    [[[UITextField alloc] initWithFrame:CGRectZero] buildMenuWithBuilder:builder];
    XCTAssertFalse([builder.removed containsObject:UIMenuAutoFill]);
  }
}

@end
