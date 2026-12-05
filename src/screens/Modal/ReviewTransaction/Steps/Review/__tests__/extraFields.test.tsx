import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { binary, XrplDefinitions } from 'xrpl-accountlib';
import NetworkService from '@services/NetworkService';
import { Payment, SignIn } from '@common/libs/ledger/transactions';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { InfoMessage } from '@components/General/InfoMessage';
import ExtraFields from '../ExtraFields';

jest.mock('@services/NetworkService');

const payment = { TransactionType: 'Payment', Account: 'rKSiVNmweBdFwsS2hiszCEU3a6FEUM9bSn',
    Destination: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb', Amount: '1', Fee: '12', Sequence: 1 };

describe('Extra fields review', () => {
    beforeEach(() => jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(new XrplDefinitions({
        ...binary.DEFAULT_DEFINITIONS,
        FIELDS: [...binary.DEFAULT_DEFINITIONS.FIELDS, ['HookName', {
            nth: 97, type: 'Blob', isSerialized: true, isSigningField: true, isVLEncoded: true,
        }]],
    } as any)));
    afterEach(() => jest.restoreAllMocks());

    it('is absent for recognized fields and fields the definitions do not know', () => {
        expect(renderer.create(<ExtraFields transaction={new Payment(payment as any)} />).toJSON()).toBeNull();
        const tx = new Payment({ ...payment, NotDefined: 'ignore' } as any);
        expect(renderer.create(<ExtraFields transaction={tx} />).toJSON()).toBeNull();
    });

    it.each(['Payment', 'SignIn', 'DefinitionOnlyTransaction'])('shows exact data and the warning for %s', (type) => {
        const raw = { ...payment, TransactionType: type, HookName: '6177616B656E' };
        const transaction = type === 'SignIn' ? new SignIn(raw as any) : TransactionFactory.fromJson(raw as any);
        const tree = renderer.create(<ExtraFields transaction={transaction} />);
        const text = tree.root.findAllByType(Text).map((node) => node.props.children).join(' ');
        expect(text).toContain('Extra fields');
        expect(text).toContain('HookName');
        expect(text).toContain('awaken');
        expect(text).not.toContain('6177616B656E');
        act(() => { tree.root.findByType(TouchableOpacity).props.onPress(); });
        const toggled = tree.root.findAllByType(Text).map((node) => node.props.children).join(' ');
        expect(toggled).toContain('6177616B656E');
        const warning = tree.root.findByType(InfoMessage);
        expect(warning.props.type).toBe('warning');
        expect(warning.props.label).toContain('Only sign if you understand');
        expect(warning.props.label).toContain('Stop if someone promises');
    });

    describe('a field that is in the transaction and that the signature does not cover', () => {
        // two new fields of a network of that kind, and one that is in the signed bytes
        const definitions = () => new XrplDefinitions({
            ...binary.DEFAULT_DEFINITIONS,
            FIELDS: [...binary.DEFAULT_DEFINITIONS.FIELDS,
                ['HookName', { nth: 97, type: 'Blob', isSerialized: true, isSigningField: true, isVLEncoded: true }],
                ['FutureSignature', {
                    nth: 98, type: 'STObject', isSerialized: true, isSigningField: false, isVLEncoded: false,
                }],
                ['FutureNote', { nth: 99, type: 'Blob', isSerialized: true, isSigningField: false, isVLEncoded: true }],
            ],
        } as any);
        const request = { ...payment, HookName: '6177616B656E', FutureNote: 'ABCD',
            FutureSignature: { SigningPubKey: '02'.padEnd(66, 'A'), TxnSignature: 'ABCDEF' } };
        const blocks = (tree: renderer.ReactTestRenderer) => tree.root.findAllByType(InfoMessage)
            .map((node) => String(node.props.label));
        const NOT_COVERED = 'Your signature does not cover the field';

        beforeEach(() => jest.spyOn(NetworkService, 'getNetworkDefinitions').mockReturnValue(definitions()));

        it.each(['Payment', 'DefinitionOnlyTransaction'])('%s: one warning block per such field', (type) => {
            const transaction = TransactionFactory.fromJson({ ...request, TransactionType: type } as any);
            expect(transaction.fieldsNotCoveredBySignature().sort()).toEqual(['FutureNote', 'FutureSignature']);
            const tree = renderer.create(<ExtraFields transaction={transaction} omitIntro />);
            const warnings = blocks(tree).filter((label) => label.includes(NOT_COVERED));
            // one block per field, also for a field with more rows than one
            expect(warnings.sort()).toEqual([
                `${NOT_COVERED} FutureNote. Another party can add or change this field after you sign.`,
                `${NOT_COVERED} FutureSignature. Another party can add or change this field after you sign.`,
            ]);
            for (const node of tree.root.findAllByType(InfoMessage)) expect(node.props.type).toBe('warning');
            // the block stands in the list, directly before the first row of its field
            const names: string[] = [];
            const walk = (node: any) => {
                if (Array.isArray(node)) node.forEach(walk);
                if (!node || typeof node !== 'object' || Array.isArray(node)) return;
                const text = (node.children ?? []).filter((child: any) => typeof child === 'string').join('');
                if (String(node.props?.testID).startsWith('extra-field-not-covered-')) names.push(node.props.testID);
                else if (node.type === 'Text' && /^(HookName|FutureNote|FutureSignature)/.test(text)) names.push(text);
                walk(node.children);
            };
            walk(tree.toJSON());
            expect(names.indexOf('extra-field-not-covered-FutureNote') + 1).toBe(names.indexOf('FutureNote'));
            expect(names.indexOf('extra-field-not-covered-FutureSignature') + 1)
                .toBe(names.findIndex((item) => item.startsWith('FutureSignature.')));
            expect(names.filter((item) => item.startsWith('extra-field-not-covered-'))).toHaveLength(2);
            // the field that is in the signed bytes has no such block
            expect(names).toContain('HookName');
            expect(names).not.toContain('extra-field-not-covered-HookName');
        });

        it('a field name that has not the form of a name is not shown in the text of the block', () => {
            const odd = 'Future Note\u202E';
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(new XrplDefinitions({
                ...binary.DEFAULT_DEFINITIONS,
                FIELDS: [...binary.DEFAULT_DEFINITIONS.FIELDS,
                    [odd, { nth: 99, type: 'Blob', isSerialized: true, isSigningField: false, isVLEncoded: true }]],
            } as any));
            const transaction = TransactionFactory.fromJson({ ...payment, [odd]: 'ABCD' } as any);
            expect(transaction.fieldsNotCoveredBySignature()).toEqual([odd]);
            const tree = renderer.create(<ExtraFields transaction={transaction} omitIntro />);
            const warnings = blocks(tree).filter((label) => label.includes(NOT_COVERED));
            expect(warnings).toEqual([`${NOT_COVERED} Unknown. Another party can add or change this field after you sign.`]);
        });

        it('no block when no field of the request is of that kind', () => {
            const transaction = TransactionFactory.fromJson({ ...payment, HookName: '6177616B656E' } as any);
            const tree = renderer.create(<ExtraFields transaction={transaction} />);
            expect(blocks(tree).filter((label) => label.includes(NOT_COVERED))).toEqual([]);
            expect(blocks(tree)).toHaveLength(1);
        });
    });

    it('omits the extra-fields title and warning when the whole transaction type is unknown', () => {
        const transaction = {
            ExtraFields: [{ name: 'Sponsee', value: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb' }],
        } as any;
        const text = renderer.create(<ExtraFields transaction={transaction} omitIntro />).root
            .findAllByType(Text).map((node) => node.props.children).join(' ');
        expect(text).toContain('Sponsee');
        expect(text).not.toContain('Extra fields');
        expect(text).not.toContain('cannot fully decode');
        expect(renderer.create(<ExtraFields transaction={transaction} />).root.findAllByType(InfoMessage))
            .toHaveLength(1);
    });

    it('lists an unimplemented nested object one field at a time', () => {
        const transaction = {
            ExtraFields: [{
                name: 'FutureObject',
                value: { FutureChild: 1, FutureNested: { FutureChild: 2 }, Items: ['aa'] },
            }],
        } as any;
        const text = renderer.create(<ExtraFields transaction={transaction} />).root
            .findAllByType(Text).map((node) => node.props.children).join(' ');
        expect(text).toContain('FutureObject.FutureChild');
        expect(text).toContain('1');
        expect(text).toContain('FutureObject.FutureNested.FutureChild');
        expect(text).toContain('2');
        expect(text).toContain('FutureObject.Items[0]');
        expect(text).toContain('aa');
        expect(text).not.toContain('{');
    });

    // Issue 638: the warning of the extra fields looks at the amounts of the screen too. With a real Payment:
    // the Payment screen leaves an "any issuer" amount out of its own warning, so no part may wait for another.
    describe('one currency code from two issuers, with a real Payment', () => {
        const DESTINATION = 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb';
        const ISSUER_X = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';
        const ISSUER_Z = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
        const usd = (issuer: string) => ({ currency: 'USD', issuer, value: '1' });
        const warned = (fields: Record<string, unknown>) => {
            const transaction = new Payment({ ...payment, Destination: DESTINATION, ...fields } as any);
            const tree = renderer.create(<ExtraFields transaction={transaction} />);
            return tree.root.findAllByProps({ testID: 'amount-same-code-warning' }).length > 0;
        };

        it('warns for a field that the screen does not have, against the Send Max of the screen', () => {
            // the Amount has the destination as issuer ("any issuer"): the Payment screen does not warn
            expect(warned({ Amount: usd(DESTINATION), SendMax: usd(ISSUER_X), LimitAmount: usd(ISSUER_Z) })).toBe(true);
        });

        it('does not count an "any issuer" amount of the screen as an issuer', () => {
            expect(warned({ Amount: usd(DESTINATION), LimitAmount: usd(ISSUER_Z) })).toBe(false);
        });

        it('does not warn when the field and the screen name one issuer', () => {
            expect(warned({ Amount: usd(ISSUER_X), SendMax: usd(ISSUER_X), LimitAmount: usd(ISSUER_X) })).toBe(false);
        });

        it('warns for a field against the Amount of the screen', () => {
            expect(warned({ Amount: usd(ISSUER_X), LimitAmount: usd(ISSUER_Z) })).toBe(true);
        });
    });
});
