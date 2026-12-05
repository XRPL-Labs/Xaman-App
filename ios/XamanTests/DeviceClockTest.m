//
//  DeviceClockTest.m
//  XamanTests
//
//  The two values that JS uses to compare a stored time with the time now (DeviceUtils): the time since
//  the start of the device, and the identity of this run of the device. A real restart of a device is the
//  proof that the identity changes; here: the values exist, are stable, and the clock is the continuous one.
//  A device also checks the name of the shared memory object against the app groups of the app; a
//  simulator does not: a real phone is the proof for that.
//  Android: android/app/src/test/java/libs/utils/BootIdentityTest.java.
//

#import <XCTest/XCTest.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

#import "../Xaman/Libs/Utils/DeviceUtils.h"

// The methods that React Native makes of the module for JS.
@interface DeviceUtilsModule (Test)
- (void)getElapsedRealtime:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)getBootId:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end

@interface DeviceClockTest : XCTestCase
@end

@implementation DeviceClockTest

- (void)testTheElapsedRealTimeIsTheContinuousClockInWholeSeconds {
  uint64_t before = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / NSEC_PER_SEC;
  NSNumber *seconds = [DeviceUtilsModule elapsedRealtimeSeconds];
  uint64_t after = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / NSEC_PER_SEC;
  XCTAssertNotNil(seconds);
  XCTAssertGreaterThan(seconds.unsignedLongLongValue, 0ULL);
  XCTAssertGreaterThanOrEqual(seconds.unsignedLongLongValue, before);
  XCTAssertLessThanOrEqual(seconds.unsignedLongLongValue, after);
}

- (void)testTheElapsedRealTimeCountsSleepToo {
  // the uptime of NSProcessInfo stops while the device sleeps; the continuous clock does not
  uint64_t seconds = [DeviceUtilsModule elapsedRealtimeSeconds].unsignedLongLongValue;
  XCTAssertGreaterThanOrEqual((double)seconds + 1.0, NSProcessInfo.processInfo.systemUptime);
}

- (void)testTheElapsedRealTimeNeverGoesBack {
  uint64_t last = 0;
  for (int i = 0; i < 2000; i++) {
    uint64_t now = [DeviceUtilsModule elapsedRealtimeSeconds].unsignedLongLongValue;
    XCTAssertGreaterThanOrEqual(now, last);
    last = now;
  }
}

- (void)testJsGetsTheSameValueAsAStringOfDigits {
  DeviceUtilsModule *module = [DeviceUtilsModule new];
  __block id answer = nil;
  [module getElapsedRealtime:^(id result) { answer = result; } rejecter:^(NSString *c, NSString *m, NSError *e) {}];
  XCTAssertTrue([answer isKindOfClass:NSString.class]);
  NSString *text = answer;
  XCTAssertGreaterThan(text.length, 0u);
  NSCharacterSet *notDigits = NSCharacterSet.decimalDigitCharacterSet.invertedSet;
  XCTAssertEqual([text rangeOfCharacterFromSet:notDigits].location, (NSUInteger)NSNotFound);
  uint64_t direct = [DeviceUtilsModule elapsedRealtimeSeconds].unsignedLongLongValue;
  XCTAssertLessThanOrEqual(llabs((long long)direct - text.longLongValue), 2LL);
}

- (void)testTheBootSessionIdExistsAndIsStable {
  NSString *first = [DeviceUtilsModule bootSessionId];
  XCTAssertNotNil(first);
  XCTAssertEqual(first.length, 16u);
  for (int i = 0; i < 50; i++) {
    XCTAssertEqualObjects([DeviceUtilsModule bootSessionId], first);
  }
}

// The value of one name. A start of the device removes every object of this kind; shm_unlink does
// the same for one name, so the test uses it in place of a restart.
- (void)testAMarkerIsRandomHexAndStaysUntilItsObjectIsGone {
  NSString *name = @"group.app.xaman/test.marker.a";
  shm_unlink(name.UTF8String);
  NSString *first = [DeviceUtilsModule runMarkerNamed:name];
  XCTAssertNotNil(first);
  XCTAssertEqual(first.length, 16u);
  NSCharacterSet *notHex = [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet;
  XCTAssertEqual([first rangeOfCharacterFromSet:notHex].location, (NSUInteger)NSNotFound);
  XCTAssertNotEqualObjects(first, @"0000000000000000");
  for (int i = 0; i < 50; i++) {
    XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], first);
  }

  XCTAssertEqual(shm_unlink(name.UTF8String), 0);
  NSString *second = [DeviceUtilsModule runMarkerNamed:name];
  XCTAssertNotNil(second);
  XCTAssertEqual(second.length, 16u);
  XCTAssertNotEqualObjects(second, first);
  XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], second);
  shm_unlink(name.UTF8String);
}

- (void)testTwoNamesHaveTwoValues {
  NSString *a = @"group.app.xaman/test.marker.b";
  NSString *b = @"group.app.xaman/test.marker.c";
  shm_unlink(a.UTF8String);
  shm_unlink(b.UTF8String);
  NSString *valueA = [DeviceUtilsModule runMarkerNamed:a];
  NSString *valueB = [DeviceUtilsModule runMarkerNamed:b];
  XCTAssertNotNil(valueA);
  XCTAssertNotNil(valueB);
  XCTAssertNotEqualObjects(valueA, valueB);
  shm_unlink(a.UTF8String);
  shm_unlink(b.UTF8String);
}

