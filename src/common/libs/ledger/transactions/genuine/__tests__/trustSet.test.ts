/* eslint-disable max-len */

import Localize from '@locale';

import { MutationsMixin } from '@common/libs/ledger/mixin';

import { TrustSet, TrustSetInfo } from '../TrustSet';
import trustSetTemplate from './fixtures/TrustSetTx.json';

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
