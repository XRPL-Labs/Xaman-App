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
 *
 * The later snapshots (issue 718):
 *   "auth-*"        IA = issuer with RequireAuth, HA = holder of AUT with quality values on its side; IA gave
 *                   the authorisation (in both snapshots; the second has a balance)
 *   "freeze-cases"  ISS froze FRZ of H2 (on XRPL Testnet a deep freeze too) and FZ0 of H5 (zero balance);
 *                   HOLD holds FRZ and is not frozen. `payments`: payments of FRZ in this state, by script.
 */

import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';

import {
    trustLineSide,
    trustLineWarning,
    isFrozenForPayment,
    canRemoveTrustLine,
    trustLineRemoveFlags,
    trustLineRemoveTransaction,
} from '../trustLineSide';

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
        // the settings of each side (issue 718)
        expect(parsed.freeze).toBe(!!ledger.freeze);
        expect(parsed.freeze_peer).toBe(!!ledger.freeze_peer);
        expect(parsed.authorized).toBe(!!ledger.authorized);
        expect(parsed.peer_authorized).toBe(!!ledger.peer_authorized);
        expect(parsed.quality_in).toBe(ledger.quality_in);
        expect(parsed.quality_out).toBe(ledger.quality_out);
    });

    it('reads low-side authorization, high-side qualities and a freeze from both sides', () => {
        const { line } = lineOf('xahau', 'before', 'ISS', 'ABC', 'HOLD');
        // A constructed combination on a real RippleState. LowAuth, LowFreeze and HighFreeze are set.
        const entry = { ...line.state, Flags: 0x00040000 | 0x00400000 | 0x00800000,
            LowQualityIn: 0, LowQualityOut: 0, HighQualityIn: 900000000, HighQualityOut: 1100000000 };
        const low = RippleStateToTrustLine(entry as any, entry.LowLimit.issuer);
        const high = RippleStateToTrustLine(entry as any, entry.HighLimit.issuer);
        expect(low).toMatchObject({ authorized: true, peer_authorized: false, freeze: true, freeze_peer: true,
            quality_in: 0, quality_out: 0 });
        expect(high).toMatchObject({ authorized: false, peer_authorized: true, freeze: true, freeze_peer: true,
            quality_in: 900000000, quality_out: 1100000000 });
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

describe('freeze, authorisation and quality of each side (issue 718)', () => {
    const allLines = everyLine;

    it('has frozen lines from both sides, as low and as high account, on both networks', () => {
        const frozen = allLines.filter(({ line }) => (line.ledgerLine as any).freeze);
        const frozenByPeer = allLines.filter(({ line }) => (line.ledgerLine as any).freeze_peer);

        expect(frozen.length).toBeGreaterThanOrEqual(6);
        expect(frozenByPeer.length).toBeGreaterThanOrEqual(6);
        expect(new Set(frozen.map(({ account }) => account.network))).toEqual(new Set(['xahau', 'xrpl']));
        // the issuer is the low account of its line to H2 and the high account of its line to H5
        const toHigh = lineOf('xahau', 'freeze-cases', 'ISS', 'FRZ', 'H2');
        const toLow = lineOf('xahau', 'freeze-cases', 'ISS', 'FZ0', 'H5');
        expect(toHigh.line.state.LowLimit.issuer).toBe(toHigh.account.address);
        expect(toLow.line.state.HighLimit.issuer).toBe(toLow.account.address);
        expect(toHigh.parsed).toMatchObject({ freeze: true, freeze_peer: false });
        expect(toLow.parsed).toMatchObject({ freeze: true, freeze_peer: false });
        expect(lineOf('xahau', 'freeze-cases', 'H2', 'FRZ', 'ISS').parsed).toMatchObject({
            freeze: false,
            freeze_peer: true,
        });
        expect(lineOf('xahau', 'freeze-cases', 'H5', 'FZ0', 'ISS').parsed).toMatchObject({
            freeze: false,
            freeze_peer: true,
        });
    });

    it('gives no freeze to a line that is not frozen: every other holder line', () => {
        const notFrozen = allLines.filter(
            ({ line }) => !(line.ledgerLine as any).freeze && !(line.ledgerLine as any).freeze_peer,
        );
        expect(notFrozen.length).toBeGreaterThan(130);
        notFrozen.forEach(({ parsed }) => {
            expect(parsed.freeze).toBe(false);
            expect(parsed.freeze_peer).toBe(false);
        });
        // the second holder of the frozen token is not frozen
        expect(lineOf('xahau', 'freeze-cases', 'HOLD', 'FRZ', 'ISS').parsed.freeze_peer).toBe(false);
    });

    it('gives the authorisation to the side that gave it', () => {
        // a line of an issuer without RequireAuth: no authorisation on either side
        expect(lineOf('xahau', 'before', 'ISS', 'ABC', 'HOLD').parsed).toMatchObject({
            authorized: false,
            peer_authorized: false,
        });
        expect(lineOf('xahau', 'before', 'HOLD', 'ABC', 'ISS').parsed).toMatchObject({
            authorized: false,
            peer_authorized: false,
        });
        expect(lineOf('xahau', 'auth-2-authorized', 'IA', 'AUT', 'HA').parsed).toMatchObject({
            authorized: true,
            peer_authorized: false,
        });
        expect(lineOf('xahau', 'auth-2-authorized', 'HA', 'AUT', 'IA').parsed).toMatchObject({
            authorized: false,
            peer_authorized: true,
        });
    });

    it('gives the quality values to the side that set them', () => {
        expect(lineOf('xahau', 'auth-2-authorized', 'HA', 'AUT', 'IA').parsed).toMatchObject({
            quality_in: 990000000,
            quality_out: 980000000,
        });
        expect(lineOf('xahau', 'auth-2-authorized', 'IA', 'AUT', 'HA').parsed).toMatchObject({
            quality_in: 0,
            quality_out: 0,
        });
    });
});

describe('a payment out of a frozen line (issue 718)', () => {
    const addressOf = (network: string, label: string) => view(network, 'freeze-cases', label).address;

    it('has the results of the ledger for both networks', () => {
        expect(cases.payments.length).toBeGreaterThanOrEqual(6);
        expect(cases.payments.filter((p) => p.result === 'tecPATH_DRY').length).toBeGreaterThanOrEqual(2);
        expect(cases.payments.filter((p) => p.result === 'tesSUCCESS').length).toBeGreaterThanOrEqual(3);
    });

    it.each(cases.payments)('$network: $from pays $currency to $to: $result', (payment) => {
        const { parsed } = lineOf(payment.network, 'freeze-cases', payment.from, payment.currency, payment.issuer);
        const refused = isFrozenForPayment(
            parsed,
            addressOf(payment.network, payment.issuer),
            addressOf(payment.network, payment.to),
        );

        if (refused) {
            // the app refuses: the ledger refuses this payment too (and takes the fee)
            expect(payment.result).toBe('tecPATH_DRY');
        } else if (parsed.freeze_peer) {
            // the line of the sender is frozen and the app lets it go: it goes to the issuer, the ledger takes it
            expect(payment.to).toBe(payment.issuer);
            expect(payment.result).toBe('tesSUCCESS');
        } else if (payment.result !== 'tesSUCCESS') {
            // The line of the sender is not frozen and the ledger still refuses: the line of the DESTINATION
            // has a deep freeze (XRPL Testnet). This check does not look at the destination.
            expect(payment.network).toBe('xrpl');
            const destination = lineOf(payment.network, 'freeze-cases', payment.to, payment.currency, payment.issuer);
            expect((destination.line.ledgerLine as any).deep_freeze_peer).toBe(true);
        }
    });

    it('refuses for the frozen holder and no one else', () => {
        const issuer = addressOf('xahau', 'ISS');
        const other = addressOf('xahau', 'HOLD');
        const frozen = lineOf('xahau', 'freeze-cases', 'H2', 'FRZ', 'ISS').parsed;
        const notFrozen = lineOf('xahau', 'freeze-cases', 'HOLD', 'FRZ', 'ISS').parsed;

        expect(isFrozenForPayment(frozen, issuer, other)).toBe(true);
        expect(isFrozenForPayment(frozen, issuer, issuer)).toBe(false);
        expect(isFrozenForPayment(notFrozen, issuer, addressOf('xahau', 'H2'))).toBe(false);
        // a line that the account itself froze (the issuer side) is not "frozen by the issuer"
        const ownFreeze = lineOf('xahau', 'freeze-cases', 'ISS', 'FRZ', 'H2').parsed;
        expect(isFrozenForPayment(ownFreeze, other, other)).toBe(false);
        // no line with a freeze by the other side but the two frozen ones
        everyLine
            .filter(({ parsed }) => parsed.freeze_peer)
            .forEach(({ line }) => expect(['FRZ', 'FZ0']).toContain(line.currency));
    });
});

describe('"Remove" (issue 718)', () => {
    const tfSetNoRipple = 131072;
    const tfClearNoRipple = 262144;
    const tfClearFreeze = 2097152;

    const removeOf = (line: any, defaultRipple: boolean) =>
        trustLineRemoveTransaction({ account: 'rAccount', currency: 'ABC', peer: 'rOther', defaultRipple, line });

    it('is offered for a holder as before: only without a balance (below 0.0001)', () => {
        expect(canRemoveTrustLine({ balance: '0', limit: '100', limit_peer: '0' })).toBe(true);
        expect(canRemoveTrustLine({ balance: '0.00009', limit: '100', limit_peer: '0' })).toBe(true);
        expect(canRemoveTrustLine({ balance: '0.0001', limit: '100', limit_peer: '0' })).toBe(false);
        expect(canRemoveTrustLine({ balance: '25', limit: '0', limit_peer: '0' })).toBe(false);
        // a holder line that the ISSUER froze: as before
        expect(canRemoveTrustLine(lineOf('xahau', 'freeze-cases', 'H5', 'FZ0', 'ISS').parsed)).toBe(true);
        expect(canRemoveTrustLine(lineOf('xahau', 'freeze-cases', 'H2', 'FRZ', 'ISS').parsed)).toBe(false);
        expect(canRemoveTrustLine(lineOf('xahau', 'before', 'HOLD', 'ZER', 'ISS').parsed)).toBe(true);
    });

    it('is not offered with a balance below zero', () => {
        expect(canRemoveTrustLine(lineOf('xahau', 'before', 'ISS', 'ABC', 'HOLD').parsed)).toBe(false);
        expect(canRemoveTrustLine({ balance: '-0.00001', limit: '0', limit_peer: '10' })).toBe(false);
    });

    describe('a line that the account itself froze: never, on whatever side', () => {
        it('the issuing side, zero balance, the holder has a limit', () => {
            const frozen = lineOf('xahau', 'freeze-cases', 'ISS', 'FZ0', 'H5').parsed;
            expect(frozen).toMatchObject({ balance: '0', limit: '0', limit_peer: '100', freeze: true });
            expect(trustLineSide(frozen)).toBe('issuer');
            expect(canRemoveTrustLine(frozen)).toBe(false);
            expect(removeOf(frozen, true)).toBeUndefined();
            // the same line without the freeze, and a zero balance line of the issuer that is not frozen
            expect(canRemoveTrustLine({ ...frozen, freeze: false })).toBe(true);
            expect(canRemoveTrustLine(lineOf('xahau', 'before', 'ISS', 'ABC', 'H3').parsed)).toBe(true);
        });

        it('the holder took its limit away: the line reads as a line of a holder, and stays frozen', () => {
            // the ledger: the issuer froze the line, then the holder set its limit to 0. The freeze keeps the line.
            const frozen = lineOf('xahau', 'freeze-holder-limit-0', 'ISS', 'FZ0', 'H5').parsed;
            expect(frozen).toMatchObject({ balance: '0', limit: '0', limit_peer: '0', freeze: true });
            // not the issuing side by the side rule ...
            expect(trustLineSide(frozen)).toBe('holder');
            // ... and still no Remove, and no TrustSet: it would lift the freeze and delete the line
            expect(canRemoveTrustLine(frozen)).toBe(false);
            expect(removeOf(frozen, true)).toBeUndefined();
            expect(removeOf(frozen, false)).toBeUndefined();
        });

        it('two accounts with a limit for each other, zero balance, own freeze', () => {
            const mutual = { balance: '0', limit: '500', limit_peer: '300', no_ripple: true, freeze: true };
            expect(trustLineSide(mutual)).toBe('holder');
            expect(canRemoveTrustLine(mutual)).toBe(false);
            expect(removeOf(mutual, false)).toBeUndefined();
            expect(canRemoveTrustLine({ ...mutual, freeze: false })).toBe(true);
        });

        it('a clear holder line (own limit, zero or dust balance) with an own freeze', () => {
            const holder = { balance: '0', limit: '100', limit_peer: '0', no_ripple: true, freeze: true };
            expect(trustLineSide(holder)).toBe('holder');
            expect(canRemoveTrustLine(holder)).toBe(false);
            expect(removeOf(holder, false)).toBeUndefined();
            expect(canRemoveTrustLine({ ...holder, balance: '0.00005' })).toBe(false);
        });

        it('no line of the fixture with an own freeze gets a Remove', () => {
            const ownFreeze = everyLine.filter(({ parsed }) => parsed.freeze);
            expect(ownFreeze.length).toBeGreaterThanOrEqual(7);
            ownFreeze.forEach(({ parsed }) => {
                expect(canRemoveTrustLine(parsed)).toBe(false);
                expect(removeOf(parsed, true)).toBeUndefined();
            });
        });
    });

    it('builds for a holder the same TrustSet as before: with tfClearFreeze', () => {
        expect(trustLineRemoveFlags({ defaultRipple: false, issuingSide: false })).toBe(tfSetNoRipple + tfClearFreeze);
        expect(trustLineRemoveFlags({ defaultRipple: true, issuingSide: false })).toBe(tfClearNoRipple + tfClearFreeze);
        const holder = lineOf('xahau', 'before', 'HOLD', 'ZER', 'ISS').parsed;
        expect(
            trustLineRemoveTransaction({
                account: 'rHolder',
                currency: 'ZER',
                peer: 'rIssuer',
                defaultRipple: false,
                line: holder,
            }),
        ).toEqual({
            TransactionType: 'TrustSet',
            Account: 'rHolder',
            LimitAmount: { currency: 'ZER', issuer: 'rIssuer', value: 0 },
            Flags: 2228224,
        });
        // a holder line that the issuer froze (not the account): the same TrustSet as before
        expect(removeOf(lineOf('xahau', 'freeze-cases', 'H5', 'FZ0', 'ISS').parsed, false)!.Flags).toBe(2228224);
    });

    it('builds from the issuing side a TrustSet without tfClearFreeze', () => {
        const issuing = lineOf('xahau', 'before', 'ISS', 'ABC', 'H3').parsed;
        expect(trustLineSide(issuing)).toBe('issuer');
        const transaction = trustLineRemoveTransaction({
            account: 'rIssuer',
            currency: 'ABC',
            peer: 'rHolder',
            defaultRipple: true,
            line: issuing,
        });

        expect(transaction).toEqual({
            TransactionType: 'TrustSet',
            Account: 'rIssuer',
            LimitAmount: { currency: 'ABC', issuer: 'rHolder', value: 0 },
            Flags: tfClearNoRipple,
        });
        // eslint-disable-next-line no-bitwise
        expect(transaction!.Flags & tfClearFreeze).toBe(0);
        expect(trustLineRemoveFlags({ defaultRipple: false, issuingSide: true })).toBe(tfSetNoRipple);
    });

    it('builds nothing for a line with a balance: the gate and the TrustSet read the same line', () => {
        expect(removeOf(lineOf('xahau', 'before', 'HOLD', 'ABC', 'ISS').parsed, false)).toBeUndefined();
        expect(removeOf(lineOf('xahau', 'before', 'ISS', 'ABC', 'HOLD').parsed, true)).toBeUndefined();
    });
});

describe('"Remove" resets the quality values of the own side (issue 718)', () => {
    // HA holds AUT of IA with quality values on its own side, and no balance yet
    const withQuality = lineOf('xahau', 'auth-1-not-authorized', 'HA', 'AUT', 'IA').parsed;

    it('the fixture line has quality values and can be removed', () => {
        expect(withQuality).toMatchObject({ balance: '0', quality_in: 990000000, quality_out: 980000000 });
        expect(canRemoveTrustLine(withQuality)).toBe(true);
    });

    it('sets QualityIn and QualityOut to 0, so that the own side is in the default state and the line can go', () => {
        const transaction = trustLineRemoveTransaction({
            account: 'rHolder', currency: 'AUT', peer: 'rIssuer', defaultRipple: false, line: withQuality,
        });
        expect(transaction).toEqual({
            TransactionType: 'TrustSet',
            Account: 'rHolder',
            LimitAmount: { currency: 'AUT', issuer: 'rIssuer', value: 0 },
            Flags: 2228224,
            QualityIn: 0,
            QualityOut: 0,
        });
    });

    it('sends only the quality field that the line has', () => {
        const onlyIn = trustLineRemoveTransaction({
            account: 'rHolder', currency: 'AUT', peer: 'rIssuer', defaultRipple: false,
            line: { ...withQuality, quality_out: 0 },
        });
        expect(onlyIn).toMatchObject({ QualityIn: 0 });
        expect(onlyIn).not.toHaveProperty('QualityOut');
    });

    it('builds the TrustSet of a line without quality values as before: no quality field', () => {
        const plain = trustLineRemoveTransaction({
            account: 'rHolder', currency: 'ZER', peer: 'rIssuer', defaultRipple: false,
            line: lineOf('xahau', 'before', 'HOLD', 'ZER', 'ISS').parsed,
        });
        expect(plain).not.toHaveProperty('QualityIn');
        expect(plain).not.toHaveProperty('QualityOut');
    });
});
