/**
 * The side of a trust line, the warning and its "Fix" (issue 702), on what two test networks gave.
 *
 * fixtures/trustLineCases.json: throwaway accounts on Xahau Testnet and on XRPL Testnet. For each account at a
 * moment ("snapshot"): its RippleState entries (what the app reads) and, for the same line, the `account_lines`
 * row of the ledger (the line as that account sees it: the reference here). `fixes`: the TrustSet that the
 * "Fix" of the token sheet builds, sent by a script, and the result of the ledger.
 *
 * The accounts of the "before" snapshot:
 *   ISS    issuer, DefaultRipple, transfer fee 1 %. No Ripple on its own side of the ABC lines, a freeze on FRZ
 *   HOLD   holder (the low account of its lines to ISS): ABC, PLN, ZER, CF* (rippling on), DF* (limit zero)
 *   H2     holder (the high account of its lines to ISS), transfer fee 2 %: ABC, FRZ
 *   H3/H4  holders with a zero balance of ABC
 *   ISS2   issuer without DefaultRipple (YYY): ISS and HOLD hold it
 *   HOLD and H2 also trust each other for MUT and MUU: HOLD owes 50 MUT, H2 owes 70 MUU
 *   ISS3   issuer that set DefaultRipple after its first line (LAT, holder HL): the "late" snapshots
 */

import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';

import { trustLineSide, trustLineWarning } from '../trustLineSide';

import cases from './fixtures/trustLineCases.json';

/* Helpers ==================================================================== */
type FixtureLine = (typeof cases.accounts)[number]['lines'][number];

const lsfLowReserve = 0x00010000;
const lsfHighReserve = 0x00020000;

const view = (network: string, snapshot: string, label: string) => {
    const found = cases.accounts.find((a) => a.network === network && a.snapshot === snapshot && a.label === label);
    if (!found) {
        throw new Error(`no fixture for ${network} ${snapshot} ${label}`);
    }
    return found;
};

const lineOf = (network: string, snapshot: string, label: string, currency: string, peer: string) => {
    const account = view(network, snapshot, label);
    const line = account.lines.find((l) => l.currency === currency && l.peer === peer);
    if (!line) {
        throw new Error(`no line ${currency}/${peer} for ${label}`);
    }
    return { account, line, parsed: RippleStateToTrustLine(line.state as any, account.address) };
};

// each line of each account, with the name of its case
const everyLine = cases.accounts.flatMap((account) =>
    account.lines.map((line) => ({
        name: `${account.network} ${account.snapshot}: ${account.label} sees ${line.currency}/${line.peer}`,
        account,
        line: line as FixtureLine,
        parsed: RippleStateToTrustLine(line.state as any, account.address),
    })),
);

// the token list shows a line when the own side of the account is not in the default state (the reserve flag)
const isShownInTheApp = (account: { address: string }, line: FixtureLine) =>
    (line.state.Flags & (line.state.HighLimit.issuer === account.address ? lsfHighReserve : lsfLowReserve)) !== 0;

// the check of the token list and the token sheet before issue 702
const warningBefore702 = (line: { no_ripple?: boolean; limit?: string }) =>
    !line.no_ripple || Number(line.limit) === 0;

