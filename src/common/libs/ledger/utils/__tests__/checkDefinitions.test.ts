/* eslint-disable max-len */
import { binary } from 'xrpl-accountlib';

import NetworkConfig from '@common/constants/network';
import NetworkService from '@services/NetworkService';
import FlagParser, { flagLabel } from '@common/libs/ledger/parser/common/flag';
import { TransactionTypes } from '@common/libs/ledger/types/enums';

import {
    builtInDefinitions, changedKnownNames, compareDefinitions, DefinitionFamily, definitionFamily, DefinitionsCheck,
    DefinitionsMismatchError, differencesWithNearestTable, flagNamesWithKnownValue, NEW_NOT_SIGNED_FIELDS,
    NAME_FORM, NOT_COMPARED_FIELDS, RENAMED, withBuiltInFlagNames,
} from '../checkDefinitions';
import { createNetworkDefinitions, NetworkDefinitionsData, normalizeDefinitions } from '../normalizeDefinitions';

import xrplMainnet1 from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-1.json';
import xrplMainnet2 from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';
import xrplMainnet3 from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-3.json';
import xrplTestnet1 from './fixtures/definitions/real-2026-12-04/xrpl-testnet-1.json';
import xrplTestnet2 from './fixtures/definitions/real-2026-12-04/xrpl-testnet-2.json';
import xrplDevnet from './fixtures/definitions/real-2026-12-04/xrpl-devnet.json';
import xahauMainnet from './fixtures/definitions/real-2026-12-04/xahau-mainnet.json';
import xahauTestnet from './fixtures/definitions/real-2026-12-04/xahau-testnet.json';
import directNodes from './fixtures/definitions/real-2026-12-04/direct-rpc-nodes.json';
import liveXrpl from './fixtures/definitions/live-xrpl.json';
import liveXahau from './fixtures/definitions/live-xahau.json';
import packageXrpl from './fixtures/definitions/package-xrpl.json';
import packageXahau from './fixtures/definitions/package-xahau.json';

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { getNetworkDefinitions: jest.fn() },
}));

// the definitions as the app holds them: normalised, with its own SignIn type
const held = (source: unknown, asset = 'XRP'): NetworkDefinitionsData =>
    createNetworkDefinitions(source, asset).rawDefinitions;
const xrpl = () => held(xrplMainnet2);
const xahau = () => held(xahauMainnet, 'XAH');
const fieldOf = (data: NetworkDefinitionsData, name: string) =>
    [...data.FIELDS].reverse().find(([field]) => field === name)![1] as Record<string, any>;
// the names with a fault, each one time
const names = (data: NetworkDefinitionsData, family: DefinitionFamily, plain = false) =>
    [...new Set(compareDefinitions(data, family, { plain }).map((item) => `${item.table}.${item.name}`))];
const newField = (name: string, type: string, nth: number, isSerialized = true) =>
    [name, { type, nth, isSerialized, isSigningField: true, isVLEncoded: ['Blob', 'AccountID', 'Vector256'].includes(type) }] as any;

const REAL: [string, any, string, number, DefinitionFamily, string][] = [
    ['XRPL Mainnet, node 1', xrplMainnet1, 'MAINNET', 0, 'xrpl', 'XRP'],
    ['XRPL Mainnet, node 2', xrplMainnet2, 'MAINNET', 0, 'xrpl', 'XRP'],
    ['XRPL Mainnet, node 3', xrplMainnet3, 'MAINNET', 0, 'xrpl', 'XRP'],
    ['XRPL Testnet, node 1', xrplTestnet1, 'TESTNET', 1, 'xrpl', 'XRP'],
    ['XRPL Testnet, node 2', xrplTestnet2, 'TESTNET', 1, 'xrpl', 'XRP'],
    ['XRPL Devnet', xrplDevnet, 'DEVNET', 2, 'xrpl', 'XRP'],
    ['Xahau Mainnet', xahauMainnet, 'XAHAU', 21337, 'xahau', 'XAH'],
    ['Xahau Testnet', xahauTestnet, 'XAHAUTESTNET', 21338, 'xahau', 'XAH'],
];
// What a real network has differently from the built-in table of its family: nothing else. (XRP Ledger: the
// table of the codec package. Xahau: the table of the app, which is the table of the network.)
const REAL_DIFFERENCES: Record<DefinitionFamily, string[]> = {
    xrpl: ['FIELDS.Generic', 'FIELDS.ImmutableFlags'],
    xahau: [],
};

afterEach(() => { DefinitionsCheck.mode = 'warn'; });

it('the default: definitions that fail the check are used, with a log line, and a request that uses a changed name gets a warning (the mode "warn")', () => {
    expect(DefinitionsCheck.mode).toBe('warn');
});