// An object whose maker stopped before the size was set: the next call sets the size and the value.
- (void)testAnObjectWithNoSizeGetsAValue {
  NSString *name = @"group.app.xaman/test.marker.d";
  shm_unlink(name.UTF8String);
  int fd = shm_open(name.UTF8String, O_RDWR | O_CREAT | O_EXCL, 0600);
  XCTAssertGreaterThanOrEqual(fd, 0);
  close(fd);
  NSString *value = [DeviceUtilsModule runMarkerNamed:name];
  XCTAssertNotNil(value);
  XCTAssertEqual(value.length, 16u);
  XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], value);
  shm_unlink(name.UTF8String);
}

// An object whose maker stopped after the size and before the value: the next call sets the value.
- (void)testAnObjectWithItsSizeAndNoValueGetsOne {
  NSString *name = @"group.app.xaman/test.marker.f";
  shm_unlink(name.UTF8String);
  int fd = shm_open(name.UTF8String, O_RDWR | O_CREAT | O_EXCL, 0600);
  XCTAssertGreaterThanOrEqual(fd, 0);
  XCTAssertEqual(ftruncate(fd, sizeof(uint64_t)), 0);
  close(fd);
  NSString *value = [DeviceUtilsModule runMarkerNamed:name];
  XCTAssertNotNil(value);
  XCTAssertNotEqualObjects(value, @"0000000000000000");
  XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], value);
  shm_unlink(name.UTF8String);
}

// An object that has a value (from another process of the app group, or from an earlier start of the
// app in this run of the device): the call reads it and does not change it.
- (void)testAValueThatIsThereIsReadAndNotReplaced {
  NSString *name = @"group.app.xaman/test.marker.g";
  shm_unlink(name.UTF8String);
  int fd = shm_open(name.UTF8String, O_RDWR | O_CREAT | O_EXCL, 0600);
  XCTAssertGreaterThanOrEqual(fd, 0);
  XCTAssertEqual(ftruncate(fd, sizeof(uint64_t)), 0);
  uint64_t *memory = mmap(NULL, sizeof(uint64_t), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  close(fd);
  XCTAssertNotEqual((void *)memory, MAP_FAILED);
  *memory = 0x0123456789abcdefULL;
  XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], @"0123456789abcdef");
  XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], @"0123456789abcdef");
  XCTAssertEqual(*memory, 0x0123456789abcdefULL);
  munmap(memory, sizeof(uint64_t));
  shm_unlink(name.UTF8String);
}

// No call leaves the object open: many calls do not use up the file descriptors of the process.
- (void)testManyCallsLeaveNothingOpen {
  NSString *name = @"group.app.xaman/test.marker.h";
  shm_unlink(name.UTF8String);
  NSString *first = [DeviceUtilsModule runMarkerNamed:name];
  for (int i = 0; i < 5000; i++) {
    XCTAssertEqualObjects([DeviceUtilsModule runMarkerNamed:name], first);
    XCTAssertNil([DeviceUtilsModule runMarkerNamed:@"group.app.xaman/a.name.that.is.much.too.long.for.the.kernel"]);
  }
  int fd = open("/dev/null", O_RDONLY);
  XCTAssertGreaterThanOrEqual(fd, 0);
  XCTAssertLessThan(fd, 200);
  close(fd);
  shm_unlink(name.UTF8String);
}

- (void)testCallsAtTheSameTimeGetOneValue {
  NSString *name = @"group.app.xaman/test.marker.e";
  shm_unlink(name.UTF8String);
  NSMutableSet<NSString *> *values = [NSMutableSet set];
  dispatch_group_t group = dispatch_group_create();
  dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
  for (int i = 0; i < 64; i++) {
    dispatch_group_async(group, queue, ^{
      NSString *value = [DeviceUtilsModule runMarkerNamed:name];
      @synchronized (values) {
        [values addObject:value ?: @"nil"];
      }
    });
  }
  dispatch_group_wait(group, DISPATCH_TIME_FOREVER);
  XCTAssertEqual(values.count, 1u);
  XCTAssertFalse([values containsObject:@"nil"]);
  shm_unlink(name.UTF8String);
}

- (void)testANameThatTheSystemRefusesGivesNil {
  XCTAssertNil([DeviceUtilsModule runMarkerNamed:@""]);
  // longer than the 31 characters of a shared memory name
  XCTAssertNil([DeviceUtilsModule runMarkerNamed:@"group.app.xaman/a.name.that.is.much.too.long.for.the.kernel"]);
}

- (void)testJsGetsTheBootSessionId {
  DeviceUtilsModule *module = [DeviceUtilsModule new];
  __block id answer = nil;
  [module getBootId:^(id result) { answer = result; } rejecter:^(NSString *c, NSString *m, NSError *e) {}];
  XCTAssertEqualObjects(answer, [DeviceUtilsModule bootSessionId]);
}

@end