/* Tests ==================================================================== */
describe('RippleStateToTrustLine: the line as the account sees it', () => {
    it('has every case of both networks', () => {
        expect(everyLine.length).toBeGreaterThan(100);
        expect(new Set(cases.accounts.map((a) => a.network))).toEqual(new Set(['xahau', 'xrpl']));
    });

    it.each(everyLine)('$name: the same values as account_lines of the ledger', ({ line, parsed }) => {
        const ledger = line.ledgerLine as any;

        expect(parsed.account).toBe(ledger.account);
        expect(parsed.currency).toBe(ledger.currency);
        // the sign too: below zero when the account owes
        expect(parsed.balance).toBe(ledger.balance);
        expect(parsed.limit).toBe(ledger.limit);
        expect(parsed.limit_peer).toBe(ledger.limit_peer);
        // rippled leaves a flag out when it is false
        expect(!!parsed.no_ripple).toBe(!!ledger.no_ripple);
        expect(!!parsed.no_ripple_peer).toBe(!!ledger.no_ripple_peer);
    });

    it('gives a balance below zero to the issuing side, as the high account and as the low account', () => {
        // ISS is the high account of its line to HOLD and the low account of its line to H2
        const toLow = lineOf('xahau', 'before', 'ISS', 'ABC', 'HOLD');
        const toHigh = lineOf('xahau', 'before', 'ISS', 'ABC', 'H2');

        expect(toLow.line.state.HighLimit.issuer).toBe(toLow.account.address);
        expect(toHigh.line.state.LowLimit.issuer).toBe(toHigh.account.address);
        expect(toLow.parsed.balance).toBe('-1234.56');
        expect(toHigh.parsed.balance).toBe('-1234.56');
    });

    it('gives the holder the same balance above zero, as the low account and as the high account', () => {
        expect(lineOf('xahau', 'before', 'HOLD', 'ABC', 'ISS').parsed.balance).toBe('1234.56');
        expect(lineOf('xahau', 'before', 'H2', 'ABC', 'ISS').parsed.balance).toBe('1234.56');
    });

    it('keeps a zero balance as it is, without a sign', () => {
        expect(lineOf('xahau', 'before', 'ISS', 'ABC', 'H3').parsed.balance).toBe('0');
        expect(lineOf('xahau', 'before', 'H3', 'ABC', 'ISS').parsed.balance).toBe('0');
    });

    describe('a locked amount (not on the test networks: made by hand)', () => {
        const entry = (balance: string, locked: string) =>
            ({
                Flags: 0,
                Balance: { currency: 'ABC', issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: balance },
                LockedBalance: { currency: 'ABC', issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: locked },
                LockCount: 1,
                LowLimit: { currency: 'ABC', issuer: 'rLow', value: '0' },
                HighLimit: { currency: 'ABC', issuer: 'rHigh', value: '0' },
            }) as any;

        it('is of the holding side: the low account holds', () => {
            expect(RippleStateToTrustLine(entry('100', '5'), 'rLow')).toMatchObject({
                balance: '100',
                locked_balance: '5',
            });
            const issuer = RippleStateToTrustLine(entry('100', '5'), 'rHigh');
            expect(issuer.balance).toBe('-100');
            expect(issuer.locked_balance).toBeUndefined();
        });

        it('is of the holding side: the high account holds', () => {
            expect(RippleStateToTrustLine(entry('-100', '-5'), 'rHigh')).toMatchObject({
                balance: '100',
                locked_balance: '5',
            });
            const issuer = RippleStateToTrustLine(entry('-100', '-5'), 'rLow');
            expect(issuer.balance).toBe('-100');
            expect(issuer.locked_balance).toBeUndefined();
        });
    });
});

