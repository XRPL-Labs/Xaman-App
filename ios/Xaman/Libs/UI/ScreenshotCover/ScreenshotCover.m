#import "ScreenshotCover.h"

#pragma mark - The window at the back

// Never the key window: it takes no touch, no key and no focus, and a screen reader does not see it.
@interface ScreenshotCoverWindow : UIWindow
@end

@implementation ScreenshotCoverWindow

- (BOOL)canBecomeKeyWindow
{
  return NO;
}

@end

@interface ScreenshotCoverController : UIViewController

@property (nonatomic, copy) NSString *coverTitle;
@property (nonatomic, copy) NSString *coverHint;
// NO: the launch picture alone, with no text
@property (nonatomic, assign) BOOL showsText;

@end

@implementation ScreenshotCoverController {
  UIView *_banner;
  UILabel *_titleLabel;
  UILabel *_hintLabel;
}

static UIFont *ScreenshotCoverFont(NSString *name, CGFloat size, UIFontWeight weight)
{
  return [UIFont fontWithName:name size:size] ?: [UIFont systemFontOfSize:size weight:weight];
}

- (void)viewDidLoad
{
  [super viewDidLoad];

  // the launch picture, the same one that the app starts with
  UIViewController *launch = [[UIStoryboard storyboardWithName:@"LaunchScreen" bundle:nil]
      instantiateInitialViewController];
  if (launch != nil) {
    [self addChildViewController:launch];
    launch.view.frame = self.view.bounds;
    launch.view.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self.view addSubview:launch.view];
    [launch didMoveToParentViewController:self];
    self.view.backgroundColor = launch.view.backgroundColor;
  }

  _banner = [[UIView alloc] init];
  _banner.translatesAutoresizingMaskIntoConstraints = NO;
  _banner.backgroundColor = [UIColor colorWithWhite:1.0 alpha:0.16];
  _banner.layer.cornerRadius = 20.0;
  _banner.layer.cornerCurve = kCACornerCurveContinuous;
  _banner.layer.borderWidth = 1.0;
  _banner.layer.borderColor = [UIColor colorWithWhite:1.0 alpha:0.22].CGColor;
  [self.view addSubview:_banner];

  UIImageSymbolConfiguration *symbol = [UIImageSymbolConfiguration configurationWithPointSize:22.0
                                                                                      weight:UIImageSymbolWeightSemibold];
  UIImageView *icon = [[UIImageView alloc] initWithImage:[UIImage systemImageNamed:@"eye.slash.fill"
                                                                withConfiguration:symbol]];
  icon.translatesAutoresizingMaskIntoConstraints = NO;
  icon.tintColor = UIColor.whiteColor;
  icon.contentMode = UIViewContentModeScaleAspectFit;
  [icon setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisVertical];

  _titleLabel = [[UILabel alloc] init];
  _titleLabel.font = ScreenshotCoverFont(@"ProximaNova-Bold", 18.0, UIFontWeightBold);
  _titleLabel.textColor = UIColor.whiteColor;

  _hintLabel = [[UILabel alloc] init];
  _hintLabel.font = ScreenshotCoverFont(@"ProximaNova-Regular", 15.0, UIFontWeightRegular);
  _hintLabel.textColor = [UIColor colorWithWhite:1.0 alpha:0.82];

  for (UILabel *label in @[_titleLabel, _hintLabel]) {
    label.translatesAutoresizingMaskIntoConstraints = NO;
    label.numberOfLines = 0;
    label.textAlignment = NSTextAlignmentCenter;
    label.adjustsFontSizeToFitWidth = YES;
    label.minimumScaleFactor = 0.7;
  }

  UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[icon, _titleLabel, _hintLabel]];
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  stack.axis = UILayoutConstraintAxisVertical;
  stack.alignment = UIStackViewAlignmentCenter;
  stack.spacing = 6.0;
  [stack setCustomSpacing:10.0 afterView:icon];
  [_banner addSubview:stack];

  UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
  NSLayoutConstraint *wide = [_banner.widthAnchor constraintEqualToConstant:380.0];
  wide.priority = UILayoutPriorityDefaultHigh;
  [NSLayoutConstraint activateConstraints:@[
    [_banner.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
    [_banner.topAnchor constraintEqualToAnchor:safe.topAnchor constant:28.0],
    [_banner.leadingAnchor constraintGreaterThanOrEqualToAnchor:safe.leadingAnchor constant:24.0],
    [_banner.trailingAnchor constraintLessThanOrEqualToAnchor:safe.trailingAnchor constant:-24.0],
    wide,
    [stack.topAnchor constraintEqualToAnchor:_banner.topAnchor constant:18.0],
    [stack.bottomAnchor constraintEqualToAnchor:_banner.bottomAnchor constant:-18.0],
    [stack.leadingAnchor constraintEqualToAnchor:_banner.leadingAnchor constant:20.0],
    [stack.trailingAnchor constraintEqualToAnchor:_banner.trailingAnchor constant:-20.0],
  ]];

  [self showText];
}

