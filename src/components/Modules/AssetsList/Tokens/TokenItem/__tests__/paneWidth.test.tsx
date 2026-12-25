import React from 'react';
import { InteractionManager, StyleSheet, View } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { AndroidWindowSurroundContext } from '@common/helpers/androidWindowContext';
import TokenItem from '../TokenItem';

jest.mock('@services', () => ({ LedgerService: {} }));
jest.mock('@common/utils/monetary', () => ({ NormalizeCurrencyCode: (value: string) => value }));
jest.mock('@components/General', () => ({
    Button: 'Button', AmountText: 'AmountText', Icon: 'Icon', Badge: 'Badge', BadgeType: {},
}));
jest.mock('@components/Modules/TokenElement', () => ({ TokenAvatar: 'TokenAvatar' }));

it.each([false, true])('fills the pane, retaining row height and action identity (reorder=%s)', (reorderEnabled) => {
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
    const token = {
        currency: { id: 'public-token' }, balance: '12', isMPToken: () => false,
        isLiquidityPoolToken: () => false, isExternalAsset: () => false, isIssuerSide: () => false,
        getFormattedCurrency: () => 'USD', getFormattedIssuer: () => 'Public issuer',
    } as any;
    const onMoveTopPress = jest.fn();
    const props = { token, index: 1, selfIssued: false, reorderEnabled, discreetMode: false,
        onPress: jest.fn(), onMoveTopPress };
    const render = (fullPane: boolean) => (
        <AndroidWindowSurroundContext.Provider value={fullPane ? {
            left: 0, width: 600, height: 400, columnWidth: 600, scale: 1, fullPane: true,
        } : undefined}>
            {/* eslint-disable-next-line react/jsx-props-no-spreading */}
            <TokenItem {...props} />
        </AndroidWindowSurroundContext.Provider>
    );
    let tree: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(render(false)); });
    const { instance } = tree!.root.findByType(TokenItem);
    const row = () => tree!.root.findAllByType(View).find((node) => node.props.testID === 'public-token')!;
    const original = StyleSheet.flatten(row().props.style);
    act(() => tree!.update(render(true)));
    expect(tree!.root.findByType(TokenItem).instance).toBe(instance);
    expect(StyleSheet.flatten(row().props.style)).toEqual({ ...original, width: '100%' });
    act(() => instance.onMoveTopPress());
    expect(onMoveTopPress).toHaveBeenCalledWith(token, 1);
    act(() => tree!.update(render(false)));
    expect(StyleSheet.flatten(row().props.style)).toEqual(original);
    act(() => tree!.unmount());
    jest.restoreAllMocks();
});

it('puts the themed Holders action beside the currency and asks for the self-issued subtitle', () => {
    const getFormattedIssuer = jest.fn(() => 'Self-issued');
    const onHoldersPress = jest.fn();
    const token = {
        currency: { id: 'rIssuer.TAN', currencyCode: 'TAN', issuer: 'rIssuer' },
        obligation: true, balance: '0', isMPToken: () => false,
        isLiquidityPoolToken: () => false, isExternalAsset: () => false,
        getFormattedCurrency: () => 'Sun Kissed', getFormattedIssuer,
    } as any;
    let tree: renderer.ReactTestRenderer;
    act(() => {
        tree = renderer.create(
            <TokenItem
                token={token} index={0} selfIssued reorderEnabled={false} discreetMode={false}
                onPress={jest.fn()} onHoldersPress={onHoldersPress}
            />,
        );
    });
    const button = tree!.root.findByProps({ testID: 'holders-button-TAN' });
    expect(button.props).toMatchObject({ icon: 'IconProfile', light: true, roundedMini: true });
    expect(StyleSheet.flatten(button.parent!.props.style).flexDirection).toBe('row');
    expect(getFormattedIssuer).toHaveBeenCalledWith('rIssuer', 20, 12);
    act(() => button.props.onPress());
    expect(onHoldersPress).toHaveBeenCalledWith(token);
    act(() => tree!.unmount());
});
