import { binary, XrplDefinitions } from 'xrpl-accountlib';
import { NetworkDefinitionsData, normalizeDefinitions } from './normalizeDefinitions';
// The Xahau table of the app: the definitions of Xahau Mainnet (read on 4 December 2026; Xahau Testnet gave
// the same table). The codec package has an older Xahau table (49 transaction types, the network has 77) and
// no newer version, so the app has its own. A test holds this file against the answer of the network.
import xahauBuiltIn from './definitions/xahau.json';

/*
 * The definitions of a node are held against the table that is built into the app (issue 627).
 *
 * A name that the built-in table knows must have the built-in code:
 *   - a type name (TYPES): its code
 *   - a transaction type name (TRANSACTION_TYPES): its code
 *   - a field name (FIELDS): its type, its nth and its three serialisation flags
 *   - a transaction flag name: its value
 * A code that the built-in table knows belongs to the built-in name: a name that the table does not know
 * must have a code of its own. New amendments stay possible in the free codes, and the review shows such a
 * name with its warning.
 *
 * The design rule: a table is refused only when a name that the built-in table knows is changed, or when a
 * code of the built-in table is taken (or when the codec can not work with the table at all). A NEW name of a
 * network, with a code of its own, never stops the signing on that network: what a request does with such a
 * name is checked for that request, before its signature (`signedAsShown.ts`).
 *
 * There are two built-in tables, one per network family: the same name can have another code on Xahau than
 * on the XRP Ledger (on the real networks: 23 transaction types and 11 fields). The XRP Ledger table is the
 * table of the codec package; the Xahau table is a file of the app (`definitions/xahau.json`).
 *
 * The family of a network comes from what the app knows about that network (its own network record), never
 * from the answer of a node: a node can not select the table that it is held against. Only the networks of
 * the app configuration have a family. Each other network (a custom network, a network of a new amendment,
 * a sidechain) has no table that is known to be right for it, and its definitions are used as before.
 */

export type DefinitionFamily = 'xrpl' | 'xahau';

export interface DefinitionMismatch {
    table: string;
    name: string;
    builtIn: string;
    node: string;
}

type FieldInfo = { type: string; nth: number; isSerialized: boolean; isSigningField: boolean; isVLEncoded: boolean };
type FlagGroups = Map<string, Map<string, number>>;
type CodeTable = 'TYPES' | 'TRANSACTION_TYPES';
type Reference = {
    // the names of the permissions that the codec has next to the transaction types
    permissions: Set<string>;
    // the name of the built-in field in each place, also of a field that is not in the bytes
    places: Map<string, string>;
    data: NetworkDefinitionsData;
    codes: Record<CodeTable, Map<string, number>>;
    names: Record<CodeTable, Map<number, string>>;
    fields: Map<string, FieldInfo>;
    codecFields: Map<string, FieldInfo>;
    fieldNames: Map<string, string>;
    flags: FlagGroups;
};

/**
 * What the app does with definitions that fail the check, on a network with a family:
 *   - 'log': they are used as the node gives them, with a log line
 *   - 'warn': as 'log', and the review of a request that uses a name for which the node gives other details
 *     than the built-in table says so, and asks the user to confirm before the signature
 *   - 'enforce': they are not used, and the app does not sign on that node
 * The default is 'warn': a network that gives another code for a name that the app knows must stay usable
 * before the app has a new table, and the user must know. What a request does with the definitions of the
 * node is checked for each request, before its signature (`signedAsShown.ts`), in every mode.
 */
export const DefinitionsCheck: { mode: 'log' | 'warn' | 'enforce' } = { mode: 'warn' };

/**
 * The names for which a node gives other details than the built-in table:
 *   - a name of the built-in table: a type name or a transaction type name with another code, a field with
 *     another type, nth or serialisation flag;
 *   - a name that the table does not know and that has a code of the table (a type name, a transaction type
 *     name) or the place of a field of the table: in the bytes it is the built-in name.
 * A name that the built-in table does not know, with a code or a place of its own (a new name of the
 * network), is never one of these.
 * `codes`: the transaction type codes for which the node has another name than the built-in table, with
 * the built-in name (a permission value can be given as a number: the code + 1).
 */
export type ChangedNames = {
    types: string[]; transactionTypes: string[]; fields: string[]; codes: Record<string, string>;
};

