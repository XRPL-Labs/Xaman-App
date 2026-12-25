/**
 * Common base transaction
 */

import { TransactionType, AccountID, Amount, UInt32, Hash256, STArray, Blob } from '@common/libs/ledger/parser/fields';
import { Flags, Signers, Memos, HookParameters } from '@common/libs/ledger/parser/fields/codec';

/* Types ==================================================================== */
import { FieldConfig, FieldReturnType } from '@common/libs/ledger/parser/fields/types';
import { TransactionJson, TransactionMetadata } from '@common/libs/ledger/types/transaction';
import { createPropertyConfig } from '@common/libs/ledger/parser/fields/factory';
import { InstanceTypes } from '@common/libs/ledger/types/enums';
import { binary, XrplDefinitions } from 'xrpl-accountlib';
import NetworkService from '@services/NetworkService';
import LoggerService from '@services/LoggerService';
import Localize from '@locale';
import {
    definitionExtraFields,
    definitionJson,
    ExtraField,
    unsupportedDefinitionFields,
} from '@common/libs/ledger/utils/definitionFields';
import {
    compareWithBytes, fieldsOutsideSignedBytes, isBuiltInBytesField, namesWithOtherDetails, notEncodable,
    notSignedAsShownText, otherNodeDetailsText, shortList, SIGNATURE_NAMES, signingKind, UnknownRequestNames,
} from '@common/libs/ledger/utils/signedAsShown';
import { DefinitionsCheck } from '@common/libs/ledger/utils/checkDefinitions';

// The names that are signed with a request and that the request itself does not have to have. The warning
// for names with other details of the node is for these names too, so that what the user confirms is all
// that can be signed.
// The fields that the app and the signing library add before the signature:
const ADDED_BEFORE_SIGNATURE = {
    Account: '', Fee: '', Sequence: 0, LastLedgerSequence: 0, NetworkID: 0, SigningPubKey: '', TxnSignature: '',
    Signers: [{ Signer: { Account: '', SigningPubKey: '', TxnSignature: '' } }],
    BatchSigners: [{ BatchSigner: { Account: '', SigningPubKey: '', TxnSignature: '' } }],
};
// The payment of the service fee, which is signed with a transaction that has one:
const SERVICE_FEE_PAYMENT = {
    ...ADDED_BEFORE_SIGNATURE, TransactionType: 'Payment', Destination: '', Amount: '', InvoiceID: '',
    Memos: [{ Memo: { MemoData: '' } }],
};

export abstract class BaseTransaction {
    InstanceType!: InstanceTypes;

    protected _tx!: TransactionJson | Record<string, never>;
    protected _meta!: TransactionMetadata | Record<string, never>;

    public _txFilter?: Function;
    private signingDefinitions?: XrplDefinitions;
    private signingNetworkId?: number;
    private signingNetworkKey?: string;
    private signedWithin?: BaseTransaction;
    // the names with other details of the node that the user confirmed for this transaction
    private confirmedNodeDetails: string[] = [];

    get SigningDefinitions(): XrplDefinitions {
        if (!this.signingDefinitions) {
            this.signingDefinitions = NetworkService.getNetworkDefinitions() ||
                new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
            try {
                this.signingNetworkId = NetworkService.getNetworkId();
                this.signingNetworkKey = NetworkService.getNetwork()?.id?.toString();
            } catch {
                // Ledger history can be read before a network is initialized.
                // Actual signing still requires a connected network below.
            }
        }
        return this.signingDefinitions;
    }

    inheritSigningContext(transaction: BaseTransaction): void {
        // a part of that transaction (an inner transaction of a Batch): signed with it
        this.signedWithin = transaction;
        this.signingDefinitions = transaction.SigningDefinitions;
        this.signingNetworkId = transaction.signingNetworkId;
        this.signingNetworkKey = transaction.signingNetworkKey;
    }

