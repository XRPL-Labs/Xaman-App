//
//  TextInputAutoFillGuardTest.m
//  XamanTests
//
//  The edit menu of every native text field of the app has no "AutoFill" item (TextInputAutoFillGuard).
//

#import <UIKit/UIKit.h>
#import <XCTest/XCTest.h>
#import <objc/runtime.h>

#import "../Xaman/Libs/UI/TextInputAutoFillGuard/TextInputAutoFillGuard.h"
#import "RecordingMenuBuilder.h"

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

- (void)testBothTextInputClassesOfUIKitAreGuarded {
  XCTAssertEqualObjects([TextInputAutoFillGuard guardedClasses], (@[@"UITextField", @"UITextView"]));
  XCTAssertTrue([TextInputAutoFillGuard isGuarded:[UITextField class]]);
  XCTAssertTrue([TextInputAutoFillGuard isGuarded:[UITextView class]]);
  XCTAssertFalse([TextInputAutoFillGuard isGuarded:[UILabel class]]);
}

// The guard is a method of the two UIKit classes. A subclass must not have an edit menu method of its own that
// could leave the guard out: the text inputs of React Native and the search field use the inherited one.
- (void)testSubclassesUseTheGuardedMethod {
  SEL selector = @selector(buildMenuWithBuilder:);
  IMP ofResponder = class_getMethodImplementation([UIResponder class], selector);
  XCTAssertTrue(class_getMethodImplementation([UITextField class], selector) != ofResponder);
  XCTAssertTrue(class_getMethodImplementation([UITextView class], selector) != ofResponder);

  NSDictionary<NSString *, Class> *subclasses = @{
    @"RCTUITextField": [UITextField class],
    @"RCTUITextView": [UITextView class],
    @"UISearchTextField": [UITextField class],
  };
  for (NSString *name in subclasses) {
    Class textInputClass = NSClassFromString(name);
    XCTAssertNotNil(textInputClass, @"%@", name);
    XCTAssertTrue([textInputClass isSubclassOfClass:subclasses[name]], @"%@", name);
    XCTAssertTrue(class_getMethodImplementation(textInputClass, selector) ==
                  class_getMethodImplementation(subclasses[name], selector),
                  @"%@ has an edit menu method of its own", name);
  }
}

- (void)testTheEditMenuOfEveryNativeTextFieldLosesAutoFill {
  if (@available(iOS 17.0, *)) {
    NSArray<NSString *> *names = @[@"UITextField", @"UITextView", @"RCTUITextField", @"RCTUITextView", @"UISearchTextField"];
    for (NSString *name in names) {
      UIResponder *input = [[NSClassFromString(name) alloc] initWithFrame:CGRectMake(0, 0, 200, 40)];
      RecordingMenuBuilder *builder = [RecordingMenuBuilder new];
      [input buildMenuWithBuilder:builder];
      // AutoFill goes, once, and nothing else: Paste, Select and the rest of the menu stay
      XCTAssertEqualObjects(builder.removed, (@[UIMenuAutoFill]), @"%@", name);
    }

    // a secure field, and the field of an alert
    UITextField *secure = [[UITextField alloc] initWithFrame:CGRectZero];
    secure.secureTextEntry = YES;
    RecordingMenuBuilder *secureBuilder = [RecordingMenuBuilder new];
    [secure buildMenuWithBuilder:secureBuilder];
    XCTAssertEqualObjects(secureBuilder.removed, (@[UIMenuAutoFill]));

    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"t" message:nil preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:nil];
    RecordingMenuBuilder *alertBuilder = [RecordingMenuBuilder new];
    [alert.textFields.firstObject buildMenuWithBuilder:alertBuilder];
    XCTAssertEqualObjects(alertBuilder.removed, (@[UIMenuAutoFill]));

    // a view that is no text field is not touched
    for (UIResponder *other in @[[UILabel new], [UIView new], [UIButton new]]) {
      RecordingMenuBuilder *builder = [RecordingMenuBuilder new];
      [other buildMenuWithBuilder:builder];
      XCTAssertEqualObjects(builder.removed, (@[]), @"%@", NSStringFromClass([other class]));
    }
  }
}

@end
