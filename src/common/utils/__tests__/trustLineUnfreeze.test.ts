/**
 * "Unfreeze" (issue 746): the rules, on what two test networks gave.
 *
 * fixtures/unfreezeCases.json: throwaway accounts on Xahau Testnet and on XRPL Testnet, by script. `steps`: each
 * transaction with the validated result of the ledger. `snapshots`: the RippleState entry of a line (what the
 * app reads) and its `account_lines` row (the reference), before and after a step.
 *
 *   CASE A  ISS froze its line to H1 (its side also has No Ripple and quality values; H1 has a limit of
 *           1234567.891). The unfreeze: the own limit as it is + tfClearFreeze.
 *   CASE B  the same line with a deep freeze on top: tfClearFreeze alone is refused; with tfClearDeepFreeze
 *           the ledger takes it.
 *   CASE C  ISS froze its line to H2 and has no other setting on it: with the unfreeze its side is in the
 *           default state again (the line leaves the list of the issuer).
 *   CASE D  H2, a holder, froze its own side of the line and lifts that freeze.
 *   CASE E  NF froze its line to H3 and then set No Freeze on the account: it can lift the freeze, and the
 *           ledger refuses a new one.
 *
 * fixtures/trustLineCases.json (issues 702 and 718): the lines of the "freeze-cases" snapshot.
 *
 * fixtures/freezeEffectCases.json: what a freeze does on each side of a line. Payments of 1 UNF between an
 * issuer and two holders, on the two test networks, by script, with the validated result of the ledger. The
 * texts of the dialog of "Unfreeze" say what this file shows.
 */

import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';
import { TrustSet } from '@common/libs/ledger/transactions';

import {
    isFrozenForPayment,
    canRemoveTrustLine,
    canUnfreezeTrustLine,
    trustLineUnfreezeFlags,
    trustLineUnfreezeTransaction,
    unfreezeDialogFacts,
} from '../trustLineSide';

import unfreezeCases from './fixtures/unfreezeCases.json';
import freezeEffectCases from './fixtures/freezeEffectCases.json';
import lineCases from './fixtures/trustLineCases.json';

/* Helpers ==================================================================== */
const tfSetNoRipple = 0x00020000;
const tfClearNoRipple = 0x00040000;
const tfSetfAuth = 0x00010000;
const tfSetFreeze = 0x00100000;
const tfClearFreeze = 0x00200000;
const tfSetDeepFreeze = 0x00400000;
const tfClearDeepFreeze = 0x00800000;

type NetworkName = keyof typeof unfreezeCases.networks;
const NETWORKS = Object.keys(unfreezeCases.networks) as NetworkName[];

const snapshot = (network: NetworkName, label: string) => {
    const found = (unfreezeCases.networks[network].snapshots as any)[label];
    if (!found) {
        throw new Error(`no snapshot ${label} on ${network}`);
    }
    return found as { who: string; peer: string; node: any; row: any };
};
const step = (network: NetworkName, note: string) => {
    const found = unfreezeCases.networks[network].steps.filter((s) => s.note === note);
    if (found.length !== 1) {
        throw new Error(`${found.length} steps "${note}" on ${network}`);
    }
    return found[0];
};
/** the line of a snapshot as its account sees it, and as the other account sees it */
const parsed = (network: NetworkName, label: string) => {
    const { who, peer, node } = snapshot(network, label);
    return { own: RippleStateToTrustLine(node, who), other: RippleStateToTrustLine(node, peer) };
};
/** the TrustSet that the app builds for the account of a snapshot */
const built = (network: NetworkName, label: string) => {
    const { who, peer } = snapshot(network, label);
    return trustLineUnfreezeTransaction({ account: who, currency: 'UNF', peer, line: parsed(network, label).own });
};
/** the fields of a recorded transaction that say what it does to the line */
const sent = (network: NetworkName, note: string) => {
    const { who, tx, result } = step(network, note);
    return { tx: { Account: who, ...tx }, result };
};
const withoutFreeze = (line: object) => {
    const rest: Record<string, unknown> = { ...line };
    ['freeze', 'freeze_peer', 'deep_freeze', 'deep_freeze_peer'].forEach((field) => delete rest[field]);
    return rest;
};

