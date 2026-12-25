//
//  ScreenFactsReader.m
//  Xaman
//

#import "ScreenFactsReader.h"

#import <objc/runtime.h>

NSString *const ScreenFactsReasonUnknownRoot = @"unknownRoot";
NSString *const ScreenFactsReasonInvalidName = @"invalidName";
NSString *const ScreenFactsReasonPrivateName = @"privateName";
NSString *const ScreenFactsReasonNoObject = @"noObject";
NSString *const ScreenFactsReasonNotAProperty = @"notAProperty";
NSString *const ScreenFactsReasonHasArguments = @"hasArguments";
NSString *const ScreenFactsReasonUnsupportedType = @"unsupportedType";
NSString *const ScreenFactsReasonException = @"exception";

static const NSUInteger kScreenFactsNameMax = 64;

static NSDictionary *Refused(NSString *reason, NSString *_Nullable type)
{
  if (type != nil) {
    return @{ @"available" : @NO, @"reason" : reason, @"type" : type };
  }
  return @{ @"available" : @NO, @"reason" : reason };
}

static NSDictionary *Available(id value, NSString *type)
{
  return @{ @"available" : @YES, @"value" : value ?: [NSNull null], @"type" : type };
}

// The value of a property attribute ("T" type, "G" getter), or nil.
static NSString *PropertyAttribute(objc_property_t property, const char *attribute)
{
  char *value = property_copyAttributeValue(property, attribute);
  if (value == NULL) {
    return nil;
  }
  NSString *result = [NSString stringWithUTF8String:value];
  free(value);
  return result;
}

// The declared property for a name: the property name (`hidden`), or the name of its getter (`isHidden`).
static objc_property_t FindProperty(Class cls, NSString *name)
{
  objc_property_t property = class_getProperty(cls, name.UTF8String);
  if (property != NULL) {
    return property;
  }
  // `isHidden` -> the property `hidden` whose getter is `isHidden`; `isiOSAppOnMac` -> `iOSAppOnMac`
  if (name.length > 2 && [name hasPrefix:@"is"]) {
    NSString *rest = [name substringFromIndex:2];
    NSString *lowered = [[[rest substringToIndex:1] lowercaseString] stringByAppendingString:[rest substringFromIndex:1]];
    for (NSString *candidate in @[ lowered, rest ]) {
      property = class_getProperty(cls, candidate.UTF8String);
      if (property != NULL && [PropertyAttribute(property, "G") isEqualToString:name]) {
        return property;
      }
    }
  }
  return NULL;
}

// YES for a property that NSObject itself declares: in the class, in a category on it, or in its protocol.
static BOOL IsNSObjectProperty(const char *name)
{
  if (name == NULL) {
    return YES;
  }
  if (class_getProperty([NSObject class], name) != NULL) {
    return YES;
  }
  return protocol_getProperty(@protocol(NSObject), name, YES, YES) != NULL ||
      protocol_getProperty(@protocol(NSObject), name, NO, YES) != NULL;
}

// The object classes that are values for JS. The class is read from the property declaration, before any call.
static BOOL IsValueObjectType(NSString *propertyType)
{
  static NSSet<NSString *> *allowed;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    allowed = [NSSet setWithArray:@[ @"@\"NSString\"", @"@\"NSNumber\"" ]];
  });
  return propertyType != nil && [allowed containsObject:propertyType];
}

@implementation ScreenFactsReader

+ (id)number:(double)value
{
  return isfinite(value) ? @(value) : [NSNull null];
}

+ (NSDictionary *)rect:(CGRect)rect
{
  return @{
    @"x" : [self number:rect.origin.x],
    @"y" : [self number:rect.origin.y],
    @"width" : [self number:rect.size.width],
    @"height" : [self number:rect.size.height],
  };
}

+ (NSDictionary *)size:(CGSize)size
{
  return @{ @"width" : [self number:size.width], @"height" : [self number:size.height] };
}

