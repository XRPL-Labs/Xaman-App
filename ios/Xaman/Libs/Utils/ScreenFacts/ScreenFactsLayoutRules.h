//
//  ScreenFactsLayoutRules.h
//  Xaman
//
//  Device rules that native code decides before JS runs (the iPad layout size, the orientations, the window size
//  request), with values that JS can give. See docs/screen-facts.md, "Layout rules".
//
//  Nothing is stored until JS calls ScreenFactsModule.setLayoutRules. With nothing stored every method here
//  answers "no value from JS", and the native code uses its own values, as before.
//
//  The values belong to the JS bundle that wrote them: they are stored with the identity of that launch (the id of
//  the update that runs, the build number of the app, the hardware identifier). They apply only while the same
//  bundle runs on the same build and device. When another bundle starts (an update that was rolled back or blocked,
//  a new store build, a back-up put on another model) they do not apply and are removed.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ScreenFactsLayoutRules : NSObject

// iPad: the short side of the screen from which the app has a layout size of its own. `fallback` when JS gave none.
+ (CGFloat)padShortSideMinOr:(CGFloat)fallback;

// iPad: the layout size that JS gave. NO when JS gave none (the native rule then makes the size).
+ (BOOL)padLayoutSize:(CGSize *)size;

// The orientations of the app that JS gave (UIInterfaceOrientationMask, always with portrait). 0 when JS gave none.
+ (UIInterfaceOrientationMask)orientationMask;

// The window size request (SceneDelegate.m, keepPadWindowSize), in three steps:
// 1. before the native rule: puts back what the system had on a side that JS set earlier in this process;
// 2. the native rule (in SceneDelegate);
// 3. after it: the value of JS takes the place of the native value, on each side that JS gave.
// With nothing from JS, step 1 and step 3 change nothing.
+ (void)restoreSceneSizeRestrictions:(nullable UIWindowScene *)windowScene;
+ (void)applySceneSizeRestrictions:(nullable UIWindowScene *)windowScene;

// Runs the rules again for the scenes of the app, after a change of the values: the window size request
// (SceneDelegate, keepPadWindowSize) and the orientations. Does nothing when no value of JS applies and none was
// applied before in this process. Main thread.
+ (void)applyToScenes;

// The app knows which JS bundle runs (AppDelegate, when React Native starts): from here the stored values can
// apply. Values of another bundle are removed. The first call also adds one observer for the start of the JS side:
// at a reload that starts another bundle, the launch is looked at again.
+ (void)launchIsKnown;

// The values that apply now, in the form of `set:`. An empty dictionary when nothing applies.
+ (NSDictionary *)stored;

// The valid part of `rules`, in the stored form. Unknown keys and values that are not valid are left out.
+ (NSDictionary *)validated:(nullable NSDictionary *)rules;

// Stores the valid part of `rules` in place of what was stored, for the bundle that runs now. An empty or nil
// dictionary removes everything. Returns what applies after it.
+ (NSDictionary *)set:(nullable NSDictionary *)rules;

// YES when the launch of now is not the one that `launchIsKnown` saw last (a reload that starts another bundle).
+ (BOOL)launchChanged;

// The identity of this launch: "<update id>|<build number>|<hardware identifier>".
+ (NSString *)launchIdentity;

// For tests: the user defaults to use (nil = the standard ones); the identity of the launch (nil = the real one);
// forget what this process knows about the launch.
+ (void)useDefaults:(nullable NSUserDefaults *)defaults;
+ (void)useLaunchIdentity:(nullable NSString * (^)(void))provider;
+ (void)resetProcessStateForTests;

@end

NS_ASSUME_NONNULL_END
