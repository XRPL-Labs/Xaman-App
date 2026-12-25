import type { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import TrustLine from '@store/models/objects/trustLine';
import { holderRows, homeTokenRows, isDisplayRow, reorderedPositions } from '../holderRows';

jest.mock('@services/NetworkService', () => ({ __esModule: true, default: { getNativeAsset: () => 'XAH' } }));

const owner = 'rIssuer';
const raw = (i: number, currency = 'USD', balance = '0'): AccountLinesTrustline => ({
    account: `rHolder${i}`, currency, balance, limit: '0', limit_peer: '100',
    no_ripple: false, quality_in: 0, quality_out: 0,
});
function stored(peer: string, currency: string, fields: Partial<TrustLine> = {}): TrustLine {
    return Object.assign(Object.create(TrustLine.prototype), {
        id: peer + currency, currency: { id: `${peer}.${currency}`, issuer: peer, currencyCode: currency },
        limit: '10', limit_peer: '0', balance: '1', ...fields,
    });
}
const index = (count: number, currency = 'USD', groups: IssuerHolders = new Map(), balance = '0') => {
    for (let i = 0; i < count; i++) addIssuerHolder(groups, raw(i, currency, balance), true);
    return groups;
};

it.each([0, 1, 99, 100, 101, 2000])('keeps only the total on Home for %i holders', count => {
    const groups = index(count);
    const total = stored(owner, 'USD', { obligation: true, balance: '-1' });
    const cached = Array.from({ length: count }, (_, i) =>
        stored(`rHolder${i}`, 'USD', { balance: '-1', limit: '0', limit_peer: '100' }));
    const all = [total, ...cached];
    expect(homeTokenRows(all, owner, groups)).toEqual([total]);
    expect(all.length).toBe(count + 1);
    expect(groups.get('USD')?.count ?? 0).toBe(count);
    expect(groups.get('USD')?.lines.length ?? 0).toBe(count < 100 ? count : 0);
    const zero = homeTokenRows(cached, owner, groups);
    if (count > 0 && count < 100) {
        expect(zero).toHaveLength(1);
        expect(zero[0]).toMatchObject({ obligation: true, balance: '0' });
        expect(zero[0].getFormattedCurrency()).toBe('USD');
        expect(isDisplayRow(zero[0])).toBe(true);
        expect(holderRows(groups.get('USD')!, cached, owner)).toEqual(cached);
    } else {
        // no total on Home (100 or more holders and no issued total): no other way to a line, so each line stays
        expect(zero).toBe(cached);
    }
});

it('identifies named and zero totals as self-issued and keeps the code available for Send', () => {
    const named = stored(owner, 'TAN', { obligation: true, balance: '-1' });
    Object.assign(named.currency, { name: 'Sun Kissed', issuerName: 'Demo issuer' });
    const [zero] = homeTokenRows([], owner, index(1, 'WIE'));
    expect(named.getFormattedIssuer(owner)).toBe('Self-issued');
    expect(zero.getFormattedIssuer(owner)).toBe('Self-issued');
    expect(named.getFormattedCurrency()).toBe('Sun Kissed');
    expect(named.getFormattedCurrency(true)).toBe('Sun Kissed (TAN)');
    expect(zero.getFormattedCurrency(true)).toBe('WIE');
});

it('counts two currencies independently and keeps the holding, ambiguous and special rows', () => {
    const groups = index(99, 'EUR', index(101));
    const own = stored('rOther', 'USD');
    const bilateral = stored('rBoth', 'EUR', { balance: '0', limit: '1', limit_peer: '2' });
    const freeze = stored('rFrozen', 'EUR', { balance: '0', limit: '0', limit_peer: '2', freeze: true });
    const mpt = stored('rOther', 'A'.repeat(48), { balance: '-3' });
    const lp = stored('rOther', `03${'1'.repeat(38)}`, { balance: '-1' });
    const escrow = stored('rEscrow', 'USD', { balance: '0', limit: '10' });
    const visible = [own, bilateral, freeze, mpt, lp, escrow];
    const rows = homeTokenRows(visible, owner, groups);
    expect(rows.slice(0, -1)).toEqual(visible);
    expect(rows[rows.length - 1].currency.currencyCode).toBe('EUR');
    const onlyOnLedger = holderRows(groups.get('EUR')!, [], owner)[0];
    expect(onlyOnLedger.getFormattedIssuer()).toContain('Holder');
    expect(onlyOnLedger.isIssuerSide()).toBe(true);
    expect(isDisplayRow(onlyOnLedger)).toBe(true);
    expect(homeTokenRows(visible, owner)).toEqual(visible);
});

it('preserves hidden order slots and omits synthetic and concurrently deleted rows on save', () => {
    const a = stored('rA', 'EUR', { order: 0 });
    const hidden = stored('rHidden', 'USD', { balance: '-2', order: 1 });
    const b = stored('rB', 'EUR', { order: 4 });
    const deleted = stored('rGone', 'CHF', { order: 3 });
    const extra = homeTokenRows([], owner, index(1))[0];
    expect(reorderedPositions([a, hidden, b], [extra, b, deleted, a])).toEqual([
        { id: b.id, order: 0 }, { id: a.id, order: 4 },
    ]);
    const storedRows = [a, hidden, b];
    const usdTotal = stored(owner, 'USD', { obligation: true, balance: '-2', order: 2 });
    expect(homeTokenRows([...storedRows, usdTotal], owner, index(100))).toEqual([a, b, usdTotal]);
    // 99 holders, and the list of holders does not have rHidden: its row stays on Home (with the zero total)
    expect(homeTokenRows(storedRows, owner, index(99))).toHaveLength(4);
    expect(homeTokenRows(storedRows, owner, index(99)).slice(0, 3)).toEqual([a, hidden, b]);
    expect(storedRows.map(row => row.order)).toEqual([0, 1, 4]);
});

/* Review fixes (issue 726, second round) ==================================================================== */
describe('no row is lost: a stored line of a holder leaves Home only where the app has a way to it', () => {
    const total = stored(owner, 'USD', { obligation: true, balance: '-3' });
    const holderLine = (peer: string, fields: Partial<TrustLine> = {}) =>
        stored(peer, 'USD', { balance: '-1', limit: '0', limit_peer: '100', ...fields });

    it('fewer than 100 holders: a line that the list of holders has leaves Home, one that it lacks stays', () => {
        const groups = index(3);
        const listed = holderLine('rHolder1');
        const notListed = holderLine('rNotInTheIndex');
        expect(homeTokenRows([total, listed, notListed], owner, groups)).toEqual([total, notListed]);
    });

    it('a stored line of a holder of a currency that the index does not have stays on Home', () => {
        const groups = index(3, 'EUR');
        const line = holderLine('rHolder1');
        const rows = homeTokenRows([total, line], owner, groups);
        expect(rows.slice(0, 2)).toEqual([total, line]);
        // the zero total of EUR (3 holders, no total) is added at the end, as before
        expect(rows).toHaveLength(3);
        expect(rows[2].currency.currencyCode).toBe('EUR');
    });

    it('100 or more holders: a line that the account froze stays on Home (Unfreeze), the others leave', () => {
        for (const count of [100, 101, 2000]) {
            const groups = index(count);
            const frozen = holderLine('rHolder7', { freeze: true });
            const plain = holderLine('rHolder8');
            expect(homeTokenRows([total, frozen, plain], owner, groups)).toEqual([total, frozen]);
        }
    });

    it('fewer than 100 holders: a frozen line leaves Home too (it is in the list of holders)', () => {
        const groups = index(3);
        const frozen = holderLine('rHolder2', { freeze: true });
        expect(homeTokenRows([total, frozen], owner, groups)).toEqual([total]);
        expect(holderRows(groups.get('USD')!, [total, frozen], owner)[2]).toBe(frozen);
    });

    it('an account that only holds tokens: the same rows in the same order, with a complete index', () => {
        const own = [stored('rG1', 'USD'), stored('rG2', 'EUR', { order: 3 }), stored('rG3', 'XYZ', { balance: '0' })];
        expect(homeTokenRows(own, 'rHolderAccount', new Map())).toEqual(own);
        expect(homeTokenRows(own, 'rHolderAccount')).toEqual(own);
    });
});

describe('the holder index and the stored row agree on which lines are lines of a holder', () => {
    // a stored row from the same ledger line, as AccountService stores it, with the flags of the account
    const asRow = (line: AccountLinesTrustline, defaultRipple: boolean) => stored(line.account, line.currency, {
        balance: String(line.balance), limit: String(line.limit), limit_peer: String(line.limit_peer),
        no_ripple: !!line.no_ripple, freeze: !!line.freeze, quality_in: line.quality_in ?? 0,
        quality_out: line.quality_out ?? 0, obligation: false,
        owners: [{ flagsString: JSON.stringify({ defaultRipple }), flags: { defaultRipple } }] as any,
    });
    const shapes: Array<[string, Partial<AccountLinesTrustline>]> = [
        ['the account owes a balance', { balance: '-5', limit_peer: '100' }],
        ['zero balance, only the peer has a limit', { balance: '0', limit_peer: '100' }],
        ['zero balance, both have a limit (unclear side)', { balance: '0', limit: '1', limit_peer: '100' }],
        ['zero balance, own freeze (unclear side)', { balance: '0', limit_peer: '100', freeze: true }],
        ['zero balance, own quality (unclear side)', { balance: '0', limit_peer: '100', quality_in: 5 }],
        ['zero balance, own No Ripple against the default', { balance: '0', limit_peer: '100', no_ripple: true }],
        ['the account holds a balance', { balance: '5', limit: '100' }],
        ['an LP token line', { balance: '-1', limit_peer: '100', currency: `03${'1'.repeat(38)}` }],
    ];

    it.each(shapes)('%s', (_name, fields) => {
        for (const defaultRipple of [true, false]) {
            const line = { ...raw(1), no_ripple: !defaultRipple, ...fields } as AccountLinesTrustline;
            const groups: IssuerHolders = new Map();
            addIssuerHolder(groups, line, defaultRipple);
            const counted = (groups.get(line.currency)?.count ?? 0) === 1;
            const row = asRow(line, defaultRipple);
            expect(counted).toBe(row.isIssuerSide() && !row.hasAmbiguousPeer());
            // and the row leaves Home (from behind the issued total) exactly when it is in the list of holders
            const total = stored(owner, line.currency, { obligation: true, balance: '-5' });
            expect(homeTokenRows([total, row], owner, groups).includes(row)).toBe(!counted);
        }
    });
});

/* Fix round (issue 726, third round) ==================================================================== */
// the stored rows as Realm gives them: a collection that is not an array
const results = (rows: TrustLine[]) => ({ *[Symbol.iterator]() { yield* rows; } }) as unknown as TrustLine[];

describe('nothing leaves and nothing is added: the stored rows themselves, as before', () => {
    const own = [stored('rG1', 'USD'), stored('rG2', 'EUR', { order: 3 }), stored('rG3', 'XYZ', { balance: '0' })];

    it.each([
        ['no index yet', undefined],
        ['a complete index without holders', new Map()],
        ['holders of a token that has no row on Home and 100 or more holders', index(100, 'ABC')],
    ])('%s: the same object (a redraw reads the stored rows again)', (_name, groups) => {
        const rows = results(own);
        expect(homeTokenRows(rows, 'rSomeAccount', groups)).toBe(rows);
    });

    it('an issuer whose stored rows all stay (a frozen line at 100 holders): the same object', () => {
        const total = stored(owner, 'USD', { obligation: true, balance: '-3' });
        const frozen = stored('rHolder7', 'USD', { balance: '-1', limit: '0', limit_peer: '100', freeze: true });
        const rows = results([total, frozen, ...own]);
        expect(homeTokenRows(rows, owner, index(100))).toBe(rows);
    });
});

describe('a zero total only when it is true, and a line of a holder leaves only from behind a total', () => {
    const holderLine = (peer: string, balance: string) =>
        stored(peer, 'USD', { balance, limit: '0', limit_peer: '100' });

    it('no issued total (the request for the totals failed) and holders with a balance: no total "0", ' +
        'each line stays', () => {
        const groups = index(3, 'USD', new Map(), '-1');
        const lines = [holderLine('rHolder0', '-1'), holderLine('rHolder1', '-1'), stored('rGate', 'EUR')];
        expect(homeTokenRows(lines, owner, groups)).toBe(lines);
    });

    it('no issued total, one holder with a balance and one without: no total "0", each line stays', () => {
        const groups = index(1, 'USD', new Map(), '-1');
        addIssuerHolder(groups, raw(5), true);
        const lines = [holderLine('rHolder0', '-1'), holderLine('rHolder5', '0')];
        expect(homeTokenRows(lines, owner, groups)).toBe(lines);
    });

    it('no issued total and each holder at zero: the zero total, and the lines of the list leave', () => {
        const groups = index(2);
        const rows = homeTokenRows([holderLine('rHolder0', '0'), holderLine('rHolder1', '0')], owner, groups);
        expect(rows).toHaveLength(1);
        expect(isDisplayRow(rows[0])).toBe(true);
        expect(rows[0]).toMatchObject({ obligation: true, balance: '0' });
    });

    it('the issued total is on Home: the lines of the list leave, whatever their balance', () => {
        const groups = index(3, 'USD', new Map(), '-1');
        const total = stored(owner, 'USD', { obligation: true, balance: '-3' });
        expect(homeTokenRows([total, holderLine('rHolder0', '-1')], owner, groups)).toEqual([total]);
    });
});

describe('saving the order of an account without hidden rows: as before', () => {
    it('each row gets its position in the list, also when the stored order has gaps', () => {
        const a = stored('rA', 'USD', { order: 5 });
        const b = stored('rB', 'EUR', { order: 7 });
        const c = stored('rC', 'XYZ', { order: 9 });
        expect(reorderedPositions([a, b, c], [c, a, b])).toEqual([
            { id: c.id, order: 0 }, { id: a.id, order: 1 }, { id: b.id, order: 2 },
        ]);
    });

    it('a row that is gone from the store is not written; the others keep their place in the list', () => {
        const a = stored('rA', 'USD', { order: 0 });
        const b = stored('rB', 'EUR', { order: 1 });
        const gone = stored('rGone', 'CHF', { order: 2 });
        expect(reorderedPositions([a, b], [b, gone, a])).toEqual([{ id: b.id, order: 0 }, { id: a.id, order: 2 }]);
    });
});