describe('the fixture', () => {
    it('has both test networks, each with a deep freeze in the ledger', () => {
        expect(NETWORKS.sort()).toEqual(['xahau', 'xrpl']);
        NETWORKS.forEach((network) => {
            expect(unfreezeCases.networks[network].deepFreezeAmendment).toEqual({ enabled: true, supported: true });
        });
    });

    it('has no seed and no account address: the accounts are labels', () => {
        const text = JSON.stringify(unfreezeCases);
        // the neutral issuer of a balance is the one address in a ledger entry
        expect(text.replace(/rrrrrrrrrrrrrrrrrrrrBZbvji/g, '')).not.toMatch(/\b[rs][1-9A-HJ-NP-Za-km-z]{24,34}\b/);
    });
});

/* The deep freeze of the parser ==================================================================== */
describe.each(NETWORKS)('RippleStateToTrustLine: freeze and deep freeze by side (%s)', (network) => {
    it('gives each snapshot the freeze and the deep freeze of its account_lines row', () => {
        const labels = Object.keys(unfreezeCases.networks[network].snapshots);
        expect(labels.length).toBe(12);
        labels.forEach((label) => {
            const { row } = snapshot(network, label);
            const { own } = parsed(network, label);
            expect([label, own.freeze, own.deep_freeze, own.freeze_peer, own.deep_freeze_peer]).toEqual([
                label,
                !!row.freeze,
                !!row.deep_freeze,
                !!row.freeze_peer,
                !!row.deep_freeze_peer,
            ]);
            // and the values that the unfreeze must not change
            expect(own).toMatchObject({
                balance: row.balance,
                limit: row.limit,
                limit_peer: row.limit_peer,
                no_ripple: !!row.no_ripple,
                no_ripple_peer: !!row.no_ripple_peer,
                quality_in: row.quality_in,
                quality_out: row.quality_out,
            });
        });
    });

    it('gives the deep freeze to the side that set it, as the low and as the high account', () => {
        const { who, node } = snapshot(network, 'B1-after-deep-freeze-try');
        const { own, other } = parsed(network, 'B1-after-deep-freeze-try');
        expect(own).toMatchObject({ freeze: true, deep_freeze: true, freeze_peer: false, deep_freeze_peer: false });
        expect(other).toMatchObject({ freeze: false, deep_freeze: false, freeze_peer: true, deep_freeze_peer: true });
        // the issuer is the low account of this line on one network and the high account on the other
        const isLow = node.LowLimit.issuer === who;
        // eslint-disable-next-line no-bitwise
        expect(node.Flags & (isLow ? 0x02000000 : 0x04000000)).not.toBe(0);
        // eslint-disable-next-line no-bitwise
        expect(node.Flags & (isLow ? 0x04000000 : 0x02000000)).toBe(0);
    });

    it('covers the issuer as the low and as the high account over the two networks', () => {
        const sides = NETWORKS.map((name) => {
            const { who, node } = snapshot(name, 'A1-frozen');
            return node.LowLimit.issuer === who ? 'low' : 'high';
        });
        expect(sides.sort()).toEqual(['high', 'low']);
    });
});

