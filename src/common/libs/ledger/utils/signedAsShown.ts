import BigNumber from 'bignumber.js';
import { binary, libraries, nativeAsset, XrplDefinitions } from 'xrpl-accountlib';

import Localize from '@locale';

import { nodeDefinitionChanges } from './nodeDefinitionChanges';
import { builtInDefinitions, NAME_FORM } from './checkDefinitions';

/*
 * The transaction that is shown is the transaction that is signed (issue 627).
 *
 * The codec makes the bytes from the JSON with the definitions of the network. A name that those definitions
 * do not have as a field of the bytes is left out by the codec without an error. So before a signature: the
 * JSON is made into bytes, the bytes are read back with the same definitions, and the result must be what
 * the review shows: the same names at every depth, with the same values. If not, the app does not sign.
 *
 * The bytes that are signed are the bytes of the transaction without the fields that the definitions give as
 * "not a signing field" at the top of the transaction (inside an object every field is in the signed bytes).
 * Such a field is a signature of another party. A field of that kind that only the network knows (a new
 * amendment) does not stop the signing: the review shows it with a warning that the signature does not
 * cover it. A field that the app knows as a part of the signed bytes must be in them.
 *
 * What is refused is what the review shows: a name of the request that the transaction class has, a name that
 * the definitions have, and inside an object or a list every name of a field that the app knows. A name
 * inside an object that no table knows is not shown anywhere and was never in the bytes: see
 * `UnknownRequestNames`.
 *
 * The codec gives some values back in another form. These are the same value, and not a difference:
 *   - an X-address: the bytes hold the classic address, and the tag of the X-address as SourceTag (Account)
 *     or DestinationTag (Destination); an X-address without a tag as the issuer of an amount
 *   - hex text in lower case: the codec gives upper case
 *   - an amount as text with another decimal form ("1.50" and "1.5")
 *   - a value of a 64-bit field as a number or as short hex text: the codec gives 16 hex characters
 *   - a standard currency code as 40 hex characters: the codec gives the code of three characters
 *   - a permission value as a number: the codec gives the name of that permission
 *   - `type` and `type_hex` in a step of Paths: they repeat what the other keys of the step say, and the
 *     bytes do not hold them
 *   - `hash` at the top: the identifying hash of a transaction of the ledger, not a field
 * A value of a field of 8, 16 or 32 bits is a number in the request (a name for a field of names, as the
 * transaction type): text for a number is not taken as the same value, because the review and the codec
 * could read such a text in two ways.
 */

const { isValidXAddress, xAddressToClassicAddress } = libraries.rippleAddressCodec;

/**
 * A name in a request that no table knows (not the definitions of the network, not a built-in table, not a
 * transaction class) and that the review does not show: a name with a typing fault, a private name of an
 * integration.
 *   - 'asBefore': the name is left out of the bytes, as it always was, and the request is signed; a log line
 *     has the names (never the values)
 *   - 'refuse': the request is not signed
 */
export const UnknownRequestNames: { mode: 'asBefore' | 'refuse' } = { mode: 'asBefore' };

// Not more than a short list of names goes into a text or a log line, and never a value
const LIST_MAX = 5;
const NAME_MAX = 60;
export const shortList = (names: string[]) =>
    names.slice(0, LIST_MAX).map((name) => (name.length > NAME_MAX ? `${name.slice(0, NAME_MAX)}…` : name)).join(', ') +
    (names.length > LIST_MAX ? ` (+${names.length - LIST_MAX})` : '');

