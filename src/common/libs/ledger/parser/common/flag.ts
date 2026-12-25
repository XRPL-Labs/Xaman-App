import { binary } from 'xrpl-accountlib';

import { LedgerEntryTypes, TransactionTypes } from '@common/libs/ledger/types/enums';

import { LedgerEntryFlags } from '@common/constants/flags';

import NetworkService from '@services/NetworkService';
import { NetworkDefinitions } from '@common/libs/ledger/utils/normalizeDefinitions';
import Localize from '@locale';

// A bit of the flags of a transaction that is set and that no table names: the review shows it by its value
// (issue 627). The key of such a bit in the parsed flags is its value as hex.
const UNNAMED_FLAG = /^0x[0-9A-F]{8}$/;
// the flag of every transaction (the canonical signature); the other flags of every transaction come from
// the `Universal` group of the definitions
const CANONICAL_SIGNATURE_FLAG = 0x80000000;
// The form of a flag name of the real networks. A name of another form (digits only, the form of the key of
// a bit without a name, a long text, other characters) is not taken as a name: the bit is then a bit
// without a name.
const FLAG_NAME_FORM = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const namedFlags = (flags?: Flag): Flag | undefined => (flags
    ? Object.fromEntries(Object.entries(flags).filter(([name]) => FLAG_NAME_FORM.test(name))) : flags);

/** The flag names of a transaction type that come from the network and are not in the built-in table. */
const flagNamesOfNetwork = (type: string, table: 'TRANSACTION_FLAGS' | 'TRANSACTION_FLAGS_INDICES'): string[] => {
    const raw = (NetworkService.getNetworkDefinitions() as NetworkDefinitions)?.rawDefinitions as any;
    const names = raw?.__xamanFlagNamesOfNetwork?.[`${table}.${type}`];
    return Array.isArray(names) ? names : [];
};

/**
 * The text of a flag in the review: its name; a name that only the network gives, with a mark that says so;
 * a bit without a name, as an unknown flag with its value.
 */
export const flagLabel = (
    type: string, name: string, table: 'TRANSACTION_FLAGS' | 'TRANSACTION_FLAGS_INDICES' = 'TRANSACTION_FLAGS',
): string => {
    if (UNNAMED_FLAG.test(name) || /^\d+$/.test(name)) return Localize.t('global.unknownFlag', { value: name });
    return flagNamesOfNetwork(type, table).includes(name) ? Localize.t('global.flagNameFromNetwork', { name }) : name;
};

/**
 * Inner object types
 * @enum {string}
 */
export enum InnerObjectTypes {
    Remark = 'Remark',
    Credential = 'Credential',
}

/* types ==================================================================== */
export type ParsedFlags = {
    [key: string]: boolean;
};

export type Flag = {
    [key: string]: number;
};

export type TransactionFlags = {
    [key in TransactionTypes]?: Flag;
};

/* Class ==================================================================== */
class FlagParser {
    private readonly type: TransactionTypes | LedgerEntryTypes | InnerObjectTypes;
    private bitFlags?: number;

    // the flags of a transaction (not of a ledger entry or an inner object)
    private readonly isTransaction: boolean;
    // the bits of the flags that every transaction can have
    private readonly universal: number;
    private readonly _flags?: Flag;
    private readonly _indicesFlags?: Flag;
    private readonly _objectFlags?: Flag;

    constructor(type: TransactionTypes | LedgerEntryTypes | InnerObjectTypes, bitFlags?: number) {
        this.type = type;
        // the value that the codec will encode: a number, also when the request gives it as text
        this.bitFlags = typeof bitFlags === 'string' && /^\d+$/.test(bitFlags) ? Number(bitFlags) : bitFlags;

        // set the flags from definitions
        const definitions = NetworkService.getNetworkDefinitions();

        // Use one selected schema. Missing metadata must not import flags from another ledger.
        const transactionFlags =
            (definitions ? definitions.transactionFlags : (binary.DEFAULT_DEFINITIONS as any).TRANSACTION_FLAGS) ?? {};
        const indicesFlags = (definitions ? definitions.transactionFlagsIndices
            : (binary.DEFAULT_DEFINITIONS as any).TRANSACTION_FLAGS_INDICES) ?? {};
        const ledgerFlags = (definitions as NetworkDefinitions)?.rawDefinitions?.LEDGER_ENTRY_FLAGS ?? LedgerEntryFlags;
        const objectFlags = {
            Remark: {
                tfImmutable: 0x00000001, // Immutable
            },
            Credential: {
                lsfAccepted: 0x00010000, // Accepted
            },
        };

        // a name that is a transaction type and a ledger entry type too (DepositPreauth) is a transaction here:
        // such a ledger entry has no flags
        this.isTransaction = (type in TransactionTypes || !(type in LedgerEntryTypes)) &&
            !Object.values(InnerObjectTypes).includes(type as InnerObjectTypes);
        const universal = namedFlags(transactionFlags.Universal ?? transactionFlags.universal) ?? {};
        this.universal = Object.values(universal)
            .reduce((bits, value) => (bits | value) >>> 0, CANONICAL_SIGNATURE_FLAG);

        // transaction flags
        if (Object.prototype.hasOwnProperty.call(transactionFlags, type)) {
            this._flags = namedFlags(transactionFlags[type]);
        }

        // ledger entry flags
        if (type in LedgerEntryTypes && Object.prototype.hasOwnProperty.call(ledgerFlags, type)) {
            this._flags = ledgerFlags[type];
        }

        // indices flag
        if (Object.prototype.hasOwnProperty.call(indicesFlags, type)) {
            this._indicesFlags = namedFlags(indicesFlags[type]);
        }

        // object flag
        if (
            Object.values(InnerObjectTypes).includes(type as InnerObjectTypes) &&
            Object.prototype.hasOwnProperty.call(objectFlags, type)
        ) {
            this._objectFlags = objectFlags[type as InnerObjectTypes];
        }
    }