/* eslint-disable max-len */
describe('trustLineSide / trustLineWarning: each case, from both sides', () => {
    type Expected = [string, string, string, string, string, 'holder' | 'issuer', 'rippling' | 'limit' | undefined, string];
    // network, snapshot, account, currency, other account, side, warning, the case
    const EXPECTED: Expected[] =
        [
            // the issuer
            ['xahau', 'before', 'ISS', 'ABC', 'HOLD', 'issuer', undefined, 'A: the case of issue 702 (issuer = high account)'],
            ['xahau', 'before', 'ISS', 'ABC', 'H2', 'issuer', undefined, 'A: the same, issuer = low account'],
            ['xahau', 'before', 'ISS', 'ABC', 'H3', 'issuer', undefined, 'I: a holder with a zero balance'],
            ['xahau', 'before', 'ISS', 'ABC', 'H4', 'issuer', undefined, 'I: a second holder with a zero balance'],
            ['xahau', 'before', 'ISS', 'FRZ', 'H2', 'issuer', undefined, 'E: a line that the issuer froze (rippling on)'],
            ['xahau', 'before', 'ISS', 'PLN', 'HOLD', 'issuer', undefined, 'A plain: own side in the default state'],
            ['xahau', 'before', 'ISS', 'CF2', 'HOLD', 'issuer', undefined, 'C from the issuer'],
            ['xahau', 'before', 'ISS', 'DF2', 'HOLD', 'issuer', undefined, 'D from the issuer (no limit on either side)'],
            ['xahau', 'before', 'ISS', 'ZER', 'HOLD', 'issuer', undefined, 'I: zero balance, own side in the default state'],
            ['xahau', 'before', 'ISS', 'YYY', 'ISS2', 'holder', undefined, 'F: the issuer of ABC holds YYY'],
            ['xahau', 'late-3-holder-changed-limit', 'ISS3', 'LAT', 'HL', 'issuer', undefined, 'DefaultRipple set late'],
            ['xahau', 'before', 'ISS2', 'YYY', 'HOLD', 'issuer', undefined, 'H: issuer without DefaultRipple'],
            // the holders
            ['xahau', 'before', 'HOLD', 'ABC', 'ISS', 'holder', undefined, 'B: the line of issue 702 from the holder'],
            ['xahau', 'before', 'H2', 'ABC', 'ISS', 'holder', undefined, 'B: holder = high account'],
            ['xahau', 'before', 'HOLD', 'PLN', 'ISS', 'holder', undefined, 'B: plain holder'],
            ['xahau', 'before', 'HOLD', 'CF2', 'ISS', 'holder', 'rippling', 'C: rippling on at the holder side'],
            ['xahau', 'before', 'HOLD', 'DF2', 'ISS', 'holder', 'limit', 'D: limit zero with a balance'],
            ['xahau', 'before', 'HOLD', 'ZER', 'ISS', 'holder', undefined, 'a limit and a zero balance'],
            ['xahau', 'before', 'H3', 'ABC', 'ISS', 'holder', undefined, 'I from the holder'],
            ['xahau', 'before', 'H2', 'FRZ', 'ISS', 'holder', undefined, 'E: frozen by the issuer'],
            ['xahau', 'before', 'HOLD', 'YYY', 'ISS2', 'holder', undefined, 'H: token of an issuer without DefaultRipple'],
            ['xahau', 'late-3-holder-changed-limit', 'HL', 'LAT', 'ISS3', 'holder', undefined, 'DefaultRipple set late'],
            // G: both accounts set a limit. The side that owes is the issuing side of that balance.
            ['xahau', 'before', 'HOLD', 'MUT', 'H2', 'issuer', undefined, 'G: owes 50'],
            ['xahau', 'before', 'H2', 'MUT', 'HOLD', 'holder', undefined, 'G: holds 50'],
            ['xahau', 'before', 'H2', 'MUU', 'HOLD', 'issuer', undefined, 'G: owes 70 (high account)'],
            ['xahau', 'before', 'HOLD', 'MUU', 'H2', 'holder', undefined, 'G: holds 70'],
            // after the Fix
            ['xahau', 'after-script-fixes', 'HOLD', 'CF1', 'ISS', 'holder', undefined, 'C after the Fix'],
            ['xahau', 'after-script-fixes', 'HOLD', 'DF1', 'ISS', 'holder', undefined, 'D after the Fix'],
            // XRPL Testnet: the same
            ['xrpl', 'before', 'ISS', 'ABC', 'HOLD', 'issuer', undefined, 'A'],
            ['xrpl', 'before', 'ISS', 'ABC', 'H2', 'issuer', undefined, 'A, issuer = low account'],
            ['xrpl', 'before', 'ISS', 'FRZ', 'H2', 'issuer', undefined, 'E, with a deep freeze'],
            ['xrpl', 'before', 'HOLD', 'ABC', 'ISS', 'holder', undefined, 'B'],
            ['xrpl', 'before', 'HOLD', 'CF1', 'ISS', 'holder', 'rippling', 'C'],
            ['xrpl', 'before', 'HOLD', 'DF1', 'ISS', 'holder', 'limit', 'D'],
            ['xrpl', 'before', 'H2', 'FRZ', 'ISS', 'holder', undefined, 'E: deep frozen by the issuer'],
            ['xrpl', 'after-script-fixes', 'HOLD', 'CF1', 'ISS', 'holder', undefined, 'C after the Fix'],
        ];

    /* eslint-enable max-len */

    it.each(EXPECTED)(
        '%s %s: %s sees %s/%s as %s, warning %s (%s)',
        (network, snapshot, label, currency, peer, side, warning) => {
            const { parsed } = lineOf(network, snapshot, label, currency, peer);

            expect(trustLineSide(parsed)).toBe(side);
            expect(trustLineWarning(parsed)).toBe(warning);
        },
    );

    it('the two accounts of a line with a balance are never on the same side', () => {
        const withBalance = everyLine.filter(({ parsed }) => Number(parsed.balance) !== 0);
        expect(withBalance.length).toBeGreaterThan(50);

        withBalance.forEach(({ account, line, parsed }) => {
            const other = cases.accounts.find(
                (a) => a.network === account.network && a.snapshot === account.snapshot && a.label === line.peer,
            );
            if (!other) {
                return;
            }
            const otherLine = other.lines.find((l) => l.currency === line.currency && l.peer === account.label)!;
            const otherParsed = RippleStateToTrustLine(otherLine.state as any, other.address);

            expect([trustLineSide(parsed), trustLineSide(otherParsed)].sort()).toEqual(['holder', 'issuer']);
        });
    });
});