- (void)setCoverTitle:(NSString *)coverTitle
{
  _coverTitle = [coverTitle copy];
  [self showText];
}

- (void)setCoverHint:(NSString *)coverHint
{
  _coverHint = [coverHint copy];
  [self showText];
}

- (void)setShowsText:(BOOL)showsText
{
  _showsText = showsText;
  [self showText];
}

- (void)showText
{
  _titleLabel.text = _coverTitle;
  _hintLabel.text = _coverHint;
  _hintLabel.hidden = _coverHint.length == 0;
  _banner.hidden = !_showsText || _coverTitle.length == 0;
}

- (UIStatusBarStyle)preferredStatusBarStyle
{
  return UIStatusBarStyleLightContent;
}

@end

#pragma mark - The cover

@implementation ScreenshotCover {
  UITextField *_field;
  UIView *_fieldText;
  BOOL _lookedForFieldText;
  ScreenshotCoverWindow *_coverWindow;
  NSHashTable<UIWindow *> *_leftOut;
  // every window that showed, also while the cover was off
  NSHashTable<UIWindow *> *_seen;
  // the app window whose background this class made black, to give it back
  __weak UIWindow *_filledWindow;
  NSString *_title;
  NSString *_hint;
  BOOL _enabled;
}

+ (instancetype)shared
{
  static ScreenshotCover *shared;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    shared = [[ScreenshotCover alloc] init];
  });
  return shared;
}

- (instancetype)init
{
  if (self = [super init]) {
    _leftOut = [NSHashTable weakObjectsHashTable];
    _seen = [NSHashTable weakObjectsHashTable];
    // From the start, also while the cover is off: a window of the system for the app (the keyboard) shows one
    // time and stays, and it is not in the list of the scene.
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(windowDidBecomeVisible:)
                                                 name:UIWindowDidBecomeVisibleNotification
                                               object:nil];
  }
  return self;
}

- (void)dealloc
{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
}

#pragma mark - The mark of a password field

// The view in a password field that holds its text. The system leaves the layer of that view out of a capture.
- (UIView *)fieldText
{
  if (_lookedForFieldText) {
    return _fieldText;
  }
  _lookedForFieldText = YES;

  _field = [[UITextField alloc] initWithFrame:CGRectMake(0.0, 0.0, 40.0, 20.0)];
  _field.userInteractionEnabled = NO;
  _field.secureTextEntry = YES;
  [_field layoutIfNeeded];

  NSString *wanted = [@[@"Canvas", @"View"] componentsJoinedByString:@""];
  for (UIView *view in _field.subviews) {
    if ([NSStringFromClass(view.class) hasSuffix:wanted]) {
      _fieldText = view;
      break;
    }
  }
  // one trial on a layer of no use: a system that refuses it has no cover (and no switch for it)
  CALayer *trial = [CALayer layer];
  if (_fieldText != nil && !([self setLayer:trial leftOut:YES] && [self setLayer:trial leftOut:NO])) {
    _fieldText = nil;
  }
  return _fieldText;
}

- (BOOL)isSupported
{
  // Seen to work on iOS 16 and later. An older system keeps its screenshots as they were.
  if (@available(iOS 16.0, *)) {
    return [self fieldText] != nil;
  }
  return NO;
}

// Lets the field put its mark on a layer (leftOut YES) or take it off. For that moment the text view of the field
// has the layer as its own; then it gets its own layer back. The layer does not move.
- (BOOL)setLayer:(CALayer *)layer leftOut:(BOOL)leftOut
{
  UIView *fieldText = [self fieldText];
  if (fieldText == nil || layer == nil) {
    return NO;
  }

  CALayer *own = fieldText.layer;
  BOOL done = YES;
  @try {
    [fieldText setValue:layer forKey:@"layer"];
    // the field writes the mark when the value changes
    _field.secureTextEntry = !leftOut;
    _field.secureTextEntry = leftOut;
  } @catch (NSException *exception) {
    done = NO;
  } @finally {
    @try {
      [fieldText setValue:own forKey:@"layer"];
    } @catch (NSException *exception) {
      done = NO;
    }
  }
  return done;
}

#pragma mark - Windows

- (UIWindow *)appWindow
{
  return UIApplication.sharedApplication.delegate.window;
}

- (NSArray<UIWindow *> *)windowsOfTheApp
{
  NSMutableArray<UIWindow *> *windows = [NSMutableArray array];
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if ([scene isKindOfClass:[UIWindowScene class]]) {
      [windows addObjectsFromArray:((UIWindowScene *)scene).windows];
    }
  }
  UIWindow *appWindow = [self appWindow];
  if (appWindow != nil && ![windows containsObject:appWindow]) {
    [windows addObject:appWindow];
  }
  return windows;
}

- (void)leaveOut:(UIWindow *)window
{
  if (window == nil || window == _coverWindow || [_leftOut containsObject:window]) {
    return;
  }
  if ([self setLayer:window.layer leftOut:YES]) {
    [_leftOut addObject:window];
  }
}

