import { FlatList } from 'react-native';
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
    Object.assign(overlay.state, { contentHeight: 450 });
    const { children } = overlay.render()!.props;
    const choices = children.find((child: any) => child.type === AccountChoices);
    const list = AccountChoices(choices.props);
    expect(list.type).toBe(FlatList);
    expect(list.props.data.map(list.props.keyExtractor)).toEqual(['rZulu', 'rAlpha', 'rMike']);
});