/* Which lines ==================================================================== */
describe('canUnfreezeTrustLine: which lines get "Unfreeze"', () => {
    it('only a line with an own freeze', () => {
        expect(canUnfreezeTrustLine({ freeze: true })).toBe(true);
        expect(canUnfreezeTrustLine({ freeze: true, deep_freeze: true })).toBe(true);
        expect(canUnfreezeTrustLine({ freeze: false })).toBe(false);
        expect(canUnfreezeTrustLine({})).toBe(false);
        // a freeze of the other account is not one that this account can lift
        expect(canUnfreezeTrustLine({ freeze: false, freeze_peer: true } as any)).toBe(false);
        expect(canUnfreezeTrustLine({ freeze: false, freeze_peer: true, deep_freeze_peer: true } as any)).toBe(false);
    });

    it.each(NETWORKS)('each snapshot of %s: yes for the account that froze, no for the other account', (network) => {
        const expected: Record<string, boolean> = {
            'A1-frozen': true,
            'A2-unfrozen': false,
            'B1-after-deep-freeze-try': true,
            'B2-after-clear-freeze-alone': true,
            'B3-after-clear-both': false,
            'C1-frozen': true,
            'C2-unfrozen': false,
            'D1-holder-froze': true,
            'D2-holder-unfroze': false,
            'E1-frozen-no-freeze-account': true,
            'E2-after-unfreeze': false,
            'E3-after-freeze-again-try': false,
        };
        Object.entries(expected).forEach(([label, own]) => {
            const lines = parsed(network, label);
            expect([label, canUnfreezeTrustLine(lines.own)]).toEqual([label, own]);
            // none of these lines has a freeze of both accounts
            expect([label, canUnfreezeTrustLine(lines.other)]).toEqual([label, false]);
        });
    });

    it('the lines of issue 718: only the issuer of the two frozen lines, on both networks', () => {
        const frozenByAccount: string[] = [];
        lineCases.accounts
            .filter((account) => account.snapshot === 'freeze-cases')
            .forEach((account) => {
                account.lines.forEach((line) => {
                    const own = RippleStateToTrustLine(line.state as any, account.address);
                    expect(canUnfreezeTrustLine(own)).toBe(!!(line.ledgerLine as any).freeze);
                    if (canUnfreezeTrustLine(own)) {
                        frozenByAccount.push(`${account.network} ${account.label} ${line.currency} ${line.peer}`);
                        // "Remove" and "Unfreeze" are never both there
                        expect(canRemoveTrustLine(own)).toBe(false);
                    }
                });
            });
        expect(frozenByAccount.sort()).toEqual([
            'xahau ISS FRZ H2',
            'xahau ISS FZ0 H5',
            'xrpl ISS FRZ H2',
            'xrpl ISS FZ0 H5',
        ]);
    });
});

/* The transaction ==================================================================== */
describe('trustLineUnfreezeTransaction: the TrustSet', () => {
    it('has the own limit as the ledger gives it and tfClearFreeze, and no other field', () => {
        expect(
            trustLineUnfreezeTransaction({
                account: 'rAccount',
                currency: 'USD',
                peer: 'rPeer',
                line: { limit: '1234567.891', freeze: true, deep_freeze: false },
            }),
        ).toEqual({
            TransactionType: 'TrustSet',
            Account: 'rAccount',
            LimitAmount: { currency: 'USD', issuer: 'rPeer', value: '1234567.891' },
            Flags: tfClearFreeze,
        });
    });

    it('keeps the text of the limit: no rounding, no other notation', () => {
        ['0', '1000000000', '0.000000000000001', '9999999999999999e80', '1e-81', '123456789.1234567'].forEach(
            (limit) => {
                const transaction = trustLineUnfreezeTransaction({
                    account: 'rAccount',
                    currency: 'USD',
                    peer: 'rPeer',
                    line: { limit, freeze: true },
                });
                expect(transaction?.LimitAmount.value).toBe(limit);
            },
        );
    });

    it('never has a flag that sets a freeze or changes No Ripple or the authorisation', () => {
        [
            { freeze: true },
            { freeze: true, deep_freeze: true },
            { freeze: true, deep_freeze: false, freeze_peer: true, deep_freeze_peer: true, no_ripple: true },
        ].forEach((line) => {
            const flags = trustLineUnfreezeFlags(line);
            // eslint-disable-next-line no-bitwise
            expect(flags & (tfSetFreeze | tfSetDeepFreeze | tfSetNoRipple | tfClearNoRipple | tfSetfAuth)).toBe(0);
            // eslint-disable-next-line no-bitwise
            expect(flags & tfClearFreeze).toBe(tfClearFreeze);
        });
        expect(trustLineUnfreezeFlags({})).toBe(tfClearFreeze);
        expect(trustLineUnfreezeFlags({ deep_freeze: false })).toBe(tfClearFreeze);
        // eslint-disable-next-line no-bitwise
        expect(trustLineUnfreezeFlags({ deep_freeze: true })).toBe(tfClearFreeze | tfClearDeepFreeze);
        // a deep freeze of the other account is not lifted by this account
        expect(trustLineUnfreezeFlags({ deep_freeze: false, deep_freeze_peer: true } as any)).toBe(tfClearFreeze);
    });

    it('builds nothing for a line with no own freeze: the gate and the TrustSet read the same line', () => {
        const base = { account: 'rAccount', currency: 'USD', peer: 'rPeer' };
        expect(trustLineUnfreezeTransaction({ ...base, line: { limit: '10', freeze: false } })).toBeUndefined();
        expect(trustLineUnfreezeTransaction({ ...base, line: { limit: '10' } })).toBeUndefined();
        expect(
            trustLineUnfreezeTransaction({ ...base, line: { limit: '10', freeze: false, freeze_peer: true } as any }),
        ).toBeUndefined();
    });

    it('builds nothing without a limit to keep (a TrustSet would set a limit that the account did not choose)', () => {
        const base = { account: 'rAccount', currency: 'USD', peer: 'rPeer' };
        expect(trustLineUnfreezeTransaction({ ...base, line: { freeze: true } })).toBeUndefined();
        expect(trustLineUnfreezeTransaction({ ...base, line: { limit: '', freeze: true } })).toBeUndefined();
        expect(trustLineUnfreezeTransaction({ ...base, line: { limit: 'abc', freeze: true } })).toBeUndefined();
        // a number is taken as its text
        expect(
            trustLineUnfreezeTransaction({ ...base, line: { limit: 0, freeze: true } })?.LimitAmount.value,
        ).toBe('0');
    });

    it('goes to the signing flow as it is: the transaction class adds and drops no field', () => {
        const json = trustLineUnfreezeTransaction({
            account: 'rrrrrrrrrrrrrrrrrrrrrhoLvTp',
            currency: 'USD',
            peer: 'rrrrrrrrrrrrrrrrrrrrBZbvji',
            line: { limit: '1234567.891', freeze: true, deep_freeze: true },
        })!;
        const forSigning = new TrustSet(json).JsonForSigning;
        expect(forSigning).toMatchObject({
            TransactionType: 'TrustSet',
            Account: 'rrrrrrrrrrrrrrrrrrrrrhoLvTp',
            LimitAmount: { currency: 'USD', issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: '1234567.891' },
            // eslint-disable-next-line no-bitwise
            Flags: tfClearFreeze | tfClearDeepFreeze,
        });
        expect(forSigning).not.toHaveProperty('QualityIn');
        expect(forSigning).not.toHaveProperty('QualityOut');
    });
});