const HEX = /^[0-9a-fA-F]+$/;
const HEX_64_BIT = /^[0-9A-F]{16}$/;
// a standard currency code in its form of 160 bits
const STANDARD_CURRENCY_HEX = /^0{24}([0-9A-F]{6})0{10}$/i;
const INTEGER_TYPES = ['UInt8', 'UInt16', 'UInt32'];
// what a step of Paths can have next to its account / currency / issuer
const PATH_STEP_ONLY = ['type', 'type_hex'];
// A name of a ledger answer that the transaction classes keep, and that is not a field of a transaction: the
// identifying hash of a transaction that is on the ledger already. It is not shown as a field and it is not
// in the bytes. (When the definitions say that it is in the bytes, it is compared as every other name.)
const NOT_A_FIELD = ['hash'];
// Names that the signing library reads at the top of a JSON to select what it signs (a transaction, or a
// claim of a payment channel). They are not names of fields of a transaction: never in a JSON for signing.
export const SIGNING_LIBRARY_NAMES = ['channel', 'amount', 'command', 'signingPubKey'];
// the one field that takes a code as a number and gives its name back
const CODE_FIELDS = ['PermissionValue'];
// A signature is not a part of a request: the app makes it. A JSON for signing never has one of these names
// at its top.
export const SIGNATURE_NAMES = ['TxnSignature', 'Signers'];
// The first bytes of what is signed say what it is: a transaction, a transaction for one of several signers,
// the part of a Batch for an inner account, a claim of a payment channel.
export const SIGNING_PREFIX = {
    transaction: '53545800', multiSign: '534D5400', batchSigner: '42434800', claim: '434C4D00',
};

let bundled: XrplDefinitions | undefined;
let knownNames: Set<string> | undefined;
let notSigned: Set<string> | undefined;
let builtInBytes: Set<string> | undefined;

const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value: unknown): value is Record<string, any> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
const fieldOf = (definitions: XrplDefinitions, name: string) => {
    const fields = definitions?.field as unknown as Record<string, ReturnType<XrplDefinitions['field']['fromString']>>;
    return fields && own(fields, name) ? fields[name] : undefined;
};

// The names of fields that the app knows: every field of a built-in table and every field that a transaction
// class has. The review can show such a name inside an object (a memo, a signer, an inner transaction of a
// Batch, …), also when the definitions of the network do not have it.
const isKnownName = (name: string) => {
    if (!knownNames) {
        const builtIn = [...builtInDefinitions('xrpl').FIELDS, ...builtInDefinitions('xahau').FIELDS];
        knownNames = new Set(builtIn.map(([field]) => String(field)));
        // loaded at call time: the transaction classes import this file
        const classes = [
            ...Object.values(require('@common/libs/ledger/transactions/genuine')),
            ...Object.values(require('@common/libs/ledger/transactions/pseudo')),
        ] as any[];
        const declared = classes.flatMap((item) => [
            ...Object.keys(item?.Fields ?? {}), ...Object.keys(item?.CommonFields ?? {}),
        ]);
        knownNames = new Set([...knownNames, ...declared]);
    }
    return knownNames.has(name);
};

/** A name that a built-in table has as a field of the bytes: the app knows it, also when a node leaves it out. */
export const isBuiltInBytesField = (name: string) => {
    const tables = [builtInDefinitions('xrpl').FIELDS, builtInDefinitions('xahau').FIELDS];
    builtInBytes = builtInBytes ?? new Set(tables.flatMap((fields) =>
        fields.filter(([, info]) => (info as any).isSerialized).map(([field]) => String(field))));
    return builtInBytes.has(name);
};

const isNotSigned = (name: string) => {
    if (!notSigned) {
        const builtIn = [...builtInDefinitions('xrpl').FIELDS, ...builtInDefinitions('xahau').FIELDS];
        // the signature fields that the app knows: in the bytes of a transaction, not in the signed bytes
        notSigned = new Set(
            builtIn.filter(([, info]) => (info as any).isSerialized && !(info as any).isSigningField)
                .map(([field]) => String(field)),
        );
    }
    return notSigned.has(name);
};

const sameText = (shown: unknown, signed: unknown) =>
    typeof shown === 'string' && typeof signed === 'string' &&
    (shown === signed || (HEX.test(shown) && HEX.test(signed) && shown.toUpperCase() === signed.toUpperCase()));

const sameNumber = (shown: unknown, signed: unknown) => {
    const valid = (value: unknown) =>
        typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
    if (!valid(shown) || !valid(signed)) return false;
    const a = new BigNumber(String(shown));
    const b = new BigNumber(String(signed));
    return !a.isNaN() && !b.isNaN() && a.isEqualTo(b);
};

const sameCurrency = (shown: unknown, signed: unknown) => {
    if (shown === signed || sameText(shown, signed)) return true;
    const standard = typeof shown === 'string' ? STANDARD_CURRENCY_HEX.exec(shown) : null;
    return !!standard && Buffer.from(standard[1], 'hex').toString('ascii') === signed;
};

