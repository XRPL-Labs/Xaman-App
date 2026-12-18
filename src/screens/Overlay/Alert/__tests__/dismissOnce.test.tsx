import { Navigator } from '@common/helpers/navigator';

import AlertOverlay from '../AlertOverlay';

// the animation of the alert ends when the test says so
const animations: (() => void)[] = [];
jest.mock('react-native', () => ({
    View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable',
    StyleSheet: { flatten: (style: any) => Object.assign({}, ...[].concat(style)) },
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
    Animated: {
        View: 'AnimatedView',
        Value: class { interpolate() { return 'value'; } },
        timing: () => ({}),
        parallel: () => ({ start: (done: () => void) => { animations.push(done); } }),
    },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn() } }));
jest.mock('@common/helpers/sideSafeArea', () => ({
    SideSafeAreaFill: 'SideSafeAreaFill', OverlayEndFill: 'OverlayEndFill',
}));
jest.mock('@common/constants', () => ({ AppScreens: { Overlay: { Alert: 'Alert' } } }));
jest.mock('@components/General', () => ({ Button: 'Button', Spacer: 'Spacer', Icon: 'Icon' }));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({
    AnimatedAndroidPaneCard: 'PaneCard', androidPaneCardWrapsChildren: () => false,
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true, default: { create: (styles: any) => styles, isDarkMode: () => false },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: {
        row: { flexDirection: 'row' }, flex1: { flex: 1 }, paddingRightSml: { paddingRight: 10 },
        paddingSml: { padding: 20 }, h5: {}, p: {},
    },
    AppSizes: { screen: { width: 400, height: 800 } },
}));

const findAll = (node: any, type: string): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
    return [...(node.type === type ? [node] : []), ...findAll(node.props?.children, type)];
};

beforeEach(() => {
    animations.length = 0;
    jest.clearAllMocks();
});

it('closes one time: a second tap on a button while the alert goes away does nothing', () => {
    const onContinue = jest.fn();
    const onDismissed = jest.fn();
    const alert = new AlertOverlay({
        type: 'warning', text: 'A question', onDismissed,
        buttons: [{ text: 'Continue', testID: 'continue', onPress: onContinue }, { text: 'Cancel', type: 'dismiss' }],
    } as any);
    const [first, second] = findAll(alert.render(), 'Button');
    // two fast taps on "Continue", and one on the other button
    first.props.onPress();
    first.props.onPress();
    second.props.onPress();
    expect(animations).toHaveLength(1);
    // nothing happened before the alert is gone
    expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
    expect(onContinue).not.toHaveBeenCalled();
    animations.forEach((done) => done());
    // one overlay is closed (the alert), and the answer comes one time
    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(onDismissed).toHaveBeenCalledTimes(1);
    expect(onContinue).toHaveBeenCalledTimes(1);
});

it('the button that closes gives no answer of another button', () => {
    const onContinue = jest.fn();
    const onDismissed = jest.fn();
    const alert = new AlertOverlay({
        type: 'warning', text: 'A question', onDismissed,
        buttons: [{ text: 'Continue', onPress: onContinue }, { text: 'Cancel', type: 'dismiss' }],
    } as any);
    const [first, second] = findAll(alert.render(), 'Button');
    second.props.onPress();
    first.props.onPress();
    animations.forEach((done) => done());
    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(onDismissed).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
});

// Issue 719: the callers of the one-time dismiss. The alert closes itself from two places only (its own
// "Back" button when it has no buttons, and each button of the caller); no caller needs a second dismiss.
it('an alert with no buttons: two taps on "Back" close it one time (the tap event is no callback)', () => {
    const onDismissed = jest.fn();
    const alert = new AlertOverlay({ type: 'info', text: 'Information', onDismissed } as any);
    const buttons = findAll(alert.render(), 'Button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.testID).toBe('back-button');
    // the button gives its press event to the handler
    buttons[0].props.onPress({ nativeEvent: {} });
    buttons[0].props.onPress({ nativeEvent: {} });
    expect(animations).toHaveLength(1);
    animations.forEach((done) => done());
    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(onDismissed).toHaveBeenCalledTimes(1);
});

it('a button that shows a next alert: "one time" is per alert, the next alert closes and answers too', () => {
    const onNext = jest.fn();
    let next: AlertOverlay | undefined;
    const alert = new AlertOverlay({
        type: 'warning', text: 'First question',
        buttons: [{
            text: 'Continue',
            onPress: () => {
                next = new AlertOverlay({
                    type: 'warning', text: 'Second question', buttons: [{ text: 'Sign', onPress: onNext }],
                } as any);
            },
        }],
    } as any);
    findAll(alert.render(), 'Button')[0].props.onPress();
    animations.splice(0).forEach((done) => done());
    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(next).toBeDefined();
    // a late second tap on the first alert does nothing to the next one
    findAll(alert.render(), 'Button')[0].props.onPress();
    expect(animations).toHaveLength(0);
    findAll(next!.render(), 'Button')[0].props.onPress();
    animations.splice(0).forEach((done) => done());
    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(2);
    expect(onNext).toHaveBeenCalledTimes(1);
});

it('the answer of a button comes after the alert is closed and after onDismissed, one time each', () => {
    const order: string[] = [];
    (Navigator.dismissOverlay as jest.Mock).mockImplementation(() => order.push('closed'));
    const alert = new AlertOverlay({
        type: 'warning', text: 'A question',
        onDismissed: () => order.push('onDismissed'),
        buttons: [{ text: 'Continue', onPress: () => order.push('onPress') }],
    } as any);
    const [button] = findAll(alert.render(), 'Button');
    button.props.onPress();
    button.props.onPress();
    animations.forEach((done) => done());
    expect(order).toEqual(['closed', 'onDismissed', 'onPress']);
});

it('only opted-in alerts dismiss on a backdrop tap, without running the affirmative action', () => {
    const send = jest.fn();
    const props = { type: 'info' as const, text: 'Issue more?', buttons: [{ text: 'Send', onPress: send }] };
    expect(findAll(new AlertOverlay(props).render(), 'Pressable')).toEqual([]);
    const overlay = new AlertOverlay({ ...props, dismissOnBackdropPress: true });
    const tree = overlay.render();
    findAll(tree, 'Pressable')[0].props.onPress();
    findAll(tree, 'Button')[0].props.onPress();
    animations.forEach(done => done());
    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
});
