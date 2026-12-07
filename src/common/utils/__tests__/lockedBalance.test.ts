/**
 * A locked amount on a trust line (a token escrow on Xahau), with REAL ledger data (issue 718).
 *
 * fixtures/lockedBalanceCases.json: throwaway accounts on Xahau Testnet. The issuer ISS gave 100 ESC to two
 * holders; each holder then made a token escrow of 5 ESC. HL is the LOW account of its line to ISS, HH the HIGH
 * account. For each line: the RippleState entry (what the app reads) and the `account_lines` row of the ledger.
 */
import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';

import { spendableLineBalance } from '../trustLineSide';

import cases from './fixtures/lockedBalanceCases.json';

const accountOf = (label: string) => {
    const found = cases.accounts.find((a) => a.label === label);
    if (!found) {
        throw new Error(`no fixture for ${label}`);
    }
    return found;
};

const lineOf = (label: string, peer: string) => {
    const account = accountOf(label);
    const line = account.lines.find((l) => l.peer === peer);
    if (!line) {
        throw new Error(`no line ${label} -> ${peer}`);
    }
    return { account, line, parsed: RippleStateToTrustLine(line.state as any, account.address) };
};

describe('RippleStateToTrustLine with a locked amount (real escrow lines)', () => {
    it('has the holder once as the low and once as the high account of the line', () => {
        const low = lineOf('HL', 'ISS');
        const high = lineOf('HH', 'ISS');
        expect(low.line.state.LowLimit.issuer).toBe(low.account.address);
        expect(high.line.state.HighLimit.issuer).toBe(high.account.address);
        // the ledger keeps the locked amount as the low account sees it, as the balance
        expect(low.line.state.LockedBalance.value).toBe('5');
        expect(high.line.state.LockedBalance.value).toBe('-5');
        expect(cases.escrows).toHaveLength(2);
        expect(cases.escrows.every((escrow) => escrow.result === 'tesSUCCESS')).toBe(true);
    });

    it.each([['HL'], ['HH']])('holder %s: the same balance, locked amount and count as account_lines', (label) => {
        const { line, parsed } = lineOf(label, 'ISS');
        const ledger = line.ledgerLine as any;
        expect(parsed.account).toBe(ledger.account);
        expect(parsed.balance).toBe(ledger.balance);
        expect(parsed.locked_balance).toBe(ledger.locked_balance);
        expect(parsed.lock_count).toBe(ledger.lock_count);
        expect(parsed).toMatchObject({ balance: '100', locked_balance: '5', lock_count: 1 });
    });

    it.each([['HL'], ['HH']])('issuer to %s: the balance of account_lines, no locked amount of its own', (peer) => {
        const { line, parsed } = lineOf('ISS', peer);
        const ledger = line.ledgerLine as any;
        expect(parsed.balance).toBe(ledger.balance);
        expect(parsed.balance).toBe('-100');
        // account_lines gives the issuing side the locked amount of the HOLDER too ("5", no sign). The app keeps
        // it only for the holding side on purpose: it takes the locked amount out of the balance, and the issuing
        // side has nothing locked of its own (-100 - 5 would be wrong).
        expect(ledger.locked_balance).toBe('5');
        expect(parsed.locked_balance).toBeUndefined();
        expect(spendableLineBalance(parsed)).toBe('-100');
    });
});

describe('spendableLineBalance: the balance without the locked amount', () => {
    it.each([['HL'], ['HH']])('holder %s can spend 95 of its 100 ESC', (label) => {
        expect(spendableLineBalance(lineOf(label, 'ISS').parsed)).toBe('95');
    });

    it('keeps a line without a locked amount as the ledger gives it (no rounding)', () => {
        expect(spendableLineBalance({ balance: '1234.5678901234567' })).toBe('1234.5678901234567');
        expect(spendableLineBalance({ balance: '10', locked_balance: '0' })).toBe('10');
    });

    it('has no rounding of the difference', () => {
        expect(spendableLineBalance({ balance: '0.3', locked_balance: '0.1' })).toBe('0.2');
    });
});
