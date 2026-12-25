import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import BlurView from '../BlurView';

let mockSupportsMultiWindow = false;
let mockOS = 'android';
jest.mock('@common/helpers/androidMultiWindow', () => ({
    supportsAndroidMultiWindowLayout: () => mockOS === 'android' && mockSupportsMultiWindow,
}));
jest.mock('@theme', () => ({ AppSizes: { screen: { width: 337, height: 817 } } }));

jest.mock('react-native', () => ({
    View: 'ReactView',
    requireNativeComponent: () => 'NativeBlur',
    StyleSheet: { flatten: (styles: any) => Object.assign({}, ...(Array.isArray(styles) ? styles : [styles])) },
}));

const PinControls = () => {
    return React.createElement('PIN');
};

class StatefulControls extends React.Component<{}, { text: string }> {
    static contextType = AndroidWindowSurroundContext;

    declare context: React.ContextType<typeof AndroidWindowSurroundContext>;

    constructor(props: {}) {
        super(props);
        this.state = { text: '' };
    }
    render() {
        const { text } = this.state;
        return React.createElement('PIN', { publicDraft: text });
    }
}

afterEach(() => { mockSupportsMultiWindow = false; mockOS = 'android'; });

describe('bounded Android window blur', () => {
    const content = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } as const;
    const bleed = { left: -2000, width: 4337, height: 4841, paddingLeft: 2000 };

    it('retains the actual stateful controls and native blur through two ordinary split returns', () => {
        mockSupportsMultiWindow = true;
        const split = { left: 0, width: 407, height: 387, columnWidth: 407, scale: 1, fullPane: true };
        const normalStyle = { width: 337, height: 817 };
        const render = (surround?: typeof split) => (
            <AndroidWindowSurroundContext.Provider value={surround}>
                <BlurView style={normalStyle}><StatefulControls /></BlurView>
            </AndroidWindowSurroundContext.Provider>
        );
        const tree = renderer.create(render());
        const controls = tree.root.findByType(StatefulControls).instance;
        const blur = tree.root.findByType('NativeBlur' as any);
        const nativeControls = tree.root.findByType('PIN' as any);
        act(() => controls.setState({ text: 'public draft' }));
        try {
            for (let cycle = 0; cycle < 2; cycle++) {
                act(() => tree.update(render(split)));
                expect(tree.root.findByType(StatefulControls).instance === controls).toBe(true);
                expect(tree.root.findByType('NativeBlur' as any)).toBe(blur);
                expect(tree.root.findByType('PIN' as any)).toBe(nativeControls);
                act(() => tree.update(render()));
                expect(tree.root.findByType(StatefulControls).instance === controls).toBe(true);
                expect(tree.root.findByType('NativeBlur' as any)).toBe(blur);
                expect(tree.root.findByType('PIN' as any)).toBe(nativeControls);
                expect(tree.root.findByType('PIN' as any).props.publicDraft).toBe('public draft');
                expect(tree.root.findByType(StatefulControls).instance.context).toBeUndefined();
            }
        } finally {
            act(() => tree.unmount());
        }
    });

    it.each([
        ['explicit Auth size', { position: 'absolute', width: 337, height: 817, left: 0, top: 0 },
            { position: 'absolute', width: 337, height: 817, left: 0, top: 0 }],
        ['edge-filled Lock', { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
            { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }],
        ['intrinsic CriticalProcessing', undefined, { width: 337, height: 817 }],
    ])('preserves the modern normal root allocation for %s', (_name, rootStyle, expected) => {
        mockSupportsMultiWindow = true;
        const tree = renderer.create(<BlurView style={rootStyle as any}><PinControls /></BlurView>);
        const views = tree.root.findAllByType('ReactView' as any);
        expect(StyleSheet.flatten(views[0].props.style)).toEqual(expected);
        const fill = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 };
        const blur = tree.root.findByType('NativeBlur' as any);
        expect(blur.props.style).toEqual(fill);
        expect(blur.props.preserveReactChildLayout).toBe(false);
        expect(views[1].props.style).toEqual(fill);
        tree.unmount();
    });

    it.each([
        ['ios', true],
        ['android', false],
    ])('retains the exact direct native output on unsupported %s', (os, supports) => {
        mockOS = os as string;
        mockSupportsMultiWindow = supports as boolean;
        const tree = renderer.create(<BlurView style={bleed}><PinControls /></BlurView>);
        const blur = tree.root.findByType('NativeBlur' as any);
        expect(blur.props.style).toBe(bleed);
        expect(blur.props.preserveReactChildLayout).toBeUndefined();
        expect(tree.root.findAllByType('ReactView' as any)).toHaveLength(0);
        tree.unmount();
    });

    it('keeps the existing native tree and styles when no Android surround is supplied', () => {
        const tree = renderer.create(
            <BlurView style={bleed} contentStyle={content} blurType="light" blurAmount={20}>
                <PinControls />
            </BlurView>,
        );
        const blur = tree.root.findByType('NativeBlur' as any);
        expect(blur.props.style).toBe(bleed);
        expect(blur.findByType(PinControls)).toBeDefined();
        expect(tree.root.findAllByType('ReactView' as any)).toHaveLength(0);
        tree.unmount();
    });

    it.each([
        ['cover', { left: 0, width: 337, height: 817, columnWidth: 337, scale: 1 }],
        ['inner', { left: 337, width: 674, height: 809, columnWidth: 337, scale: 1 }],
    ])('excludes PIN controls from the %s blur capture and preserves their React layout', (name, surround) => {
        const tree = renderer.create(
            <AndroidWindowSurroundContext.Provider value={surround}>
                <BlurView style={bleed} contentStyle={content} blurType="light" blurAmount={20}>
                    <PinControls />
                </BlurView>
            </AndroidWindowSurroundContext.Provider>,
        );
        const blur = tree.root.findByType('NativeBlur' as any);
        expect(blur.props.preserveReactChildLayout).toBe(true);
        expect(blur.findByType(PinControls)).toBeDefined();
        expect(blur.props.style).toEqual({
            position: 'absolute', left: surround.left === 0 ? 0 : -surround.left, top: 0,
            width: surround.width, height: surround.height,
        });
        expect(blur.props.blurAmount).toBe(20);
        const parent = tree.root.findAllByType('ReactView' as any)[0];
        expect(parent.findByType(PinControls)).toBeDefined();
        expect(StyleSheet.flatten(parent.props.style)).toEqual({
            ...content, width: surround.columnWidth, height: surround.height,
        });
        expect(parent.props.style).not.toContain(bleed);
        expect(blur.findByType('ReactView' as any).props.style).toEqual({
            position: 'absolute', width: surround.columnWidth, height: surround.height,
            left: surround.left, top: 0,
        });
        tree.unmount();
    });

    it('samples exactly the visible window when the phone column is scaled', () => {
        const surround = { left: 180, width: 517, height: 760, columnWidth: 337, scale: 0.8 };
        const tree = renderer.create(
            <AndroidWindowSurroundContext.Provider value={surround}>
                <BlurView style={bleed}><PinControls /></BlurView>
            </AndroidWindowSurroundContext.Provider>,
        );
        const blur = tree.root.findByType('NativeBlur' as any);
        const { style } = blur.props;
        // Native measured dimensions are physical window dp, not window/scale.
        expect(style.width).toBeCloseTo(413.6);
        expect(style.height).toBe(608);
        expect(style.left).toBeCloseTo(-128.3);
        expect(style.top).toBeCloseTo(76);
        expect(style.transform).toEqual([{ scale: 1.25 }]);
        expect(blur.props.preserveReactChildLayout).toBe(true);
        const child = blur.findByType('ReactView' as any);
        expect(child.props.style.left).toBeCloseTo(110.3);
        expect(child.props.style.top).toBe(-76);
        expect(child.props.style.transform).toEqual([{ scale: 0.8 }]);
        expect(blur.findByType(PinControls)).toBeDefined();
        const parent = tree.root.findAllByType('ReactView' as any)[0];
        expect(StyleSheet.flatten(parent.props.style)).toEqual({ width: 337, height: 760 });
        expect(parent.findByType(PinControls)).toBeDefined();
        tree.unmount();
    });
});