/* What the ledger did with it ==================================================================== */
describe.each(NETWORKS)('the TrustSet of "Unfreeze" on %s: what the ledger did with it', (network) => {
    it.each([
        ['A1-frozen', 'CASE A unfreeze (tfClearFreeze, own limit)', 'A2-unfrozen'],
        ['C1-frozen', 'CASE C unfreeze', 'C2-unfrozen'],
        ['D1-holder-froze', 'CASE D the holder unfreezes', 'D2-holder-unfroze'],
        ['E1-frozen-no-freeze-account', 'CASE E unfreeze by a No Freeze account', 'E2-after-unfreeze'],
        ['B2-after-clear-freeze-alone', 'CASE B tfClearFreeze + tfClearDeepFreeze', 'B3-after-clear-both'],
    ])('%s: the app builds what the ledger took, and only the freeze changed', (before, note, after) => {
        const recorded = sent(network, note);
        // what the app builds from the line before = what the script sent
        expect(built(network, before)).toEqual(recorded.tx);
        expect(recorded.result).toBe('tesSUCCESS');

        const lineBefore = parsed(network, before);
        const lineAfter = parsed(network, after);
        expect(lineBefore.own.freeze).toBe(true);
        expect(lineAfter.own).toMatchObject({ freeze: false, deep_freeze: false });
        // limit, limit of the other account, balance, No Ripple, authorisation, quality: as before
        expect(withoutFreeze(lineAfter.own)).toEqual(withoutFreeze(lineBefore.own));
        expect(withoutFreeze(lineAfter.other)).toEqual(withoutFreeze(lineBefore.other));
        // nothing left to lift
        expect(built(network, after)).toBeUndefined();
    });

    it('CASE A: the line had a limit of the holder, No Ripple and quality values, and still has them', () => {
        const { own, other } = parsed(network, 'A2-unfrozen');
        expect(own).toMatchObject({
            balance: '-10',
            limit: '0',
            limit_peer: '1234567.891',
            no_ripple: true,
            quality_in: 990000000,
            quality_out: 980000000,
        });
        expect(other).toMatchObject({ balance: '10', limit: '1234567.891', no_ripple: true });
    });

    it('CASE B: the ledger refuses tfClearFreeze alone on a deep frozen line, and the app does not build that', () => {
        const alone = sent(network, 'CASE B tfClearFreeze alone on a deep frozen line');
        expect(alone.tx.Flags).toBe(tfClearFreeze);
        expect(alone.result).toBe('tecNO_PERMISSION');
        // the line is as it was
        expect(parsed(network, 'B2-after-clear-freeze-alone')).toEqual(parsed(network, 'B1-after-deep-freeze-try'));

        const transaction = built(network, 'B1-after-deep-freeze-try');
        // eslint-disable-next-line no-bitwise
        expect(transaction?.Flags).toBe(tfClearFreeze | tfClearDeepFreeze);
        expect(transaction).not.toEqual(alone.tx);
    });

    it('CASE C: with the unfreeze the side of the issuer is in the default state (no reserve of the issuer)', () => {
        const reserveOf = (label: string) => {
            const { who, node } = snapshot(network, label);
            // eslint-disable-next-line no-bitwise
            return (node.Flags & (node.LowLimit.issuer === who ? 0x00010000 : 0x00020000)) !== 0;
        };
        expect(reserveOf('C1-frozen')).toBe(true);
        expect(reserveOf('C2-unfrozen')).toBe(false);
        // CASE A: the other settings of the issuer keep the line in its list
        expect(reserveOf('A2-unfrozen')).toBe(true);
    });

    it('CASE D: a holder that froze its own side keeps its limit', () => {
        expect(built(network, 'D1-holder-froze')?.LimitAmount).toEqual({
            currency: 'UNF',
            issuer: 'ISS',
            value: '1000',
        });
        expect(parsed(network, 'D2-holder-unfroze').own).toMatchObject({ limit: '1000', balance: '5', freeze: false });
    });

    it('CASE E: an account with No Freeze lifts its freeze; the ledger refuses a new freeze', () => {
        expect(step(network, 'CASE E No Freeze with a frozen line').result).toBe('tesSUCCESS');
        expect(sent(network, 'CASE E unfreeze by a No Freeze account').result).toBe('tesSUCCESS');
        const again = sent(network, 'CASE E freeze again by a No Freeze account');
        expect(again.tx.Flags).toBe(tfSetFreeze);
        expect(again.result).toBe('tecNO_PERMISSION');
        expect(parsed(network, 'E3-after-freeze-again-try').own.freeze).toBe(false);
    });
});

