import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AccessibilityInfo, LayoutAnimation } from 'react-native';

import XAppBrowserHeader from '../XAppBrowserHeader';

jest.mock('@components/Modules/AccountSwitchElement', () => ({ AccountSwitchElement: 'AccountSwitchElement' }));
jest.mock('@components/Modules/NetworkLabel', () => ({ NetworkLabel: 'NetworkLabel' }));
jest.mock('@components/Modules/NetworkSwitchButton', () => ({ NetworkSwitchButton: 'NetworkSwitchButton' }));
jest.mock('@components/General', () => ({ Button: 'Button', Avatar: 'Avatar', TextPlaceholder: 'TextPlaceholder' }));

let tree: renderer.ReactTestRenderer | undefined;
let changed: (enabled: boolean) => void;
let remove: jest.Mock;
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const mount = async (reduceMotion = false) => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduceMotion);
    await act(async () => {
        tree = renderer.create(<XAppBrowserHeader account={{ address: 'rAccount' } as any} network={{} as any} />);
        await flush();
    });
};
// the element of the platform only: a component and its element have the same testID
const byTestId = (testID: string) => tree!.root.findAll(
    (node) => typeof node.type === 'string' && node.props.testID === testID,
);
const press = () => act(() => { byTestId('expand-button')[0].props.onPress(); });
const flat = (style: any) => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
const finishTransition = () => act(() => {
    const { calls } = jest.mocked(LayoutAnimation.configureNext).mock;
    calls[calls.length - 1][1]?.();
});

beforeEach(() => {
    remove = jest.fn();
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_event, listener: any) => {
        changed = listener; return { remove } as any;
    });
    jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
});
afterEach(async () => {
    act(() => { tree?.unmount(); }); tree = undefined;
    await flush(); jest.restoreAllMocks();
});

it('opens and closes the panel with the layout transition of the header of Home', async () => {
    await mount();
    expect(byTestId('xapp-header-panel')).toHaveLength(0);

    press();
    // the platform animates the layout change, and the panel fades: no height that changes on each frame
    expect(LayoutAnimation.configureNext).toHaveBeenLastCalledWith({
        duration: 250,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    }, expect.any(Function), expect.any(Function));
    const [panel] = byTestId('xapp-header-panel');
    expect(flat(panel.props.style).height).toBe(XAppBrowserHeader.ExpandHeight);
    expect(flat(panel.props.style).transform).toBeUndefined();

    finishTransition();
    press();
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(2);
    expect(byTestId('xapp-header-panel')).toHaveLength(0);
});

it('does one transition at a time', async () => {
    await mount();
    press();
    press();
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(1);
    expect(byTestId('xapp-header-panel')).toHaveLength(1);
    // also when the platform reports that the animation failed
    act(() => { jest.mocked(LayoutAnimation.configureNext).mock.calls[0][2]?.(); });
    press();
    expect(byTestId('xapp-header-panel')).toHaveLength(0);
});

it('does not animate with Reduce Motion, and follows a change of that setting', async () => {
    await mount(true);
    press();
    expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
    expect(byTestId('xapp-header-panel')).toHaveLength(1);
    press();
    expect(byTestId('xapp-header-panel')).toHaveLength(0);

    act(() => changed(false));
    press();
    expect(LayoutAnimation.configureNext).toHaveBeenCalledTimes(1);
});

it('removes its listener, and does nothing after it is gone', async () => {
    await mount();
    const header = tree!.root.findByType(XAppBrowserHeader).instance as XAppBrowserHeader;
    act(() => { tree!.unmount(); }); tree = undefined;
    expect(remove).toHaveBeenCalledTimes(1);
    header.toggleExpandedBar();
    expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
});
