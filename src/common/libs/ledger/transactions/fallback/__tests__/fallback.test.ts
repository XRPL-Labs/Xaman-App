/* eslint-disable max-len */

import Localize from '@locale';

import { MutationsMixin } from '@common/libs/ledger/mixin';

import { FallbackTransaction, FallbackTransactionInfo } from '..';

import fallbackTemplate from './fixtures/FallbackTx.json';
import { OperationActions } from '../../../parser/types';

jest.mock('@services/NetworkService');

describe('Fallback tx', () => {
    describe('Class', () => {
        it('Should set tx type if not set', () => {
            const { tx, meta }: any = fallbackTemplate;
            const instance = new FallbackTransaction(tx, meta);
            expect(instance.TransactionType).toBe('DIDSet');
            expect(instance.Type).toBe('__fallback_transactions');
        });
    });

    describe('Info', () => {
        const { tx, meta }: any = fallbackTemplate;
        const Mixed = MutationsMixin(FallbackTransaction);
        const instance = new Mixed(tx, meta);
        const info = new FallbackTransactionInfo(instance, {} as any);

        describe('generateDescription()', () => {
            it('should return the expected description', () => {
                const expectedDescription = `Transaction type: ${tx.TransactionType}`;
                expect(info.generateDescription()).toEqual(expectedDescription);
            });
        });

        describe('getEventsLabel()', () => {
            it('should return a title, not the raw type name', () => {
                expect(tx.TransactionType).toBe('DIDSet');
                expect(info.getEventsLabel()).toEqual('DID Set');
            });

            it('should return the title of the locale files for a type that the networks know', () => {
                const xchain = new Mixed({ ...tx, TransactionType: 'XChainCreateBridge' }, meta);
                expect(new FallbackTransactionInfo(xchain, {} as any).getEventsLabel()).toEqual(
                    Localize.t('events.txTypeTitles.XChainCreateBridge'),
                );
                expect(Localize.t('events.txTypeTitles.XChainCreateBridge')).toEqual('XChain Create Bridge');
            });
        });

        describe('getParticipants()', () => {
            it('should return the expected participants', () => {
                expect(info.getParticipants()).toStrictEqual({
                    start: {
                        address: 'rfbXNzwdcXDJfrTzS7vNBj7NA3beAGf7bv',
                        tag: undefined,
                    },
                });
            });
        });

        describe('getMonetaryDetails()', () => {
            it('should return the expected monetary details', () => {
                expect(info.getMonetaryDetails()).toStrictEqual({
                    mutate: {
                        [OperationActions.DEC]: [],
                        [OperationActions.INC]: [],
                    },
                    factor: undefined,
                });
            });
        });
    });

    describe('Validation', () => {});
});
