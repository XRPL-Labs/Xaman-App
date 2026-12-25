#import "SceneDelegate.h"
#import "AppDelegate.h"
#import "Libs/Security/Authentication/Biometric/BiometricModule.h"
#import "Libs/Utils/ScreenFacts/ScreenFactsLayoutRules.h"

#import <React/RCTLinkingManager.h>
#import <ReactNativeNavigation/RNNOverlayWindow.h>

// Full Keyboard Access can restore its last focused item even in a window that
// navigation has removed from the accessibility tree. Veto focus entering that
// window, but allow it to leave. Never hide the window or detach its controllers.
@interface XamanAppWindow : UIWindow
@end

@implementation XamanAppWindow
- (BOOL)canBecomeKeyWindow
{
    if (self.accessibilityElementsHidden && !self.userInteractionEnabled) return NO;
    return [super canBecomeKeyWindow];
}

- (BOOL)shouldUpdateFocusInContext:(UIFocusUpdateContext *)context
{
    if (self.accessibilityElementsHidden && !self.userInteractionEnabled && context.nextFocusedItem &&
        [UIFocusSystem environment:self containsEnvironment:context.nextFocusedItem]) return NO;
    return [super shouldUpdateFocusInContext:context];
}
@end

@interface SceneDelegate ()
@property (nonatomic) BOOL focusUpdatePending;
@property (nonatomic) BOOL restoringFocus;
@end

@implementation SceneDelegate

// iPad with a window of its own (issues 553 and 706): the app asks for no window size. The app shows its one phone
// layout as a whole in every window, made larger or smaller to fit (src/common/helpers/sideSafeArea.tsx), so the
// user can give the window each size that the system has.
// Before issue 706 the app asked the system to keep the window at the size of the layout. iPadOS 27.2 did not do
// that at the start of the app (the first window is half the screen wide and as high as the screen), and after a
// change by the user it held the window at the width of a phone.
// What stays here: the values that JS can give for the window size (ScreenFactsModule.setLayoutRules,
// docs/screen-facts.md). A side that JS set before goes back to what the system gave, then a side that JS gives
// takes its place. With nothing from JS these two calls change nothing.
// Does nothing on an iPhone.
+ (void)keepPadWindowSize:(UIWindowScene *)windowScene
{
    [ScreenFactsLayoutRules restoreSceneSizeRestrictions:windowScene];
    [ScreenFactsLayoutRules applySceneSizeRestrictions:windowScene];
}

- (void)scene:(UIScene *)scene
    willConnectToSession:(UISceneSession *)session
                 options:(UISceneConnectionOptions *)connectionOptions
{
    if (![scene isKindOfClass:[UIWindowScene class]]) {
        return;
    }

    UIWindowScene *windowScene = (UIWindowScene *)scene;
    [SceneDelegate keepPadWindowSize:windowScene];

    // UIKit delivers touches to the scene delegate's window. Leaving this nil
    // puts a system window over the top of the screen.
    if (self.window == nil) {
        self.window = [[XamanAppWindow alloc] initWithWindowScene:windowScene];
    }

    AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
    appDelegate.window = self.window;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(overlayDidDetach:) name:@"RNNOverlayWindowDidDetach" object:nil];
    [center addObserver:self selector:@selector(windowBecameKey:) name:UIWindowDidBecomeKeyNotification object:nil];
    [center addObserver:self selector:@selector(applicationActivated:) name:UIApplicationDidBecomeActiveNotification object:nil];
    [center addObserver:self selector:@selector(applicationActivated:) name:XamanBiometricDidFinishNotification object:nil];
    [center addObserver:self selector:@selector(windowBecameHidden:) name:UIWindowDidBecomeHiddenNotification object:nil];
    [appDelegate startReactNativeForScene:windowScene connectionOptions:connectionOptions];
    [self.window makeKeyAndVisible];
}

- (void)sceneDidDisconnect:(UIScene *)scene
{
    [NSNotificationCenter.defaultCenter removeObserver:self];
}

// Use the class linked into the host. A hosted XCTest can have a second copy of navigation.
+ (Class)overlayWindowClass
{
    return RNNOverlayWindow.class;
}

- (void)windowBecameKey:(NSNotification *)notification
{
    UIWindow *window = notification.object;
    if (window.windowScene == self.window.windowScene) [self scheduleFocusRestore];
}

- (void)applicationActivated:(NSNotification *)notification
{
    [self scheduleFocusRestore];
}

// The lock gets the key window back when a window over it (see below) goes.
- (void)windowBecameHidden:(NSNotification *)notification
{
    [self scheduleFocusRestore];
}

// A plain window of the app that is shown over the target and presents an alert (the alert
// of React Native): it holds the key window, so its buttons answer the keyboard and the pad
// under it gets no key. The app window, the overlays and the windows of the system (text
// effects) are not such a window.
- (UIWindow *)windowOver:(UIWindow *)target inScene:(UIWindowScene *)scene
{
    NSArray<UIWindow *> *windows = scene.windows;
    NSUInteger targetIndex = [windows indexOfObject:target];
    for (UIWindow *window in windows.reverseObjectEnumerator) {
        if (window == self.window || window == target || window.hidden || window.alpha <= 0.01 ||
            !window.rootViewController || !window.canBecomeKeyWindow ||
            [window isKindOfClass:SceneDelegate.overlayWindowClass]) continue;
        if (![window isMemberOfClass:UIWindow.class] || !window.rootViewController.presentedViewController) continue;
        if (window.windowLevel != target.windowLevel ? window.windowLevel > target.windowLevel
                                                     : [windows indexOfObject:window] > targetIndex) return window;
    }
    return nil;
}

