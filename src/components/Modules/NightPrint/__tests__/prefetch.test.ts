import { NativeModules } from 'react-native';
import AccountPicker from '@components/Modules/AccountPicker/AccountPicker';
import { avatarUri, PICKER_ROWS, prefetchAccountPrints } from '../prefetch';
import { accountPrintIsDue, cachedAccountPrint, getAccountPrint } from '../printPalette';
import samples from './fixtures/pointSamples.json';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn() } }));

const original = NativeModules.AppUtilsModule;
const sample = jest.fn<Promise<number[]>, [string]>().mockResolvedValue(samples.pink);
beforeEach(() => {
    sample.mockClear();
    NativeModules.AppUtilsModule = { getImagePointSample: sample };
});
afterEach(() => {
    NativeModules.AppUtilsModule = original;
});

it('warms only the first picker rows, sharing in-flight and completed prints with mounted cards', async () => {
    const accounts = Array.from({ length: 100 }, (_, i) => ({ address: `rPicker${i}` }));
    const picker = new AccountPicker({ accounts, selectedItem: accounts[0], nightPrint: 'send' });
    picker.componentDidMount();
    await Promise.resolve();
    expect(sample).toHaveBeenCalledTimes(2);
    const last = avatarUri(accounts[PICKER_ROWS - 1].address);
    const print = await getAccountPrint(last);
    expect(print?.hashicon).toBe(true);
    expect(cachedAccountPrint(last)).toBe(print);
    expect(await getAccountPrint(last)).toBe(print);
    expect(sample.mock.calls.map(([uri]) => uri)).toEqual(accounts.slice(0, 9).map(a => avatarUri(a.address)));
    picker.componentWillUnmount();
});

it('drops queued work on picker close except for cards now on screen', async () => {
    const accounts = Array.from({ length: 9 }, (_, i) => ({ address: `rCancel${i}` }));
    const picker = new AccountPicker({ accounts, selectedItem: accounts[0], nightPrint: 'sign' });
    picker.componentDidMount();
    const last = avatarUri(accounts[8].address);
    const mounted = getAccountPrint(last);
    picker.componentWillUnmount();
    expect(await mounted).toBeDefined();
    expect(sample.mock.calls).toEqual([[last]]);
});

it('reuses the analysis for identical badges and invalidates on a one-pixel difference', async () => {
    const first = await getAccountPrint('badge-1');
    const second = await getAccountPrint('badge-2');
    expect(first).toBeDefined();
    expect(second).toBe(first);
    const changed = samples.pink.slice();
    changed[512] = 0xff232323;
    sample.mockResolvedValueOnce(changed);
    expect(await getAccountPrint('badge-3')).not.toBe(first);
    expect(await getAccountPrint('badge-1')).toBe(first);
    expect(sample).toHaveBeenCalledTimes(3);
});

it('keeps original-resolution artwork separate even when paper logos share their point grid', async () => {
    const getAccountLogo = jest.fn(async (uri: string) => `png-${uri}`);
    NativeModules.AppUtilsModule.getAccountLogo = getAccountLogo;
    const paper = new Array(1024).fill(0xffffffff);
    paper.fill(0xff6465fe, 480, 512);
    sample.mockResolvedValueOnce(paper).mockResolvedValueOnce(paper);
    expect((await getAccountPrint('logo-1'))?.logo).toBe('png-logo-1');
    expect((await getAccountPrint('logo-2'))?.logo).toBe('png-logo-2');
    expect((await getAccountPrint('logo-1'))?.logo).toBe('png-logo-1');
    expect(getAccountLogo).toHaveBeenCalledTimes(2);
});

it('asks again for a logo that did not arrive, three times at most, and keeps the print meanwhile', async () => {
    const getAccountLogo = jest.fn<Promise<string | null>, [string]>().mockResolvedValue(null);
    NativeModules.AppUtilsModule.getAccountLogo = getAccountLogo;
    const paper = new Array(1024).fill(0xffffffff);
    paper.fill(0xff6465fe, 480, 512);
    sample.mockResolvedValue(paper);
    let time = 1e12;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => time);
    try {
        const first = await getAccountPrint('late-logo');
        expect(first?.paper).toBe(true);
        expect(first?.logo).toBeUndefined();
        expect(cachedAccountPrint('late-logo')).toBe(first);
        // not in the first 30 seconds
        expect(accountPrintIsDue('late-logo')).toBe(false);
        expect(await getAccountPrint('late-logo')).toBe(first);
        expect(getAccountLogo).toHaveBeenCalledTimes(1);
        time += 31000;
        expect(accountPrintIsDue('late-logo')).toBe(true);
        getAccountLogo.mockResolvedValueOnce('png-late');
        expect((await getAccountPrint('late-logo'))?.logo).toBe('png-late');
        time += 31000;
        expect(accountPrintIsDue('late-logo')).toBe(false);
        expect(getAccountLogo).toHaveBeenCalledTimes(2);

        // an image that never gives a logo is not asked for without end
        for (let i = 0; i < 6; i++) {
            // eslint-disable-next-line no-await-in-loop
            expect((await getAccountPrint('no-logo'))?.logo).toBeUndefined();
            time += 31000;
        }
        expect(getAccountLogo.mock.calls.filter(([uri]) => uri === 'no-logo')).toHaveLength(3);

        // a later request that gives no sample does not take the print away
        const kept = await getAccountPrint('kept');
        expect(kept?.paper).toBe(true);
        time += 31000;
        sample.mockResolvedValueOnce([]);
        expect(await getAccountPrint('kept')).toBeUndefined();
        expect(cachedAccountPrint('kept')).toBe(kept);
        expect(accountPrintIsDue('no-logo')).toBe(false);
        expect(cachedAccountPrint('no-logo')?.paper).toBe(true);
    } finally {
        clock.mockRestore();
        sample.mockResolvedValue(samples.pink);
    }
});

it('skips hidden, removed and discreet accounts before asking native for any image', async () => {
    const accounts = [{ address: 'rPrivate' }, { address: 'rDiscreet' }];
    const picker = new AccountPicker({ accounts, selectedItem: accounts[0], discreet: true });
    picker.componentDidMount();
    const removed = { isValid: () => false, get address(): string { throw new Error('Removed'); } };
    const hidden = { address: 'rHidden', hidden: true };
    const changed = { address: 'rChanged', hidden: false };
    const cancel = prefetchAccountPrints([hidden, removed, changed], 3);
    changed.hidden = true;
    await Promise.resolve();
    expect(sample).not.toHaveBeenCalled();
    cancel();
    picker.componentWillUnmount();
});
