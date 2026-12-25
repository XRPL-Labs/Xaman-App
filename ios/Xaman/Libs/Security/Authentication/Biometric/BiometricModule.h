#import <React/RCTBridgeModule.h>
#import <LocalAuthentication/LocalAuthentication.h>

FOUNDATION_EXPORT NSNotificationName const XamanBiometricDidFinishNotification;

@interface BiometricModule : NSObject <RCTBridgeModule>
+ (void)initialise;
+ (bool)isUserAuthenticating;
@end