    assertSigningContext(): void {
        // no signature on a node whose definitions do not agree with the built-in table (issue 627)
        if (NetworkService.hasRejectedDefinitions?.()) {
            throw new Error(Localize.t('payload.nodeDefinitionsRejected'));
        }
        const definitions = this.SigningDefinitions;
        const current = NetworkService.getNetworkDefinitions();
        if (this.signingNetworkId !== NetworkService.getNetworkId() ||
            this.signingNetworkKey !== NetworkService.getNetwork()?.id?.toString() ||
            (current && definitions.getHash?.() !== current.getHash?.())) {
            throw new Error(Localize.t('payload.definitionsChanged'));
        }
    }

    protected get DeclaredFields(): string[] {
        const model = this.constructor as typeof BaseTransaction;
        return Object.keys({ ...model.CommonFields, ...model.Fields });
    }

    protected definitionJson(json: Record<string, any>): TransactionJson {
        return definitionJson(json, this.SigningDefinitions, this.DeclaredFields) as TransactionJson;
    }

    get ExtraFields(): ExtraField[] {
        return definitionExtraFields(this.JsonForSigning, this.SigningDefinitions, this.DeclaredFields);
    }

    unsignableFields(): string[] {
        return unsupportedDefinitionFields(this.JsonForSigning, this.SigningDefinitions);
    }

    /**
     * The JSON for signing, with all that the request has inside its objects and lists. The review reads those
     * from the request (the memos, the signers, the inner transactions of a Batch), so a name inside them that
     * the bytes would not carry has to be found. The bytes of this JSON are the bytes of the JSON for signing.
     */
    protected get JsonAsShown(): Record<string, any> {
        const request = (this._tx ?? {}) as Record<string, any>;
        return Object.fromEntries(Object.entries(this.JsonForSigning).map(([name, value]) => [
            name,
            value && typeof value === 'object' && request[name] && typeof request[name] === 'object'
                ? request[name] : value,
        ]));
    }

    // the names at the top of the request that are not in the JSON for signing and that the definitions do not
    // have: no table knows them, and the review does not show them
    protected get NamesNotKnown(): string[] {
        const request = (this._tx ?? {}) as Record<string, any>;
        const signing = this.JsonForSigning as Record<string, any>;
        const fields = this.SigningDefinitions?.field as unknown as Record<string, { isSerialized?: boolean }>;
        return Object.keys(request).filter((name) =>
            request[name] !== undefined && !Object.prototype.hasOwnProperty.call(signing, name) &&
            !(fields && Object.prototype.hasOwnProperty.call(fields, name)) && name !== 'hash');
    }

    /**
     * What the review shows against the bytes that would be signed (issue 627).
     * @returns `notAsShown`: names that the review shows and the signed bytes would not carry as shown;
     * `notKnown`: names of the request that no table knows and that the review does not show;
     * `notCovered`: fields that only the network knows, that are in the transaction as shown and not in the
     * bytes that are signed: the review shows each of them with a warning
     * @param multiSign the signature is the signature of one of several signers
     * @throws when the codec can not make the bytes
     */
    signingDifferences(multiSign = false): { notAsShown: string[]; notKnown: string[]; notCovered: string[] } {
        const json = this.JsonForSigning as Record<string, any>;
        const result = compareWithBytes(this.JsonAsShown, this.SigningDefinitions, json);
        // The signing library signs a claim of a payment channel for some JSON forms. Only the review of such
        // a claim is the review of a claim.
        const claim = (this as any).Type === 'PaymentChannelAuthorize';
        const kind = signingKind(json);
        if ((kind === 'claim') !== claim) {
            const names = ['Channel', 'Amount', 'channel', 'amount', 'command', 'TransactionType']
                .filter((name) => json[name] !== undefined);
            result.notAsShown.push(...(names.length ? names : ['TransactionType']));
        }
        // A signature is not a part of a request. One case stays as it was: a request for one of several
        // signers can have the signatures of the other signers (`Signers`), and the signature of this signer
        // is put next to them.
        result.notAsShown.push(...SIGNATURE_NAMES
            .filter((name) => json[name] !== undefined && !(multiSign && name === 'Signers')));
        // A name at the top of the request that is not in the JSON for signing: a field that a built-in table
        // has in the bytes is a field that the app knows, so its loss is refused; a name that no table knows is
        // left out as before.
        const left = this.NamesNotKnown;
        // A field outside the signed bytes: the review has its warning in the list of extra fields. A field
        // that is not in that list could not have the warning, so it is refused. An inner transaction of a
        // Batch is in the signed bytes of the Batch with all its fields.
        const listed = this.ExtraFields.map((field) => field.name);
        const notCovered = this.signedWithin ? [] : result.notCovered.filter((name) => listed.includes(name));
        const notShown = this.signedWithin ? [] : result.notCovered.filter((name) => !listed.includes(name));
        return {
            notAsShown: [...new Set([...result.notAsShown, ...notShown, ...left.filter(isBuiltInBytesField)])],
            notKnown: [...new Set([...left.filter((name) => !isBuiltInBytesField(name)), ...result.notKnown])],
            notCovered,
        };
    }

