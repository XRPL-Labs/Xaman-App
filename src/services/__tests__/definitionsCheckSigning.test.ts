/**
 * Signing and the check of the node definitions (issue 627).
 *
 * The real NetworkService and the real transaction classes: a node gives a table with another code for a
 * transaction type that the app knows, on a network of the app configuration. The app keeps the built-in
 * codes, and refuses to sign on that node before the vault (the only place that makes a signature) opens.
 * That is the mode 'enforce'. In the mode 'log' the definitions of the node are used and the app signs with
 * them, with a log line. In the default mode ('warn') the same, and a request that uses a name for which the
 * node gives other details is signed only after the user confirmed the warning.
 */
import { InteractionManager } from 'react-native';
import { binary, derive, XrplDefinitions } from 'xrpl-accountlib';

import NetworkRepository from '@store/repositories/network';
import { Navigator } from '@common/helpers/navigator';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import {
    createNetworkDefinitions, DEFINITION_CACHE_VERSION, normalizeDefinitions,
} from '@common/libs/ledger/utils/normalizeDefinitions';
import { DefinitionsCheck } from '@common/libs/ledger/utils/checkDefinitions';
import realXrpl from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-mainnet-1.json';
import realXahau from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xahau-mainnet.json';

import NetworkService from '../NetworkService';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn(), showAlertModal: jest.fn() } }));

const signer = derive.passphrase('Definitions check regression, offline and unfunded');
const account = { address: signer.address } as any;
const payment = {
    TransactionType: 'Payment', Account: signer.address, Destination: 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM',
    Amount: '1000000', Fee: '12', Sequence: 1, SigningPubKey: '',
};
const REFUSAL = 'This node gives network details that do not match';

// the answer of a node: the names Payment and TrustSet have the code of the other one
const remapped = (source: any) => {
    const reply = JSON.parse(JSON.stringify(source));
    const types = reply.result.TRANSACTION_TYPES;
    [types.Payment, types.TrustSet] = [types.TrustSet, types.Payment];
    reply.result.hash = 'REMAPPED';
    return reply;
};