const sameAccount = (shown: unknown, signed: unknown) => {
    if (shown === signed) return true;
    if (typeof shown !== 'string' || !isValidXAddress(shown)) return false;
    const { classicAddress, tag } = xAddressToClassicAddress(shown);
    return tag === false && classicAddress === signed;
};

// a value of a 64-bit field: a number, or hex text (the codec reads text as hex), against the 16 hex
// characters of the codec; a field that the codec gives back as a decimal number is compared as a number
const same64Bit = (shown: unknown, signed: unknown) => {
    if (shown === signed) return true;
    // a field that the codec gives back as a decimal number (16 digits look like the hex form)
    if (typeof shown === 'number' && String(shown) === signed) return true;
    if (typeof signed !== 'string' || !HEX_64_BIT.test(signed)) {
        return sameNumber(shown, signed) || sameText(shown, signed);
    }
    const strip = (hex: string) => hex.replace(/^0+(?=.)/, '').toUpperCase();
    if (typeof shown === 'number') {
        return Number.isSafeInteger(shown) && shown >= 0 && strip(shown.toString(16)) === strip(signed);
    }
    return typeof shown === 'string' && HEX.test(shown) && strip(shown) === strip(signed);
};

// a value that is not an object of fields: an amount, an asset, a path set, a list of hashes, …
const sameValue = (shown: unknown, signed: unknown, key?: string): boolean => {
    if (Array.isArray(shown) || Array.isArray(signed)) {
        return Array.isArray(shown) && Array.isArray(signed) && shown.length === signed.length &&
            shown.every((entry, index) => sameValue(entry, signed[index]));
    }
    if (isObject(shown) || isObject(signed)) {
        if (!isObject(shown) || !isObject(signed)) return false;
        const names = Object.keys(shown).filter((name) => shown[name] !== undefined && !PATH_STEP_ONLY.includes(name));
        return names.length === Object.keys(signed).length &&
            names.every((name) => own(signed, name) && sameValue(shown[name], signed[name], name));
    }
    if (key === 'currency') return sameCurrency(shown, signed);
    if (key === 'issuer' || key === 'account') return sameAccount(shown, signed);
    if (key === 'value') return sameNumber(shown, signed);
    return shown === signed || sameText(shown, signed);
};

/**
 * What the signing library signs for a JSON: a transaction, or a claim of a payment channel. The same rule
 * as the library has (a test holds this against the library).
 */
export function signingKind(json: Record<string, any> | undefined): 'claim' | 'transaction' {
    const type = String(json?.TransactionType || '').toLowerCase();
    const command = String(json?.command || '').toLowerCase();
    const pair = (json?.channel && json?.amount) || (json?.Channel && json?.Amount);
    return type === 'paymentchannelauthorize' || command === 'channel_authorize' ||
        (!json?.TransactionType && !json?.command && !!pair) ? 'claim' : 'transaction';
}

/**
 * The names that a JSON uses, at every depth, for which the node gives other details than the built-in table
 * of the network: a transaction type (also of an inner transaction, and as a permission value), a field
 * name, a field whose type name has another code. The list of those names is made by the app when it
 * prepares the definitions (`changedKnownNames`), and is kept with them.
 * @returns the names (a transaction type by its name, a field by its name); empty for definitions without
 * such a list
 */
