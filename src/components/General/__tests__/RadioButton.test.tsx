import React from 'react';
import renderer from 'react-test-renderer';

import { TouchableOpacity } from 'react-native';

import { RadioButton } from '..';

describe('[RadioButton]', () => {
    it('renders correctly', () => {
        const onPress = jest.fn();

        const tree = renderer
            .create(
                <RadioButton
                    onPress={onPress}
                    value="VALUE"
                    label="label"
                    labelSmall="label small"
                    description="description"
                    checked={false}
                />,
            )
            .toJSON();
        expect(tree).toMatchSnapshot();
    });

    it('renders checked correctly', () => {
        const onPress = jest.fn();

        const tree = renderer
            .create(
                <RadioButton
                    onPress={onPress}
                    value="VALUE"
                    label="label"
                    labelSmall="label small"
                    description="description"
                    checked
                />,
            )
            .toJSON();
        expect(tree).toMatchSnapshot();
    });

    it('keeps the label on one line only when asked: a smaller font, not a second line', () => {
        const label = (tree: renderer.ReactTestRenderer) =>
            tree.root.findAll((node) => (node.type as any) === 'Text' && node.props.children === 'label')[0];

        const usual = renderer.create(<RadioButton label="label" checked onPress={jest.fn()} value="VALUE" />);
        expect(label(usual).props.numberOfLines).toBeUndefined();
        expect(label(usual).props.adjustsFontSizeToFit).toBeUndefined();

        const oneLine = renderer.create(
            <RadioButton label="label" labelOneLine checked onPress={jest.fn()} value="VALUE" />,
        );
        expect(label(oneLine).props).toMatchObject({
            numberOfLines: 1,
            adjustsFontSizeToFit: true,
            minimumFontScale: 0.75,
        });
    });

    it('calls the given function when the radio button is pressed', () => {
        const onPress = jest.fn();
        const tree = renderer.create(<RadioButton label="label" checked onPress={onPress} value="VALUE" />);

        const touchInst = tree.root.findByType(TouchableOpacity);

        touchInst.props.onPress();

        expect(onPress).toHaveBeenCalled();
    });
});