- (void)scheduleFocusRestore
{
    // Let UIKit finish its current focus change and navigation finish showing the
    // overlay. A makeKeyWindow notification from our own repair must not queue another.
    if (self.restoringFocus || self.focusUpdatePending) return;
    self.focusUpdatePending = YES;
    dispatch_async(dispatch_get_main_queue(), ^{
        self.focusUpdatePending = NO;
        [self restoreOverlayFocusAfterClosing:nil];
    });
}

- (void)overlayDidDetach:(NSNotification *)notification
{
    RNNOverlayWindow *closed = notification.object;
    if (![closed isKindOfClass:SceneDelegate.overlayWindowClass] ||
        closed.windowScene != self.window.windowScene) return;
    [self restoreOverlayFocusAfterClosing:closed];
}

- (void)restoreOverlayFocusAfterClosing:(RNNOverlayWindow *)closed
{
    UIWindowScene *scene = self.window.windowScene;
    if (!scene || self.restoringFocus) return;

    // The previousWindow chain records return destinations, not stacking order.
    // It may be broken, e.g. if the underlying window became key during Face ID.
    BOOL locked = NO;
    RNNOverlayWindow *front = nil;
    RNNOverlayWindow *successor = nil;
    for (UIWindow *window in scene.windows.reverseObjectEnumerator) {
        if (![window isKindOfClass:SceneDelegate.overlayWindowClass] || window == closed ||
            window.hidden || window.alpha <= 0.01 || !window.rootViewController) continue;
        RNNOverlayWindow *overlay = (RNNOverlayWindow *)window;
        if (closed && overlay.previousWindow == closed) successor = overlay;
        locked |= overlay.accessibilityModal;
        if (!front && window.userInteractionEnabled && !window.accessibilityElementsHidden) front = overlay;
    }
    if (!locked && !closed.accessibilityModal) return;
    if (successor) successor.previousWindow = closed.previousWindow ?: self.window;

    UIWindow *target = front;
    if (!locked && !target) {
        UIWindow *previous = closed.previousWindow;
        target = previous && !previous.hidden && previous.windowScene == scene ? previous : self.window;
    }
    if (!target || target.hidden || !target.userInteractionEnabled || target.accessibilityElementsHidden ||
        scene.activationState != UISceneActivationStateForegroundActive ||
        UIApplication.sharedApplication.applicationState != UIApplicationStateActive ||
        [BiometricModule isUserAuthenticating]) return;
    UIWindow *over = [self windowOver:target inScene:scene];
    if (over) {
        // Navigation gives the key window to the window under an overlay that closes.
        if (!over.isKeyWindow) {
            self.restoringFocus = YES;
            [over makeKeyWindow];
            self.restoringFocus = NO;
        }
        return;
    }

    self.restoringFocus = YES;
    if (!target.isKeyWindow) [target makeKeyWindow];
    // UIKit ignores a focus request to a non-key window. Leave an existing
    // selection inside the prompt/lock alone, including its biometric button.
    UIFocusSystem *system = scene.focusSystem;
    if (locked && target.isKeyWindow && system &&
        (!system.focusedItem || ![UIFocusSystem environment:target containsEnvironment:system.focusedItem])) {
        [system requestFocusUpdateToEnvironment:target];
        [system updateFocusIfNeeded];
    }
    self.restoringFocus = NO;
}

- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)URLContexts
{
    UIOpenURLContext *context = URLContexts.anyObject;
    if (context.URL == nil) {
        return;
    }

    NSMutableDictionary *options = [NSMutableDictionary dictionary];
    if (context.options.sourceApplication != nil) {
        options[UIApplicationOpenURLOptionsSourceApplicationKey] = context.options.sourceApplication;
    }
    if (context.options.annotation != nil) {
        options[UIApplicationOpenURLOptionsAnnotationKey] = context.options.annotation;
    }
    [RCTLinkingManager application:UIApplication.sharedApplication openURL:context.URL options:options];
}

- (void)sceneWillResignActive:(UIScene *)scene
{
    AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
    [appDelegate xamanBlurAppSwitcher];
}

- (void)sceneDidBecomeActive:(UIScene *)scene
{
    if ([scene isKindOfClass:[UIWindowScene class]]) {
        [SceneDelegate keepPadWindowSize:(UIWindowScene *)scene];
    }
    AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
    [appDelegate xamanUnblurAppSwitcher];
    [self scheduleFocusRestore];
}

- (void)scene:(UIScene *)scene continueUserActivity:(NSUserActivity *)userActivity
{
    [RCTLinkingManager application:UIApplication.sharedApplication
              continueUserActivity:userActivity
                restorationHandler:^(NSArray<id<UIUserActivityRestoring>> *_Nullable restorableObjects){
                }];
}

@end
