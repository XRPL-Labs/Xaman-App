import React from 'react';
import { FlatList } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import AccountChoices from '@components/Modules/NightPrint/AccountChoices';
import SelectAccountOverlay from '../SelectAccountOverlay';

it('lists the accounts in the order it is given (the Accounts list order), not A-Z', () => {
    const accounts = [
        { address: 'rZulu', label: 'Zulu' },
        { address: 'rAlpha', label: 'Alpha' },
        { address: 'rMike', label: 'Mike' },
    ] as any;
    const overlay = new SelectAccountOverlay({
        accounts,
        selected: accounts[0],
        onSelect: jest.fn(),
        onClose: jest.fn(),
    } as any);
    expect(overlay.state.contentHeight).toBeGreaterThan(0);
    const { children } = overlay.render()!.props;
    const choices = children.find((child: any) => child.type === AccountChoices);
    let tree!: renderer.ReactTestRenderer;
    // eslint-disable-next-line react/jsx-props-no-spreading
    act(() => { tree = renderer.create(<AccountChoices {...choices.props} />); });
    const list = tree.root.findByType(FlatList);
    expect(list.props.data.map(list.props.keyExtractor)).toEqual(['rZulu', 'rAlpha', 'rMike']);
    act(() => tree.unmount());
});
