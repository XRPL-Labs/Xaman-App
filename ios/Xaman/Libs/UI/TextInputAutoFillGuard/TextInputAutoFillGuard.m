//
//  TextInputAutoFillGuard.m
//  Xaman
//

#import "TextInputAutoFillGuard.h"

#import <UIKit/UIKit.h>
#import <objc/runtime.h>

// The two text input classes of UIKit. Every native text field of the app is one of them or a subclass: the text
// inputs of React Native (RCTUITextField, RCTUITextView), the fields of SwiftUI (the screens of the Tangem SDK),
// search fields, the text fields of an alert.
static NSString *const kSingleLine = @"UITextField";
static NSString *const kMultiLine = @"UITextView";

static NSMutableSet<NSString *> *guarded;

static void XamanGuardEditMenu(NSString *className) {
  Class textInputClass = NSClassFromString(className);
  SEL selector = @selector(buildMenuWithBuilder:);
  Method inherited = textInputClass != Nil ? class_getInstanceMethod(textInputClass, selector) : NULL;
  if (inherited == NULL) {
    return;
  }

  // what the class does today (its own method, or the one of UIKit it inherits)
  IMP original = method_getImplementation(inherited);
  IMP withGuard = imp_implementationWithBlock(^(id input, id<UIMenuBuilder> builder) {
    ((void (*)(id, SEL, id<UIMenuBuilder>))original)(input, selector, builder);
    if (@available(iOS 17.0, *)) {
      [builder removeMenuForIdentifier:UIMenuAutoFill];
    }
  });

  // add the method to this class; when the class has its own already, replace that one. A subclass gets it by
  // inheritance (a subclass with an edit menu method of its own must call super, as UIKit asks).
  if (!class_addMethod(textInputClass, selector, withGuard, method_getTypeEncoding(inherited))) {
    method_setImplementation(inherited, withGuard);
  }
  [guarded addObject:className];
}

@implementation TextInputAutoFillGuard

// When the app binary loads: before any text input exists.
+ (void)load {
  guarded = [NSMutableSet set];
  XamanGuardEditMenu(kSingleLine);
  XamanGuardEditMenu(kMultiLine);
}

+ (NSArray<NSString *> *)guardedClasses {
  return [[guarded allObjects] sortedArrayUsingSelector:@selector(compare:)];
}

+ (BOOL)isGuarded:(Class)textInputClass {
  return textInputClass != Nil && [guarded containsObject:NSStringFromClass(textInputClass)];
}

@end
