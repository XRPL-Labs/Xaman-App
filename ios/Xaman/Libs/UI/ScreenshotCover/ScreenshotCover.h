#import <UIKit/UIKit.h>

/*
 What a screenshot, a screen recording or a mirrored screen shows in place of the app: the launch picture with a
 short text that says why, and where the user can change it (Settings > Security).

 iOS has no call that keeps an app out of a screenshot. It does leave one thing out of every capture: the text of a
 password field. The field does that with a mark on the layer of its text. This class lets the field put the same
 mark on the layer of each window of the app. The layers stay where they are: nothing changes on the screen, in the
 view tree, for touches or for a screen reader.

 A capture then has nothing for the windows of the app, and it shows what is behind them: one more window, at the
 back, with the launch picture and the text. On the screen that window is always behind the app.

 If this iOS has no such field layer, isSupported is NO, nothing is done, and a screenshot shows the app as before.
 */
@interface ScreenshotCover : NSObject

+ (instancetype)shared;

@property (nonatomic, readonly) BOOL isSupported;
@property (nonatomic, readonly) BOOL isEnabled;

// main thread only
- (void)setEnabled:(BOOL)enabled;
- (void)setTitle:(NSString *)title hint:(NSString *)hint;

// The window at the back (nil while the cover is off), and the windows that are left out of a capture now.
@property (nonatomic, readonly) UIWindow *coverWindow;
@property (nonatomic, readonly) NSArray<UIWindow *> *leftOutWindows;
// NO while the app is in the background: the picture for the app switcher is the launch picture alone
@property (nonatomic, readonly) BOOL showsText;

@end
