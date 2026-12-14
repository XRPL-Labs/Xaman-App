#import <React/RCTView.h>
#import <React/RCTViewManager.h>

@interface XamanPinPadView : RCTView
@property (nonatomic, copy) RCTDirectEventBlock onPinKey;
@property (nonatomic, copy) RCTDirectEventBlock onHardwareKeyboardChange;
@end

@interface PinPadViewManager : RCTViewManager
@end