// The networks of the app configuration (`NetworkConfig.networks`), by the key and the network id of the
// network record of the app. The real definitions of each of these were held against the table of its
// family (see the test fixtures).
const FAMILY_BY_NETWORK = new Map<string, { networkId: number; family: DefinitionFamily }>([
    ['MAINNET', { networkId: 0, family: 'xrpl' }],
    ['TESTNET', { networkId: 1, family: 'xrpl' }],
    ['DEVNET', { networkId: 2, family: 'xrpl' }],
    ['XAHAU', { networkId: 21337, family: 'xahau' }],
    ['XAHAUTESTNET', { networkId: 21338, family: 'xahau' }],
]);

const form = (type: string, nth: number, flags: string): FieldInfo => ({
    type, nth, isSerialized: flags[0] === '1', isSigningField: flags[1] === '1', isVLEncoded: flags[2] === '1',
});

// Field names that are not compared with the codec table, per family, with the forms that are accepted for
// them. None of them is a field of a transaction: they name the parts of a ledger answer (a transaction with
// its hash, a ledger entry with its index, the metadata), so they are never in the bytes that the app signs.
// The real networks give another form for them than the codec table of the family, so a plain compare would
// refuse every real node:
//   - XRP Ledger: `Generic` (type Unknown, nth 0) is "serialised" on the nodes and not in the table.
//   - Xahau: none. The Xahau table is the table of the network itself.
// The first form of each name is the form of the real networks, and the app uses that form in its own
// built-in table. A node must give one of the listed forms, and nothing else. A test holds the real
// definitions against the codec tables without this list: these names are the only differences. A new
// difference on a real network shows there, as a test that fails.
export const NOT_COMPARED_FIELDS: Record<DefinitionFamily, Record<string, FieldInfo[]>> = {
    xrpl: {
        Generic: [form('Unknown', 0, '110'), form('Unknown', 0, '010'), form('Unknown', 0, '000')],
    },
    xahau: {},
};

// Names of the real networks that have the code of a built-in name: the network gave that code another name
// and does not have the built-in name. Only these names can have a built-in code, and only the code of the
// built-in name that is given here. A test holds the real definitions against the tables without this list:
// these names are the only ones of the networks of today. The three XRPL type names are the names of older
// server versions for the types that are Hash192 / Hash384 / Hash512 now.
export const RENAMED: Record<DefinitionFamily, Record<CodeTable | 'FIELDS', Record<string, string>>> = {
    xrpl: {
        TYPES: { UInt192: 'Hash192', UInt384: 'Hash384', UInt512: 'Hash512' },
        TRANSACTION_TYPES: {},
        FIELDS: { ImmutableFlags: 'MutableFlags' },
    },
    xahau: { TYPES: {}, TRANSACTION_TYPES: {}, FIELDS: {} },
};
const NOT_RENAMED = { TYPES: {}, TRANSACTION_TYPES: {}, FIELDS: {} };

// For information (no rule of the table check): the new fields of the real networks of today that are in
// the bytes of a transaction and not in the bytes that are signed (a signature). A request that uses such a
// field is not signed (the app does not know the field as a signature), every other request is.
export const NEW_NOT_SIGNED_FIELDS: Record<DefinitionFamily, string[]> = {
    xrpl: ['SponsorSignature'],
    xahau: [],
};

// The form of a name of the real networks: letters, digits and underscore, a letter first, not long. The
// review shows names of a node, so a name of another form is not a name (no real network has one).
export const NAME_FORM = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
// a field name that the codec can not hold next to its own entries
const NOT_A_FIELD_NAME = /^fromString$/;
// the types whose values have their length in front (in every real table and both built-in tables)
const LENGTH_TYPES = ['Blob', 'AccountID', 'Vector256'];
// what the codec can hold of a type code and of an nth, also for a field that is not in the bytes
const TYPE_CODE_RANGE = [-32768, 32767];
const NTH_RANGE = [0, 65535];

const FLAG_TABLES = ['TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES', 'TRANSACTION_MUTABLE_FLAGS'];
// the flag tables that the review reads names from
const REVIEW_FLAG_TABLES = ['TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES'];

// What the codec keeps: 16 bits of a transaction type code; one byte of the type code and of the nth of a
// field that is in the bytes
const CODE_MAX = 0xFFFF;
const BYTE_MAX = 0xFF;

const BUILT_IN: Record<DefinitionFamily, { source: unknown; nativeAsset: string }> = {
    xrpl: { source: binary.DEFAULT_DEFINITIONS, nativeAsset: 'XRP' },
    xahau: { source: xahauBuiltIn, nativeAsset: 'XAH' },
};

