import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';

import { AccountModel } from '@store/models';

import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';

import Localize from '@locale';
import { otherNodeDetailsText } from '@common/libs/ledger/utils/signedAsShown';

import { SignedObjectType, SubmitResultType, VerifyResultType } from '@common/libs/ledger/types';
import { InstanceTypes, TransactionTypes } from '@common/libs/ledger/types/enums';

import { Props as VaultOverlayProps } from '@screens/Overlay/Vault/types';

/* Types ==================================================================== */
import { TransactionResult } from '@common/libs/ledger/parser/types';
import { SignableTransaction } from '@common/libs/ledger/transactions/types';

import { Constructor, SignMethodType, SignMixinType } from './types';
import { Batch } from '../transactions';
import { loadBatchInnerOutcomes } from '../serviceFee/batchOutcomes';
import {
    changesForAccount,
    isBatchSubmitCondition,
    ServiceFeeSubmitCondition,
    shouldSubmitBatchFee,
    shouldSubmitSingleFee,
} from '../serviceFee/rules';

/* Mixin ==================================================================== */
export function SignMixin<TBase extends Constructor>(Base: TBase) {
    return class extends Base implements SignMixinType {
        private _submitResult?: SubmitResultType;
        private _verifyResult?: VerifyResultType;
        private isAborted?: boolean;
        private isSubmitted?: boolean;

        public ServiceFee?: number;
        public ServiceFeeTx?: SignedObjectType;
        public ServiceFeeSubmitCondition?: ServiceFeeSubmitCondition;
        public SignedBlob?: string;
        public SignerPubKey?: string;
        public SignMethod?: SignMethodType;
        public SignerAccount?: string;

        readonly DefaultLastLedgerOffset: number = 20;

        get SubmitResult(): SubmitResultType | undefined {
            return this._submitResult;
        }

        set SubmitResult(result: SubmitResultType) {
            this._submitResult = result;
        }

        get VerifyResult(): VerifyResultType | undefined {
            const result = this._verifyResult;

            if (typeof result === 'undefined') {
                return {
                    success: false,
                };
            }

            return result;
        }

        set VerifyResult(result: VerifyResultType) {
            this._verifyResult = result;
        }

        get FinalResult(): TransactionResult {
            // check for the result in meta data first, as we may find something there
            const transactionResult = (this._meta as any)?.TransactionResult;

            // this transaction already verified by network
            if (transactionResult === 'tesSUCCESS') {
                return {
                    success: true,
                    code: transactionResult,
                    message: undefined,
                };
            }

            // if already verified by network or
            // submitted result was successful
            // or verify result was successful
            const code = transactionResult || this._submitResult?.engineResult;
            const success = code === 'tesSUCCESS' || !!this._verifyResult?.success;
            const message = !success ? this._submitResult?.message : undefined;

            return {
                success,
                code,
                message,
            };
        }

        /**
         Prepare the transaction for signing, including setting the account sequence
         * @returns {Promise<void>}
         */
        prepare = async (account: AccountModel): Promise<void> => {
            // ignore for pseudo transactions
            // console.log('Sign.mixin.ts prepare')

            if (this.InstanceType === InstanceTypes.PseudoTransaction) {
                return;
            }

            // throw error if transaction fee is not set
            // transaction fee's should always been set and shown to user before signing
            if (typeof this.Fee === 'undefined') {
                throw new Error(Localize.t('global.transactionFeeIsNotSet'));
            }

            // Sequence and LastLedgerSequence come from the node: its ledger data has to be fresh. A node with
            // old data is left for another one in this wait; with no fresh data nothing is signed (issue 571).
            await NetworkService.whenLedgerFresh();

            // if account sequence not set get the latest account sequence
            if (typeof this.Sequence === 'undefined') {
                try {
                    this.Sequence = await LedgerService.getAccountSequence(this.Account);
                } catch {
                    throw new Error(Localize.t('global.unableToSetAccountSequence'));
                }
            }

            // if PaymentChannelCrate and PublicKey is not set, set the signing account public key
            if (
                this.TransactionType === TransactionTypes.PaymentChannelCreate &&
                // @ts-expect-error
                typeof this.PublicKey === 'undefined'
            ) {
                // @ts-expect-error
                this.PublicKey = account.publicKey;
            }
        };

        /**
         Populate transaction LastLedgerSequence
         * @param {number} ledgerOffset max ledger gap
         * @returns {void}
         */
        populateFields = ({ lastLedgerOffset }: { lastLedgerOffset?: number } = {}): void => {
            // ignore for pseudo transactions
            // console.log('Sign.mixin.ts populate fields')
            if (this.InstanceType === InstanceTypes.PseudoTransaction) {
                return;
            }

            // Not on Batch because we do not want to change a potential batch multi sign scenario
            if (this.TransactionType === TransactionTypes.Batch) {
                return;
            }

            // NOTE: as tangem signing can take a lot of time we increase gap to 150 ledger
            const LastLedgerOffset = lastLedgerOffset || this.DefaultLastLedgerOffset;

            // if no LastLedgerSequence or LastLedgerSequence is already pass the threshold
            // update with LastLedger + 10
            const { LastLedger } = LedgerService.getLedgerStatus();
            // if unable to fetch the LastLedger probably user is not connected to the node
            if (!LastLedger) {
                throw new Error(Localize.t('global.unableToGetLastClosedLedger'));
            }
            // expected LastLedger sequence
            const ExpectedLastLedger = LastLedger + LastLedgerOffset;

            // if LastLedgerSequence is not set
            if (typeof this.LastLedgerSequence === 'undefined') {
                // only set if last ledger is set
                this.LastLedgerSequence = ExpectedLastLedger;
            } else if (this.LastLedgerSequence < 32570) {
                // When a transaction has a Max Ledger property + value and the value < 32570,
                // use the existing Ledger + the entered value at the moment of signing.
                this.LastLedgerSequence = LastLedger + this.LastLedgerSequence;
            } else if (this.LastLedgerSequence < ExpectedLastLedger) {
                // the Last Ledger is already passed, update it base on Last ledger
                this.LastLedgerSequence = ExpectedLastLedger;
            }

            // check if we need to populate NetworkID
            if (typeof this.NetworkID === 'undefined') {
                // get current network id
                const networkId = NetworkService.getNetworkId();
                // legacy networks have ids less than 1024, these networks cannot specify NetworkID in txn
                if (networkId > 1024) {
                    this.NetworkID = NetworkService.getNetworkId();
                }
            }
        };

        /**
         Sign the transaction with provided account
         * @param {AccountModel} account object sign with
         * @param multiSign
         * @returns {Promise<string>} signed tx blob
         */
        sign = (account: AccountModel, multiSign = false): Promise<string> => {
            // console.log('Sign.mixin.ts SIGN')
            // eslint-disable-next-line no-async-promise-executor
            return new Promise(async (resolve, reject) => {
                try {
                    // account params should be provided
                    if (!account) {
                        reject(new Error('Account param is required!'));
                        return;
                    }

                    // transaction is already been signed?
                    if (this.SignedBlob) {
                        reject(new Error('Transaction already been signed!'));
                        return;
                    }

                    // check transaction can be signed by the network user is connected to
                    // before triggering the sign flow
                    // NOTE: skip for pseudo transactions
                    this.assertSigningContext();
                    const definitions = this.SigningDefinitions;

                    if (
                        this.TransactionType &&
                        Array.isArray(definitions.transactionNames) &&
                        !definitions.transactionNames.includes(this.TransactionType)
                    ) {
                        reject(
                            new Error(
                                `Your current connected network doesn't support "${this.TransactionType}" transaction. Please switch to a compatible network.`,
                            ),
                        );
                        return;
                    }

                    // a field Xaman cannot sign is refused, never removed: the signed transaction is the reviewed one
                    const unsignable =
                        typeof (this as any).unsignableFields === 'function' ? (this as any).unsignableFields() : [];
                    if (unsignable.length) {
                        reject(
                            new Error(`Xaman cannot sign this transaction yet: it carries ${unsignable.join(', ')}.`),
                        );
                        return;
                    }

                    // Batch with inner accounts that are not the signer (BatchV1_1): every BatchSigner
                    // signature binds the outer Account and Sequence, so these must come from the payload
                    if (this.TransactionType === TransactionTypes.Batch && !multiSign) {
                        if (
                            typeof this.Account === 'undefined' &&
                            this.innerBatchSigners().some((innerAccount) => innerAccount !== account.address)
                        ) {
                            reject(
                                new Error(
                                    'This Batch has inner transactions of another account: ' +
                                        'the Batch Account must be set.',
                                ),
                            );
                            return;
                        }

                        if (
                            this.isBatchCoSigner(account.address) &&
                            (typeof this.Sequence === 'undefined' ||
                                (this.Sequence === 0 && typeof this.TicketSequence === 'undefined'))
                        ) {
                            reject(
                                new Error(
                                    'Signing as an inner account: the Batch Sequence must be set ' +
                                        '(0 when the Batch uses a TicketSequence).',
                                ),
                            );
                            return;
                        }

                        if (
                            typeof this.Account !== 'undefined' &&
                            account.address !== this.Account &&
                            !this.isBatchCoSigner(account.address)
                        ) {
                            reject(
                                new Error(
                                    `This Batch can only be signed by its Account (${this.Account}) ` +
                                        'or by one of its inner accounts.',
                                ),
                            );
                            return;
                        }
                    }

                    // if account not set , set the signing account
                    if (typeof this.Account === 'undefined') {
                        this.Account = account.address;
                    }

                    // prepare transaction for signing
                    // skip if multiSing transaction
                    if (!multiSign) {
                        await this.prepare(account);
                    }

                    this.assertSigningFields(false, multiSign);

                    // The node gives other details than the app has for a name that this request uses: the
                    // user confirms that, or nothing is signed. One place for every way to sign.
                    const otherDetails = this.namesWithOtherNodeDetails();
                    if (otherDetails.length) {
                        const confirmed = await new Promise<boolean>((answer) => {
                            // An alert that does not come (another one is open, or it fails) is not a yes.
                            Promise.resolve().then(() => Navigator.showAlertModal({
                                testID: 'node-details-confirm',
                                type: 'warning',
                                title: Localize.t('global.alertDanger'),
                                text: `${otherNodeDetailsText(otherDetails)}\n\n${Localize.t('payload.nodeDetailsConfirm')}`,
                                buttons: [
                                    {
                                        testID: 'node-details-confirm-continue-button',
                                        text: Localize.t('global.continue'),
                                        onPress: () => answer(true),
                                        light: true,
                                    },
                                    {
                                        testID: 'node-details-confirm-cancel-button',
                                        text: Localize.t('global.cancel'),
                                        type: 'dismiss',
                                        light: false,
                                    },
                                ],
                                // closed without the continue button: not confirmed
                                onDismissed: () => { Promise.resolve().then(() => answer(false)); },
                            })).then((shown) => { if (shown === false) answer(false); }, () => answer(false));
                        });
                        if (!confirmed) {
                            // as when the user closes the signing step
                            reject();
                            return;
                        }
                        // what the user confirmed is the list that the question showed
                        this.confirmOtherNodeDetails(otherDetails);
                    }

                    // if transaction aborted then don't continue
                    if (this.isAborted) {
                        reject(new Error('Transaction aborted!'));
                        return;
                    }

                    // show vault overlay and handle the reset of signing (Android: it keeps the screen reader and
                    // the key focus, rule `isolate` in overlayFocus.ts, which Navigator.showOverlay applies)
                    Navigator.showOverlay<VaultOverlayProps>(AppScreens.Overlay.Vault, {
                        account,
                        multiSign,
                        transaction: this as unknown as SignableTransaction,
                        onSign: (signedObject: SignedObjectType, signedServiceFeeObject?: SignedObjectType) => {
                            const { id, signedTransaction, signerPubKey, signMethod, signers } = signedObject;

                            // console.log(
                            //  'Sign.mixin.ts showOverlay -- signedServiceFeeObject',
                            //  signedServiceFeeObject
                            // );

                            if (signedServiceFeeObject) {
                                this.setServiceFeeTx(signedServiceFeeObject);
                            }

                            // verify the sign result
                            if (!signedTransaction || !signerPubKey || !signMethod) {
                                reject(
                                    new Error(
                                        'Unable sign the transaction, missing required values ' +
                                            'signedBlob, signerPubKey, signMethod',
                                    ),
                                );
                                return;
                            }

                            // only pseudo transactions are allowed to not have a transaction id
                            if (!id && this.InstanceType !== InstanceTypes.PseudoTransaction) {
                                reject(
                                    new Error(
                                        'Unable sign the transaction, Non-Pseudo transactions requires transaction id.',
                                    ),
                                );
                                return;
                            }

                            // set the transaction hash if exist
                            if (id) {
                                this.hash = id;
                            }

                            // set the sign variables
                            this.SignedBlob = signedTransaction;
                            this.SignMethod = signMethod;
                            this.SignerPubKey = signerPubKey;

                            if (Array.isArray(signers) && signers.length > 0) {
                                [this.SignerAccount] = signers;
                            }

                            resolve(this.SignedBlob);
                        },
                        onDismissed: reject,
                    });
                } catch (e) {
                    reject(e);
                }
            });
        };

        /**
         * Batch: the (unique) accounts that sign the inner transactions, as rippled requires them:
         * the inner transaction Delegate (or else its Account), its Counterparty, and its Sponsor
         * when it carries a SponsorSignature
         * @param splice also leave out the outer Account: it signs the Batch itself, not as a BatchSigner
         * @returns {string[]} inner accounts
         */
        innerBatchSigners(splice: boolean = false): string[] {
            if (this.TransactionType === TransactionTypes.Batch) {
                const innerAccounts = ((this as unknown as Batch)?.RawTransactions || [])
                    .flatMap((innerTx: any) => {
                        return [
                            innerTx?.Delegate || innerTx?.Account,
                            innerTx?.Counterparty,
                            innerTx?.SponsorSignature ? innerTx?.Sponsor : undefined,
                        ];
                    })
                    .filter((account): account is string => typeof account === 'string' && account !== '');

                // Every occurrence: the outer Account can own more than one inner transaction
                return [...new Set(innerAccounts)].filter((account) => !splice || account !== this.Account);
            }

            return [];
        }

        /**
         * Batch: the Batch Account to set when an account is selected to sign
         * @param {string} source the selected account address
         * @param {string} payloadAccount the Batch Account from the payload
         * @returns {string | undefined} the Batch Account, or undefined to leave it as it is
         */
        batchAccountForSource(source: string, payloadAccount?: string): string | undefined {
            // BatchV1_1: the BatchSigner signatures of the other inner accounts bind the payload Batch Account
            if (
                typeof payloadAccount !== 'undefined' &&
                this.innerBatchSigners().some((innerAccount) => innerAccount !== payloadAccount)
            ) {
                return payloadAccount;
            }

            // The selected account signs all inner transactions (or there are none): it signs and submits the Batch
            if (this.innerBatchSigners().every((innerAccount) => innerAccount === source)) {
                return source;
            }

            // Else leave it as it is: sign() tells which accounts can sign
            return undefined;
        }

        /**
         * Check if the account signs this Batch as an inner account (BatchSigner), not as the Batch Account
         * @param {string} account signing account address
         * @returns {boolean} True if the account has to add a BatchSigner signature
         */
        isBatchCoSigner(account: string): boolean {
            if (this.TransactionType !== TransactionTypes.Batch || typeof this.Account === 'undefined') {
                return false;
            }

            return account !== this.Account && this.innerBatchSigners(true /** splice */).includes(account);
        }

        /**
         * Check if it's a Batch transaction still requiring multiple signers
         * @returns {boolean} True if it's a Batch transaction still requiring multiple signers, false otherwise
         */
        isBatchInNeedOfMultipleSigners(): boolean {
            if (this.TransactionType === TransactionTypes.Batch) {
                const innerAccounts = this.innerBatchSigners(true /** splice */);

                if (innerAccounts.length > 0) {
                    // Check if we already have signatures
                    const existingSigners = ((this as unknown as Batch)?.BatchSigners || [])
                        .map((signer) => {
                            return (signer as any)?.Account || signer?.BatchSigner?.Account;
                        })
                        .filter((account) => account !== undefined);

                    if (existingSigners.length > 0) {
                        // We already have signatures
                        existingSigners.forEach((signer) => {
                            if (innerAccounts.indexOf(signer) > -1) {
                                innerAccounts.splice(innerAccounts.indexOf(signer), 1);
                            }
                        });
                    }
                }

                // Inner signatures needed
                if (innerAccounts.length > 0) {
                    return true;
                }
            }

            return false;
        }

        /*
        Set Service Fee
        */
        setServiceFee = (serviceFee: number) => {
            // console.log('Sign Mixin setServiceFee', serviceFee);
            this.ServiceFee = serviceFee;
        };

        setServiceFeeSubmitCondition = (condition?: ServiceFeeSubmitCondition) => {
            this.ServiceFeeSubmitCondition = condition;
        };

        serviceFeeShouldSubmit = async (): Promise<boolean> => {
            const json = this.JsonForSigning;
            const account = json?.Account;
            const meta = this._meta as any;
            const feeDrops = String((this._tx as any)?.Fee || json?.Fee || '0');
            const condition = this.ServiceFeeSubmitCondition;

            if (this.TransactionType === TransactionTypes.Batch && isBatchSubmitCondition(condition)) {
                const inners = await loadBatchInnerOutcomes(json, this.hash || '', (this._tx as any)?.ledger_index);
                return shouldSubmitBatchFee(condition, inners);
            }

            return shouldSubmitSingleFee({
                result: meta?.TransactionResult,
                changes: changesForAccount(meta, account),
                feeDrops,
                submitCondition: condition,
            });
        };

        /*
        Set Service FeeTx
        */
        setServiceFeeTx = (serviceFeeTx: SignedObjectType) => {
            // console.log('Sign Mixin setServiceFeeTx', serviceFeeTx);
            // Inform the backend
            this.ServiceFeeTx = serviceFeeTx;
        };

        /*
        Verify the transaction from ledger
        */
        verify = async (): Promise<VerifyResultType> => {
            if (!this.hash) {
                throw new Error('transaction hash is required for verification!');
            }

            const verifyResult = await LedgerService.verifyTransaction(this.hash);

            // assign the new transaction from ledger
            if (verifyResult?.transaction) {
                const { transaction } = verifyResult;

                this._meta = transaction.meta;
                this._tx = transaction;
            }

            // persist verify result
            this.VerifyResult = { success: verifyResult.success };

            // console.log('this.VerifyResult.success', this.VerifyResult.success)
            if (this.VerifyResult.success && this.ServiceFeeTx?.signedTransaction) {
                const signed = this.ServiceFeeTx.signedTransaction;
                const feeId = this.ServiceFeeTx.id;
                // The result screen must not wait on account_tx for a Batch fee.
                this.serviceFeeShouldSubmit()
                    .then((sendFee) => {
                        if (sendFee) {
                            LedgerService.submitTransaction(signed, feeId, false);
                        }
                    })
                    .catch(() => undefined);
            }

            return verifyResult;
        };

        /*
        Submit the signed transaction to the Ledger
        */
        submit = async (): Promise<SubmitResultType> => {
            try {
                // if transaction is not signed exit
                if (!this.SignedBlob) {
                    throw new Error('transaction is not signed!');
                }

                // if transaction is already submitted exit
                if (this.SubmitResult || this.isSubmitted) {
                    throw new Error('transaction is in submitting phase or has been submitted to the ledger!');
                }

                // if transaction aborted then don't continue
                if (this.isAborted) {
                    throw new Error('Transaction aborted!');
                }

                // set isSubmitted to true for preventing the transaction to be submitted multiple times
                this.isSubmitted = true;

                // fail transaction locally if AccountDelete
                // do not retry or relay the transaction to other servers
                // this will prevent fee burn if something wrong on AccountDelete transactions
                const shouldFailHard = this.TransactionType === TransactionTypes.AccountDelete;

                // Submit signed transaction to the Ledger
                const submitResult = await LedgerService.submitTransaction(
                    this.SignedBlob,
                    this.hash!,
                    shouldFailHard,
                    this?.ServiceFeeTx?.signedTransaction,
                    this?.ServiceFeeTx?.id,
                );

                // set submit result
                this.SubmitResult = submitResult;

                return submitResult;
            } catch (error: any) {
                // TODO: add logging for this
                // something went wrong
                const result = {
                    success: false,
                    engineResult: 'telFAILED',
                    message: error?.message,
                    network: undefined,
                } as SubmitResultType;

                // set submit result
                this.SubmitResult = result;

                return result;
            }
        };

        /*
        Abort the transaction if on progress
        this will just set a flag
        */
        abort = () => {
            this.isAborted = true;
        };
    };
}