export function namesWithOtherDetails(json: Record<string, any>, definitions?: XrplDefinitions): string[] {
    const list = nodeDefinitionChanges(definitions);
    const strings = (value: unknown): string[] =>
        (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
    const [types, transactionTypes, fields] =
        [strings(list?.types), strings(list?.transactionTypes), strings(list?.fields)];
    // the transaction type codes that the node names in another way, with the built-in name
    const codes: Record<string, string> = Object.fromEntries(
        Object.entries(isObject(list?.codes) ? list.codes : {}).filter(([, name]) => typeof name === 'string'),
    ) as Record<string, string>;
    if (!definitions || (!types.length && !transactionTypes.length && !fields.length && !Object.keys(codes).length)) {
        return [];
    }
    const found = new Set<string>();
    const visit = (value: unknown) => {
        if (Array.isArray(value)) value.forEach(visit);
        if (!isObject(value)) return;
        for (const [name, item] of Object.entries(value)) {
            if (item !== undefined) {
                if (fields.includes(name)) found.add(name);
                const type = fieldOf(definitions, name)?.type?.name;
                if (type && types.includes(type)) found.add(name);
                if ((name === 'TransactionType' || name === 'PermissionValue') && typeof item === 'string' &&
                    transactionTypes.includes(item)) {
                    found.add(item);
                }
                // a permission for a transaction type as a number: the code of that type + 1
                if (name === 'PermissionValue' && typeof item === 'number' && own(codes, String(item - 1))) {
                    found.add(codes[String(item - 1)]);
                }
                visit(item);
            }
        }
    };
    visit(json);
    return [...found];
}

let builtInNames: Set<string> | undefined;
// a name of a built-in table: a field, a type, a transaction type
const isBuiltInName = (name: string) => {
    if (!builtInNames) {
        const tables = [builtInDefinitions('xrpl'), builtInDefinitions('xahau')];
        builtInNames = new Set(tables.flatMap((table) => [
            ...table.FIELDS.map(([field]) => String(field)), ...Object.keys(table.TRANSACTION_TYPES),
            ...Object.keys(table.TYPES),
        ]));
    }
    return builtInNames.has(name);
};

/**
 * A name of a request or of a node, for a text that the user reads: only a name in the form of a name
 * (letters, digits, underscore, not long). Other text is not shown.
 */
export const nameForText = (name: unknown): string =>
    (typeof name === 'string' && NAME_FORM.test(name) ? name : Localize.t('global.unknown'));

/**
 * The text of the warning for those names: the names only, the names of the built-in table first, and a
 * short list of them.
 */
export const otherNodeDetailsText = (names: string[]) => {
    const order = [...names.filter(isBuiltInName), ...names.filter((name) => !isBuiltInName(name))];
    return Localize.t('payload.nodeDetailsWarning', { names: shortList([...new Set(order.map(nameForText))]) });
};

/**
 * The fields at the top of a JSON that are in the bytes of the transaction and not in the bytes that are
 * signed, and that are not signature fields that the app knows: fields of that kind that only the network
 * knows. (A field that the app knows as a part of the signed bytes is not one of these: see the compare.)
 */
export function fieldsOutsideSignedBytes(json: Record<string, any>, given?: XrplDefinitions): string[] {
    bundled = given ? bundled : bundled ?? new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
    const definitions = given ?? bundled!;
    return Object.keys(json ?? {}).filter((name) => {
        const field = fieldOf(definitions, name);
        return json[name] !== undefined && field?.isSerialized === true && !field.isSigningField &&
            !isNotSigned(name) && !isBuiltInBytesField(name) && !SIGNING_LIBRARY_NAMES.includes(name);
    });
}

/**
 * Compare what the review shows with the bytes that the codec makes.
 * @param shown the JSON for signing, with all that the request has inside its objects and lists: each name
 * at its top is a name that the review shows
 * @param given the definitions of the network
 * @param forBytes the JSON that the codec gets, when it is not `shown` itself (the transaction classes
 * leave names that the definitions do not have out of the objects and lists of the JSON for signing)
 * @returns `notAsShown`: the names (with their place) that the review shows and that the signed bytes would
 * not carry as they are shown; `notKnown`: the names inside objects that no table knows (they are not in the
 * bytes and not in the review); `notCovered`: the names at the top that are in the bytes of the transaction
 * as shown, and not in the bytes that are signed (a field of that kind that only the network knows)
 * @throws when the codec can not make the bytes
 */
export function compareWithBytes(
    shown: Record<string, any>, given?: XrplDefinitions, forBytes: Record<string, any> = shown,
): { notAsShown: string[]; notKnown: string[]; notCovered: string[] } {
    // without definitions of a network the codec uses its own table
    bundled = given ? bundled : bundled ?? new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
    const definitions = given ?? bundled!;
    // The codec keeps the native asset of the last signature for all its work: the compare is made with the
    // native asset of these definitions, and the codec gets its own value back.
    const asset = nativeAsset.get();
    let signed: Record<string, any>;
    try {
        if (typeof definitions.getNativeAsset === 'function') nativeAsset.set(definitions.getNativeAsset());
        signed = binary.decode(binary.encode(forBytes, definitions), definitions);
    } finally {
        nativeAsset.set(asset);
    }
    const differences: string[] = [];
    const notKnown: string[] = [];
    // compared as every field, and shown with a warning
    const notCovered = fieldsOutsideSignedBytes(shown, definitions);
    // a code that is given as a number: the codec gives its name back. The same value when the name gives
    // the bytes of that number.
    const sameCode = (name: string, value: unknown, bytes: unknown) => {
        if (!CODE_FIELDS.includes(name) || typeof value !== 'number' || typeof bytes !== 'string') return false;
        try {
            return binary.encode({ [name]: value }, definitions) === binary.encode({ [name]: bytes }, definitions);
        } catch {
            return false;
        }
    };
    const sameLeaf = (type: string, name: string, value: unknown, bytes: unknown) => {
        if (INTEGER_TYPES.includes(type)) {
            // a number is a number, a name is a name: the type of the value in the request is the type in the bytes
            return (typeof value === typeof bytes && value === bytes) || sameCode(name, value, bytes);
        }
        if (type === 'UInt64') return same64Bit(value, bytes);
        if (type === 'Currency') return sameCurrency(value, bytes);
        if (type === 'Amount' || type === 'Number') {
            return isObject(value) || isObject(bytes) ? sameValue(value, bytes) : sameNumber(value, bytes);
        }
        return sameValue(value, bytes);
    };
    // a name that the definitions do not have in the bytes: shown (refused), or known to no table (as before)
    const lost = (name: string, path: string, inside: boolean) =>
        (inside && !fieldOf(definitions, name) && !isKnownName(name) ? notKnown : differences).push(path);

    const compare = (
        json: Record<string, any>, bytes: Record<string, any> | undefined, prefix: string, notSigning: boolean,
    ) => {
        // a tag that an X-address brings into the bytes
        const tags = new Map<string, number>();
        // At the top of the transaction: a field that is in its bytes and not in the bytes that are signed,
        // and that is not one of the signature fields that the app knows. (Inside an object every field is in
        // the signed bytes.)
        const outside = (name: string, field: NonNullable<ReturnType<typeof fieldOf>>) =>
            !prefix && !notSigning && !field.isSigningField && !isNotSigned(name);
        for (const [name, value] of Object.entries(json)) {
            const path = `${prefix}${name}`;
            const field = fieldOf(definitions, name);
            if (value === undefined || (!prefix && field?.isSerialized !== true && NOT_A_FIELD.includes(name))) {
                // not in the JSON, or not a field
            } else if (!prefix && SIGNING_LIBRARY_NAMES.includes(name)) {
                differences.push(path);
            } else if (field?.isSerialized !== true) {
                lost(name, path, !!prefix);
            } else if (outside(name, field) && isBuiltInBytesField(name)) {
                // a field that the app knows as a part of the signed bytes, and that would not be in them
                differences.push(path);
            } else if (!bytes || !own(bytes, name)) {
                differences.push(path);
            } else if (field.type.name === 'STObject') {
                if (isObject(value) && isObject(bytes[name])) {
                    compare(value, bytes[name], `${path}.`, notSigning || !field.isSigningField);
                } else differences.push(path);
            } else if (field.type.name === 'STArray') {
                const entries = bytes[name];
                if (!Array.isArray(value) || !Array.isArray(entries)) differences.push(path);
                else {
                    // An entry of the list is in the bytes when it holds a field of the definitions. Another
                    // entry (empty, or with names that the definitions do not have) is left out as before.
                    const kept: [Record<string, any>, number][] = [];
                    value.forEach((entry, index) => {
                        const names = isObject(entry)
                            ? Object.keys(entry).filter((key) => entry[key] !== undefined) : [];
                        const inBytes = names.some((key) => fieldOf(definitions, key)?.isSerialized === true);
                        if (inBytes) kept.push([entry, index]);
                        else if (!isObject(entry)) notKnown.push(`${path}[${index}]`);
                        else names.forEach((key) => lost(key, `${path}[${index}].${key}`, true));
                    });
                    if (kept.length !== entries.length) differences.push(path);
                    else {
                        kept.forEach(([entry, index], position) => {
                            if (isObject(entries[position])) {
                                compare(entry, entries[position], `${path}[${index}].`, notSigning || !field.isSigningField);
                            } else differences.push(`${path}[${index}]`);
                        });
                    }
                }
            } else if (field.type.name === 'AccountID' && typeof value === 'string' && isValidXAddress(value)) {
                const { classicAddress, tag } = xAddressToClassicAddress(value);
                if (bytes[name] !== classicAddress) differences.push(path);
                if (tag !== false) tags.set(name === 'Destination' ? 'DestinationTag' : 'SourceTag', tag);
            } else if (!sameLeaf(field.type.name, name, value, bytes[name])) {
                differences.push(path);
            }
        }
        // a name in the bytes that the JSON does not have
        for (const name of Object.keys(bytes ?? {})) {
            if ((!own(json, name) || json[name] === undefined) && tags.get(name) !== bytes![name]) {
                differences.push(`${prefix}${name}`);
            }
        }
    };

    compare(shown, signed, '', false);
    return { notAsShown: [...new Set(differences)], notKnown: [...new Set(notKnown)], notCovered };
}

/**
 * When the codec can not make the bytes of a JSON: the names at its top whose value the codec refuses.
 * @returns empty when no single name is the cause
 */
export function notEncodable(json: Record<string, any>, given?: XrplDefinitions): string[] {
    bundled = given ? bundled : bundled ?? new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
    const definitions = given ?? bundled!;
    const asset = nativeAsset.get();
    try {
        if (typeof definitions.getNativeAsset === 'function') nativeAsset.set(definitions.getNativeAsset());
        return Object.keys(json).filter((name) => {
            if (json[name] === undefined) return false;
            try {
                binary.encode({ [name]: json[name] }, definitions);
                return false;
            } catch {
                return true;
            }
        });
    } finally {
        nativeAsset.set(asset);
    }
}

/**
 * For a JSON that no review shows field by field (the service fee, the transaction of a back-up): a field
 * outside the signed bytes is refused there too.
 * @returns the names (with their place) that the bytes would not carry as they are shown; empty when the
 * bytes say what the JSON says. In the mode 'refuse' also the names that no table knows.
 * @throws when the codec can not make the bytes
 */
export function notSignedAsShown(json: Record<string, any>, definitions?: XrplDefinitions): string[] {
    const { notAsShown, notKnown, notCovered } = compareWithBytes(json, definitions);
    const names = [...notAsShown, ...notCovered];
    return UnknownRequestNames.mode === 'refuse' ? [...names, ...notKnown] : names;
}

/** The text of the refusal: the names only, and a short list of them */
export const notSignedAsShownText = (names: string[]) =>
    Localize.t('payload.notSignedAsShown', { fields: shortList(names) });

/**
 * Refuse, before a signature is made, a JSON that the bytes would not carry as it is shown, or that the
 * signing library would sign as another kind of thing than a transaction.
 * @throws with a text for the user
 */
export function assertSignedAsShown(json: Record<string, any>, definitions?: XrplDefinitions): void {
    let fields: string[];
    try {
        fields = notSignedAsShown(json, definitions);
    } catch {
        // the codec can not make the bytes: the names whose value it refuses, never the text of the codec
        fields = notEncodable(json, definitions);
        if (!fields.length) fields.push('…');
    }
    fields.push(...SIGNATURE_NAMES.filter((name) => json[name] !== undefined));
    if (!fields.length && signingKind(json) !== 'transaction') fields.push('TransactionType');
    if (fields.length) throw new Error(notSignedAsShownText([...new Set(fields)]));
}

/**
 * The bytes that a key or a card gets to sign start with the mark of the kind of thing that was reviewed. If
 * not, nothing is signed.
 * @param kind what was reviewed
 * @param message the bytes to sign, as hex (not their hash)
 */
export function assertSigningBytes(kind: keyof typeof SIGNING_PREFIX, message: unknown): void {
    if (typeof message !== 'string' || !message.toUpperCase().startsWith(SIGNING_PREFIX[kind])) {
        throw new Error(notSignedAsShownText(['TransactionType']));
    }
}

/**
 * After the signing library answered: what it signed is the kind of thing that was reviewed. If not, the
 * signature is not given out.
 * @param claim the review was the review of a claim of a payment channel
 * @param signedType the `type` of the answer of the signing library
 */
export function assertSignedKind(claim: boolean, signedType: unknown): void {
    if ((signedType === 'SignedPayChanAuth') !== claim) throw new Error(notSignedAsShownText(['TransactionType']));
}