- (NSArray<UIWindow *> *)leftOutWindows
{
  return _leftOut.allObjects;
}

- (UIWindow *)coverWindow
{
  return _coverWindow;
}

- (BOOL)showsText
{
  return ((ScreenshotCoverController *)_coverWindow.rootViewController).showsText;
}

// The window at the back, in the scene of the app window. On the screen the app window is always over it: the app
// window gets a background (black, as the screen behind it was) so that no part of it is see-through.
- (void)showCoverWindow
{
  UIWindow *appWindow = [self appWindow];
  UIWindowScene *scene = appWindow.windowScene;
  if (scene == nil) {
    return;
  }

  if (_coverWindow == nil) {
    _coverWindow = [[ScreenshotCoverWindow alloc] initWithWindowScene:scene];
    _coverWindow.windowLevel = UIWindowLevelNormal - 1.0;
    _coverWindow.userInteractionEnabled = NO;
    _coverWindow.accessibilityElementsHidden = YES;
    // the frame of the app window, not of the scene: the two can be different on an iPad
    _coverWindow.frame = appWindow.frame;
    ScreenshotCoverController *controller = [[ScreenshotCoverController alloc] init];
    controller.coverTitle = _title;
    controller.coverHint = _hint;
    controller.showsText = scene.activationState != UISceneActivationStateBackground;
    _coverWindow.rootViewController = controller;
  } else if (_coverWindow.windowScene != scene) {
    _coverWindow.windowScene = scene;
    _coverWindow.frame = appWindow.frame;
  }

  if (appWindow.backgroundColor == nil) {
    appWindow.backgroundColor = UIColor.blackColor;
    _filledWindow = appWindow;
  }

  _coverWindow.hidden = NO;
}

- (void)hideCoverWindow
{
  _coverWindow.hidden = YES;
  _coverWindow.rootViewController = nil;
  _coverWindow.windowScene = nil;
  _coverWindow = nil;

  _filledWindow.backgroundColor = nil;
  _filledWindow = nil;
}

// The picture that the system keeps of an app in the background (the app switcher) is a capture too: it shows the
// window at the back. There the text about screenshots has no meaning, so that picture is the launch picture alone.
- (void)sceneDidEnterBackground:(NSNotification *)notification
{
  if (notification.object == _coverWindow.windowScene) {
    ((ScreenshotCoverController *)_coverWindow.rootViewController).showsText = NO;
  }
}

- (void)sceneWillEnterForeground:(NSNotification *)notification
{
  if (notification.object == _coverWindow.windowScene) {
    ((ScreenshotCoverController *)_coverWindow.rootViewController).showsText = YES;
  }
}

- (void)windowDidBecomeVisible:(NSNotification *)notification
{
  if (![notification.object isKindOfClass:[UIWindow class]]) {
    return;
  }
  [_seen addObject:notification.object];
  if (_enabled) {
    // the app window can be new, or in a new scene
    [self leaveOutTheApp];
  }
}

// Order matters: only with the window at the back in place is there something to show for a window left out.
- (void)leaveOutTheApp
{
  [self showCoverWindow];
  if (_coverWindow == nil) {
    // no scene yet: the first window that shows starts it
    return;
  }
  for (UIWindow *window in [self windowsOfTheApp]) {
    [self leaveOut:window];
  }
  for (UIWindow *window in _seen.allObjects) {
    [self leaveOut:window];
  }
}

#pragma mark - On and off

- (BOOL)isEnabled
{
  return _enabled;
}

- (void)setEnabled:(BOOL)enabled
{
  if (enabled && !self.isSupported) {
    return;
  }
  if (_enabled == enabled) {
    return;
  }
  _enabled = enabled;

  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];

  if (!enabled) {
    [center removeObserver:self name:UISceneDidEnterBackgroundNotification object:nil];
    [center removeObserver:self name:UISceneWillEnterForegroundNotification object:nil];
    for (UIWindow *window in _leftOut.allObjects) {
      [self setLayer:window.layer leftOut:NO];
    }
    [_leftOut removeAllObjects];
    [self hideCoverWindow];
    return;
  }

  [center addObserver:self
             selector:@selector(sceneDidEnterBackground:)
                 name:UISceneDidEnterBackgroundNotification
               object:nil];
  [center addObserver:self
             selector:@selector(sceneWillEnterForeground:)
                 name:UISceneWillEnterForegroundNotification
               object:nil];

  [self leaveOutTheApp];

  // The switch must tell the truth: with the window at the back in place and the app window not left out, a
  // capture shows the app. Then the cover is off.
  if (_coverWindow != nil && ![_leftOut containsObject:[self appWindow]]) {
    [self setEnabled:NO];
  }
}

- (void)setTitle:(NSString *)title hint:(NSString *)hint
{
  _title = [title copy];
  _hint = [hint copy];

  ScreenshotCoverController *controller = (ScreenshotCoverController *)_coverWindow.rootViewController;
  controller.coverTitle = _title;
  controller.coverHint = _hint;
}

@end
