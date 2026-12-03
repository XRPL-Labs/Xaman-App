//
//  ScreenFactsReader.h
//  Xaman
//
//  Reads one public property of an object by its name and gives the value in a form that JS can take.
//  Also the conversion of the UIKit value types. See docs/screen-facts.md.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

// Reasons of a refusal (the `reason` of a result that is not available).
extern NSString *const ScreenFactsReasonUnknownRoot;     // the root is not in the list
extern NSString *const ScreenFactsReasonInvalidName;     // not a plain property name
extern NSString *const ScreenFactsReasonPrivateName;     // the name starts with an underscore
extern NSString *const ScreenFactsReasonNoObject;        // the root has no object now (no window, no scene)
extern NSString *const ScreenFactsReasonNotAProperty;    // the object has no declared property with this name
extern NSString *const ScreenFactsReasonHasArguments;    // the getter takes arguments
extern NSString *const ScreenFactsReasonUnsupportedType; // the property is not a value type
extern NSString *const ScreenFactsReasonException;       // the getter raised an exception

@interface ScreenFactsReader : NSObject

// A number for JS: NSNull when the value is not finite (JSON has no NaN and no infinity).
+ (id)number:(double)value;
+ (NSDictionary *)rect:(CGRect)rect;
+ (NSDictionary *)size:(CGSize)size;
+ (NSDictionary *)point:(CGPoint)point;
+ (NSDictionary *)insets:(UIEdgeInsets)insets;
+ (NSDictionary *)directionalInsets:(NSDirectionalEdgeInsets)insets;

// YES when the name is a plain property name: a letter, then letters and digits, at most 64 characters.
+ (BOOL)isValidName:(nullable id)name;

// Reads the property `name` of `target`: a declared Objective-C property (by its name, or by the name of its
// getter: `hidden` or `isHidden`). A getter that has no property declaration at run time is not read.
// Result: { available: YES, value, type } or { available: NO, reason, type? }.
// Never raises an exception. Nothing of `target` is called when the name is refused, when the object has no such
// property, or when the property is not a number, a BOOL, a string or a known struct. A method that is an action
// (becomeFirstResponder) is not a property and is never called.
+ (NSDictionary *)read:(nullable id)name from:(nullable id)target;

// The value of `read:from:`, or NSNull when it is not available.
+ (id)valueOf:(NSString *)name from:(nullable id)target;

// For a call by name of API that an older OS or SDK does not have: YES when `target` (an object, or a class for a
// class method) has the method, with this return type and these argument types. `returnType`: an Objective-C type
// encoding ("@" = an object, "d" = CGFloat, @encode(UIEdgeInsets), ...). `arguments`: one character per argument
// ("@" an object or a block, "Q" NSUInteger, "q" NSInteger).
+ (BOOL)target:(nullable id)target hasMethod:(SEL)selector returning:(const char *)returnType arguments:(const char *)arguments;

// For the fixed names of the snapshot (public API that an older OS or SDK does not have): the value of the getter
// `getter` of `target`, or NSNull. The getter must exist, take no arguments and return a value type; it does not
// have to be a declared property. Not for names from JS.
+ (id)valueOfGetter:(NSString *)getter from:(nullable id)target;

@end

NS_ASSUME_NONNULL_END
