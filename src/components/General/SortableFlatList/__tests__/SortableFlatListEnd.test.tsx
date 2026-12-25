import { FlatList } from 'react-native';
import SortableFlatList, { DRAG_MEMORY_MS, TAP_SLOP, contentHeightFor } from '../SortableFlatList';
import styles from '../styles';

/**
 * The end of the list and a drag over it.
 * - The list has the room that is left in its parent, and its content has its own room after the last row. iOS adds
 *   an inset for the tab bar only to a list that can scroll: a short list under a message had its last row under
 *   the bar, and no scroll.
 * - A list that is too short to scroll does not end a press when the finger moves: a drag opened the token.
 */
jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: jest.fn(() => ({ accountWorthInfo: 'id|title', currency: 'USD' })),
        on: jest.fn(), off: jest.fn() },
    AccountRepository: { on: jest.fn(), off: jest.fn() },
}));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: {} }));
jest.mock('@services/AppService', () => ({ __esModule: true,
    default: { addListener: jest.fn(), removeListener: jest.fn() },
    AppStateStatus: { Active: 'Active', Inactive: 'Inactive' },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showModal: jest.fn() } }));
jest.mock('@components/General/SortableFlatList/CellComponent', () => ({ __esModule: true, default: () => null }));

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index }));
const listWith = (props: object = {}) => new SortableFlatList({ ...SortableFlatList.defaultProps,
    topFade: true, accWorthEnabled: false, itemHeight: 55, separatorHeight: 0,
    dataSource: rows(6), renderItem: () => null, ...props,
} as any);
const touch = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } }) as any;
const flat = (style: any): any => Object.assign({}, ...[style].flat(Infinity as 1).filter(Boolean));

describe('the height of the content', () => {
    it('is the rows and the room after the last row, nothing more', () => {
        expect(contentHeightFor({ itemHeight: 55, dataSource: rows(6) })).toBe(330);
        expect(contentHeightFor({ itemHeight: 55, dataSource: rows(6), firstItemExtraHeight: 77 })).toBe(407);
        expect(contentHeightFor({ itemHeight: 55, dataSource: rows(6), firstItemExtraHeight: 77, endInset: 112 }))
            .toBe(519);
        expect(contentHeightFor({ itemHeight: 55, separatorHeight: 5, dataSource: rows(2), endInset: 16 })).toBe(136);
        expect(contentHeightFor({ itemHeight: 55, dataSource: [], endInset: 16 })).toBe(16);
    });

    it('the sortable mode keeps the room that it had (one more row, 30 more)', () => {
        // before: (rows + 1) * row + first + end - 10, and 40 more for the sortable mode
        const before = (6 + 1) * 55 + 77 + 0 - 10 + 40;
        expect(contentHeightFor({ itemHeight: 55, dataSource: rows(6), firstItemExtraHeight: 77, sortable: true }))
            .toBe(before);
    });

    it('is the height of the content container, from the first render and after a change of the rows', () => {
        const list = listWith({ firstItemExtraHeight: 77, endInset: 112, sortable: false });
        expect(list.state.containerHeight).toBe(519);
        const next = SortableFlatList.getDerivedStateFromProps(
            { ...list.props, dataSource: rows(7) } as any, list.state,
        );
        expect(next).toEqual({ containerHeight: 574 });
        expect(SortableFlatList.getDerivedStateFromProps(list.props as any, list.state)).toBeNull();
    });
});

describe('the list in its parent', () => {
    it('takes the room that is left, and gets no inset from iOS', () => {
        const list = listWith({ testID: 'token-list-scroll', endInset: 112, sortable: false });
        const wrapper = list.render() as any;
        expect(flat(wrapper.props.style)).toMatchObject(flat(styles.fill));
        expect(flat(styles.fill)).toEqual({ flex: 1 });
        const scroll = [wrapper.props.children].flat().find((child: any) => child?.type === FlatList);
        expect(scroll.props).toMatchObject({
            testID: 'token-list-scroll',
            contentInsetAdjustmentBehavior: 'never',
            automaticallyAdjustContentInsets: false,
            bounces: false,
        });
        expect(flat(scroll.props.contentContainerStyle).height).toBe(6 * 55 + 112);
        // the touches of the rows go by the wrapper
        expect(wrapper.props.onTouchStart).toBe(list.onTouchStart);
        expect(wrapper.props.onTouchMove).toBe(list.onTouchMove);
        expect(wrapper.props.onTouchEnd).toBe(list.onTouchEnd);
        expect(wrapper.props.onTouchCancel).toBe(list.onTouchEnd);
    });
});

describe('a drag is not a tap', () => {
    it('a touch that stays in place is a tap', () => {
        const onItemPress = jest.fn();
        const list = listWith({ onItemPress });
        list.onTouchStart(touch(100, 400));
        list.onTouchMove(touch(100 + TAP_SLOP, 400 - TAP_SLOP));
        expect(list.wasDrag()).toBe(false);
        list.onItemPress(2);
        expect(onItemPress).toHaveBeenCalledWith({ id: 2 }, 2);
    });

    it.each([
        ['down', 0, TAP_SLOP + 1], ['up', 0, -(TAP_SLOP + 1)], ['to a side', TAP_SLOP + 1, 0],
    ])('a touch that moved %s is a drag: the row does not open, also when the finger comes back', (_name, dx, dy) => {
        const onItemPress = jest.fn();
        const list = listWith({ onItemPress });
        list.onTouchStart(touch(100, 400));
        list.onTouchMove(touch(100 + dx, 400 + dy));
        list.onTouchMove(touch(100, 400));
        expect(list.wasDrag()).toBe(true);
        list.onItemPress(2);
        expect(onItemPress).not.toHaveBeenCalled();
    });

    it('the next touch starts clean', () => {
        const onItemPress = jest.fn();
        const list = listWith({ onItemPress });
        list.onTouchStart(touch(100, 400));
        list.onTouchMove(touch(100, 460));
        list.onItemPress(1);
        list.onTouchStart(touch(100, 460));
        expect(list.wasDrag()).toBe(false);
        list.onItemPress(1);
        expect(onItemPress).toHaveBeenCalledTimes(1);
    });

    it('the press that comes with the end of the drag does not open the row, in the two possible orders', () => {
        const onItemPress = jest.fn();
        const list = listWith({ onItemPress });
        list.onTouchStart(touch(100, 400));
        list.onTouchMove(touch(100, 430));
        list.onItemPress(1);
        list.onTouchEnd();
        list.onItemPress(1);
        expect(onItemPress).not.toHaveBeenCalled();
    });

    it('a press with no touch (a screen reader) opens the row, also after a scroll', () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
        const onItemPress = jest.fn();
        const list = listWith({ onItemPress });
        list.onTouchStart(touch(100, 400));
        list.onTouchMove(touch(100, 200));
        list.onTouchEnd();
        now.mockReturnValue(1000 + DRAG_MEMORY_MS - 1);
        expect(list.wasDrag()).toBe(true);
        now.mockReturnValue(1000 + DRAG_MEMORY_MS);
        expect(list.wasDrag()).toBe(false);
        list.onItemPress(3);
        expect(onItemPress).toHaveBeenCalledWith({ id: 3 }, 3);
        now.mockRestore();
    });

    it('a move with no start does nothing', () => {
        const list = listWith();
        list.onTouchMove(touch(100, 900));
        expect(list.wasDrag()).toBe(false);
    });
});