+ (NSDictionary *)point:(CGPoint)point
{
  return @{ @"x" : [self number:point.x], @"y" : [self number:point.y] };
}

+ (NSDictionary *)insets:(UIEdgeInsets)insets
{
  return @{
    @"top" : [self number:insets.top],
    @"left" : [self number:insets.left],
    @"bottom" : [self number:insets.bottom],
    @"right" : [self number:insets.right],
  };
}

+ (NSDictionary *)directionalInsets:(NSDirectionalEdgeInsets)insets
{
  return @{
    @"top" : [self number:insets.top],
    @"leading" : [self number:insets.leading],
    @"bottom" : [self number:insets.bottom],
    @"trailing" : [self number:insets.trailing],
  };
}

+ (BOOL)isValidName:(id)name
{
  if (![name isKindOfClass:[NSString class]]) {
    return NO;
  }
  NSString *text = (NSString *)name;
  if (text.length == 0 || text.length > kScreenFactsNameMax) {
    return NO;
  }
  for (NSUInteger index = 0; index < text.length; index++) {
    unichar c = [text characterAtIndex:index];
    BOOL letter = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
    BOOL digit = c >= '0' && c <= '9';
    if (!(letter || (digit && index > 0))) {
      return NO;
    }
  }
  return YES;
}

// The value in `buffer`, of the Objective-C type `type`, as a value for JS. nil when the type is not a value type.
+ (id)valueFromBuffer:(const void *)buffer type:(const char *)type
{
  // skip method type qualifiers (const, in, out, ...)
  while (*type == 'r' || *type == 'n' || *type == 'N' || *type == 'o' || *type == 'O' || *type == 'R' || *type == 'V') {
    type++;
  }
  switch (*type) {
    case 'B':
      // @YES / @NO: a boolean for JS, not the number 1 / 0
      return *(const bool *)buffer ? @YES : @NO;
    case 'c':
      return @(*(const char *)buffer);
    case 'C':
      return @(*(const unsigned char *)buffer);
    case 's':
      return @(*(const short *)buffer);
    case 'S':
      return @(*(const unsigned short *)buffer);
    case 'i':
      return @(*(const int *)buffer);
    case 'I':
      return @(*(const unsigned int *)buffer);
    case 'l':
      return @(*(const long *)buffer);
    case 'L':
      return @(*(const unsigned long *)buffer);
    case 'q':
      return @(*(const long long *)buffer);
    case 'Q':
      return @(*(const unsigned long long *)buffer);
    case 'f':
      return [self number:*(const float *)buffer];
    case 'd':
      return [self number:*(const double *)buffer];
    default:
      break;
  }
  if (strcmp(type, @encode(CGRect)) == 0) {
    return [self rect:*(const CGRect *)buffer];
  }
  if (strcmp(type, @encode(CGSize)) == 0) {
    return [self size:*(const CGSize *)buffer];
  }
  if (strcmp(type, @encode(CGPoint)) == 0) {
    return [self point:*(const CGPoint *)buffer];
  }
  if (strcmp(type, @encode(UIEdgeInsets)) == 0) {
    return [self insets:*(const UIEdgeInsets *)buffer];
  }
  if (strcmp(type, @encode(NSDirectionalEdgeInsets)) == 0) {
    return [self directionalInsets:*(const NSDirectionalEdgeInsets *)buffer];
  }
  if (strcmp(type, @encode(CGVector)) == 0) {
    CGVector vector = *(const CGVector *)buffer;
    return @{ @"dx" : [self number:vector.dx], @"dy" : [self number:vector.dy] };
  }
  if (strcmp(type, @encode(UIOffset)) == 0) {
    UIOffset offset = *(const UIOffset *)buffer;
    return @{ @"horizontal" : [self number:offset.horizontal], @"vertical" : [self number:offset.vertical] };
  }
  if (strcmp(type, @encode(CGAffineTransform)) == 0) {
    CGAffineTransform t = *(const CGAffineTransform *)buffer;
    return @{
      @"a" : [self number:t.a],
      @"b" : [self number:t.b],
      @"c" : [self number:t.c],
      @"d" : [self number:t.d],
      @"tx" : [self number:t.tx],
      @"ty" : [self number:t.ty],
    };
  }
  if (strcmp(type, @encode(NSOperatingSystemVersion)) == 0) {
    NSOperatingSystemVersion version = *(const NSOperatingSystemVersion *)buffer;
    return @{
      @"majorVersion" : @(version.majorVersion),
      @"minorVersion" : @(version.minorVersion),
      @"patchVersion" : @(version.patchVersion),
    };
  }
  return nil;
}