/* The send flow and Remove ==================================================================== */
describe.each(NETWORKS)('the frozen branch of the send flow and "Remove" stay right (%s)', (network) => {
    it('the holder of a frozen line is refused for a payment to another account, before and not after', () => {
        // CASE A and CASE C: `other` is the holder, `who` of the snapshot the issuer
        [
            ['A1-frozen', 'A2-unfrozen'],
            ['B1-after-deep-freeze-try', 'B3-after-clear-both'],
            ['C1-frozen', 'C2-unfrozen'],
            ['E1-frozen-no-freeze-account', 'E2-after-unfreeze'],
        ].forEach(([before, after]) => {
            const issuer = snapshot(network, before).who;
            const holderBefore = parsed(network, before).other;
            const holderAfter = parsed(network, after).other;
            expect(holderBefore.freeze_peer).toBe(true);
            expect(isFrozenForPayment(holderBefore, issuer, 'rSomeOtherAccount')).toBe(true);
            // to the issuer itself: never refused
            expect(isFrozenForPayment(holderBefore, issuer, issuer)).toBe(false);
            expect(holderAfter.freeze_peer).toBe(false);
            expect(isFrozenForPayment(holderAfter, issuer, 'rSomeOtherAccount')).toBe(false);
        });
    });

    it('the account that froze the line is not refused by that check: it is not a freeze of the issuer', () => {
        const { own } = parsed(network, 'A1-frozen');
        expect(isFrozenForPayment(own, 'H1', 'rSomeOtherAccount')).toBe(false);
    });

    it('"Remove": not on the frozen line, and after the unfreeze by its own rules', () => {
        // CASE A and C: the issuer owes a balance: no Remove before, none after
        expect(canRemoveTrustLine(parsed(network, 'A1-frozen').own)).toBe(false);
        expect(canRemoveTrustLine(parsed(network, 'A2-unfrozen').own)).toBe(false);
        // a line without a balance: the freeze was the one thing in the way
        const zero = { ...parsed(network, 'A1-frozen').own, balance: '0' };
        expect(canRemoveTrustLine(zero)).toBe(false);
        expect(canRemoveTrustLine({ ...zero, freeze: false, deep_freeze: false })).toBe(true);
    });
});