describe('the holding side: nothing changes', () => {
    const held = everyLine.filter(({ parsed }) => Number(parsed.balance) > 0);
    const zeroWithOwnLimit = everyLine.filter(
        ({ parsed }) => Number(parsed.balance) === 0 && Number(parsed.limit) > 0,
    );

    it('has holder lines with and without a warning', () => {
        expect(held.length).toBeGreaterThan(40);
        expect(zeroWithOwnLimit.length).toBeGreaterThan(3);
        expect(held.filter(({ parsed }) => warningBefore702(parsed)).length).toBeGreaterThan(10);
        expect(held.filter(({ parsed }) => !warningBefore702(parsed)).length).toBeGreaterThan(10);
    });

    it.each([...held, ...zeroWithOwnLimit])('$name: the same warning as before', ({ parsed }) => {
        expect(trustLineSide(parsed)).toBe('holder');
        expect(!!trustLineWarning(parsed)).toBe(warningBefore702(parsed));
        // and the same one of the two
        if (trustLineWarning(parsed)) {
            expect(trustLineWarning(parsed)).toBe(!parsed.no_ripple ? 'rippling' : 'limit');
        }
    });
});

describe('the warning shows exactly where the Fix works', () => {
    it('has the Fix results of both networks', () => {
        expect(cases.fixes.filter((f) => f.result === 'tecNO_PERMISSION').length).toBeGreaterThanOrEqual(6);
        expect(cases.fixes.filter((f) => f.result === 'tesSUCCESS').length).toBeGreaterThanOrEqual(5);
        cases.fixes.forEach((fix) => {
            // the TrustSet of TokenSettingsOverlay.updateLineLimit
            expect(fix.LimitAmount.value).toBe('1000000000');
            expect(fix.Flags).toBe(131072);
        });
    });

    it.each(cases.fixes)('$network: the Fix of $account for $currency/$peer gave $result', (fix) => {
        const { parsed } = lineOf(fix.network, 'before', fix.account, fix.currency, fix.peer);
        const warning = trustLineWarning(parsed);

        if (fix.result === 'tecNO_PERMISSION') {
            // the ledger refuses the Fix: it must not be offered
            expect(trustLineSide(parsed)).toBe('issuer');
            expect(warning).toBeUndefined();
            // ... and before issue 702 it was offered
            expect(warningBefore702(parsed)).toBe(true);
        } else if (trustLineSide(parsed) === 'holder') {
            // the Fix of a holder: offered, and the ledger takes it
            expect(fix.result).toBe('tesSUCCESS');
            expect(warning).toBeDefined();
        } else {
            // The ledger takes this TrustSet from an issuer with a zero balance on the line, and the issuer
            // then trusts its own holder for 1,000,000,000: not a fix. No warning.
            expect(fix.result).toBe('tesSUCCESS');
            expect(Number(parsed.balance)).toBe(0);
            expect(warning).toBeUndefined();
        }
    });

    it('the Fix of the issuer with a zero balance left a limit of the issuer for its holder', () => {
        const { parsed } = lineOf('xahau', 'after-script-fixes', 'ISS', 'ABC', 'H4');
        expect(parsed.limit).toBe('1000000000');
    });

    it('no line with a balance below zero has a warning: the ledger refuses tfSetNoRipple there', () => {
        const owed = everyLine.filter(({ parsed }) => Number(parsed.balance) < 0);
        expect(owed.length).toBeGreaterThan(40);
        owed.forEach(({ parsed }) => expect(trustLineWarning(parsed)).toBeUndefined());
    });

    it('the lines that the app shows for the issuer of issue 702 had a warning before, and have none now', () => {
        const issuer = view('xahau', 'before', 'ISS');
        const shown = issuer.lines
            .filter((line) => isShownInTheApp(issuer, line as FixtureLine))
            .map((line) => ({ line, parsed: RippleStateToTrustLine(line.state as any, issuer.address) }));

        // ABC to HOLD, H2, H3, H4; FRZ to H2; and YYY, which the issuer holds
        expect(shown.map(({ line }) => `${line.currency}/${line.peer}`).sort()).toEqual([
            'ABC/H2', 'ABC/H3', 'ABC/H4', 'ABC/HOLD', 'FRZ/H2', 'YYY/ISS2',
        ]);
        shown
            .filter(({ line }) => line.currency !== 'YYY')
            .forEach(({ parsed }) => {
                expect(warningBefore702(parsed)).toBe(true);
                expect(trustLineWarning(parsed)).toBeUndefined();
            });
    });

    it('an issuer that sets DefaultRipple late gets the line in its list when the holder changes the line', () => {
        const shown = (snapshot: string) => {
            const issuer = view('xahau', snapshot, 'ISS3');
            return isShownInTheApp(issuer, issuer.lines[0] as FixtureLine);
        };
        expect(shown('late-1-no-default-ripple')).toBe(false);
        expect(shown('late-2-default-ripple-set')).toBe(false);
        expect(shown('late-3-holder-changed-limit')).toBe(true);
    });
});