const references = new Map<DefinitionFamily, Reference>();

const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

const flagGroups = (data: NetworkDefinitionsData): FlagGroups => {
    const groups: FlagGroups = new Map();
    const add = (name: string, flags: unknown) => {
        if (flags && typeof flags === 'object') groups.set(name, new Map(Object.entries(flags as object)));
    };
    for (const table of FLAG_TABLES) {
        for (const [group, flags] of Object.entries((data as any)[table] ?? {})) add(`${table}.${group}`, flags);
    }
    add('ACCOUNT_SET_FLAGS', (data as any).ACCOUNT_SET_FLAGS);
    return groups;
};

const sameField = (a: FieldInfo, b: FieldInfo) =>
    a.type === b.type && a.nth === b.nth && a.isSerialized === b.isSerialized &&
    a.isSigningField === b.isSigningField && a.isVLEncoded === b.isVLEncoded;

const fieldText = (info: FieldInfo) =>
    `${info.type}/${info.nth}/${[info.isSerialized, info.isSigningField, info.isVLEncoded].map(Number).join('')}`;

// the place of a field in the bytes: the code of its type and its nth
const place = (types: Record<string, number>, info: FieldInfo) => `${types[info.type]}/${info.nth}`;

const inverse = (codes: Record<string, number>) =>
    new Map(Object.entries(codes).map(([name, code]) => [code, name] as [number, string]));

const reference = (family: DefinitionFamily): Reference => {
    let table = references.get(family);
    if (!table) {
        // the same form as the definitions of a node, so the same names are compared
        const data = normalizeDefinitions(BUILT_IN[family].source, BUILT_IN[family].nativeAsset);
        // One entry per field name (the codec tables list some names two times; the codec uses the last one),
        // and the names that are not compared in the form of the real networks: then no two fields that are
        // in the bytes have one place.
        const codecFields = new Map(data.FIELDS.map(([name, info]) => [String(name), info as FieldInfo]));
        const fields = new Map(codecFields);
        for (const [name, forms] of Object.entries(NOT_COMPARED_FIELDS[family])) fields.set(name, { ...forms[0] });
        data.FIELDS = [...fields.entries()] as typeof data.FIELDS;
        const fieldNames = new Map<string, string>();
        for (const [name, info] of fields) if (info.isSerialized) fieldNames.set(place(data.TYPES, info), name);
        const places = new Map<string, string>();
        for (const [name, info] of fields) places.set(place(data.TYPES, info), name);
        table = {
            permissions: new Set(Object.keys((new XrplDefinitions(data as any) as any).granularPermissions ?? {})),
            places,
            data,
            codes: {
                TYPES: new Map(Object.entries(data.TYPES)),
                TRANSACTION_TYPES: new Map(Object.entries(data.TRANSACTION_TYPES)),
            },
            names: { TYPES: inverse(data.TYPES), TRANSACTION_TYPES: inverse(data.TRANSACTION_TYPES) },
            fields,
            codecFields,
            fieldNames,
            flags: flagGroups(data),
        };
        references.set(family, table);
    }
    return table;
};

// the codes of the type names that the codec has: the type names of both built-in tables
let codecTypeCodes: Map<string, number> | undefined;
const codecTypes = () => {
    codecTypeCodes = codecTypeCodes ?? new Map([
        ...Object.entries(reference('xahau').data.TYPES), ...Object.entries(reference('xrpl').data.TYPES),
    ]);
    return codecTypeCodes;
};

/**
 * The family of a network, from the network record of the app.
 * @returns undefined for a network that is not one of the networks of the app configuration: there is no
 * table that is known to be right for it, and its definitions are not held against one
 */
export const definitionFamily = (network?: { key?: string; networkId?: number }): DefinitionFamily | undefined => {
    const known = typeof network?.key === 'string' ? FAMILY_BY_NETWORK.get(network.key) : undefined;
    return known && known.networkId === network?.networkId ? known.family : undefined;
};

/**
 * The built-in definitions of a family, in the form that `createNetworkDefinitions` takes: the table of the
 * codec package, with the names that are not compared in the form of the real networks.
 */
export const builtInDefinitions = (family: DefinitionFamily): NetworkDefinitionsData => reference(family).data;

/**
 * Compare the (normalised) definitions of a node with the built-in table of one family.
 * @param options `plain`, for the tests on the real definitions: every field name is compared with the codec
 * table and no renamed name is taken, so the result is all that a real network has differently
 * @returns each fault of the node table; empty when the node agrees
 */