    /**
     * The names that this request uses, and the names that are signed with it (the fields that are added
     * before the signature, the payment of a service fee), for which the node gives other details than the
     * built-in table of the network. The review shows them in a warning, and the user confirms them before
     * the signature. Empty in the modes without that warning.
     * @param withServiceFee the request has a service fee (the review knows it before the transaction does)
     */
    namesWithOtherNodeDetails(withServiceFee = Number((this as any).ServiceFee || 0) > 0): string[] {
        if (DefinitionsCheck.mode !== 'warn') return [];
        const definitions = this.SigningDefinitions;
        return [...new Set([
            ...namesWithOtherDetails(this.JsonAsShown, definitions),
            ...namesWithOtherDetails(withServiceFee ? SERVICE_FEE_PAYMENT : ADDED_BEFORE_SIGNATURE, definitions),
        ])];
    }

    /**
     * The user confirmed the warning.
     * @param names the list that the question showed (not a list that is made again after the answer)
     */
    confirmOtherNodeDetails(names: string[]): void {
        this.confirmedNodeDetails = [...names];
    }

    /**
     * Before a signature: each name with other details of the node, of this request or of a JSON that is
     * signed with it, is a name that the user confirmed. If not, nothing is signed.
     * @param json a JSON that is signed with this transaction (the payment of the service fee)
     */
    assertOtherNodeDetailsConfirmed(json?: Record<string, any>): void {
        if (DefinitionsCheck.mode !== 'warn') return;
        const names = json ? namesWithOtherDetails(json, this.SigningDefinitions) : this.namesWithOtherNodeDetails();
        const open = names.filter((name) => !this.confirmedNodeDetails.includes(name));
        if (open.length) throw new Error(otherNodeDetailsText(open));
    }

    /**
     * For the review: the fields of the request that are in the transaction and that the signature does not
     * cover (a signature of another party, of a kind that only the network knows).
     */
    fieldsNotCoveredBySignature(): string[] {
        if (this.signedWithin) return [];
        const listed = this.ExtraFields.map((field) => field.name);
        return fieldsOutsideSignedBytes(this.JsonForSigning, this.SigningDefinitions)
            .filter((name) => listed.includes(name));
    }

    /**
     * The transaction that is shown is the transaction that is signed: every name that the review shows, at
     * every depth, is in the signed bytes with its value. Called before each signature.
     * @param atReview where the review is prepared: a JSON that the codec can not make into bytes yet is left
     * to the check before the signature
     * @param multiSign the signature is the signature of one of several signers
     */
    assertSigningFields(atReview = false, multiSign = false): void {
        const unsupported = this.unsignableFields();
        if (unsupported.length) {
            if (atReview) return; // the review says so itself, and the signature is refused
            throw new Error(`Xaman cannot sign this transaction yet: it carries ${unsupported.join(', ')}.`);
        }
        let result: { notAsShown: string[]; notKnown: string[] };
        try {
            result = this.signingDifferences(multiSign);
        } catch (error) {
            // The codec can not make the bytes. When the value of a field is the cause, the refusal names that
            // field, also where the review is prepared: the request can not be signed as it is.
            const names = notEncodable(this.JsonForSigning, this.SigningDefinitions);
            if (names.length) throw new Error(notSignedAsShownText(names));
            if (atReview) return;
            // no text of the codec for the user (it can hold values): the details go to the log
            LoggerService.createLogger('Signing').warn('The codec can not make the bytes of this request', error);
            throw new Error(notSignedAsShownText(['…']));
        }
        // Names of the request that no table knows and that the review does not show: at the top the
        // transaction class leaves them out, inside an object the codec does. As before, with a log line.
        if (result.notKnown.length && !atReview) {
            LoggerService.createLogger('Signing')
                .warn(`Names of the request that are not shown and not signed: ${shortList(result.notKnown)}`);
        }
        const fields = UnknownRequestNames.mode === 'refuse'
            ? [...result.notAsShown, ...result.notKnown] : result.notAsShown;
        if (fields.length) throw new Error(notSignedAsShownText(fields));
    }

