//
//  RecordingMenuBuilder.h
//  XamanTests
//
//  A menu builder that records what a text input removes from its edit menu (TextInputAutoFillGuardTest.m has
//  the code; the Swift test of the SwiftUI fields uses it too).
//

#import <UIKit/UIKit.h>

@interface RecordingMenuBuilder : NSObject <UIMenuBuilder>
@property (nonatomic, strong) NSMutableArray<UIMenuIdentifier> *removed;
@end
