#import <UIKit/UIKit.h>

@interface SceneDelegate : UIResponder <UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow *window;

// The window size request of the app for this scene (iPad). See SceneDelegate.m.
+ (void)keepPadWindowSize:(UIWindowScene *)windowScene;
@end
