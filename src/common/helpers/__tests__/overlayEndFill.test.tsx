/* eslint-disable react-native/no-inline-styles, react-native/no-color-literals */
import React from 'react';
import renderer from 'react-test-renderer';

import { AndroidOverlayEndContext } from '../androidWindowContext';
import { OverlayEndFill } from '../sideSafeArea';

/**
 * Android: the backdrop of an overlay with a dim goes on behind the navigation area at the end of the screen.
 */
jest.mock('@theme', () => ({
    AppSizes: {
        sideInsets: 0, leftInset: 0, rightInset: 0, screen: { windowWidth: 390, uncorrectedWidth: 390, height: 844 },
    },
}));

const flat = (style: any) => Object.assign({}, ...[].concat(style).flat(Infinity as 1).filter(Boolean));

it('draws the colour of the backdrop below the element, as high as that area', () => {
    const tree = renderer.create(
        <AndroidOverlayEndContext.Provider value={24}>
            <OverlayEndFill style={{ backgroundColor: 'black' }} />
        </AndroidOverlayEndContext.Provider>,
    ).toJSON() as renderer.ReactTestRendererJSON;
    expect(tree.props.testID).toBe('overlay-end-fill');
    // the navigation area keeps its own touches
    expect(tree.props.pointerEvents).toBe('none');
    expect(flat(tree.props.style)).toEqual({
        position: 'absolute', left: 0, right: 0, bottom: -24, height: 24, backgroundColor: 'black',
    });
});

it('renders nothing for every other screen', () => {
    expect(renderer.create(<OverlayEndFill style={{ backgroundColor: 'black' }} />).toJSON()).toBeNull();
    expect(renderer.create(
        <AndroidOverlayEndContext.Provider value={0}>
            <OverlayEndFill style={{ backgroundColor: 'black' }} />
        </AndroidOverlayEndContext.Provider>,
    ).toJSON()).toBeNull();
});