/* What the dialog tells ==================================================================== */
describe.each(NETWORKS)('the facts of the dialog of "Unfreeze" on %s', (network) => {
    it.each([
        // the side of the account that froze, and whether a deep freeze of that account goes with it
        ['A1-frozen', { side: 'issuer', deepFreeze: false }],
        ['B1-after-deep-freeze-try', { side: 'issuer', deepFreeze: true }],
        ['B2-after-clear-freeze-alone', { side: 'issuer', deepFreeze: true }],
        ['C1-frozen', { side: 'issuer', deepFreeze: false }],
        ['D1-holder-froze', { side: 'holder', deepFreeze: false }],
        ['E1-frozen-no-freeze-account', { side: 'issuer', deepFreeze: false }],
    ])('%s: %o', (label, facts) => {
        const { own } = parsed(network, label);
        expect(canUnfreezeTrustLine(own)).toBe(true);
        expect(unfreezeDialogFacts(own)).toEqual(facts);
    });

    it('a deep freeze of the other account is not a fact of the dialog of this account', () => {
        const { other } = parsed(network, 'B1-after-deep-freeze-try');
        expect(other.deep_freeze_peer).toBe(true);
        expect(unfreezeDialogFacts(other)).toEqual({ side: 'holder', deepFreeze: false });
    });

    it('the dialog and the TrustSet read the same fact: a deep freeze in the one is the flag in the other', () => {
        Object.keys(unfreezeCases.networks[network].snapshots).forEach((label) => {
            const { own } = parsed(network, label);
            if (!canUnfreezeTrustLine(own)) return;
            // eslint-disable-next-line no-bitwise
            expect((trustLineUnfreezeFlags(own) & tfClearDeepFreeze) !== 0).toBe(unfreezeDialogFacts(own).deepFreeze);
        });
    });
});

/* What a freeze does, by side ==================================================================== */
// The texts of the dialog (asset.unfreezeExplanation…) say this. The results are those of the ledger.
describe.each(Object.keys(freezeEffectCases.networks) as (keyof typeof freezeEffectCases.networks)[])(
    'what a freeze does on %s (the validated results of payments of the token)',
    (network) => {
        const effect = freezeEffectCases.networks[network];
        const OK = 'tesSUCCESS';
        const NO = 'tecPATH_DRY';

        it('no freeze, before and after: every payment gets through', () => {
            [effect.noFreeze, effect.noFreezeAgain].forEach((results) => {
                expect(Object.values(results)).toEqual([OK, OK, OK, OK]);
            });
        });

        it('a freeze by the issuer: the holder can send only back to the issuer (unfreezeExplanation)', () => {
            expect(effect.freezeByIssuer).toEqual({
                holderSendsToOtherHolder: NO,
                holderReceivesFromOtherHolder: OK,
                issuerSendsToHolder: OK,
                holderSendsToIssuer: OK,
            });
        });

        it('a deep freeze by the issuer: no receipt from other accounts either (unfreezeExplanationDeepFreeze)', () => {
            expect(effect.deepFreezeByIssuer).toEqual({
                holderSendsToOtherHolder: NO,
                holderReceivesFromOtherHolder: NO,
                // the issuer itself can still send to the holder
                issuerSendsToHolder: OK,
                holderSendsToIssuer: OK,
            });
        });

        it('a freeze by the holder: it receives only from the issuer (unfreezeExplanationHolder)', () => {
            expect(effect.freezeByHolder).toEqual({
                // not the effect of a freeze by the issuer: the holder can still send
                holderSendsToOtherHolder: OK,
                holderReceivesFromOtherHolder: NO,
                issuerSendsToHolder: OK,
                holderSendsToIssuer: OK,
            });
        });

        it('a deep freeze by the holder: no send to other accounts either (…DeepFreezeHolder)', () => {
            expect(effect.deepFreezeByHolder).toEqual({
                holderSendsToOtherHolder: NO,
                holderReceivesFromOtherHolder: NO,
                issuerSendsToHolder: OK,
                holderSendsToIssuer: OK,
            });
        });
    },
);

it('the two test networks gave the same results', () => {
    expect(freezeEffectCases.networks.xahau).toEqual(freezeEffectCases.networks.xrpl);
});
