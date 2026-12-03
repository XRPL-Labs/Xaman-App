//
//  ScreenFactsChangeGate.m
//  Xaman
//

#import "ScreenFactsChangeGate.h"

static BOOL HingeDiffers(id before, id after, double step)
{
  BOOL hasBefore = [before isKindOfClass:[NSDictionary class]];
  BOOL hasAfter = [after isKindOfClass:[NSDictionary class]];
  if (!hasBefore || !hasAfter) {
    return hasBefore != hasAfter;
  }
  NSMutableDictionary *restBefore = [(NSDictionary *)before mutableCopy];
  NSMutableDictionary *restAfter = [(NSDictionary *)after mutableCopy];
  id angleBefore = restBefore[@"angleDegrees"];
  id angleAfter = restAfter[@"angleDegrees"];
  [restBefore removeObjectForKey:@"angleDegrees"];
  [restAfter removeObjectForKey:@"angleDegrees"];
  if (![restBefore isEqualToDictionary:restAfter]) {
    return YES;
  }
  BOOL numberBefore = [angleBefore isKindOfClass:[NSNumber class]];
  BOOL numberAfter = [angleAfter isKindOfClass:[NSNumber class]];
  if (!numberBefore || !numberAfter) {
    return numberBefore != numberAfter;
  }
  return fabs([angleAfter doubleValue] - [angleBefore doubleValue]) >= step;
}

@implementation ScreenFactsChangeGate {
  NSTimeInterval _minimumInterval;
  double _hingeStepDegrees;
  BOOL _checkPlanned;
  BOOL _settlePlanned;
  BOOL _hasLastCheck;
  NSTimeInterval _lastCheckAt;
  NSDictionary *_lastSent;
}

- (instancetype)initWithMinimumInterval:(NSTimeInterval)minimumInterval
                            settleDelay:(NSTimeInterval)settleDelay
                       hingeStepDegrees:(double)hingeStepDegrees
{
  if ((self = [super init])) {
    _minimumInterval = minimumInterval;
    _settleDelay = settleDelay;
    _hingeStepDegrees = hingeStepDegrees;
  }
  return self;
}

- (void)setListening:(BOOL)listening
{
  _hasListeners = listening;
  if (!listening) {
    // a listener that comes later gets a first event again
    _lastSent = nil;
    _checkPlanned = NO;
    _settlePlanned = NO;
  }
}

- (NSTimeInterval)signalAt:(NSTimeInterval)now
{
  _signals += 1;
  if (!_hasListeners || _checkPlanned) {
    return -1.0;
  }
  _checkPlanned = YES;
  if (!_hasLastCheck) {
    return 0.0;
  }
  NSTimeInterval wait = _minimumInterval - (now - _lastCheckAt);
  return wait > 0.0 ? wait : 0.0;
}

- (BOOL)beginCheckAt:(NSTimeInterval)now
{
  _checkPlanned = NO;
  return [self countCheckAt:now];
}

- (BOOL)planSettle
{
  if (!_hasListeners || _settlePlanned) {
    return NO;
  }
  _settlePlanned = YES;
  return YES;
}

- (BOOL)beginSettleCheckAt:(NSTimeInterval)now
{
  _settlePlanned = NO;
  return [self countCheckAt:now];
}

- (BOOL)countCheckAt:(NSTimeInterval)now
{
  if (!_hasListeners) {
    return NO;
  }
  _hasLastCheck = YES;
  _lastCheckAt = now;
  _checks += 1;
  return YES;
}

- (NSDictionary *)eventForSnapshot:(NSDictionary *)snapshot
{
  if (!_hasListeners || snapshot == nil) {
    return nil;
  }
  NSArray<NSString *> *changed = [ScreenFactsChangeGate changedGroupsFrom:_lastSent to:snapshot hingeStepDegrees:_hingeStepDegrees];
  if (changed.count == 0) {
    return nil;
  }
  // The hinge is compared with the hinge of the last event that told a hinge change, not with the last event: many
  // small steps then add up to a change.
  NSMutableDictionary *kept = [snapshot mutableCopy];
  if (_lastSent != nil && ![changed containsObject:@"hinge"] && _lastSent[@"hinge"] != nil) {
    kept[@"hinge"] = _lastSent[@"hinge"];
  }
  _lastSent = kept;
  _events += 1;
  NSMutableDictionary *body = [snapshot mutableCopy];
  body[@"changed"] = changed;
  return body;
}

+ (NSArray<NSString *> *)changedGroupsFrom:(NSDictionary *)before to:(NSDictionary *)after hingeStepDegrees:(double)hingeStepDegrees
{
  NSMutableSet<NSString *> *names = [NSMutableSet setWithArray:after.allKeys];
  if (before != nil) {
    [names addObjectsFromArray:before.allKeys];
  }
  [names removeObject:@"seq"];
  [names removeObject:@"changed"];
  NSMutableArray<NSString *> *changed = [NSMutableArray array];
  for (NSString *name in names) {
    if (before == nil) {
      [changed addObject:name];
      continue;
    }
    id old = before[name];
    id new = after[name];
    BOOL differs = [name isEqualToString:@"hinge"]
        ? HingeDiffers(old, new, hingeStepDegrees)
        : !(old == new || [old isEqual:new]);
    if (differs) {
      [changed addObject:name];
    }
  }
  return [changed sortedArrayUsingSelector:@selector(compare:)];
}

@end
