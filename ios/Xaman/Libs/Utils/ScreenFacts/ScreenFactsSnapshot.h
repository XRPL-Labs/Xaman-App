//
//  ScreenFactsSnapshot.h
//  Xaman
//
//  The raw facts about the screen, the window and the device, as one dictionary for JS. Public API only.
//  Every field, its source and its OS version: docs/screen-facts.md.
//
//  Main thread only.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ScreenFactsSnapshot : NSObject

// The window of the app (the window of the application delegate; the key window when it has none).
+ (nullable UIWindow *)appWindow;

// The snapshot. `probeView` is the hidden view of the module in the window (nil when there is none): the corner
// radii come from it. `hinge` is the last UIHinge of the hinge interaction (nil when none was told).
+ (NSDictionary *)snapshotWithProbeView:(nullable UIView *)probeView hinge:(nullable id)hinge;

// The values of a trait collection. An empty dictionary for nil.
+ (NSDictionary *)traits:(nullable UITraitCollection *)traits;

// The roots of the read-by-name function.
+ (NSArray<NSString *> *)roots;

// The object of a root now. nil when the root has no object now; `known` tells if the root is in the list.
+ (nullable id)objectForRoot:(nullable id)root known:(BOOL *)known;

// One view: its rectangle in its window and on the screen, and the part of each side that the safe area covers.
// { found: NO } for nil.
+ (NSDictionary *)measure:(nullable UIView *)view;

@end

NS_ASSUME_NONNULL_END