describe.each([
    ['XRP Ledger', realXrpl, 'MAINNET', 0, 'XRP'],
    ['Xahau', realXahau, 'XAHAU', 21337, 'XAH'],
])('a node with definitions that do not match, mode "enforce": %s', (_name, real, key, networkId, asset) => {
    let send: jest.SpyInstance;
    let update: jest.SpyInstance;
    const good = () => ({ ...normalizeDefinitions(real, asset), __xamanDefinitionVersion: DEFINITION_CACHE_VERSION,
        __xamanDefinitionsCheckedAt: Date.now(), __xamanDefinitionsEndpoint: '' });
    const signingBytes = (definitions: XrplDefinitions) => binary.encodeForSigning(payment, definitions);

    beforeEach(() => {
        DefinitionsCheck.mode = 'enforce';
        jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((callback: any) => {
            callback();
            return { then: Promise.resolve().then.bind(Promise.resolve()), cancel: jest.fn() } as any;
        });
        (NetworkService as any).definitionsCache.clear();
        (NetworkService as any).definitionsRejected.clear();
        jest.replaceProperty(NetworkService, 'network', {
            id: 'signing_check', key, networkId, nativeAsset: { asset },
            isFeatureEnabled: jest.fn(), definitionsString: JSON.stringify(good()),
        } as any);
        send = jest.spyOn(NetworkService, 'send');
        update = jest.spyOn(NetworkRepository, 'update').mockImplementation((data) => {
            NetworkService.network!.definitionsString = data.definitionsString;
            return data as any;
        });
        jest.mocked(Navigator.showOverlay).mockClear();
    });
    afterEach(() => { DefinitionsCheck.mode = 'warn'; jest.restoreAllMocks(); });

    it('in the default mode a request that uses a changed name gets a question, and can be signed', async () => {
        DefinitionsCheck.mode = 'warn';
        jest.spyOn((NetworkService as any).logger, 'warn').mockImplementation(() => undefined);
        const reply = remapped(real);
        send.mockResolvedValue(reply);
        await NetworkService.updateNetworkDefinitions(true);
        // the node is not refused, and its definitions are in use
        expect(NetworkService.hasRejectedDefinitions()).toBe(false);
        expect(NetworkService.getNetworkDefinitions().getHash()).toBe('REMAPPED');
        const make = () => {
            const transaction = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]) as any;
            transaction.prepare = jest.fn(async () => undefined);
            return transaction;
        };
        const turns = async () => {
            for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => { setImmediate(resolve); });
        };
        const transaction = make();
        expect(() => transaction.assertSigningContext()).not.toThrow();
        expect(() => transaction.assertSigningFields(true)).not.toThrow();
        expect(transaction.namesWithOtherNodeDetails()).toEqual(['Payment']);
        // the user closes the question: the signing step does not open
        jest.mocked(Navigator.showAlertModal).mockImplementation(((props: any) => { props.onDismissed(); }) as any);
        transaction.sign(account).catch(() => undefined);
        await turns();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(String((jest.mocked(Navigator.showAlertModal).mock.calls[0][0] as any).text)).toContain(': Payment.');
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        // the user says yes: the signing step opens
        jest.mocked(Navigator.showAlertModal).mockImplementation(((props: any) => {
            props.onDismissed();
            props.buttons[0].onPress();
        }) as any);
        make().sign(account).catch(() => undefined);
        await turns();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        // a request that does not use a changed name: no question
        jest.mocked(Navigator.showAlertModal).mockClear();
        const other = TransactionFactory.fromJson({ ...payment, TransactionType: 'AccountSet', Destination: undefined,
            Amount: undefined } as any, [MixingTypes.Sign]) as any;
        other.prepare = jest.fn(async () => undefined);
        other.sign(account).catch(() => undefined);
        await turns();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });

    it('in the mode "log" the app signs with the definitions of the node, with a log line', async () => {
        DefinitionsCheck.mode = 'log';
        const warn = jest.spyOn((NetworkService as any).logger, 'warn').mockImplementation(() => undefined);
        const reply = remapped(real);
        send.mockResolvedValue(reply);
        await NetworkService.updateNetworkDefinitions(true);
        expect(NetworkService.hasRejectedDefinitions()).toBe(false);
        expect(NetworkService.getNetworkDefinitions().getHash()).toBe('REMAPPED');
        expect(JSON.parse(update.mock.calls[0][0].definitionsString).hash).toBe('REMAPPED');
        const lines = warn.mock.calls.map(([text]) => String(text));
        expect(lines.some((text) => text.includes('do not agree with the built-in table'))).toBe(true);
        const transaction = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]);
        expect(() => transaction.assertSigningContext()).not.toThrow();
        expect(() => transaction.assertSigningFields()).not.toThrow();
        // signed with the definitions of the node
        expect(signingBytes(transaction.SigningDefinitions)).toBe(signingBytes(createNetworkDefinitions(reply, asset)));
        (transaction as any).prepare = jest.fn(async () => undefined);
        (transaction as any).sign(account);
        await new Promise((resolve) => { setImmediate(resolve); });
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the remapped table would give other bytes to sign for the same request', () => {
        const wrong = createNetworkDefinitions(remapped(real), asset);
        expect(signingBytes(wrong)).not.toBe(signingBytes(NetworkService.getNetworkDefinitions()));
    });

    it('refuses before the vault opens, and the definitions in use stay the good ones', async () => {
        const before = signingBytes(NetworkService.getNetworkDefinitions());
        // the request is open, with the good definitions
        const open = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]);
        expect(() => open.assertSigningContext()).not.toThrow();

        // the node now gives the remapped table (a forced check, as for a new transaction type)
        send.mockResolvedValue(remapped(real));
        await NetworkService.updateNetworkDefinitions(true);
        expect(send).toHaveBeenCalledTimes(1);
        expect(update).not.toHaveBeenCalled();
        expect(NetworkService.hasRejectedDefinitions()).toBe(true);
        expect(signingBytes(NetworkService.getNetworkDefinitions())).toBe(before);
        expect(signingBytes(open.SigningDefinitions)).toBe(before);

        // the open request, and a new request: no signature on this node
        await expect((open as any).sign(account)).rejects.toThrow(REFUSAL);
        const fresh = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]);
        expect(() => fresh.assertSigningContext()).toThrow(REFUSAL);
        await expect((fresh as any).sign(account)).rejects.toThrow(REFUSAL);
        await expect((fresh as any).sign(account, true)).rejects.toThrow(REFUSAL);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        expect((open as any).SignedBlob).toBeUndefined();
        expect((fresh as any).SignedBlob).toBeUndefined();
    });

    it('refuses also when the wrong table is the first answer of the node', async () => {
        NetworkService.network!.definitionsString = undefined;
        send.mockResolvedValue(remapped(real));
        await NetworkService.updateNetworkDefinitions();
        const transaction = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]);
        await expect((transaction as any).sign(account)).rejects.toThrow(REFUSAL);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        // the definitions in use are the built-in ones: Payment has its built-in code
        expect(NetworkService.getRawNetworkDefinitions().TRANSACTION_TYPES.Payment).toBe(0);
    });

    it('signs again when the node gives the right definitions', async () => {
        send.mockResolvedValueOnce(remapped(real)).mockResolvedValueOnce(real);
        await NetworkService.updateNetworkDefinitions(true);
        const transaction = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]);
        expect(() => transaction.assertSigningContext()).toThrow(REFUSAL);
        await NetworkService.updateNetworkDefinitions();
        expect(NetworkService.hasRejectedDefinitions()).toBe(false);
        expect(() => TransactionFactory.fromJson(payment as any).assertSigningContext()).not.toThrow();
    });

    it('does not refuse on a node that gives a new transaction type and a new field', async () => {
        const reply = JSON.parse(JSON.stringify(real));
        reply.result.TRANSACTION_TYPES.FutureTransaction = 4094;
        reply.result.FIELDS.push(['FutureField', { type: 'UInt32', nth: 250, isSerialized: true,
            isSigningField: true, isVLEncoded: false }]);
        reply.result.hash = 'NEWER';
        send.mockResolvedValue(reply);
        await NetworkService.updateNetworkDefinitions(true);
        expect(NetworkService.hasRejectedDefinitions()).toBe(false);
        const future = TransactionFactory.fromJson({ ...payment, TransactionType: 'FutureTransaction',
            FutureField: 7 } as any, [MixingTypes.Sign]);
        expect(() => future.assertSigningContext()).not.toThrow();
        expect(() => future.assertSigningFields()).not.toThrow();
        const definitions = NetworkService.getNetworkDefinitions();
        const decoded = binary.decode(binary.encode(future.JsonForSigning, definitions), definitions);
        expect(decoded).toMatchObject({ TransactionType: 'FutureTransaction', FutureField: 7 });
    });
});