describe('trustLineSide / trustLineWarning: values', () => {
    it('is the issuing side for a balance below zero, with any limits', () => {
        expect(trustLineSide({ balance: '-0.000000000000001', limit: '100', limit_peer: '0' })).toBe('issuer');
        expect(trustLineSide({ balance: -5, limit: 0, limit_peer: 0 })).toBe('issuer');
    });

    it('is the issuing side for a zero balance only when the other account alone set a limit', () => {
        expect(trustLineSide({ balance: '0', limit: '0', limit_peer: '10000' })).toBe('issuer');
        expect(trustLineSide({ balance: '0', limit: '5', limit_peer: '10000' })).toBe('holder');
        expect(trustLineSide({ balance: '0', limit: '5', limit_peer: '0' })).toBe('holder');
        // a line without limits and without a balance: as before, a line of a holder
        expect(trustLineSide({ balance: '0', limit: '0', limit_peer: '0' })).toBe('holder');
        expect(trustLineWarning({ balance: '0', limit: '0', limit_peer: '0', no_ripple: true })).toBe('limit');
    });

    it('is the holding side for a balance above zero, with any limits', () => {
        expect(trustLineSide({ balance: '0.000000000000001', limit: '0', limit_peer: '10000' })).toBe('holder');
        expect(trustLineSide({ balance: '25', limit: '0', limit_peer: '0' })).toBe('holder');
    });

    it('takes values that are not a number as the old check did', () => {
        // the row of an MPT: the limit of the other side is "<maximum>|<json>"
        const mpt = { balance: '0', limit: '100', limit_peer: '100|{"Flags":0}', no_ripple: true };
        expect(trustLineSide(mpt)).toBe('holder');
        expect(trustLineWarning(mpt)).toBeUndefined();
        expect(trustLineSide({})).toBe('holder');
        // no limit value: not zero for the old check (`Number(undefined) === 0` is false)
        expect(trustLineWarning({ balance: '1', no_ripple: true })).toBeUndefined();
        expect(trustLineWarning({ balance: '1', no_ripple: false })).toBe('rippling');
    });

    it('gives "rippling" before "limit", as the token sheet did', () => {
        expect(trustLineWarning({ balance: '1', limit: '0', no_ripple: false })).toBe('rippling');
        expect(trustLineWarning({ balance: '1', limit: '0', no_ripple: true })).toBe('limit');
        expect(trustLineWarning({ balance: '1', limit: '10', no_ripple: true })).toBeUndefined();
    });
});