    getIndices() {
        if (typeof this._indicesFlags === 'undefined') {
            throw new Error(`type ${this.type} does not include flag indices`);
        }

        // The built-in name first, then a name that only the network gives. A value that no table names is
        // shown as that value, never as nothing.
        const names = Object.keys(this._indicesFlags).filter((name) => this.bitFlags === this._indicesFlags![name]);
        const ofNetwork = flagNamesOfNetwork(this.type, 'TRANSACTION_FLAGS_INDICES');
        return names.find((name) => !ofNetwork.includes(name)) ?? names[0] ??
            (typeof this.bitFlags === 'number' ? String(this.bitFlags) : '');
    }

    setIndices(flagName: string) {
        if (typeof this._indicesFlags === 'undefined') {
            throw new Error(`type ${this.type} does not include flag indices`);
        }

        const flagKey = Object.keys(this._indicesFlags).find((name) => name === flagName);

        if (typeof flagKey === 'undefined') {
            throw new Error(`flag indices ${flagName} not found!`);
        }

        return this._indicesFlags[flagKey];
    }

    get(): ParsedFlags {
        const _flags = this?._flags || this?._objectFlags;
        if (typeof this.bitFlags !== 'number' || (typeof _flags === 'undefined' && !this.isTransaction)) {
            return {};
        }

        const settings: ParsedFlags = {};
        let named = this.universal;

        // parse transaction flags
        for (const [flagName, value] of Object.entries(_flags ?? {})) {
            named |= value;
            settings[flagName] = !!(this.bitFlags & value);
        }

        // a transaction: each bit that is set and that no name covers is in the result too, by its value
        if (this.isTransaction) {
            for (let bit = 0; bit < 32; bit++) {
                const value = (1 << bit) >>> 0;
                if ((this.bitFlags & value) && !(named & value)) {
                    settings[`0x${value.toString(16).toUpperCase().padStart(8, '0')}`] = true;
                }
            }
        }

        return settings;
    }

    /**
     * Sets the flags of the transaction.
     *
     * @param {ParsedFlags} flags - The flags to be set. (Object)
     * @throws {Error} - Throws an error if the transaction type does not support setting flags.
     * @returns {number} - The newly set flags value in UInt32.
     */
    set(flags: ParsedFlags): number {
        if (typeof this._flags === 'undefined') {
            // console.log(this);
            // console.log(flags);
            throw new Error(`Type ${this.type} doesn't support setting flags!`);
        }

        // reset the flags
        this.bitFlags = 0;

        for (const flagName in flags) {
            if (UNNAMED_FLAG.test(flagName)) {
                // a bit without a name, as `get` gives it: it stays what it is
                if (flags[flagName]) this.bitFlags = (this.bitFlags | Number(flagName)) >>> 0;
            } else if (flagName in this._flags && flags[flagName]) {
                this.bitFlags |= this._flags[flagName];
                // JavaScript converts operands to 32-bit signed Int before doing Bit-wise
                // operations. We need to convert it back to an unsigned int.
                this.bitFlags >>>= 0;
            } else {
                throw new Error(`flag ${flagName} does not exist in flags list!`);
            }
        }

        return this.bitFlags;
    }

    getInnerFlags(): ParsedFlags {
        // no flag for this inner object type, just return empty object
        if (typeof this._objectFlags === 'undefined' || typeof this.bitFlags === 'undefined') {
            return {};
        }

        const settings: ParsedFlags = {};

        // parse inner object flags
        for (const flagName in this._objectFlags) {
            if (this.bitFlags & this._objectFlags[flagName]) {
                settings[flagName] = true;
            } else {
                settings[flagName] = false;
            }
        }

        return settings;
    }

    /**
     * Sets the flags of the inner object.
     *
     * @param {ParsedFlags} flags - The flags to be set. (Object)
     * @throws {Error} - Throws an error if the transaction type does not support setting flags.
     * @returns {number} - The newly set flags value in UInt32.
     */
    setInnerFlags(flags: ParsedFlags): number {
        if (typeof this._objectFlags === 'undefined') {
            throw new Error(`type ${this.type} doesn't not support setting flags!`);
        }

        // reset the flags
        this.bitFlags = 0;

        for (const flagName in flags) {
            if (flagName in this._objectFlags && flags[flagName]) {
                this.bitFlags |= this._objectFlags[flagName];
                // JavaScript converts operands to 32-bit signed Int before doing Bit-wise
                // operations. We need to convert it back to an unsigned int.
                this.bitFlags >>>= 0;
            } else {
                throw new Error(`flag ${flagName} does not exist in flags list!`);
            }
        }

        return this.bitFlags;
    }
}

/* Export ==================================================================== */
export default FlagParser;
