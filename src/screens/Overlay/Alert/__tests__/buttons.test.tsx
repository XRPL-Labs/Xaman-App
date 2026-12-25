import AlertOverlay from '../AlertOverlay';

jest.mock('react-native', () => ({
    View: 'View', Text: 'Text', ScrollView: 'ScrollView',
    StyleSheet: { flatten: (style: any) => Object.assign({}, ...[].concat(style)) },
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
    Animated: { View: 'AnimatedView', Value: class { interpolate() { return 'value'; } } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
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

// Text that is not inside a <Text>: React Native stops the render with an error for it.
const textOutsideText = (node: any, insideText = false): string[] => {
    if (node == null || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return insideText ? [] : [String(node)];
    if (Array.isArray(node)) return node.flatMap((child) => textOutsideText(child, insideText));
    return textOutsideText(node.props?.children, insideText || node.type === 'Text');
};

const findAll = (node: any, type: string): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
    return [...(node.type === type ? [node] : []), ...findAll(node.props?.children, type)];
};

const flat = (style: any): any => Object.assign({}, ...[].concat(style).filter(Boolean));

const render = (props: any) => new AlertOverlay({ type: 'info', text: 'Text of the alert', ...props }).render();

it('shows one "Back" button and no loose text when the caller gives no buttons', () => {
    const tree = render({ buttons: undefined });
    // a ";" after the button was rendered as text in a View (issue 580)
    expect(textOutsideText(tree)).toEqual([]);
    const buttons = findAll(tree, 'Button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props).toMatchObject({ testID: 'back-button', label: 'global.back', light: true });
});

it('puts two buttons with short labels next to each other, each with half of the row', () => {
    const tree = render({
        buttons: [{ text: 'Back', testID: 'first' }, { text: 'Continue', testID: 'second', light: true }],
    });
    expect(textOutsideText(tree)).toEqual([]);
    const [first, second] = findAll(tree, 'Button');
    expect([first.props.label, second.props.label]).toEqual(['Back', 'Continue']);
    const row = findAll(tree, 'View').find((view) => flat(view.props.style).flexDirection === 'row');
    expect(row).toBeDefined();
    const cells = [].concat(row.props.children);
    expect(cells.map((cell: any) => flat(cell.props.style).flex)).toEqual([1, 1]);
});

it('puts buttons with long labels below each other', () => {
    const tree = render({ buttons: [{ text: 'Cancel' }, { text: 'Yes, I understand' }] });
    expect(findAll(tree, 'Button')).toHaveLength(2);
    expect(findAll(tree, 'View').some((view) => flat(view.props.style).flexDirection === 'row')).toBe(false);
});

it('puts short buttons below each other when the caller asks for it, in the order given', () => {
    const tree = render({ stackedButtons: true, buttons: [{ text: 'Send' }, { text: 'Cancel', light: true }] });
    expect(findAll(tree, 'Button').map((button) => button.props.label)).toEqual(['Send', 'Cancel']);
    expect(findAll(tree, 'View').some((view) => flat(view.props.style).flexDirection === 'row')).toBe(false);
});
