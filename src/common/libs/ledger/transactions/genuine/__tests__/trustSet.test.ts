/* eslint-disable max-len */

import Localize from '@locale';

import { MutationsMixin } from '@common/libs/ledger/mixin';

import { TrustSet, TrustSetInfo } from '../TrustSet';
import trustSetTemplate from './fixtures/TrustSetTx.json';
import realCases from '../../__tests__/fixtures/TrustSetThirdPartyCases.json';

jest.mock('@services/NetworkService');

describe('TrustSet tx', () => {
    describe('Class', () => {
        it('Should set tx type if not set', () => {
            const instance = new TrustSet();
            expect(instance.TransactionType).toBe('TrustSet');
            expect(instance.Type).toBe('TrustSet');
        });

        it('Should return right parsed values', () => {
            const { tx, meta }: any = trustSetTemplate;
            const instance = new TrustSet(tx, meta);

            expect(instance.Currency).toBe('CNY');
            expect(instance.Issuer).toBe('razqQKzJRdB4UxFPWf5NEpEG3WMkmwgcXA');
            expect(instance.Limit).toBe(1000000000);
            expect(instance.QualityIn).toBe(1);
            expect(instance.QualityOut).toBe(1);
        });

        it('Should set/get fields', () => {
            const instance = new TrustSet();

            instance.LimitAmount = {
                currency: 'USD',
                issuer: 'rrrrrrrrrrrrrrrrrrrrbzbvji',
                value: '100',
            };

            expect(instance.Currency).toBe('USD');
            expect(instance.Issuer).toBe('rrrrrrrrrrrrrrrrrrrrbzbvji');
            expect(instance.Limit).toBe(100);
        });
    });

    describe('Info', () => {
        const { tx, meta }: any = trustSetTemplate;
        const Mixed = MutationsMixin(TrustSet);
        const instance = new Mixed(tx, meta);
        const info = new TrustSetInfo(instance, { address: tx.Account } as any);

        describe('generateDescription()', () => {
            it('should return the expected description', () => {
                const expectedDescription =
                    'It establishes 1000000000 as the maximum amount of CNY from razqQKzJRdB4UxFPWf5NEpEG3WMkmwgcXA that rhr8s3nSVJUFwkApgLP32XyYQXZ28Xphfc is willing to hold.';

                expect(info.generateDescription()).toEqual(expectedDescription);
            });
        });

        describe('getEventsLabel()', () => {
            it('should return the expected label', () => {
                expect(info.getEventsLabel()).toEqual(Localize.t('events.addedATrustLine'));
            });
        });

        // issue 804: a sign request is not on the ledger yet, so there is no result to read. The label is then
        // from the lines of the account: a limit for a token without a line adds the token.
        describe('getEventsLabel() of a transaction that is not on the ledger yet', () => {
            const line = { currency: { issuer: tx.LimitAmount.issuer, currencyCode: tx.LimitAmount.currency } };
            const label = (json: any, lines?: any[]) =>
                new TrustSetInfo(new Mixed(json), { address: tx.Account, lines } as any).getEventsLabel();

            it('adds the token when the account has no line for it', () => {
                expect(label(tx, [])).toEqual(Localize.t('events.addATrustLine'));
            });

            it('no lines to look in (no details of the account on this network yet): the label as it was', () => {
                expect(label(tx, undefined)).toEqual(Localize.t('events.updatedATrustLine'));
                expect(label(tx, null as any)).toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('the code in its 40 character form is the same token as the line of the account', () => {
                // "CNY" as 40 hex characters: the ledger format signs it as CNY
                const hex = '000000000000000000000000434E590000000000';
                const asHex = { ...tx, LimitAmount: { ...tx.LimitAmount, currency: hex } };
                expect(label(asHex, [line])).toEqual(Localize.t('events.updatedATrustLine'));
                expect(label(asHex, [])).toEqual(Localize.t('events.addATrustLine'));
                // and the other way: the line has the hex form
                const hexLine = { currency: { issuer: tx.LimitAmount.issuer, currencyCode: hex.toLowerCase() } };
                expect(label(tx, [hexLine])).toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('an inner transaction of a Batch without meta is no sign request: the label as it was', () => {
                // eslint-disable-next-line no-bitwise
                const inner = { ...tx, Flags: (0x40000000 | 0x00020000) >>> 0 };
                expect(label(inner, [])).toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('a line of another issuer or another code is not the line of this token', () => {
                const otherIssuer = { currency: { issuer: tx.Account, currencyCode: tx.LimitAmount.currency } };
                const otherCode = { currency: { issuer: tx.LimitAmount.issuer, currencyCode: 'ABC' } };
                expect(label(tx, [otherIssuer, otherCode])).toEqual(Localize.t('events.addATrustLine'));
            });

            it('changes the token when the account has the line', () => {
                expect(label(tx, [line])).toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('a limit of zero adds no token', () => {
                const zero = { ...tx, LimitAmount: { ...tx.LimitAmount, value: '0' } };
                expect(label(zero, [])).toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('lines that can not be read: the label as it was', () => {
                const account = { address: tx.Account };
                Object.defineProperty(account, 'lines', { get: () => { throw new Error('no store'); } });
                expect(new TrustSetInfo(new Mixed(tx), account as any).getEventsLabel())
                    .toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('reads the result when the ledger has the transaction (the answer without meta is not kept)', () => {
                const signed: any = new Mixed(tx);
                const signedInfo = new TrustSetInfo(signed, { address: tx.Account, lines: [] } as any);
                expect(signedInfo.getEventsLabel()).toEqual(Localize.t('events.addATrustLine'));
                expect(signed.OwnerCountChange(tx.Account)).toBeUndefined();
                // what `verify` does after the ledger took the transaction
                signed._meta = meta;
                expect(signed.OwnerCountChange(tx.Account)).toBeDefined();
                expect(signedInfo.getEventsLabel()).toEqual(Localize.t('events.addedATrustLine'));
            });

            it('the balance change and the hook executions are also read again with the meta', () => {
                const signed: any = new Mixed(tx);
                const before = signed.BalanceChange(tx.Account);
                // the same answer while the meta is the same (callers compare it)
                expect(signed.BalanceChange(tx.Account)).toBe(before);
                expect(signed.HookExecution()).toEqual([]);
                const executions = [{ HookExecution: { HookAccount: tx.Account, HookReturnString: '' } }];
                signed._meta = { ...meta, HookExecutions: executions };
                expect(signed.BalanceChange(tx.Account)).not.toBe(before);
                expect(signed.HookExecution()).toHaveLength(1);
            });

            it('a transaction with meta and no owner count change: the label as it was, also without a line', () => {
                const noOwnerChange = new Mixed(tx, { TransactionResult: 'tesSUCCESS', AffectedNodes: [] } as any);
                expect(new TrustSetInfo(noOwnerChange, { address: tx.Account, lines: [] } as any).getEventsLabel())
                    .toEqual(Localize.t('events.updatedATrustLine'));
            });
        });

        // One object less for the account is not always a token less. The result of the ledger tells it:
        //   the ledger deleted the line                                        → removed
        //   the sender gave up its limit, the line stays for the other side    → removed (the token is gone for it)
        //   another change of a line that stays (an issuer that only clears No Ripple on its side, a Ticket
        //   that the transaction used)                                         → updated
        describe('a transaction that lowers the owner count of the account', () => {
            const ISSUER = 'rhr8s3nSVJUFwkApgLP32XyYQXZ28Xphfc';
            const HOLDER = 'razqQKzJRdB4UxFPWf5NEpEG3WMkmwgcXA';
            const trustSet = (Account: string, peer: string, value: string, more: object = {}) => ({
                TransactionType: 'TrustSet',
                Account,
                LimitAmount: { currency: 'USD', issuer: peer, value },
                ...more,
            });
            const limit = (issuer: string, value: string) => ({ currency: 'USD', issuer, value });
            const balance = (value: string) => ({ currency: 'USD', issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value });
            const ownerCountDown = (Account: string) => ({
                ModifiedNode: {
                    LedgerEntryType: 'AccountRoot',
                    LedgerIndex: '7A5C344F34A4F509CA0F211A23B076D9153061ABE9A4CF1C68D359EC7E9443D4',
                    PreviousFields: { Sequence: 10, OwnerCount: 2, Balance: '31000000' },
                    FinalFields: { Flags: 0, Sequence: 11, OwnerCount: 1, Balance: '30999988', Account },
                },
            });
            const lineNode = (diffType: string, fields: object) => ({
                [diffType]: {
                    LedgerEntryType: 'RippleState',
                    LedgerIndex: '5DCC9786FDDEC880D7D60FAF0218BB3A534257E2D5F4247DB1CEACF136EE62C5',
                    ...fields,
                },
            });
            const ticketUsed = {
                DeletedNode: {
                    LedgerEntryType: 'Ticket',
                    LedgerIndex: 'B5893F42A404E7E9D720AD5453F0856F2496C3F895667634AC5D353092E06A02',
                    FinalFields: { Account: HOLDER, Flags: 0, OwnerNode: '0', TicketSequence: 7 },
                },
            };
            const infoOf = (json: any, nodes: any[]) =>
                new TrustSetInfo(
                    new Mixed(json, { TransactionResult: 'tesSUCCESS', TransactionIndex: 1, AffectedNodes: nodes } as any),
                    { address: json.Account } as any,
                );
            const UPDATED = Localize.t('events.updatedATrustLine');
            const REMOVED = Localize.t('events.removedATrustLine');
            const removedText = (peer: string) => `It removed TrustLine currency USD to ${peer}`;
            const limitText = (value: string, peer: string, account: string) =>
                `It establishes ${value} as the maximum amount of USD from ${peer} that ${account} is willing to hold.`;

            // the issuer (low side) only clears No Ripple on its side: before, reserve + No Ripple on both sides
            // (0x00330000); after, only on the side of the holder. No limit of the issuer changes.
            const clearNoRipple = trustSet(ISSUER, HOLDER, '0', { Flags: 0x00040000 });
            const issuerLine = {
                Balance: balance('-10'),
                LowLimit: limit(ISSUER, '0'),
                HighLimit: limit(HOLDER, '1000'),
            };

            it('an issuer only clears No Ripple on its side, the line stays: "Token Updated"', () => {
                const stays = infoOf(clearNoRipple, [
                    lineNode('ModifiedNode', {
                        FinalFields: { ...issuerLine, Flags: 0x00220000 },
                        PreviousFields: { Flags: 0x00330000 },
                    }),
                    ownerCountDown(ISSUER),
                ]);
                expect(stays.getEventsLabel()).toEqual(UPDATED);
                expect(stays.generateDescription()).toEqual(limitText('0', HOLDER, ISSUER));
            });

            it('the ledger deleted the line: "Removed a token", as before', () => {
                const gone = infoOf(clearNoRipple, [
                    lineNode('DeletedNode', {
                        FinalFields: { ...issuerLine, Flags: 0 },
                        PreviousFields: { Flags: 0x00010000 },
                    }),
                    ownerCountDown(ISSUER),
                ]);
                expect(gone.getEventsLabel()).toEqual(REMOVED);
                expect(gone.generateDescription()).toEqual(removedText(HOLDER));
            });

            // A holder removes its token (limit from 1000 to 0, no balance). The issuer has No Ripple on its
            // side, so the ledger keeps the line for the issuer: a ModifiedNode, not a DeletedNode.
            it.each([
                ['the low account', 'LowLimit', 'HighLimit', 0x00200000 | 0x00020000],
                ['the high account', 'HighLimit', 'LowLimit', 0x00100000 | 0x00010000],
            ])('a holder (%s) gives up its limit, the line stays for the issuer: "Removed a token"', (_n, own, other, flags) => {
                const removes = infoOf(trustSet(HOLDER, ISSUER, '0'), [
                    lineNode('ModifiedNode', {
                        FinalFields: {
                            Balance: balance('0'),
                            [own]: limit(HOLDER, '0'),
                            [other]: limit(ISSUER, '0'),
                            Flags: flags,
                        },
                        PreviousFields: { [own]: limit(HOLDER, '1000'), Flags: 0x00330000 },
                    }),
                    ownerCountDown(HOLDER),
                ]);
                expect(removes.getEventsLabel()).toEqual(REMOVED);
                expect(removes.generateDescription()).toEqual(removedText(ISSUER));
            });

            it('a Ticket that the transaction used lowers the owner count; the line only changes: "Token Updated"', () => {
                const line = { Balance: balance('5'), LowLimit: limit(HOLDER, '200'), HighLimit: limit(ISSUER, '0') };
                // the limit goes up, from 100 to 200
                const raised = infoOf(trustSet(HOLDER, ISSUER, '200', { Sequence: 0, TicketSequence: 7 }), [
                    ticketUsed,
                    lineNode('ModifiedNode', {
                        FinalFields: { ...line, Flags: 0x00010000 },
                        PreviousFields: { LowLimit: limit(HOLDER, '100') },
                    }),
                    ownerCountDown(HOLDER),
                ]);
                expect(raised.getEventsLabel()).toEqual(UPDATED);
                expect(raised.generateDescription()).toEqual(limitText('200', ISSUER, HOLDER));
                // only a flag changes, the limit stays
                const flagOnly = infoOf(trustSet(HOLDER, ISSUER, '200', { Sequence: 0, TicketSequence: 7 }), [
                    ticketUsed,
                    lineNode('ModifiedNode', {
                        FinalFields: { ...line, Flags: 0x00110000 },
                        PreviousFields: { Flags: 0x00010000 },
                    }),
                    ownerCountDown(HOLDER),
                ]);
                expect(flagOnly.getEventsLabel()).toEqual(UPDATED);
            });

            it('a result that does not tell what became of the line: "Removed a token", as before', () => {
                expect(infoOf(clearNoRipple, [ownerCountDown(ISSUER)]).getEventsLabel()).toEqual(REMOVED);
                // a changed line without a side of the sender
                const otherLine = lineNode('ModifiedNode', {
                    FinalFields: { Balance: balance('0'), LowLimit: limit('rOther1', '0'), HighLimit: limit('rOther2', '0') },
                    PreviousFields: { Flags: 0x00330000 },
                });
                expect(infoOf(clearNoRipple, [otherLine, ownerCountDown(ISSUER)]).getEventsLabel()).toEqual(REMOVED);
            });
        });

        // The TrustSet of the other side of a line. Real transactions with their real results (see the note in
        // the fixture). The label is from what the ledger did with the line, not from the limit of the sender.
        describe('the TrustSet of another account, with the result of the ledger', () => {
            const { issuer, holder } = realCases;
            const ADDED = Localize.t('events.incomingTrustLineAdded');
            const REMOVED = Localize.t('events.incomingTrustLineRemoved');
            const UPDATED = Localize.t('events.updatedATrustLine');
            const labelFor = (entry: { tx: any; meta: any }, viewer: string) =>
                new TrustSetInfo(new Mixed(entry.tx, entry.meta), { address: viewer } as any).getEventsLabel();
            const lineNodes = (entry: { meta: any }) =>
                entry.meta.AffectedNodes.map((node: any) => Object.entries(node)[0])
                    .filter(([, fields]: any) => fields.LedgerEntryType === 'RippleState')
                    .map(([diffType]: any) => diffType);

            it('the fixture has what the cases need', () => {
                expect(realCases.create.tx.Account).toBe(holder);
                expect(lineNodes(realCases.create)).toEqual(['CreatedNode']);
                expect(realCases.freeze.tx.Account).toBe(issuer);
                expect(realCases.freeze.tx.LimitAmount.value).toBe('0');
                expect(realCases.freeze.tx.Flags).toBe(0x00100000);
                expect(lineNodes(realCases.freeze)).toEqual(['ModifiedNode']);
                expect(realCases.clearFreeze.tx.Flags).toBe(0x00200000);
                expect(lineNodes(realCases.clearFreeze)).toEqual(['ModifiedNode']);
                expect(lineNodes(realCases.raise)).toEqual(['ModifiedNode']);
                expect(realCases.giveUp.tx.LimitAmount.value).toBe('0');
                expect(lineNodes(realCases.giveUp)).toEqual(['ModifiedNode']);
                expect(realCases.remove.tx.LimitAmount.value).toBe('0');
                expect(lineNodes(realCases.remove)).toEqual(['DeletedNode']);
            });

            it('the holder makes the line: "Incoming TrustLine added" for the issuer', () => {
                expect(labelFor(realCases.create, issuer)).toEqual(ADDED);
            });

            it('a holder removes its line, the ledger deletes it: "Incoming TrustLine removed" for the issuer', () => {
                expect(labelFor(realCases.remove, realCases.remove.tx.LimitAmount.issuer)).toEqual(REMOVED);
            });

            it('the issuer sets a freeze with limit 0, the line stays: "Token Updated" for the holder, not "removed"', () => {
                expect(labelFor(realCases.freeze, holder)).toEqual(UPDATED);
                expect(labelFor(realCases.clearFreeze, holder)).toEqual(UPDATED);
            });

            it('the holder only changes its limit: "Token Updated" for the issuer, not "added"', () => {
                expect(labelFor(realCases.raise, issuer)).toEqual(UPDATED);
            });

            it('the holder sets its limit to 0 and the ledger keeps the line: "Token Updated" for the issuer', () => {
                expect(labelFor(realCases.giveUp, issuer)).toEqual(UPDATED);
            });

            it('no result to read (not on the ledger yet): from the limit, as before', () => {
                const unsigned = (entry: { tx: any }) =>
                    new TrustSetInfo(new Mixed(entry.tx), { address: entry.tx.LimitAmount.issuer } as any).getEventsLabel();
                expect(unsigned(realCases.create)).toEqual(ADDED);
                expect(unsigned(realCases.freeze)).toEqual(REMOVED);
            });
        });

        // One object more for the account is not always a token more: the same lookup, for the sender.
        describe('a transaction that raises the owner count of the account', () => {
            const { issuer, holder } = realCases;
            const labelFor = (entry: { tx: any; meta: any }, viewer: string) =>
                new TrustSetInfo(new Mixed(entry.tx, entry.meta), { address: viewer } as any).getEventsLabel();
            const ownerCountOf = (entry: { tx: any; meta: any }, address: string) =>
                new Mixed(entry.tx, entry.meta).OwnerCountChange(address)?.action;

            it('the holder makes the line: "Added a token"', () => {
                expect(ownerCountOf(realCases.create, holder)).toBe('INC');
                expect(labelFor(realCases.create, holder)).toEqual(Localize.t('events.addedATrustLine'));
            });

            it('an issuer only sets a freeze on a line that was there: "Token Updated", not "Added a token"', () => {
                expect(ownerCountOf(realCases.freeze, issuer)).toBe('INC');
                expect(labelFor(realCases.freeze, issuer)).toEqual(Localize.t('events.updatedATrustLine'));
                // and the freeze cleared (one object less): "Token Updated" too
                expect(ownerCountOf(realCases.clearFreeze, issuer)).toBe('DEC');
                expect(labelFor(realCases.clearFreeze, issuer)).toEqual(Localize.t('events.updatedATrustLine'));
            });

            it('the sender takes a limit on a line that the other side kept: "Added a token"', () => {
                // the freeze of the fixture, with a limit of the sender that goes from 0 to 100
                const entry = JSON.parse(JSON.stringify(realCases.freeze));
                entry.tx.LimitAmount.value = '100';
                const line = entry.meta.AffectedNodes.find((node: any) => node.ModifiedNode?.LedgerEntryType === 'RippleState').ModifiedNode;
                const side = line.FinalFields.LowLimit.issuer === issuer ? 'LowLimit' : 'HighLimit';
                line.PreviousFields[side] = { ...line.FinalFields[side] };
                line.FinalFields[side] = { ...line.FinalFields[side], value: '100' };
                expect(labelFor(entry, issuer)).toEqual(Localize.t('events.addedATrustLine'));
            });

            it('a result that does not tell what became of the line: "Added a token", as before', () => {
                const entry = JSON.parse(JSON.stringify(realCases.freeze));
                entry.meta.AffectedNodes = entry.meta.AffectedNodes.filter((node: any) => !node.ModifiedNode || node.ModifiedNode.LedgerEntryType !== 'RippleState');
                expect(labelFor(entry, issuer)).toEqual(Localize.t('events.addedATrustLine'));
            });
        });

        describe('getParticipants()', () => {
            it('should return the expected participants', () => {
                expect(info.getParticipants()).toStrictEqual({
                    start: { address: 'rhr8s3nSVJUFwkApgLP32XyYQXZ28Xphfc', tag: undefined },
                    end: { address: 'razqQKzJRdB4UxFPWf5NEpEG3WMkmwgcXA', tag: undefined },
                });
            });
        });

        describe('getMonetaryDetails()', () => {
            it('should return the expected monetary details', () => {
                expect(info.getMonetaryDetails()).toStrictEqual({
                    mutate: {
                        DEC: [],
                        INC: [],
                    },
                    factor: undefined,
                });
            });
        });
    });

    describe('Validation', () => {});
});
