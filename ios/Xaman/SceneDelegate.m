#import "SceneDelegate.h"
#import "AppDelegate.h"
#import "Libs/Utils/ScreenFacts/ScreenFactsLayoutRules.h"

#import <React/RCTLinkingManager.h>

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
        self.window = [[UIWindow alloc] initWithWindowScene:windowScene];
    }

    AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
    appDelegate.window = self.window;
    [appDelegate startReactNativeForScene:windowScene connectionOptions:connectionOptions];
    [self.window makeKeyAndVisible];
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
}

- (void)scene:(UIScene *)scene continueUserActivity:(NSUserActivity *)userActivity
{
    [RCTLinkingManager application:UIApplication.sharedApplication
              continueUserActivity:userActivity
                restorationHandler:^(NSArray<id<UIUserActivityRestoring>> *_Nullable restorableObjects){
                }];
}

@end
