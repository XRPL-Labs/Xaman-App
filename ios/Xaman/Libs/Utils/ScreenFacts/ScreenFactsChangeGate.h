//
//  ScreenFactsChangeGate.h
//  Xaman
//
//  Decides when the screen facts module looks at the screen again, and when a look gives a change event.
//  No UIKit and no clock of its own: the module gives the time, so that the rules can be tested.
//  See docs/screen-facts.md, "The change event".
//
//  - The system gives many signals for one change. A look is at most once per `minimumInterval` (from the look
//    before it), and one more look comes `settleDelay` after a signal (some values settle after the signal).
//  - A look gives an event only when the snapshot differs from the one of the last event.
//  - The hinge angle changes all the time while a fold phone opens: it counts as a change only when it is
//    `hingeStepDegrees` or more away from the angle of the last event (or when the hinge status changes).
//  - The first look after the first listener always gives an event. When the last listener goes, the gate forgets
//    the last event: a listener that comes later gets a first event again.
//

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface ScreenFactsChangeGate : NSObject

- (instancetype)initWithMinimumInterval:(NSTimeInterval)minimumInterval
                            settleDelay:(NSTimeInterval)settleDelay
                       hingeStepDegrees:(double)hingeStepDegrees;

@property (nonatomic, readonly) NSTimeInterval settleDelay;
@property (nonatomic, readonly) BOOL hasListeners;

// Counters since the gate was made (ScreenFactsModule.getStats).
@property (nonatomic, readonly) NSUInteger signals;
@property (nonatomic, readonly) NSUInteger checks;
@property (nonatomic, readonly) NSUInteger events;

// The first listener came (YES) or the last one went (NO).
- (void)setListening:(BOOL)listening;

// A signal of the system at `now`. Answer: the time to wait before the look (0 or more), or a negative number
// when no look is to be planned (no listener, or a look is planned already).
- (NSTimeInterval)signalAt:(NSTimeInterval)now;

// The planned look runs at `now`. Answer: NO when there is no listener any more (do not build a snapshot).
- (BOOL)beginCheckAt:(NSTimeInterval)now;

// The look that comes `settleDelay` after a signal. YES (once) when the module must plan it; the module calls
// `beginSettleCheckAt:` when it runs.
- (BOOL)planSettle;
- (BOOL)beginSettleCheckAt:(NSTimeInterval)now;

// The snapshot of a look. Answer: the body of the event (the snapshot with `changed`: the names of its top-level
// groups that differ from the last event, sorted; all groups for the first event), or nil when nothing changed.
- (nullable NSDictionary *)eventForSnapshot:(NSDictionary *)snapshot;

// The names of the top-level groups that differ between two snapshots, sorted. `seq` and `changed` are not
// compared. The hinge angle differs only from `hingeStepDegrees`.
+ (NSArray<NSString *> *)changedGroupsFrom:(nullable NSDictionary *)before
                                        to:(NSDictionary *)after
                          hingeStepDegrees:(double)hingeStepDegrees;

@end

NS_ASSUME_NONNULL_END
