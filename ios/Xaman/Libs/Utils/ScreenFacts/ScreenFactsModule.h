//
//  ScreenFactsModule.h
//  Xaman
//
//  Raw facts about the screen, the window and the device for JS: a snapshot, one change event and a
//  read-by-name function for public properties. See docs/screen-facts.md.
//  React Native makes this module on the first JS call; it has no constants and no set-up.
//

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface ScreenFactsModule : RCTEventEmitter <RCTBridgeModule>
@end