export function compareDefinitions(
    node: NetworkDefinitionsData,
    family: DefinitionFamily,
    options: { plain?: boolean } = {},
): DefinitionMismatch[] {
    const builtIn = reference(family);
    const notCompared: Record<string, FieldInfo[]> = options.plain ? {} : NOT_COMPARED_FIELDS[family];
    const renamed = options.plain ? NOT_RENAMED : RENAMED[family];
    const knownFields = options.plain ? builtIn.codecFields : builtIn.fields;
    const mismatches: DefinitionMismatch[] = [];
    const add = (table: string, name: string, expected: string, given: string) =>
        mismatches.push({ table, name, builtIn: expected, node: given });

    // Type names and transaction type names. A known name has its code. A known code has its name. A name
    // that the table does not know has a code inside what the codec keeps. No two names have one code.
    for (const table of ['TYPES', 'TRANSACTION_TYPES'] as CodeTable[]) {
        const seen = new Map<number, string>();
        for (const [name, code] of Object.entries(node[table] ?? {})) {
            const expected = builtIn.codes[table].get(name);
            const owner = builtIn.names[table].get(code);
            const codecCode = table === 'TYPES' ? codecTypes().get(name) : undefined;
            if (expected !== undefined) {
                if (expected !== code) add(table, name, String(expected), String(code));
            } else if (!NAME_FORM.test(name)) {
                add(table, name, 'a name of letters, digits and underscore', String(code));
            } else if (table === 'TRANSACTION_TYPES' && builtIn.permissions.has(name)) {
                // a name of a permission that the app knows is the name of that permission, and of nothing else
                add(table, name, 'the name of a permission', String(code));
            } else if (codecCode !== undefined && codecCode !== code) {
                // a type that the codec has (the table of this family does not list it): the code of the codec
                add(table, name, String(codecCode), String(code));
            } else if (table === 'TYPES' && (
                !Number.isInteger(code) || code < TYPE_CODE_RANGE[0] || code > TYPE_CODE_RANGE[1])) {
                add(table, name, `a code from ${TYPE_CODE_RANGE[0]} to ${TYPE_CODE_RANGE[1]}`, String(code));
            } else if (owner !== undefined) {
                if (!own(renamed[table], name) || (renamed[table] as Record<string, string>)[name] !== owner) {
                    add(table, name, `the code of ${owner}`, String(code));
                }
            } else if (table === 'TRANSACTION_TYPES' && (!Number.isInteger(code) || code < 0 || code > CODE_MAX)) {
                // the bytes hold 16 bits of a transaction type: no real type has another code
                add(table, name, `a code from 0 to ${CODE_MAX}`, String(code));
            }
            const first = seen.get(code);
            if (first !== undefined) add(table, name, `the code of ${first}`, String(code));
            else seen.set(code, name);
        }
    }

    // Fields: every entry of the list (a later entry of the same name replaces the earlier one in the codec)
    const places = new Map<string, string>();
    for (const [fieldName, info] of node.FIELDS ?? []) {
        const name = String(fieldName);
        const given = info as FieldInfo;
        const expected = knownFields.get(name);
        const forms = own(notCompared, name) ? notCompared[name] : undefined;
        const at = place(node.TYPES, given);
        if (forms) {
            // a name that is not compared: one of its known forms, and nothing else
            if (!forms.some((accepted) => sameField(accepted, given))) {
                add('FIELDS', name, forms.map(fieldText).join(' or '), fieldText(given));
            }
        } else if (expected) {
            if (!sameField(expected, given)) add('FIELDS', name, fieldText(expected), fieldText(given));
        } else if (NOT_A_FIELD_NAME.test(name) || !NAME_FORM.test(name)) {
            // not the form of a name, or a name that the codec can not hold next to its own entries
            add('FIELDS', name, 'a name of a field', name.slice(0, 40));
        } else if (!Number.isInteger(given.nth) || given.nth < NTH_RANGE[0] || given.nth > NTH_RANGE[1]) {
            // the codec can not hold such an nth, also for a field that is not in the bytes
            add('FIELDS', name, `an nth from ${NTH_RANGE[0]} to ${NTH_RANGE[1]}`, fieldText(given));
        } else if (!given.isSerialized) {
            // a name that the table does not know and that is not in the bytes: not in the place of a field
            if (builtIn.places.has(at)) add('FIELDS', name, `the place of ${builtIn.places.get(at)}`, fieldText(given));
        } else if (given.isSerialized) {
            // a name that the table does not know, in the bytes: a place of its own, inside the one byte that
            // the bytes have for a type code and for an nth (no real field has another place)
            const owner = builtIn.fieldNames.get(at);
            const code = node.TYPES[given.type];
            if (given.isVLEncoded !== LENGTH_TYPES.includes(given.type)) {
                // the length in front of a value is a matter of its type: no real field has it another way
                add('FIELDS', name, `isVLEncoded ${LENGTH_TYPES.includes(given.type)} for ${given.type}`, fieldText(given));
            }
            if (owner !== undefined) {
                if (!own(renamed.FIELDS, name) || (renamed.FIELDS as Record<string, string>)[name] !== owner) {
                    add('FIELDS', name, `the place of ${owner}`, fieldText(given));
                }
            } else if (!(code >= 1 && code <= BYTE_MAX && given.nth >= 1 && given.nth <= BYTE_MAX)) {
                add('FIELDS', name, `a type code and an nth from 1 to ${BYTE_MAX}`, fieldText(given));
            }
        }
        // no two names in one place of the bytes (a second entry of one name is that same name)
        if (given.isSerialized) {
            const first = places.get(at);
            if (first !== undefined && first !== name) add('FIELDS', name, `the place of ${first}`, fieldText(given));
            else places.set(at, name);
        }
    }

    // Flags. A known name has its value. (A new name for a bit that has a built-in name is not a fault of the
    // table: the names are not in the bytes, and the review shows the built-in name first and the name of the
    // network with its mark. See `flagNamesWithKnownValue`.)
    for (const [group, flags] of flagGroups(node)) {
        const known = builtIn.flags.get(group);
        if (known) {
            for (const [name, value] of flags) {
                const expected = known.get(name);
                if (expected !== undefined && expected !== value) add(group, name, String(expected), String(value));
            }
        }
    }
    return mismatches;
}

