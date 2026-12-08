#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

#import <React/RCTBridgeModule.h>
#import <React/RCTRootView.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTReloadCommand.h>


@interface DeviceUtilsModule : NSObject <RCTBridgeModule>

// The app on an iPad. It runs there as an iPhone app, in a window of the system (issue 553).
// isPadDevice: the device is an iPad. Always NO on an iPhone.
+ (BOOL)isPadDevice;
// The size the app is laid out for on an iPad: one phone size that fits on the screen of the device in portrait and
// in landscape. {0, 0} on an iPhone, and on an iPad whose system gives the app the screen of a phone.
+ (CGSize)padLayoutSize;
// The rule behind padLayoutSize, for given values (also for a test): an iPad (isPad) with this screen in points.
+ (CGSize)padLayoutSizeForPad:(BOOL)isPad screen:(CGSize)screen;
// The size of the app's own window, for the layout of a start (issue 716): {0, 0} where padLayoutSize is {0, 0}
// (every iPhone), and while the app has no window with a size.
+ (CGSize)padWindowSize;

// The time since the start of the device in whole seconds. It counts while the device sleeps, and the
// clock setting of the device does not change it. nil when the system gives no value.
+ (nullable NSNumber *)elapsedRealtimeSeconds;
// A value that is the same for the whole time the device runs and another one after each start of the
// device: two values of elapsedRealtimeSeconds can only be compared inside one run. nil when the
// system gives none.
+ (nullable NSString *)bootSessionId;
// The value behind bootSessionId, for one name: a random 64-bit value in a POSIX shared memory object
// of that name, as 16 hex characters. The first call after a start of the device makes the object; the
// kernel keeps it, also while the app does not run, until the device starts again. The value is set
// in one atomic step, so a reader gets no value or the whole value, and calls at the same time (also
// from two processes) end with one value. An object with no value yet (its maker stopped before that
// step) gets its value from the next call. On a device the name must begin with an app group of the
// app and a slash, and have 31 characters at most. nil when a step fails; nothing is left open.
+ (nullable NSString *)runMarkerNamed:(NSString *)name;

// The leaves of the front that the native side saw, for this process: "leaves" (how many),
// "lastLeaveAt" (elapsedRealtimeSeconds of the last one; -1: none yet), "now"
// (elapsedRealtimeSeconds at the call; -1: no value), "asleep" (asleepMilliseconds at the call) and
// "lastLeaveAsleep" (asleepMilliseconds at the last leave; -1: none yet). The moment of a leave is the
// moment at which the notification is handled: when the device goes to sleep before that, it is the
// moment of the wake, and the time asleep shows it. The count moves with the same notification that
// makes React Native's AppState "background" (the app entered the background); "inactive" does not
// count. JS learns of a leave from an event, and an event waits while the JavaScript thread is busy:
// with this record JS can tell "the app stayed in front" from "the app was away". The values are static:
// a new bridge reads the values that are there; a new process starts at zero.
+ (NSDictionary<NSString *, NSNumber *> *)frontRecord;
// What the notification does (also for a test): one more leave, at this moment.
+ (void)noteTheAppLeftTheFront;
// The time the device was asleep since its start, in ms: the continuous clock goes on while the
// device sleeps, the uptime clock does not.
+ (int64_t)asleepMilliseconds;
// (for a test) the same from two clock values in ns
+ (int64_t)asleepMillisecondsWithContinuous:(uint64_t)continuous uptime:(uint64_t)uptime;

@end