// YES when a value of this Objective-C type can be given to JS (see valueFromBuffer:type:).
+ (BOOL)isValueType:(const char *)type
{
  while (*type == 'r' || *type == 'n' || *type == 'N' || *type == 'o' || *type == 'O' || *type == 'R' || *type == 'V') {
    type++;
  }
  if (strchr("BcCsSiIlLqQfd", *type) != NULL && *type != '\0') {
    return type[1] == '\0';
  }
  static const char *structs[9];
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    structs[0] = @encode(CGRect);
    structs[1] = @encode(CGSize);
    structs[2] = @encode(CGPoint);
    structs[3] = @encode(UIEdgeInsets);
    structs[4] = @encode(NSDirectionalEdgeInsets);
    structs[5] = @encode(CGVector);
    structs[6] = @encode(UIOffset);
    structs[7] = @encode(CGAffineTransform);
    structs[8] = @encode(NSOperatingSystemVersion);
  });
  for (int index = 0; index < 9; index++) {
    if (strcmp(type, structs[index]) == 0) {
      return YES;
    }
  }
  return NO;
}

// Calls the zero-argument getter and converts its value. `propertyType` is the type of the property declaration
// ("" when there is none: an object is then refused before the call).
+ (NSDictionary *)invoke:(SEL)getter on:(id)target propertyType:(NSString *)propertyType
{
  if (![target respondsToSelector:getter]) {
    return Refused(ScreenFactsReasonNotAProperty, propertyType);
  }
  NSMethodSignature *signature = [target methodSignatureForSelector:getter];
  if (signature == nil) {
    return Refused(ScreenFactsReasonNotAProperty, propertyType);
  }
  // self and _cmd, nothing more
  if (signature.numberOfArguments != 2) {
    return Refused(ScreenFactsReasonHasArguments, propertyType);
  }
  const char *returnType = signature.methodReturnType;
  NSString *type = [NSString stringWithUTF8String:returnType] ?: @"";
  BOOL objectType = returnType[0] == '@';
  if (objectType) {
    // the class of the object comes from the declaration: an object of another class is never asked for
    if (!IsValueObjectType(propertyType)) {
      return Refused(ScreenFactsReasonUnsupportedType, propertyType);
    }
  } else if (![self isValueType:returnType] || signature.methodReturnLength == 0) {
    return Refused(ScreenFactsReasonUnsupportedType, propertyType.length > 0 ? propertyType : type);
  }

  NSInvocation *invocation = [NSInvocation invocationWithMethodSignature:signature];
  invocation.selector = getter;
  [invocation invokeWithTarget:target];

  if (objectType) {
    __unsafe_unretained id object = nil;
    [invocation getReturnValue:&object];
    id value = object;
    if (value == nil) {
      return Available([NSNull null], propertyType);
    }
    if ([value isKindOfClass:[NSString class]]) {
      return Available([value copy], propertyType);
    }
    if ([value isKindOfClass:[NSNumber class]]) {
      return Available([self number:[(NSNumber *)value doubleValue]], propertyType);
    }
    return Refused(ScreenFactsReasonUnsupportedType, propertyType);
  }

  void *buffer = calloc(1, MAX(signature.methodReturnLength, sizeof(long double)));
  if (buffer == NULL) {
    return Refused(ScreenFactsReasonException, type);
  }
  [invocation getReturnValue:buffer];
  id value = [self valueFromBuffer:buffer type:returnType];
  free(buffer);
  if (value == nil) {
    return Refused(ScreenFactsReasonUnsupportedType, type);
  }
  return Available(value, type);
}