/**
 * The names that the built-in table of the family knows and that the node gives with other details.
 * The names that are not compared (in one of their known forms) and the renamed names of the real networks
 * are not in it: for the real networks of today the result is empty.
 */
export function changedKnownNames(node: NetworkDefinitionsData, family: DefinitionFamily): ChangedNames {
    const builtIn = reference(family);
    const notCompared = NOT_COMPARED_FIELDS[family];
    const renamed = RENAMED[family];
    const isRenamed = (table: CodeTable | 'FIELDS', name: string, owner: string) =>
        own(renamed[table], name) && (renamed[table] as Record<string, string>)[name] === owner;
    // the bytes hold 16 bits of a transaction type code
    const kept = (table: CodeTable, code: number) =>
        (table === 'TRANSACTION_TYPES' && Number.isInteger(code) ? code & CODE_MAX : code);
    const owners = (table: CodeTable) =>
        new Map([...builtIn.codes[table]].map(([name, code]) => [kept(table, code), name] as [number, string]));
    const names = (table: CodeTable) => {
        const ownerOf = owners(table);
        return Object.entries(node[table] ?? {}).filter(([name, code]) => {
            const expected = builtIn.codes[table].get(name);
            // a name of the table with another code
            if (expected !== undefined) return expected !== code;
            // a name that the table does not know, with a code of the table
            const owner = ownerOf.get(kept(table, code));
            return owner !== undefined && !isRenamed(table, name, owner);
        }).map(([name]) => name);
    };
    const fields = (node.FIELDS ?? []).filter(([fieldName, info]) => {
        const name = String(fieldName);
        const given = info as FieldInfo;
        if (own(notCompared, name)) return !notCompared[name].some((known) => sameField(known, given));
        const expected = builtIn.fields.get(name);
        // a field of the table in another form
        if (expected) return !sameField(expected, given);
        // a name that the table does not know, in the place of a field of the table
        const owner = given.isSerialized ? builtIn.fieldNames.get(place(node.TYPES, given)) : undefined;
        return owner !== undefined && !isRenamed('FIELDS', name, owner);
    }).map(([name]) => String(name));
    // the transaction type codes that the node names in another way than the table
    const codes: Record<string, string> = {};
    const nodeNames = new Map(Object.entries(node.TRANSACTION_TYPES ?? {})
        .map(([name, code]) => [kept('TRANSACTION_TYPES', code), name] as [number, string]));
    for (const [code, name] of owners('TRANSACTION_TYPES')) {
        const given = nodeNames.get(code);
        if (given !== undefined && given !== name && !isRenamed('TRANSACTION_TYPES', given, name)) {
            codes[String(code)] = name;
        }
    }
    return { types: names('TYPES'), transactionTypes: names('TRANSACTION_TYPES'), fields: [...new Set(fields)], codes };
}