describe('node definitions against the built-in table', () => {
    describe('real networks', () => {
        it.each(REAL)('%s agrees with the table of its family', (_name, reply, key, networkId, family, asset) => {
            expect(reply.meta.validated_ledger.seq).toBeGreaterThan(0);
            expect(reply.meta.validated_ledger.hash).toMatch(/^[0-9A-F]{64}$/);
            expect(definitionFamily({ key, networkId })).toBe(family);
            expect(compareDefinitions(held(reply, asset), family)).toEqual([]);
            // also the plain normalised answer, and with the flag names of the table
            expect(compareDefinitions(normalizeDefinitions(reply, asset), family)).toEqual([]);
            expect(compareDefinitions(withBuiltInFlagNames(held(reply, asset), family), family)).toEqual([]);
            expect(differencesWithNearestTable(held(reply, asset))).toEqual([]);
        });

        it.each(REAL)('%s: the names in the lists are the only differences with the table of its family', (
            _name, reply, _key, _networkId, family, asset,
        ) => {
            // Compared with the table as it is, no name left out and no rename taken. If this fails, a
            // real network has a new difference: find out why before that network gets nodes that the app
            // refuses.
            expect(names(held(reply, asset), family, true).sort()).toEqual(REAL_DIFFERENCES[family]);
        });

        it('covers the nodes that the app connects to directly: each one gave a table that is a fixture here', () => {
            // every node of the networks of the configuration is a fixture; a direct RPC node gave the same table
            const listed = NetworkConfig.networks.flatMap((network) => network.nodes);
            expect(REAL.map(([, reply]) => reply.meta.node).sort()).toEqual([...listed].sort());
            // (XRPL Testnet and Devnet gave one table)
            const tables = REAL.map(([, reply]) => `${reply.meta.network} ${reply.result.hash}`);
            for (const node of directNodes) {
                expect(NetworkConfig.directRpcEndpoints).toContain(node.node);
                expect(tables).toContain(`${node.network} ${node.definitions_hash}`);
            }
            // one direct RPC host of the configuration did not resolve when the others were read
            const answered = directNodes.map((node) => node.node);
            expect(NetworkConfig.directRpcEndpoints.filter((node) => !answered.includes(node)))
                .toEqual(['wss://rpc.xahau.network']);
        });

        it('has in its lists what the real networks have, and nothing more for the networks of today', () => {
            for (const family of ['xrpl', 'xahau'] as const) {
                const listed = [
                    ...Object.keys(NOT_COMPARED_FIELDS[family]).map((name) => `FIELDS.${name}`),
                    ...Object.keys(RENAMED[family].FIELDS).map((name) => `FIELDS.${name}`),
                    ...Object.keys(RENAMED[family].TRANSACTION_TYPES).map((name) => `TRANSACTION_TYPES.${name}`),
                    ...Object.keys(RENAMED[family].TYPES).map((name) => `TYPES.${name}`),
                ].sort();
                // the XRPL table also takes the type names of older server versions
                const older = family === 'xrpl' ? ['TYPES.UInt192', 'TYPES.UInt384', 'TYPES.UInt512'] : [];
                expect(listed).toEqual([...REAL_DIFFERENCES[family], ...older].sort());
            }
        });

        it.each([['older XRPL answer', liveXrpl, 'xrpl'], ['older Xahau answer', liveXahau, 'xahau'],
            ['codec XRPL table', packageXrpl, 'xrpl']] as const)(
            '%s agrees with the table of its family', (_name, source, family) => {
                expect(compareDefinitions(held(source), family)).toEqual([]);
            },
        );

        it('an XRPL table with the type names of older server versions agrees', () => {
            // those versions list the two types (no field has them) by their older names
            const data = xrpl();
            for (const [older, now] of [['UInt384', 'Hash384'], ['UInt512', 'Hash512']]) {
                expect(data.FIELDS.some(([, info]) => (info as any).type === now)).toBe(false);
                data.TYPES[older] = data.TYPES[now];
                delete data.TYPES[now];
            }
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
        });

        it('needs a table per family: the same names have other codes on Xahau and on the XRP Ledger', () => {
            const xahauAsXrpl = names(xahau(), 'xrpl');
            expect(xahauAsXrpl).toEqual(expect.arrayContaining([
                'TRANSACTION_TYPES.CredentialCreate', 'TRANSACTION_TYPES.XChainCommit', 'TRANSACTION_TYPES.DIDSet',
                'FIELDS.DomainID', 'FIELDS.CredentialType', 'FIELDS.HookOn', 'FIELDS.AMMID',
            ]));
            const remapped = compareDefinitions(xahau(), 'xrpl')
                .filter((item) => item.table === 'TRANSACTION_TYPES' && /^-?\d+$/.test(item.builtIn));
            expect(remapped).toHaveLength(23);
            expect(names(xrpl(), 'xahau')).toEqual(expect.arrayContaining(['FIELDS.ObjectID']));
        });
    });

    describe('the family of a network', () => {
        it('is known for each network of the app configuration, and is its own family', () => {
            const families = NetworkConfig.networks.map((network) =>
                [network.key, definitionFamily(network), network.nativeAsset.asset]);
            expect(families).toEqual([
                ['MAINNET', 'xrpl', 'XRP'], ['XAHAU', 'xahau', 'XAH'], ['XAHAUTESTNET', 'xahau', 'XAH'],
                ['TESTNET', 'xrpl', 'XRP'], ['DEVNET', 'xrpl', 'XRP'],
            ]);
            // each of them has real definitions in the fixtures
            expect(new Set(REAL.map(([, , key]) => key))).toEqual(new Set(NetworkConfig.networks.map((n) => n.key)));
        });

        it('comes from the network record of the app: the key and the network id together', () => {
            expect(definitionFamily({ key: 'MAINNET', networkId: 0 })).toBe('xrpl');
            expect(definitionFamily({ key: 'XAHAU', networkId: 21337 })).toBe('xahau');
            // another network with the network id of a known one, or a known key with another id: no family
            expect(definitionFamily({ key: 'CUSTOM', networkId: 0 })).toBeUndefined();
            expect(definitionFamily({ key: 'MAINNET', networkId: 21337 })).toBeUndefined();
            expect(definitionFamily({ key: 'MYDEVNET', networkId: 1337 })).toBeUndefined();
            expect(definitionFamily({ networkId: 0 })).toBeUndefined();
            expect(definitionFamily({ key: 'toString', networkId: 0 })).toBeUndefined();
            expect(definitionFamily(undefined)).toBeUndefined();
        });

        it('the Xahau table of the app is the table of Xahau Mainnet and of Xahau Testnet, and newer than the one of the codec', () => {
            const builtIn = builtInDefinitions('xahau') as Record<string, any>;
            const kept = ['TYPES', 'LEDGER_ENTRY_TYPES', 'FIELDS', 'TRANSACTION_RESULTS', 'TRANSACTION_TYPES',
                'TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES', 'native_currency_code'];
            for (const reply of [xahauMainnet, xahauTestnet]) {
                const real = normalizeDefinitions(reply, 'XAH') as Record<string, any>;
                for (const key of kept) expect([key, builtIn[key]]).toEqual([key, real[key]]);
            }
            expect(builtIn.hash).toBe(xahauMainnet.result.hash);
            // the codec package has an older Xahau table
            const codec = Object.keys(packageXahau.TRANSACTION_TYPES);
            expect([codec.length, Object.keys(builtIn.TRANSACTION_TYPES).length]).toEqual([49, 77]);
            expect(builtIn.TRANSACTION_TYPES).toMatchObject({ Remit: 95, AMMCreate: 35, Cron: 92 });
            expect(packageXahau.FIELDS.length).toBeLessThan(builtIn.FIELDS.length);
        });

        it('has the table of the codec package (XRP Ledger) and the table of the network (Xahau), one entry per name', () => {
            const tables = { xrpl: packageXrpl, xahau: xahauMainnet.result } as const;
            for (const family of ['xrpl', 'xahau'] as const) {
                const builtIn = builtInDefinitions(family);
                expect(builtIn.TRANSACTION_TYPES).toEqual(tables[family].TRANSACTION_TYPES);
                expect(builtIn.TYPES).toEqual(tables[family].TYPES);
                const fields = new Map(builtIn.FIELDS.map(([name, info]) => [name, info]));
                // one entry per name
                expect(fields.size).toBe(builtIn.FIELDS.length);
                const codec = new Map((tables[family].FIELDS as [string, any][]).map(([name, info]) => [name, info]));
                expect([...fields.keys()].sort()).toEqual([...codec.keys()].sort());
                for (const [name, info] of fields) {
                    const forms = NOT_COMPARED_FIELDS[family][name];
                    expect([name, info]).toEqual([name, forms ? forms[0] : codec.get(name)]);
                }
                // usable as definitions, and it agrees with itself; no two fields of the bytes in one place
                expect(compareDefinitions(held(builtIn), family)).toEqual([]);
                const places = builtIn.FIELDS.filter(([, info]) => (info as any).isSerialized)
                    .map(([, info]) => `${(info as any).type}/${(info as any).nth}`);
                expect(new Set(places).size).toBe(places.length);
            }
            expect(builtInDefinitions('xrpl').TRANSACTION_TYPES)
                .toEqual((binary.DEFAULT_DEFINITIONS as any).TRANSACTION_TYPES);
            expect(builtInDefinitions('xahau').native_currency_code).toBe('XAH');
        });
    });

    describe('a known name with another code is a difference', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known transaction type remapped (%s)', (_name, real, family) => {
                const data = real();
                const { Payment, TrustSet } = data.TRANSACTION_TYPES;
                data.TRANSACTION_TYPES.Payment = TrustSet;
                expect(compareDefinitions(data, family)).toEqual(expect.arrayContaining([
                    { table: 'TRANSACTION_TYPES', name: 'Payment', builtIn: String(Payment), node: String(TrustSet) },
                ]));
            },
        );

        it('two known transaction types exchanged', () => {
            const data = xrpl();
            const { OfferCreate, OfferCancel } = data.TRANSACTION_TYPES;
            Object.assign(data.TRANSACTION_TYPES, { OfferCreate: OfferCancel, OfferCancel: OfferCreate });
            expect(names(data, 'xrpl').sort())
                .toEqual(['TRANSACTION_TYPES.OfferCancel', 'TRANSACTION_TYPES.OfferCreate']);
        });

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known field remapped: its type (%s)', (_name, real, family) => {
                const data = real();
                fieldOf(data, 'Destination').type = 'Blob';
                expect(compareDefinitions(data, family)).toEqual(expect.arrayContaining([
                    { table: 'FIELDS', name: 'Destination', builtIn: 'AccountID/3/111', node: 'Blob/3/111' },
                ]));
                expect(names(data, family)).toEqual(['FIELDS.Destination']);
            },
        );

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known field remapped: its nth (%s)', (_name, real, family) => {
                const data = real();
                fieldOf(data, 'DestinationTag').nth = 250;
                expect(names(data, family)).toEqual(['FIELDS.DestinationTag']);
            },
        );

        it.each(['isSerialized', 'isSigningField', 'isVLEncoded'])(
            'one serialisation flag of a known field changed: %s', (flag) => {
                for (const [real, family] of [[xrpl, 'xrpl'], [xahau, 'xahau']] as const) {
                    const data = real();
                    const field = fieldOf(data, 'SendMax');
                    field[flag] = !field[flag];
                    expect(names(data, family)).toEqual(['FIELDS.SendMax']);
                }
            },
        );

        it('a second entry of a known field name (the codec uses the last one)', () => {
            const data = xrpl();
            data.FIELDS.push(['Destination', { ...fieldOf(data, 'Destination'), nth: 250 }] as any);
            expect(names(data, 'xrpl')).toEqual(['FIELDS.Destination']);
        });

        it('the code of a known type name changed', () => {
            const data = xrpl();
            const { AccountID, Blob } = data.TYPES;
            Object.assign(data.TYPES, { AccountID: Blob, Blob: AccountID });
            expect(names(data, 'xrpl')).toEqual(expect.arrayContaining(['TYPES.AccountID', 'TYPES.Blob']));
        });

        it('the value of a known transaction flag changed', () => {
            const data = xrpl();
            data.TRANSACTION_FLAGS!.Payment.tfPartialPayment = 4096;
            expect(names(data, 'xrpl')).toEqual(['TRANSACTION_FLAGS.Payment.tfPartialPayment']);

            const account = xrpl();
            account.ACCOUNT_SET_FLAGS!.asfDisableMaster = 99;
            expect(names(account, 'xrpl')).toEqual(['ACCOUNT_SET_FLAGS.asfDisableMaster']);

            const hooks = xahau();
            hooks.TRANSACTION_FLAGS_INDICES!.AccountSet.asfTshCollect = 99;
            expect(names(hooks, 'xahau')).toEqual(['TRANSACTION_FLAGS_INDICES.AccountSet.asfTshCollect']);
        });

        it('gives an error text with the names and the codes, and not more than five of them', () => {
            const data = xrpl();
            for (const name of ['Payment', 'TrustSet', 'OfferCreate', 'OfferCancel', 'AccountSet', 'AccountDelete']) {
                data.TRANSACTION_TYPES[name] += 2000;
            }
            const error = new DefinitionsMismatchError(compareDefinitions(data, 'xrpl'));
            expect(error.mismatches).toHaveLength(6);
            expect(error.message).toContain('TRANSACTION_TYPES.Payment: 2000 (built in: 0)');
            expect(error.message).toContain('and 1 more');
        });
    });

    describe('a code that the table knows belongs to the built-in name', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new transaction type name with the code of a known type (%s)', (_name, real, family) => {
                const data = real();
                data.TRANSACTION_TYPES.FutureGift = data.TRANSACTION_TYPES.Payment;
                expect(names(data, family)).toContain('TRANSACTION_TYPES.FutureGift');
                // also when the known name is not in the table of the node
                delete data.TRANSACTION_TYPES.Payment;
                expect(names(data, family)).toEqual(['TRANSACTION_TYPES.FutureGift']);
            },
        );

        it('a transaction type code that the codec does not keep in full', () => {
            for (const code of [65536, 131072, -2]) {
                const data = xrpl();
                data.TRANSACTION_TYPES.FutureGift = code;
                expect([code, names(data, 'xrpl')]).toEqual([code, ['TRANSACTION_TYPES.FutureGift']]);
            }
        });

        it('two new transaction type names with one code', () => {
            const data = xrpl();
            Object.assign(data.TRANSACTION_TYPES, { FutureGift: 4000, FutureLoan: 4000 });
            expect(names(data, 'xrpl')).toEqual(['TRANSACTION_TYPES.FutureLoan']);
        });

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new field name in the place of a known field (%s)', (_name, real, family) => {
                const data = real();
                data.FIELDS.push(newField('Reward', 'Amount', 1));
                expect(names(data, family)).toEqual(expect.arrayContaining(['FIELDS.Reward']));
                // also when the known name is not in the table of the node
                data.FIELDS = data.FIELDS.filter(([name]) => name !== 'Amount');
                expect(names(data, family)).toEqual(['FIELDS.Reward']);
                // also a name that is not in the bytes can not have the place of a field
                const quiet = real();
                quiet.FIELDS.push(newField('Reward', 'Amount', 1, false));
                expect(names(quiet, family)).toEqual(['FIELDS.Reward']);
                // in a free place it can
                const free = real();
                free.FIELDS.push(newField('Reward', 'Amount', 250, false));
                expect(names(free, family)).toEqual([]);
            },
        );

        it('a new field outside what the codec keeps, and two new fields in one place', () => {
            const outside = xrpl();
            outside.FIELDS.push(newField('FutureField', 'UInt32', 256), newField('FutureZero', 'UInt32', 0));
            expect(names(outside, 'xrpl')).toEqual(['FIELDS.FutureField', 'FIELDS.FutureZero']);
            const twice = xrpl();
            twice.FIELDS.push(newField('FutureField', 'UInt32', 250), newField('FutureOther', 'UInt32', 250));
            expect(names(twice, 'xrpl')).toEqual(['FIELDS.FutureOther']);
        });

        it('a new type name with the code of a known type', () => {
            const data = xrpl();
            data.TYPES.FutureType = data.TYPES.AccountID;
            expect(names(data, 'xrpl')).toEqual(['TYPES.FutureType']);
            // a new type name with a code of its own is not a fault, whatever the code
            const free = xrpl();
            Object.assign(free.TYPES, { FutureType: 99, FutureMark: 10005, FutureNone: -3 });
            expect(names(free, 'xrpl')).toEqual([]);
        });

        it('takes a renamed name only for the code of its own built-in name', () => {
            // the real names of the lists agree (see the real networks); with another known code they do not
            const fields = xrpl();
            Object.assign(fieldOf(fields, 'ImmutableFlags'), { nth: fieldOf(fields, 'SourceTag').nth });
            expect(names(fields, 'xrpl')).toEqual(expect.arrayContaining(['FIELDS.ImmutableFlags']));
            const types = xahau();
            types.TRANSACTION_TYPES.SetFee = types.TRANSACTION_TYPES.Payment;
            expect(names(types, 'xahau')).toContain('TRANSACTION_TYPES.SetFee');
            // and not next to the built-in name
            const both = xahau();
            both.TRANSACTION_TYPES.Fee = both.TRANSACTION_TYPES.SetFee;
            expect(names(both, 'xahau')).toEqual(['TRANSACTION_TYPES.Fee']);
        });

        it('a new flag name for a bit with a built-in name is not a fault of the table: a log line, and both names in the review', () => {
            // a real network can give a bit a second name: the signing on that network must go on
            const account = xrpl();
            account.ACCOUNT_SET_FLAGS = { asfSomething: 4, ...account.ACCOUNT_SET_FLAGS };
            account.TRANSACTION_FLAGS_INDICES!.AccountSet = { ...account.ACCOUNT_SET_FLAGS };
            const payment = xahau();
            payment.TRANSACTION_FLAGS!.Payment = { tfOther: 131072, ...payment.TRANSACTION_FLAGS!.Payment };
            expect(compareDefinitions(account, 'xrpl')).toEqual([]);
            expect(compareDefinitions(payment, 'xahau')).toEqual([]);
            expect(flagNamesWithKnownValue(account, 'xrpl').map((item) => `${item.table}.${item.name}`))
                .toEqual(['TRANSACTION_FLAGS_INDICES.AccountSet.asfSomething', 'ACCOUNT_SET_FLAGS.asfSomething']);
            expect(flagNamesWithKnownValue(payment, 'xahau')).toEqual([
                { table: 'TRANSACTION_FLAGS.Payment', name: 'tfOther', builtIn: 'the value of tfPartialPayment', node: '131072' },
            ]);
            // no real network of today has such a name
            for (const [, reply, , , family, asset] of REAL) {
                expect(flagNamesWithKnownValue(held(reply, asset), family)).toEqual([]);
            }
            // the review: the built-in name, and the second name with the mark of the network
            jest.mocked(NetworkService.getNetworkDefinitions)
                .mockReturnValue(createNetworkDefinitions(withBuiltInFlagNames(payment, 'xahau')));
            const flags = new FlagParser(TransactionTypes.Payment, 131072).get();
            expect(Object.keys(flags).filter((name) => flags[name])).toEqual(['tfPartialPayment', 'tfOther']);
            expect(flagLabel('Payment', 'tfOther')).toBe('(name from the network) tfOther');
            expect(flagLabel('Payment', 'tfPartialPayment')).toBe('tfPartialPayment');
            // SetFlag: the built-in name is the one that the review reads
            jest.mocked(NetworkService.getNetworkDefinitions)
                .mockReturnValue(createNetworkDefinitions(withBuiltInFlagNames(account, 'xrpl')));
            expect(new FlagParser(TransactionTypes.AccountSet, 4).getIndices()).toBe('asfDisableMaster');
        });
    });

    describe('a name that is not compared has one of its known forms', () => {
        it('the form of the real networks', () => {
            expect(NOT_COMPARED_FIELDS.xrpl.Generic[0]).toEqual(fieldOf(xrpl(), 'Generic'));
            // Xahau: no such name, the table of the app has the forms of the network
            expect(NOT_COMPARED_FIELDS.xahau).toEqual({});
            expect(fieldOf(builtInDefinitions('xahau'), 'hash')).toEqual(fieldOf(xahau(), 'hash'));
        });

        it.each([
            ['xahau', 'hash', { type: 'Amount', nth: 9, isSerialized: true, isSigningField: true }],
            ['xahau', 'hash', { nth: 1, isSerialized: true }],
            ['xahau', 'index', { isSerialized: true, isSigningField: true }],
            ['xahau', 'Metadata', { type: 'Blob', nth: 2, isSerialized: true }],
            ['xrpl', 'Generic', { type: 'AccountID', nth: 3 }],
            ['xrpl', 'Generic', { nth: 1 }],
        ] as const)('%s: %s in another form', (family, name, change) => {
            const data = family === 'xahau' ? xahau() : xrpl();
            Object.assign(fieldOf(data, name), change);
            expect(names(data, family)).toContain(`FIELDS.${name}`);
        });
    });

    describe('names that the built-in table does not know stay allowed', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new transaction type, type, field, flag and flag group with codes of their own (%s)', (
                _name, real, family,
            ) => {
                const data = real();
                data.TRANSACTION_TYPES.FutureTransaction = 4094;
                data.TYPES.FutureType = 99;
                data.FIELDS.push(newField('FutureField', 'UInt32', 250), newField('FutureValue', 'FutureType', 1));
                data.TRANSACTION_FLAGS!.Payment.tfFutureFlag = 0x00800000;
                data.TRANSACTION_FLAGS!.FutureTransaction = { tfFutureOnly: 1 };
                expect(compareDefinitions(data, family)).toEqual([]);
            },
        );

        it('names of the object prototype are names like every other name', () => {
            const data = xrpl();
            ['constructor', 'toString', 'hasOwnProperty'].forEach((name, index) => {
                data.TRANSACTION_TYPES[name] = 4000 + index;
                data.TYPES[name] = 90 + index;
                data.FIELDS.push(newField(name, 'UInt32', 240 + index));
            });
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
        });

        it('a network that does not have a known name is not a difference', () => {
            const data = xrpl();
            delete data.TRANSACTION_TYPES.AMMCreate;
            data.FIELDS = data.FIELDS.filter(([name]) => name !== 'DestinationTag');
            delete data.TRANSACTION_FLAGS!.Payment;
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
        });
    });

    describe('the review reads a known flag by its built-in name', () => {
        const parser = (data: NetworkDefinitionsData, type: TransactionTypes, flags: number) => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(createNetworkDefinitions(data));
            return new FlagParser(type, flags);
        };

        it('adds the built-in names that a node leaves out, and keeps the other names of the node', () => {
            const data = xrpl();
            delete data.TRANSACTION_FLAGS!.Payment.tfPartialPayment;
            delete data.TRANSACTION_FLAGS!.NFTokenCreateOffer;
            delete data.ACCOUNT_SET_FLAGS!.asfDisableMaster;
            delete data.TRANSACTION_FLAGS_INDICES!.AccountSet.asfDisableMaster;
            data.TRANSACTION_FLAGS!.Payment.tfFutureFlag = 0x00800000;
            data.TRANSACTION_FLAGS!.FutureTransaction = { tfFutureOnly: 1 };
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
            // without the names: the review does not read these bits
            expect(parser(data, TransactionTypes.Payment, 131072).get().tfPartialPayment).toBeUndefined();
            expect(parser(data, TransactionTypes.NFTokenCreateOffer, 1).get()).toEqual({ '0x00000001': true });
            expect(parser(data, TransactionTypes.AccountSet, 4).getIndices()).toBe('4');

            const named = withBuiltInFlagNames(data, 'xrpl');
            expect(parser(named, TransactionTypes.Payment, 131072).get()).toMatchObject({ tfPartialPayment: true });
            expect(parser(named, TransactionTypes.Payment, 0x00800000).get())
                .toMatchObject({ tfPartialPayment: false, tfFutureFlag: true });
            expect(parser(named, TransactionTypes.NFTokenCreateOffer, 1).get()).toEqual({ tfSellNFToken: true });
            expect(parser(named, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfDisableMaster');
            expect(named.ACCOUNT_SET_FLAGS).toEqual(named.TRANSACTION_FLAGS_INDICES!.AccountSet);
            expect(named.TRANSACTION_FLAGS!.FutureTransaction).toEqual({ tfFutureOnly: 1 });
            expect(compareDefinitions(named, 'xrpl')).toEqual([]);
            // the definitions of the node are not changed
            expect(data.TRANSACTION_FLAGS!.Payment.tfPartialPayment).toBeUndefined();
        });

        it('adds nothing but names: the values of a real network stay as they are', () => {
            for (const [, reply, , , family, asset] of REAL) {
                const data = held(reply, asset);
                const named = withBuiltInFlagNames(data, family) as Record<string, any>;
                for (const table of ['TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES']) {
                    for (const [group, flags] of Object.entries((data as any)[table] as Record<string, any>)) {
                        expect(named[table][group]).toMatchObject(flags as object);
                    }
                }
            }
            // Xahau gives every name of its table: no name is added there
            const named = withBuiltInFlagNames(xahau(), 'xahau') as Record<string, any>;
            expect(named.TRANSACTION_FLAGS).toEqual(xahau().TRANSACTION_FLAGS);
            expect(named.TRANSACTION_FLAGS_INDICES).toEqual(xahau().TRANSACTION_FLAGS_INDICES);
        });

        it('a known bit is never read by another name, also when that name is first in the table of the node', () => {
            // with the built-in names first the known name is read
            const data = xrpl();
            data.ACCOUNT_SET_FLAGS = { asfSomething: 4, ...data.ACCOUNT_SET_FLAGS };
            data.TRANSACTION_FLAGS_INDICES!.AccountSet = { ...data.ACCOUNT_SET_FLAGS };
            expect(parser(data, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfSomething');
            expect(parser(withBuiltInFlagNames(data, 'xrpl'), TransactionTypes.AccountSet, 4).getIndices())
                .toBe('asfDisableMaster');
        });
    });

    describe('every set flag of a transaction is shown', () => {
        const parser = (data: NetworkDefinitionsData, type: TransactionTypes, flags: any) => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(createNetworkDefinitions(data));
            return new FlagParser(type, flags);
        };
        const set = (flags: Record<string, boolean>) => Object.keys(flags).filter((name) => flags[name]);

        it('a bit that no table names: by its value, as an unknown flag', () => {
            const named = withBuiltInFlagNames(xrpl(), 'xrpl');
            // Payment: a known bit, a bit without a name, and the flags of every transaction
            const flags = parser(named, TransactionTypes.Payment, (0x00020000 | 0x00000008 | 0x80000000) >>> 0).get();
            expect(set(flags)).toEqual(['tfPartialPayment', '0x00000008']);
            expect(flagLabel('Payment', '0x00000008')).toBe('Unknown flag 0x00000008');
            expect(flagLabel('Payment', 'tfPartialPayment')).toBe('tfPartialPayment');
            // a transaction type without a flag group
            expect(parser(named, TransactionTypes.SetRegularKey, 0x00000004).get()).toEqual({ '0x00000004': true });
            expect(parser(named, TransactionTypes.SetRegularKey, 0x80000000).get()).toEqual({});
            // the parsed flags give the same number back
            expect(parser(named, TransactionTypes.Payment, 0).set({ tfPartialPayment: true, '0x00000008': true }))
                .toBe(0x00020008);
        });

        it('a name that the node leaves out of a group of the built-in table does not hide the bit', () => {
            // the real XRP Ledger names of today that the built-in table does not have, left out by a node
            const data = xrpl();
            const { tfSponsorCreatedAccount } = data.TRANSACTION_FLAGS!.Payment;
            expect(tfSponsorCreatedAccount).toBeGreaterThan(0);
            delete data.TRANSACTION_FLAGS!.Payment.tfSponsorCreatedAccount;
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
            const flags = parser(withBuiltInFlagNames(data, 'xrpl'), TransactionTypes.Payment, tfSponsorCreatedAccount).get();
            expect(set(flags)).toEqual([`0x${tfSponsorCreatedAccount.toString(16).toUpperCase().padStart(8, '0')}`]);
        });

        it('a name that only the network gives has a mark that says so', () => {
            const named = withBuiltInFlagNames(xrpl(), 'xrpl') as Record<string, any>;
            expect(named.__xamanFlagNamesOfNetwork['TRANSACTION_FLAGS.Payment']).toEqual(['tfSponsorCreatedAccount']);
            // a group that the built-in table does not have: every name of it
            expect(named.__xamanFlagNamesOfNetwork['TRANSACTION_FLAGS.SponsorshipSet'].length).toBeGreaterThan(0);
            expect(named.__xamanFlagNamesOfNetwork['TRANSACTION_FLAGS.TrustSet']).toBeUndefined();
            parser(named as any, TransactionTypes.Payment, 0);
            expect(flagLabel('Payment', 'tfSponsorCreatedAccount')).toBe('(name from the network) tfSponsorCreatedAccount');
            expect(flagLabel('Payment', 'tfPartialPayment')).toBe('tfPartialPayment');
            // the same after a second pass (definitions that were stored with the names)
            expect(withBuiltInFlagNames(named as any, 'xrpl')).toEqual(named);
        });

        it('a type that is a transaction type and a ledger entry type too: its flags are the flags of a transaction', () => {
            for (const [real, family] of [[xrpl, 'xrpl'], [xahau, 'xahau']] as const) {
                const named = withBuiltInFlagNames(real(), family);
                expect(set(parser(named, TransactionTypes.DepositPreauth, 0x00010008).get())).toEqual(['0x00000008', '0x00010000']);
                expect(parser(named, TransactionTypes.DepositPreauth, 0x80000000).get()).toEqual({});
            }
        });

        it('the bits of every transaction are the ones that the definitions of the network give, and the signature bit', () => {
            // the XRP Ledger has a second bit for every transaction; Xahau does not: there it is a bit without a name
            const inner = 0x40000000;
            expect(xrpl().TRANSACTION_FLAGS!.Universal).toMatchObject({ tfInnerBatchTxn: inner });
            expect(Object.values(xahau().TRANSACTION_FLAGS!.Universal ?? {})).not.toContain(inner);
            expect(set(parser(withBuiltInFlagNames(xrpl(), 'xrpl'), TransactionTypes.Payment, inner).get())).toEqual([]);
            expect(set(parser(withBuiltInFlagNames(xahau(), 'xahau'), TransactionTypes.Payment, inner).get())).toEqual(['0x40000000']);
            expect(set(parser(withBuiltInFlagNames(xahau(), 'xahau'), TransactionTypes.SetRegularKey, (inner | 0x80000000) >>> 0).get()))
                .toEqual(['0x40000000']);
        });

        it('a flag name of the network that has not the form of a name is not a name: the bit is shown by its value', () => {
            const data = xrpl();
            // names in the form of the keys of the app, a long text, a text with a line break
            Object.assign(data.TRANSACTION_FLAGS!.Payment, {
                '0x00020000': 0x00400000, 12345: 0x00800000, [`tf${'x'.repeat(200)}`]: 0x01000000, 'tfLine\nbreak': 0x02000000,
            });
            data.TRANSACTION_FLAGS_INDICES!.AccountSet = { 4: 99, 9: 4, ...data.TRANSACTION_FLAGS_INDICES!.AccountSet };
            data.ACCOUNT_SET_FLAGS = { ...data.TRANSACTION_FLAGS_INDICES!.AccountSet };
            // names are not in the bytes: the table is used
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
            const named = withBuiltInFlagNames(data, 'xrpl');
            const flags = parser(named, TransactionTypes.Payment, 0x03C20000).get();
            expect(set(flags)).toEqual(['tfPartialPayment', '0x00400000', '0x00800000', '0x01000000', '0x02000000']);
            for (const name of set(flags).slice(1)) expect(flagLabel('Payment', name)).toBe(`Unknown flag ${name}`);
            // SetFlag: the built-in name for its value, and a value with only such a name as that value
            expect(parser(named, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfDisableMaster');
            expect(parser(named, TransactionTypes.AccountSet, 99).getIndices()).toBe('99');
            expect(flagLabel('AccountSet', '99', 'TRANSACTION_FLAGS_INDICES')).toBe('Unknown flag 99');
        });

        it('SetFlag: the built-in name is read before a second name of the network, wherever that name is in the table', () => {
            const data = xrpl();
            data.TRANSACTION_FLAGS_INDICES!.AccountSet = { asfSomething: 4, ...data.TRANSACTION_FLAGS_INDICES!.AccountSet, asfOther: 4, asfNew: 77 };
            data.ACCOUNT_SET_FLAGS = { ...data.TRANSACTION_FLAGS_INDICES!.AccountSet };
            const named = withBuiltInFlagNames(data, 'xrpl');
            expect(parser(named, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfDisableMaster');
            // a value that only the network names: that name, with its mark before it
            expect(parser(named, TransactionTypes.AccountSet, 77).getIndices()).toBe('asfNew');
            expect(flagLabel('AccountSet', 'asfNew', 'TRANSACTION_FLAGS_INDICES')).toBe('(name from the network) asfNew');
            // also for definitions that have the name of the network before the built-in name
            const first = { asfSomething: 4, ...named.TRANSACTION_FLAGS_INDICES!.AccountSet };
            const stored = { ...named, ACCOUNT_SET_FLAGS: first,
                TRANSACTION_FLAGS_INDICES: { ...named.TRANSACTION_FLAGS_INDICES, AccountSet: first } };
            const reader = parser(stored as any, TransactionTypes.AccountSet, 4);
            expect(Object.keys((NetworkService.getNetworkDefinitions() as any).transactionFlagsIndices.AccountSet)[0]).toBe('asfSomething');
            expect(reader.getIndices()).toBe('asfDisableMaster');
        });

        it('SetFlag and ClearFlag: the name, also for a value as text; a value without a name as that value', () => {
            const named = withBuiltInFlagNames(xrpl(), 'xrpl');
            expect(parser(named, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfDisableMaster');
            expect(parser(named, TransactionTypes.AccountSet, '4').getIndices()).toBe('asfDisableMaster');
            expect(parser(named, TransactionTypes.AccountSet, 99).getIndices()).toBe('99');
            expect(flagLabel('AccountSet', '99', 'TRANSACTION_FLAGS_INDICES')).toBe('Unknown flag 99');
            expect(flagLabel('AccountSet', 'asfDisableMaster', 'TRANSACTION_FLAGS_INDICES')).toBe('asfDisableMaster');
            // flags as text are read as the number that the codec makes of them
            expect(set(parser(named, TransactionTypes.Payment, '131072').get())).toEqual(['tfPartialPayment']);
        });
    });

    describe('a new name of a network never stops the signing on that network', () => {
        // A table is refused only when a known name is changed or a known code is taken. What a request does
        // with a new name is checked for that request (signedAsShown.test.ts).
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'new names with codes of their own, of every kind (%s)', (_name, real, family) => {
                const data = real();
                // a field of the bytes that is not in the signed bytes (a new kind of signature)
                data.FIELDS.push(['FutureSignature', { type: 'Blob', nth: 240, isSerialized: true, isSigningField: false,
                    isVLEncoded: true }] as any);
                // names that are a known name, or a name that the signing reads, in another case of the letters
                data.FIELDS.push(newField('destination', 'AccountID', 241), newField('channel', 'Hash256', 242),
                    newField('amount', 'Amount', 243), newField('command', 'Blob', 244));
                // (a table with such type names is used; a request that uses one of them is held by the check of
                // that request, see signedAsShown.test.ts: "what is signed is the kind of thing that was reviewed")
                Object.assign(data.TRANSACTION_TYPES, { payment: 4001, paymentchannelauthorize: 4002, signin: 4003 });
                data.TYPES.accountid = 97;
                // a new field outside the bytes, in a free place
                data.FIELDS.push(newField('FutureMark', 'UInt32', 260, false));
                data.TRANSACTION_FLAGS!.Payment.tfFutureFlag = 0x00800000;
                expect(compareDefinitions(data, family)).toEqual([]);
            },
        );

        it('the new not-signed fields of the real networks of today (for information)', () => {
            for (const [, reply, , , family, asset] of REAL) {
                const data = held(reply, asset);
                const known = new Set(builtInDefinitions(family).FIELDS.map(([name]) => name));
                const found = data.FIELDS.filter(([name, info]) => !known.has(name) && (info as any).isSerialized &&
                    !(info as any).isSigningField).map(([name]) => name);
                expect(found).toEqual(NEW_NOT_SIGNED_FIELDS[family]);
            }
        });

        it('but not a name that the codec can not hold next to its own entries', () => {
            for (const name of ['65539', '-1', 'fromString', '__proto__']) {
                const data = xrpl();
                data.FIELDS.push(newField(name, 'UInt32', 240, false));
                expect([name, names(data, 'xrpl')]).toEqual([name, [`FIELDS.${name}`]]);
            }
        });
    });

    describe('what the codec can not work with, and what no real network has', () => {
        // Each rule here was held against every real table first: see the tests of the real names below.
        const realTables = () => [...REAL.map(([, reply, , , , asset]) => held(reply, asset)), held(liveXrpl),
            held(liveXahau), builtInDefinitions('xrpl'), builtInDefinitions('xahau')];

        it('every name of the real networks and of the built-in tables has the form of a name', () => {
            let checked = 0;
            for (const data of realTables()) {
                const flags = ['TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES', 'TRANSACTION_MUTABLE_FLAGS']
                    .flatMap((table) => Object.entries(((data as any)[table] ?? {}) as Record<string, object>))
                    .flatMap(([group, items]) => [group, ...Object.keys(items)]);
                const all = [...Object.keys(data.TYPES), ...Object.keys(data.TRANSACTION_TYPES),
                    ...data.FIELDS.map(([name]) => String(name)), ...flags];
                expect(all.filter((name) => !NAME_FORM.test(name))).toEqual([]);
                // the longest real name is far below the limit
                expect(Math.max(...all.map((name) => name.length))).toBeLessThan(48);
                checked += all.length;
            }
            expect(checked).toBeGreaterThan(5000);
        });

        it.each([
            ['a line break', 'Future\nName'], ['a space', 'Future Name'], ['only digits', '12345'], ['a sign', 'Future-Name'],
            ['a long text', 'F'.repeat(200)], ['nothing', ''], ['other characters', 'Futuré'],
        ])('a new name that has not the form of a name: %s', (_name, name) => {
            const type = xrpl();
            type.TRANSACTION_TYPES[name] = 4000;
            expect(names(type, 'xrpl')).toEqual([`TRANSACTION_TYPES.${name}`]);
            const field = xahau();
            field.FIELDS.push(newField(name, 'UInt32', 240));
            expect(names(field, 'xahau')).toEqual([`FIELDS.${name}`]);
            const outside = xahau();
            outside.FIELDS.push(newField(name, 'UInt32', 300, false));
            expect(names(outside, 'xahau')).toEqual([`FIELDS.${name}`]);
            const kind = xrpl();
            kind.TYPES[name] = 99;
            expect(names(kind, 'xrpl')).toEqual([`TYPES.${name}`]);
            // a name with a digit and an underscore after its first letter is a name
            const good = xrpl();
            good.TRANSACTION_TYPES.Future_Name9 = 4000;
            good.TYPES.Future_Name9 = 99;
            good.FIELDS.push(newField('Future_Name9', 'UInt32', 240));
            expect(names(good, 'xrpl')).toEqual([]);
        });

        it('a new transaction type with the name of a permission that the app knows', () => {
            // the table of permissions of the codec is the same for both families
            for (const [real, family] of [[xrpl, 'xrpl'], [xahau, 'xahau']] as const) {
                const data = real();
                data.TRANSACTION_TYPES.PaymentMint = 4000;
                expect(names(data, family)).toEqual(['TRANSACTION_TYPES.PaymentMint']);
                const other = real();
                other.TRANSACTION_TYPES.TrustlineFreeze = 4001;
                expect(names(other, family)).toEqual(['TRANSACTION_TYPES.TrustlineFreeze']);
            }
            // no real network has a transaction type with such a name
            const permissions = Object.keys((createNetworkDefinitions(builtInDefinitions('xrpl')) as any).granularPermissions);
            expect(permissions).toEqual(expect.arrayContaining(['PaymentMint', 'PaymentBurn', 'TrustlineFreeze']));
            for (const data of realTables()) {
                expect(Object.keys(data.TRANSACTION_TYPES).filter((name) => permissions.includes(name))).toEqual([]);
            }
        });

        it('a new field has the length mark that its type has: every real field has', () => {
            // in every real table and both built-in tables: the length is in front for exactly these three types
            for (const data of realTables()) {
                const other = data.FIELDS.filter(([, info]) => (info as any).isSerialized &&
                    (info as any).isVLEncoded !== ['Blob', 'AccountID', 'Vector256'].includes((info as any).type));
                expect(other.map(([name]) => name)).toEqual([]);
            }
            const forms = [['AccountID', false], ['Blob', false], ['Vector256', false], ['UInt32', true], ['Amount', true], ['Hash256', true]] as const;
            for (const [type, isVLEncoded] of forms) {
                const data = xrpl();
                data.FIELDS.push(['FutureField', { type, nth: 250, isSerialized: true, isSigningField: true, isVLEncoded }] as any);
                expect([type, names(data, 'xrpl')]).toEqual([type, ['FIELDS.FutureField']]);
                const good = xrpl();
                good.FIELDS.push(['FutureField', { type, nth: 250, isSerialized: true, isSigningField: true, isVLEncoded: !isVLEncoded }] as any);
                expect([type, names(good, 'xrpl')]).toEqual([type, []]);
            }
        });

        it('a type name that the codec has keeps the code of the codec, also when the table of the family does not list it', () => {
            const codec = builtInDefinitions('xrpl').TYPES;
            const missing = Object.keys(codec).filter((name) => !(name in builtInDefinitions('xahau').TYPES));
            expect(missing.sort()).toEqual(['Int32', 'Int64']);
            for (const name of ['Int32', 'Int64']) {
                expect(builtInDefinitions('xahau').TYPES[name]).toBeUndefined();
                const data = xahau();
                data.TYPES[name] = 77;
                expect([name, names(data, 'xahau')]).toEqual([name, [`TYPES.${name}`]]);
                const same = xahau();
                same.TYPES[name] = codec[name];
                expect([name, names(same, 'xahau')]).toEqual([name, []]);
            }
        });

        it('a new name with a type code or an nth that the codec can not hold, also outside the bytes', () => {
            for (const nth of [65536, 4294967296 + 3, -1, 1.5, 2 ** 40]) {
                const data = xrpl();
                data.FIELDS.push(newField('FutureMark', 'UInt32', nth, false));
                expect([nth, names(data, 'xrpl')]).toEqual([nth, ['FIELDS.FutureMark']]);
            }
            for (const code of [32768, 65536 + 8, -32769, 2 ** 32 + 8, 1.5]) {
                const data = xrpl();
                data.TYPES.FutureType = code;
                expect([code, names(data, 'xrpl')]).toEqual([code, ['TYPES.FutureType']]);
            }
            // the largest nth that a name outside the bytes can have
            const good = xrpl();
            good.FIELDS.push(newField('FutureMark', 'UInt32', 65535, false));
            expect(names(good, 'xrpl')).toEqual([]);
            // with such a table the codec reads the bytes of a known field as that field
            const definitions = createNetworkDefinitions(good);
            const json = { TransactionType: 'Payment', Account: 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY', Destination: 'rXUMMaPpZqPutoRszR29jtC8amWq3APkx', Amount: '1', Flags: 0 };
            expect(binary.decode(binary.encode(json, definitions), definitions)).toEqual(json);
        });
    });

    describe('the known names for which a node gives other details', () => {
        const none = { types: [], transactionTypes: [], fields: [], codes: {} };

        it('no real network of today has one: not the 8 nodes, not the older answers, not the built-in tables', () => {
            for (const [, reply, , , family, asset] of REAL) {
                expect(changedKnownNames(held(reply, asset), family)).toEqual(none);
                expect((withBuiltInFlagNames(held(reply, asset), family) as any).__xamanChangedNames).toEqual(none);
            }
            expect(changedKnownNames(held(liveXrpl), 'xrpl')).toEqual(none);
            expect(changedKnownNames(held(liveXahau), 'xahau')).toEqual(none);
            expect(changedKnownNames(builtInDefinitions('xrpl'), 'xrpl')).toEqual(none);
            expect(changedKnownNames(builtInDefinitions('xahau'), 'xahau')).toEqual(none);
        });

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'each kind: a transaction type, a type name, a field (%s)', (_name, real, family) => {
                const types = real();
                [types.TRANSACTION_TYPES.Payment, types.TRANSACTION_TYPES.TrustSet] =
                    [types.TRANSACTION_TYPES.TrustSet, types.TRANSACTION_TYPES.Payment];
                const { Payment, TrustSet } = real().TRANSACTION_TYPES;
                expect(changedKnownNames(types, family)).toEqual({
                    ...none, transactionTypes: ['Payment', 'TrustSet'],
                    // the codes that the node names in another way, with the built-in name of each
                    codes: { [Payment]: 'Payment', [TrustSet]: 'TrustSet' },
                });
                const kind = real();
                kind.TYPES.UInt8 = 77;
                expect(changedKnownNames(kind, family)).toEqual({ ...none, types: ['UInt8'] });
                for (const change of [{ nth: 250 }, { type: 'Blob' }, { isSigningField: false }, { isSerialized: false }, { isVLEncoded: true }]) {
                    const field = real();
                    Object.assign(fieldOf(field, 'DestinationTag'), change);
                    expect([change, changedKnownNames(field, family)]).toEqual([change, { ...none, fields: ['DestinationTag'] }]);
                }
                // a second entry of a known name with another form
                const twice = real();
                twice.FIELDS.push(['Destination', { ...fieldOf(twice, 'Destination'), nth: 250 }] as any);
                expect(changedKnownNames(twice, family).fields).toEqual(['Destination']);
            },
        );

        it('a name that only the node knows, with a code and a place of its own, is never one', () => {
            const data = xrpl();
            Object.assign(data.TRANSACTION_TYPES, { FutureTransaction: 4094 });
            data.TYPES.FutureType = 99;
            data.FIELDS.push(newField('FutureField', 'UInt32', 250), newField('FutureValue', 'FutureType', 1),
                newField('FutureMark', 'UInt32', 260, false));
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
            expect(changedKnownNames(data, 'xrpl')).toEqual(none);
            // a known name that the node does not have
            const less = xrpl();
            delete less.TRANSACTION_TYPES.AMMCreate;
            less.FIELDS = less.FIELDS.filter(([name]) => name !== 'DestinationTag');
            expect(changedKnownNames(less, 'xrpl')).toEqual(none);
        });

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a name that the table does not know with a code or a place of the table is one: in the bytes it is the built-in name (%s)',
            (_name, real, family) => {
                // a transaction type name with the code of a known type, also when the node does not have that type
                for (const without of [false, true]) {
                    const data = real();
                    data.TRANSACTION_TYPES.FutureGift = data.TRANSACTION_TYPES.OfferCancel;
                    if (without) delete data.TRANSACTION_TYPES.OfferCancel;
                    const list = changedKnownNames(data, family);
                    expect([without, list.transactionTypes]).toEqual([without, ['FutureGift']]);
                    expect(list.codes).toEqual({ [real().TRANSACTION_TYPES.OfferCancel]: 'OfferCancel' });
                }
                // the code that the bytes keep: 16 bits
                const high = real();
                high.TRANSACTION_TYPES.FutureGift = 65536 + high.TRANSACTION_TYPES.OfferCancel;
                expect(changedKnownNames(high, family).transactionTypes).toEqual(['FutureGift']);
                // a field name in the place of a known field: before it, after it, and without it
                for (const form of ['before', 'after', 'without']) {
                    const data = real();
                    const note = ['Note', { ...fieldOf(data, 'OfferSequence') }] as any;
                    if (form === 'before') data.FIELDS.unshift(note); else data.FIELDS.push(note);
                    if (form === 'without') data.FIELDS = data.FIELDS.filter(([name]) => name !== 'OfferSequence');
                    expect([form, changedKnownNames(data, family)]).toEqual([form, { ...none, fields: ['Note'] }]);
                }
                // not a name outside the bytes
                const quiet = real();
                quiet.FIELDS.push(['Note', { ...fieldOf(quiet, 'OfferSequence'), isSerialized: false }] as any);
                expect(changedKnownNames(quiet, family)).toEqual(none);
                // a type name with the code of a known type
                const kind = real();
                kind.TYPES.FutureType = kind.TYPES.AccountID;
                expect(changedKnownNames(kind, family)).toEqual({ ...none, types: ['FutureType'] });
            },
        );

        it('the names that are not compared and the renamed names of the real networks are not such names', () => {
            // the real XRP Ledger: `Generic` in its real form, `ImmutableFlags` in the place of `MutableFlags`
            expect(fieldOf(xrpl(), 'ImmutableFlags')).toBeDefined();
            expect(changedKnownNames(xrpl(), 'xrpl')).toEqual(none);
            // a name that is not compared, in a form that is not one of its known forms, is
            const data = xrpl();
            Object.assign(fieldOf(data, 'Generic'), { type: 'AccountID', nth: 3 });
            expect(changedKnownNames(data, 'xrpl').fields).toEqual(['Generic']);
        });

        it('the list is made each time the definitions are prepared, never taken from what was given', () => {
            const data = xrpl() as Record<string, any>;
            data.__xamanChangedNames = { types: ['Amount'], transactionTypes: ['Payment'], fields: ['Destination'] };
            expect((withBuiltInFlagNames(data as any, 'xrpl') as any).__xamanChangedNames).toEqual(none);
            data.TRANSACTION_TYPES.Payment = 4000;
            delete data.__xamanChangedNames;
            const prepared = withBuiltInFlagNames(data as any, 'xrpl') as any;
            expect(prepared.__xamanChangedNames).toEqual({ ...none, transactionTypes: ['Payment'] });
            // usable as definitions, and the same after a second pass
            expect(createNetworkDefinitions(prepared).rawDefinitions.__xamanChangedNames).toEqual(prepared.__xamanChangedNames);
            expect(withBuiltInFlagNames(prepared, 'xrpl')).toEqual(prepared);
        });
    });

    describe('a network without a family', () => {
        it('gets the differences with the nearest table, for a log line only', () => {
            expect(differencesWithNearestTable(xrpl())).toEqual([]);
            expect(differencesWithNearestTable(xahau())).toEqual([]);
            const data = xahau();
            data.TRANSACTION_TYPES.Payment = 5;
            expect(differencesWithNearestTable(data).map((item) => item.name)).toContain('Payment');
        });
    });

    it('does not change the definitions that it checks', () => {
        const data = xrpl();
        data.TRANSACTION_TYPES.Payment = 5;
        const before = JSON.stringify(data);
        const builtIn = JSON.stringify(builtInDefinitions('xrpl'));
        compareDefinitions(data, 'xrpl');
        withBuiltInFlagNames(data, 'xrpl');
        differencesWithNearestTable(data);
        expect(JSON.stringify(data)).toBe(before);
        expect(JSON.stringify(builtInDefinitions('xrpl'))).toBe(builtIn);
    });
});