+ (NSDictionary *)read:(id)name from:(id)target
{
  if ([name isKindOfClass:[NSString class]] && [(NSString *)name hasPrefix:@"_"]) {
    return Refused(ScreenFactsReasonPrivateName, nil);
  }
  if (![self isValidName:name]) {
    return Refused(ScreenFactsReasonInvalidName, nil);
  }
  if (target == nil || target == [NSNull null]) {
    return Refused(ScreenFactsReasonNoObject, nil);
  }
  @try {
    // Only a declared property: a method that is not a property (an action such as `becomeFirstResponder`) is
    // never called, and a getter without a property declaration is not called. No key-value coding: an unknown
    // key would raise an exception there.
    objc_property_t property = FindProperty(object_getClass(target), (NSString *)name);
    if (property == NULL) {
      return Refused(ScreenFactsReasonNotAProperty, nil);
    }
    // A property that every object has (description, debugDescription, hash, superclass, and what categories put
    // on NSObject, such as the accessibility texts) is no fact of the screen: the texts hold pointer addresses.
    if (IsNSObjectProperty(property_getName(property))) {
      return Refused(ScreenFactsReasonNotAProperty, nil);
    }
    NSString *propertyType = PropertyAttribute(property, "T") ?: @"";
    NSString *getterName = PropertyAttribute(property, "G") ?: [NSString stringWithUTF8String:property_getName(property)];
    if ([getterName hasPrefix:@"_"] || [getterName containsString:@":"]) {
      return Refused(ScreenFactsReasonNotAProperty, propertyType);
    }
    return [self invoke:NSSelectorFromString(getterName) on:target propertyType:propertyType];
  } @catch (NSException *exception) {
    return Refused(ScreenFactsReasonException, nil);
  }
}

+ (BOOL)target:(id)target hasMethod:(SEL)selector returning:(const char *)returnType arguments:(const char *)arguments
{
  if (target == nil || selector == NULL || ![target respondsToSelector:selector]) {
    return NO;
  }
  NSMethodSignature *signature = [target methodSignatureForSelector:selector];
  if (signature == nil || signature.numberOfArguments != 2 + strlen(arguments)) {
    return NO;
  }
  const char *type = signature.methodReturnType;
  while (*type == 'r' || *type == 'n' || *type == 'N' || *type == 'o' || *type == 'O' || *type == 'R' || *type == 'V') {
    type++;
  }
  // an object ("@", also a block "@?" and a class "#" for a class object) by its first character; a value in full
  if (returnType[0] == '@' ? type[0] != '@' : strcmp(type, returnType) != 0) {
    return NO;
  }
  for (NSUInteger index = 0; index < strlen(arguments); index++) {
    const char *argument = [signature getArgumentTypeAtIndex:2 + index];
    while (*argument == 'r' || *argument == 'n' || *argument == 'N' || *argument == 'o' || *argument == 'O' ||
           *argument == 'R' || *argument == 'V') {
      argument++;
    }
    if (argument[0] != arguments[index]) {
      return NO;
    }
  }
  return YES;
}

+ (id)valueOfGetter:(NSString *)getter from:(id)target
{
  if (target == nil || target == [NSNull null] || ![self isValidName:getter]) {
    return [NSNull null];
  }
  @try {
    NSDictionary *result = [self invoke:NSSelectorFromString(getter) on:target propertyType:@""];
    return [result[@"available"] boolValue] ? (result[@"value"] ?: [NSNull null]) : [NSNull null];
  } @catch (NSException *exception) {
    return [NSNull null];
  }
}

+ (id)valueOf:(NSString *)name from:(id)target
{
  NSDictionary *result = [self read:name from:target];
  if (![result[@"available"] boolValue]) {
    return [NSNull null];
  }
  return result[@"value"] ?: [NSNull null];
}

@end