/**
 * For information (a log line, no refusal): the flag names of a node that give a second name to a bit that
 * the built-in table names, in a group that the table knows.
 */
export function flagNamesWithKnownValue(node: NetworkDefinitionsData, family: DefinitionFamily): DefinitionMismatch[] {
    const builtIn = reference(family);
    const found: DefinitionMismatch[] = [];
    for (const [group, flags] of flagGroups(node)) {
        const known = builtIn.flags.get(group);
        if (known) {
            const names = new Map([...known].map(([name, value]) => [value, name] as [number, string]));
            for (const [name, value] of flags) {
                if (!known.has(name) && names.has(value)) {
                    found.push({ table: group, name, builtIn: `the value of ${names.get(value)}`, node: String(value) });
                }
            }
        }
    }
    return found;
}

/**
 * The definitions of a node, with the flag names of the built-in table of the family: in a flag group that
 * the built-in table knows, every built-in name is there with its built-in value, also when the node does
 * not give it. The names of the node for other bits stay. So the review reads a bit that the app knows by
 * the name that the app knows.
 * Also made here, each time the definitions are prepared (never taken from what was stored or from the node):
 * the list of the known names for which the node gives other details (`changedKnownNames`).
 */
export function withBuiltInFlagNames(node: NetworkDefinitionsData, family: DefinitionFamily): NetworkDefinitionsData {
    const builtIn = reference(family).data as Record<string, any>;
    const data = { ...node } as Record<string, any>;
    // the names that only the network gives, per group: the review shows them with a mark that says so
    const ofNetwork: Record<string, string[]> = {};
    for (const table of REVIEW_FLAG_TABLES) {
        const known = (builtIn[table] ?? {}) as Record<string, Record<string, number>>;
        const merged: Record<string, Record<string, number>> = { ...(data[table] ?? {}) };
        for (const [group, flags] of Object.entries(merged)) {
            const names = Object.keys(flags ?? {}).filter((name) => !own(known, group) || !own(known[group], name));
            if (names.length) ofNetwork[`${table}.${group}`] = names;
        }
        for (const [group, flags] of Object.entries(known)) {
            const given = own(merged, group) ? merged[group] : {};
            const other = Object.entries(given).filter(([name]) => !own(flags, name));
            merged[group] = { ...flags, ...Object.fromEntries(other) };
        }
        if (builtIn[table] || data[table]) data[table] = merged;
    }
    data.__xamanFlagNamesOfNetwork = ofNetwork;
    data.__xamanChangedNames = changedKnownNames(node, family);
    const accountSet = data.TRANSACTION_FLAGS_INDICES?.AccountSet;
    if (accountSet) data.ACCOUNT_SET_FLAGS = { ...accountSet };
    return data as NetworkDefinitionsData;
}

/**
 * For a network without a family: the differences with the table that is nearest to the definitions.
 * Only for a log line: such a network is not refused.
 * @returns empty when the definitions agree with one of the built-in tables
 */
export function differencesWithNearestTable(node: NetworkDefinitionsData): DefinitionMismatch[] {
    let nearest: DefinitionMismatch[] | undefined;
    for (const family of Object.keys(BUILT_IN) as DefinitionFamily[]) {
        const mismatches = compareDefinitions(node, family);
        if (!mismatches.length) return [];
        if (!nearest || mismatches.length < nearest.length) nearest = mismatches;
    }
    return nearest ?? [];
}

/** The definitions of a node do not agree with the built-in table. */
export class DefinitionsMismatchError extends Error {
    public mismatches: DefinitionMismatch[];

    constructor(mismatches: DefinitionMismatch[]) {
        const shown = mismatches.slice(0, 5)
            .map((item) => `${item.table}.${item.name}: ${item.node} (built in: ${item.builtIn})`.slice(0, 120));
        const more = mismatches.length > shown.length ? `, and ${mismatches.length - shown.length} more` : '';
        super(`Node definitions do not agree with the built-in table: ${shown.join(', ')}${more}`);
        this.name = 'DefinitionsMismatchError';
        this.mismatches = mismatches;
    }
}