describe('signing on a network without a built-in table', () => {
    // A custom network (also one with the network id of a known network): no table is known to be right for
    // it, so its definitions are used as before and the app signs with them.
    it.each([['CUSTOM', 1337], ['MYNODE', 0]])('is not refused: %s, network id %s', async (key, networkId) => {
        jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((callback: any) => {
            callback();
            return { then: Promise.resolve().then.bind(Promise.resolve()), cancel: jest.fn() } as any;
        });
        (NetworkService as any).definitionsCache.clear();
        (NetworkService as any).definitionsRejected.clear();
        jest.replaceProperty(NetworkService, 'network', {
            id: 'custom_network', key, networkId, nativeAsset: { asset: 'XRP' }, isFeatureEnabled: jest.fn(),
        } as any);
        jest.spyOn(NetworkRepository, 'update').mockImplementation((data) => {
            NetworkService.network!.definitionsString = data.definitionsString;
            return data as any;
        });
        jest.spyOn((NetworkService as any).logger, 'warn').mockImplementation(() => undefined);
        const reply = remapped(realXrpl);
        jest.spyOn(NetworkService, 'send').mockResolvedValue(reply);
        await NetworkService.updateNetworkDefinitions();
        expect(NetworkService.hasRejectedDefinitions()).toBe(false);
        const definitions = NetworkService.getNetworkDefinitions();
        expect(definitions.getHash()).toBe('REMAPPED');
        const transaction = TransactionFactory.fromJson(payment as any, [MixingTypes.Sign]);
        expect(() => transaction.assertSigningContext()).not.toThrow();
        // signed with the definitions of the node of this network, as before
        expect(binary.encodeForSigning(payment, transaction.SigningDefinitions))
            .toBe(binary.encodeForSigning(payment, createNetworkDefinitions(reply)));
        jest.restoreAllMocks();
    });
});