    public static Fields: { [key: string]: FieldConfig } = {};
    public static CommonFields: { [key: string]: FieldConfig } = {
        hash: { required: true, type: Hash256 },
        TransactionType: { required: true, type: TransactionType },
        Account: { required: true, type: AccountID },
        Sequence: { required: true, type: UInt32 },
        LastLedgerSequence: { required: true, type: UInt32 },

        SourceTag: { type: UInt32 },
        Memos: { type: STArray, codec: Memos },
        Flags: { type: UInt32, codec: Flags },
        Signers: { type: STArray, codec: Signers },
        Fee: { type: Amount },
        TicketSequence: { type: UInt32 },
        NetworkID: { type: UInt32 },
        FirstLedgerSequence: { type: UInt32 },
        OperationLimit: { type: UInt32 },
        SigningPubKey: { type: Blob },
        TxnSignature: { type: Blob },
        HookParameters: { type: STArray, codec: HookParameters },
        AccountTxnID: { type: Hash256 },
        PreviousTxnID: { type: Hash256 },
    };

    protected constructor(tx?: TransactionJson, meta?: TransactionMetadata, txFilter?: Function) {
        this._tx = tx ?? {};
        this._meta = meta ?? {};
        this._txFilter = txFilter;

        const fields = {
            ...(this.constructor as typeof BaseTransaction).Fields,
            ...BaseTransaction.CommonFields,
        };

        for (const property of Object.keys(fields)) {
            // get the property config
            const fieldConfig = createPropertyConfig(property, fields[property], this._tx);
            // define the property
            Object.defineProperty(this, property, fieldConfig);
        }
    }

    declare hash: FieldReturnType<typeof Hash256>;
    declare TransactionType: FieldReturnType<typeof TransactionType>;
    declare Account: FieldReturnType<typeof AccountID>;
    declare Sequence: FieldReturnType<typeof UInt32>;
    declare LastLedgerSequence: FieldReturnType<typeof UInt32>;

    declare SourceTag?: FieldReturnType<typeof UInt32>;
    declare Signers?: FieldReturnType<typeof STArray>;
    declare Memos?: FieldReturnType<typeof STArray, typeof Memos>;
    declare Flags?: FieldReturnType<typeof UInt32, typeof Flags>;
    declare Fee?: FieldReturnType<typeof Amount>;
    declare TicketSequence?: FieldReturnType<typeof UInt32>;
    declare NetworkID?: FieldReturnType<typeof UInt32>;
    declare FirstLedgerSequence?: FieldReturnType<typeof UInt32>;
    declare OperationLimit?: FieldReturnType<typeof UInt32>;
    declare SigningPubKey?: FieldReturnType<typeof Blob>;
    declare TxnSignature?: FieldReturnType<typeof Blob>;
    declare HookParameters?: FieldReturnType<typeof STArray, typeof HookParameters>;
    declare AccountTxnID?: FieldReturnType<typeof Hash256>;
    declare PreviousTxnID?: FieldReturnType<typeof Hash256>;

    get JsonForSigning(): TransactionJson {
        throw new Error('Method JsonForSigning not implemented.');
    }

    get JsonRaw(): TransactionJson {
        throw new Error('Method JsonRaw not implemented.');
    }

    get MetaData(): TransactionMetadata | Record<string, never> {
        throw new Error('Method MetaData not implemented.');
    }
}
