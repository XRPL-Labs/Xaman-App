/**
 * LedgerService.getAccountObligations: what an account issued, per currency (the total rows on Home).
 * The ledger gives the total of the lines that are not frozen as `obligations`. The amount on a line that the
 * account froze is not in it: it comes apart, per holder, as `frozen_balances`. The issued total is the two
 * together.
 */
import LedgerService from '../LedgerService';
import NetworkService from '../NetworkService';

const ISSUER = 'rrrrrrrrrrrrrrrrrrrrBZbvji';
const HOLDER_1 = 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY';
const HOLDER_2 = 'rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq';

describe('LedgerService.getAccountObligations', () => {
    let send: jest.SpyInstance;

    const totals = async (answer: object) => {
        send.mockResolvedValue({ account: ISSUER, ...answer });
        const rows = await LedgerService.getAccountObligations(ISSUER);
        return Object.fromEntries(rows.map((row) => [row.currency, row.balance]));
    };

    beforeEach(() => {
        send = jest.spyOn(NetworkService, 'send');
    });
    afterEach(() => jest.restoreAllMocks());

    it('no frozen line: the totals of the ledger, as before', async () => {
        expect(await totals({ obligations: { USD: '100.5', EUR: '7' } })).toStrictEqual({ USD: '-100.5', EUR: '-7' });
    });

    it('a frozen line adds its amount to the total of its currency', async () => {
        expect(
            await totals({
                obligations: { USD: '100.5', EUR: '7' },
                frozen_balances: {
                    [HOLDER_1]: [{ currency: 'USD', value: '20.25' }],
                    [HOLDER_2]: [{ currency: 'USD', value: '4' }, { currency: 'JPY', value: '300' }],
                },
            }),
        ).toStrictEqual({ USD: '-124.75', EUR: '-7', JPY: '-300' });
    });

    it('each line frozen (no `obligations` in the answer): the total is the frozen amount', async () => {
        const rows = await totals({ frozen_balances: { [HOLDER_1]: [{ currency: 'USD', value: '15' }] } });
        expect(rows).toStrictEqual({ USD: '-15' });
    });

    it('a row of a total keeps its form', async () => {
        send.mockResolvedValue({ frozen_balances: { [HOLDER_1]: [{ currency: 'USD', value: '15' }] } });
        expect(await LedgerService.getAccountObligations(ISSUER)).toStrictEqual([
            {
                account: ISSUER,
                currency: 'USD',
                balance: '-15',
                limit: '0',
                limit_peer: '0',
                quality_in: 0,
                quality_out: 0,
                obligation: true,
            },
        ]);
    });

    it('a frozen amount that is not a positive number does not count', async () => {
        expect(
            await totals({
                obligations: { USD: '100' },
                frozen_balances: {
                    [HOLDER_1]: [
                        { currency: 'USD', value: 'abc' },
                        { currency: 'USD', value: '-5' },
                        { currency: 'USD', value: '0' },
                        { currency: 'USD' },
                        { value: '5' },
                        null,
                    ],
                    [HOLDER_2]: 'no list',
                },
            }),
        ).toStrictEqual({ USD: '-100' });
    });

    it('nothing issued and an error answer: no rows, as before', async () => {
        expect(await totals({})).toStrictEqual({});
        expect(await totals({ obligations: {}, frozen_balances: {} })).toStrictEqual({});
        expect(await totals({ error: 'actNotFound' })).toStrictEqual({});
    });
});
