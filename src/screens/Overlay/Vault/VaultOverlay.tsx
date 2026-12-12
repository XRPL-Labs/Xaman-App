/**
 * Vault Modal
 * Sign json tx and return blob/signature
 */

import React, { Component } from 'react';
import { Alert, BackHandler, InteractionManager, Linking, NativeEventSubscription } from 'react-native';

import * as AccountLib from 'xrpl-accountlib';
import { OptionsSign } from 'tangem-sdk-react-native';

import NetworkService from '@services/NetworkService';
import LoggerService, { LogEvents } from '@services/LoggerService';

import { AccountModel } from '@store/models';
import { AccountRepository, CoreRepository } from '@store/repositories';
import { AccessLevels, EncryptionLevels } from '@store/types';

import { SignedObjectType } from '@common/libs/ledger/types';
import { InstanceTypes } from '@common/libs/ledger/types/enums';

import Vault from '@common/libs/vault';
import CrashReporter from '@common/libs/crash';

import { GetHelpLink } from '@common/utils/helpLink';
import { GetSignOptions, GetWalletDerivedPublicKey } from '@common/utils/tangem';
import {
    isTangemCardNotRead,
    isTangemWrongCard,
    startTangemOfflineSession,
    stopTangemSessionLater,
    TangemCard,
} from '@common/utils/tangemSession';
import { showTangemWrongCard } from '@common/helpers/tangemWrongCard';
import { showTangemCardNotRead } from '@common/helpers/tangemCardNotRead';

import Keyboard from '@common/helpers/keyboard';
import { Navigator } from '@common/helpers/navigator';
import { Prompt, VibrateHapticFeedback } from '@common/helpers/interface';

import { AppScreens } from '@common/constants';
import { WebLinks } from '@common/constants/endpoints';

import Localize from '@locale';

import { getServiceFeeTx } from './ServiceFee';

// context
import { MethodsContext } from './Context';

// methods
import { PasscodeMethod, PassphraseMethod, TangemMethod } from './Methods';

// select signer
import { SelectSigner } from './SelectSinger';

/* types ==================================================================== */
import { AuthMethods, Props, SignOptions, State, Steps } from './types';
import { computeBinaryTransactionHash } from 'xrpl-accountlib/dist/utils';
import { batchJsonForSigning } from '@common/libs/ledger/utils/batchSigners';
import {
    accountOfTransaction, completeRawMultiSign, prepareRawMultiSign, signMultiWithKey,
} from '@common/libs/ledger/utils/rawMultiSign';
import { assertSignedKind, assertSigningBytes, signingKind } from '@common/libs/ledger/utils/signedAsShown';

// the review of a claim of a payment channel: the one thing that the signing library signs as a claim
const reviewedClaim = (transaction: { Type?: string }) => transaction?.Type === 'PaymentChannelAuthorize';

/* Component ==================================================================== */
class VaultOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.Vault;

    private backHandler: NativeEventSubscription | undefined;

    static options() {
        return {
            topBar: {
                visible: false,
            },
        };
    }

    constructor(props: Props) {
        super(props);
        // console.log('Vault overlay constructor')
        this.state = {
            step: undefined,
            signer: undefined,
            signerDelegate: undefined,
            coreSettings: CoreRepository.getSettings(),
            isSigning: false,
        };
    }

    componentDidMount() {
        InteractionManager.runAfterInteractions(this.setSigners);

        this.backHandler = BackHandler.addEventListener('hardwareBackPress', this.dismiss);
    }

    componentWillUnmount() {
        if (this.backHandler) {
            this.backHandler.remove();
        }
    }

    setSigners = () => {
        const { account } = this.props;

        try {
            let signer;
            let signerDelegate;
            let preferredSigner;

            // check if we can sign the transaction
            // account is Readonly and no RegularKey is set
            // NOTE: we shouldn't allow user to reach to this point but let's double-check
            if (account.accessLevel === AccessLevels.Readonly && !account.regularKey) {
                throw new Error(
                    'Unable to sign the transaction with provided account, readonly and no regular key available',
                );
            }

            // we can sign with the account itself
            if (account.accessLevel === AccessLevels.Full) {
                // set the signer
                signer = account;
                // let set our preferred signer to this account
                preferredSigner = account;
            }

            // if regular key is set the let's see if it already imported by user and can be used in signing
            if (account.regularKey) {
                // check if regular key account is imported in the app
                const regularKeyAccount = AccountRepository.findOne({ address: account.regularKey });

                if (regularKeyAccount) {
                    // Regular key exist, but it's not imported as full access and account is not full access
                    if (
                        account.accessLevel !== AccessLevels.Full &&
                        regularKeyAccount.accessLevel !== AccessLevels.Full
                    ) {
                        throw new Error(
                            Localize.t('account.regularKeyAccountForThisAccountDoesNotImportedWithSignAccess'),
                        );
                    }

                    // regular key exist with full access level
                    if (regularKeyAccount.accessLevel === AccessLevels.Full) {
                        // everything is find we can sign with the regular key also
                        signerDelegate = regularKeyAccount;

                        // if Master key is disabled on the main account set the preferred signer to regular key
                        if (account.flags?.disableMasterKey || account.accessLevel === AccessLevels.Readonly) {
                            preferredSigner = regularKeyAccount;
                        }
                    }
                } else if (account.accessLevel !== AccessLevels.Full) {
                    // Regular key doesn't exist and account is not full access
                    throw new Error(
                        'Unable to sign the transaction with provided account, readonly and no regular key available',
                    );
                }
            }
            
            let suppressSignerSelection = false;

            if (signer?.flags?.disableMasterKey === true) {
                // Main signer has master disabled
                if (preferredSigner !== signer) {
                    // Main signer is not the preferred signer
                    // We should not allow the user to select the main signer
                    // as it's already the regular key
                    suppressSignerSelection = true;
                }
            }
            // console.log('signerDelegate', JSON.stringify(signerDelegate.details, null, 2));
            // decide which step we are taking after setting signers
            // if signers more than one then let the users choose which account they want to sign the transaction with
            const step = signer && signerDelegate && !suppressSignerSelection                
                ? Steps.SelectSigner
                : Steps.Authentication;

            // set the state
            this.setState({
                step,
                signer,
                signerDelegate,
                preferredSigner,
            });
        } catch (error: any) {
            // something happened and we cannot continue
            Alert.alert(Localize.t('global.error'), error?.message ?? Localize.t('global.unexpectedErrorOccurred'));

            // just dismiss the overlay
            this.dismiss();
        }
    };

    close = () => {
        Keyboard.dismiss();
        Navigator.dismissOverlay(AppScreens.Overlay.Vault);
    };

    dismiss = () => {
        const { onDismissed } = this.props;

        // callback
        if (onDismissed) {
            onDismissed();
        }

        // close the overlay
        this.close();

        return true;
    };

    onInvalidAuth = (method: AuthMethods, reFocusInput?: () => void) => {
        const { coreSettings } = this.state;

        // wrong passcode entered
        if (coreSettings.hapticFeedback) {
            VibrateHapticFeedback('notificationError');
        }

        let title: string;
        let content: string;

        switch (method) {
            case AuthMethods.PIN:
                title = Localize.t('global.incorrectPasscode');
                content = Localize.t('global.thePasscodeYouEnteredIsIncorrectExplain');
                break;
            case AuthMethods.PASSPHRASE:
                title = Localize.t('global.incorrectPassword');
                content = Localize.t('global.thePasswordYouEnteredIsIncorrectExplain');
                break;
            default:
                title = Localize.t('global.error');
                content = Localize.t('global.invalidAuth');
        }

        Prompt(
            title,
            content,
            [
                {
                    text: Localize.t('global.troubleshoot'),
                    onPress: this.openTroubleshootLink,
                },
                {
                    text: Localize.t('global.tryAgain'),
                    onPress: () => {
                        if (typeof reFocusInput === 'function') {
                            requestAnimationFrame(() => {
                                reFocusInput();
                            });
                        }
                    },
                },
            ],
            { type: 'default' },
        );
    };

    onSignError = (method: AuthMethods, error: Error) => {
        // ignore showing error when auth tangem and user just cancels dialog
        if (method === AuthMethods.TANGEM && error?.message === 'The user cancelled the operation') {
            this.dismiss();
            return;
        }

        // another card than the card of the signer: the card session is over. Say which card it must be;
        // the user signs again from the review screen, and that is a new card session
        if (method === AuthMethods.TANGEM && isTangemWrongCard(error)) {
            const { preferredSigner } = this.state;
            const name = preferredSigner?.label;
            this.dismiss();
            showTangemWrongCard(name);
            return;
        }

        // the card was not read (no answer, or no card in time): the user signs again from the review screen
        if (method === AuthMethods.TANGEM && isTangemCardNotRead(error)) {
            this.dismiss();
            showTangemCardNotRead();
            return;
        }

        // log
        LoggerService.recordError(`Unexpected error in sign process [${method}]`, error);
        // show alert
        Prompt(
            Localize.t('global.unexpectedErrorOccurred'),
            Localize.t('global.pleaseCheckSessionLogForMoreInfo'),
            [{ text: Localize.t('global.tryAgain'), onPress: this.dismiss }],
            { type: 'default' },
        );
    };

    openTroubleshootLink = () => {
        Linking.openURL(GetHelpLink(WebLinks.FAQAccountSigningPasswordURL)).catch(() => {
            Alert.alert(Localize.t('global.error'), Localize.t('global.cannotOpenLink'));
        });
    };

    onPreferredSignerSelect = (singer: AccountModel) => {
        this.setState({
            preferredSigner: singer,
            step: Steps.Authentication,
        });
    };

    sign = (method: AuthMethods, options: SignOptions) => {
        CrashReporter.breadcrumb(`sign start ${method}`);
        // console.log('Vault overlay SIGN')
        switch (method) {
            case AuthMethods.BIOMETRIC:
            case AuthMethods.PIN:
            case AuthMethods.PASSPHRASE:
                // set is loading true as operation can take some time
                this.setState({ isSigning: true }, () => {
                    // triggering goNext in the latest phase will store the account and dismiss the screen
                    requestAnimationFrame(() => {
                        this.signWithPrivateKey(method, options);
                    });
                });
                break;
            case AuthMethods.TANGEM:
                this.signWithTangemCard(options);
                break;
            default:
                break;
        }
    };

    private signWithPrivateKey = async (method: AuthMethods, options: SignOptions) => {
        const { preferredSigner } = this.state;
        const { account, transaction, multiSign } = this.props;
        const { encryptionKey } = options;
        
        // console.log('Vault overlay SIGN With private Key')

        try {
            if (!encryptionKey) {
                throw new Error('Encryption key is required for signing with private key!');
            }

            // can happen :/
            if (!preferredSigner || preferredSigner.accessLevel !== AccessLevels.Full || !preferredSigner.publicKey) {
                throw new Error('Preferred signer is required!');
            }

            // fetch private key from vault
            const privateKey = await Vault.open(preferredSigner.publicKey, encryptionKey);

            // unable to fetch private key from vault base on provided encryption key
            if (!privateKey) {
                this.onInvalidAuth(method);
                return;
            }

            // get signer instance from private key
            let signerInstance = AccountLib.derive.privatekey(privateKey);
            const signingKey = String(signerInstance.keypair?.publicKey).toUpperCase();
            // multi sign: the account that the signature is for
            let signAs: string | undefined;
            // check if multi sign then add sign as
            if (multiSign) {
                // Sign as the selected account, also when its regular key (signerDelegate) signs.
                // Except when the selected account is the transaction Account: it can not multi sign for
                // itself (the ledger refuses it), so its regular key account then signs as itself.
                // (The same account in each form of its address: an X-address is that account too.)
                signAs = account.address === accountOfTransaction(transaction)
                    ? preferredSigner.address : account.address;
                signerInstance = signerInstance.signAs(signAs);
            }

            // get current network definitions
            transaction.assertSigningContext();
            const definitions = transaction.SigningDefinitions;

            // IGNORE if multi signing or pseudo transaction
            if (!multiSign && transaction.InstanceType !== InstanceTypes.PseudoTransaction) {
                // the time at the passcode can be long: the ledger data has to be fresh now (issue 571)
                await NetworkService.whenLedgerFresh();
                // populate transaction LastLedgerSequence before signing
                transaction.populateFields();
            }

            // Batch: an inner account (not the Batch Account) adds its BatchSigner signature,
            // the Batch Account signs the Batch itself
            const isBatchCoSign = !multiSign && transaction.isBatchCoSigner(account.address);

            LoggerService.logEvent(LogEvents.SigningRoutingInformation, {
                transactionType: transaction.Type,
                preferredSigner: preferredSigner.address,
                flow: 'INTERNAL',
                inNeedOfMultipleSigners: isBatchCoSign ? 'true' : 'false',
            });

            // The BatchSigner is the inner account, also when signing with its regular key
            const txJson = batchJsonForSigning(
                transaction.JsonForSigning,
                transaction.Account,
                isBatchCoSign
                    ? AccountLib.signInnerBatch(
                        transaction.JsonForSigning,
                        preferredSigner.address !== account.address
                            ? AccountLib.derive.privatekey(privateKey).signAs(account.address)
                            : signerInstance,
                        definitions,
                    )
                    : undefined,
            );

            transaction.assertSigningFields(false, multiSign);
            // and the user confirmed the names for which the node gives other details, when there are such
            transaction.assertOtherNodeDetailsConfirmed();
            // Multi sign: the signers that the request has stay, this signer is put next to them, in the order
            // of the ledger (issue 704). The account to sign as goes to the function as it was chosen here.
            let signedObject = (multiSign
                ? signMultiWithKey(txJson as Record<string, any>, signerInstance, String(signAs), definitions)
                : AccountLib.sign(
                    txJson,
                    signerInstance,
                    definitions,
                )) as SignedObjectType;
            // what the library signed is the kind of thing that was reviewed, or the signature is not given out
            assertSignedKind(reviewedClaim(transaction), (signedObject as any)?.type);
            // a single signature of a transaction: it is a signature over the bytes of that transaction with
            // their mark in front
            if (!isBatchCoSign && !reviewedClaim(transaction)) {
                const decoded = AccountLib.binary.decode(signedObject.signedTransaction, definitions);
                // Multi sign: the signature of this signer, over the bytes for this signer. (The request can
                // have the signatures of other signers: they stay next to it.)
                const signatures: any[] = (multiSign
                    ? ((decoded.Signers as any[]) ?? []).map((item) => item?.Signer)
                        .filter((item) => item?.Account === signAs)
                    : [decoded]).filter((item) => String(item?.SigningPubKey).toUpperCase() === signingKey);
                const message = multiSign
                    ? AccountLib.binary.encodeForMultisigning(decoded, String(signAs), definitions)
                    : AccountLib.binary.encodeForSigning(decoded, definitions);
                assertSigningBytes(multiSign ? 'multiSign' : 'transaction', message);
                const valid = signatures.some((item) => {
                    try {
                        return AccountLib.utils.verifySignature(message, String(item.TxnSignature), signingKey);
                    } catch {
                        return false;
                    }
                });
                if (!valid) assertSigningBytes('transaction', undefined);
            }

            if (isBatchCoSign) {
                if (signedObject?.txJson && (signedObject?.txJson as any)?.BatchSigners) {
                    delete (signedObject?.txJson as any).SigningPubKey;
                    delete (signedObject?.txJson as any).TxnSignature;
                    const decoded = AccountLib.binary.decode(signedObject.signedTransaction, definitions);
                    delete decoded.SigningPubKey;
                    delete decoded.TxnSignature;
                    signedObject.signedTransaction = AccountLib.binary.encode(decoded, definitions);
                    signedObject.id = computeBinaryTransactionHash(signedObject.signedTransaction);
                }
            }

            signedObject = {
                ...signedObject,
                signerPubKey: signerInstance.keypair.publicKey ?? undefined,
                signMethod: method,
            };

            // console.log(transaction?.ServiceFee);

            const signedServiceFeeObject = await getServiceFeeTx(
                transaction, // The original TX, for Account, Fee, Sequence, NetworkID
                signedObject, // The signed TX, for the TX ID
                signerInstance, // The instance so we can immediately sign again
                definitions, // The definitions so we can deal with the network
                method, // The signing method, so we can replicate that on the output
            );

            if (signedServiceFeeObject) {
                NetworkService.preSubmitTx(
                    String(signedObject?.id || ''),
                    signedObject.signedTransaction,
                    String(signedServiceFeeObject?.id || ''),
                    signedServiceFeeObject.signedTransaction,
                    String(NetworkService.network?.key || ''),    
                );
            };

            this.onSign(signedObject, signedServiceFeeObject);
        } catch (e: any) {
            this.onSignError(method, e);
        } finally {
            this.setState({
                isSigning: false,
            });
        }
    };

    private signWithTangemCard = async (options: SignOptions) => {
        const { account, transaction, multiSign } = this.props;
        const { tangemCard } = options;

        try {
            if (!tangemCard) {
                throw new Error('No card details provided for signing!');
            }

            // IGNORE if multi signing or pseudo transaction
            if (!multiSign && transaction.InstanceType !== InstanceTypes.PseudoTransaction) {
                // the ledger data has to be fresh at this moment (issue 571)
                await NetworkService.whenLedgerFresh();
                // populate transaction LastLedgerSequence before signing
                transaction.populateFields({ lastLedgerOffset: 150 });
            }

            // get derived pub key from tangem card
            const publicKey = GetWalletDerivedPublicKey(tangemCard);

            // get current network definitions
            transaction.assertSigningContext();
            const definitions = transaction.SigningDefinitions;

            // Batch: an inner account (not the Batch Account) adds its BatchSigner signature,
            // the Batch Account signs the Batch itself
            const isBatchCoSign = !multiSign && transaction.isBatchCoSigner(account.address);

            LoggerService.logEvent(LogEvents.SigningRoutingInformation, {
                transactionType: transaction.Type,
                card: tangemCard.cardId,
                flow: 'TANGEM',
                inNeedOfMultipleSigners: isBatchCoSign ? 'true' : 'false',
            });

            // The BatchSigner is the inner account, also when signing with its regular key
            const txJson = batchJsonForSigning(
                transaction.JsonForSigning,
                transaction.Account,
                isBatchCoSign
                    ? { BatchSigner: { Account: account.address, SigningPubKey: publicKey, TxnSignature: '' } }
                    : undefined,
            );

            // prepare the transaction for signing
            transaction.assertSigningFields(false, multiSign);
            // and the user confirmed the names for which the node gives other details, when there are such
            transaction.assertOtherNodeDetailsConfirmed();
            const preparedTx = AccountLib.rawSigning.prepare(
                txJson,
                publicKey,
                multiSign,
                definitions,
            );
            // before the card signs: the library prepared the kind of thing that was reviewed
            assertSignedKind(
                reviewedClaim(transaction),
                signingKind(preparedTx?.transaction as any) === 'claim' ? 'SignedPayChanAuth' : 'SignedTx',
            );

            // Multi sign: sign as the selected account, also when the card is its regular key (the same rule
            // as with a private key). Except when the selected account is the transaction Account: it can not
            // multi sign for itself, so the account of the card then signs as itself.
            const preparedMultiSign = multiSign
                ? prepareRawMultiSign(
                    txJson,
                    publicKey,
                    account.address === accountOfTransaction(transaction)
                        ? AccountLib.rawSigning.accountAddress(publicKey)
                        : account.address,
                    definitions,
                )
                : undefined;

            if (preparedMultiSign) {
                preparedTx.hashToSign = preparedMultiSign.hashToSign;
            }

            let preparedFeeTx: ReturnType<typeof AccountLib.rawSigning.prepare>;

            if (isBatchCoSign) {
                // BatchV1_1: binds the Batch Account + Sequence and the BatchSigner Account
                const batchSignerPayload = AccountLib.utils.batchSignerSigningData(
                    transaction.JsonForSigning as any,
                    account.address,
                    definitions,
                );

                const hashToSign =
                    AccountLib.utils.getAlgorithmFromKey(publicKey) === 'ed25519'
                    ? batchSignerPayload
                        : AccountLib.utils.bytesToHex(AccountLib.utils.hash(batchSignerPayload));

                preparedTx.hashToSign = hashToSign;
            }

            // the bytes that the card signs (or signs the hash of) start with the mark of what was reviewed
            if (isBatchCoSign) {
                assertSigningBytes('batchSigner', AccountLib.utils.batchSignerSigningData(
                    transaction.JsonForSigning as any, account.address, definitions,
                ));
            } else if (preparedMultiSign) assertSigningBytes('multiSign', preparedMultiSign.message);
            else assertSigningBytes(reviewedClaim(transaction) ? 'claim' : 'transaction', preparedTx.message);

            // get sign options base on HD wallet support
            const tangemSignOptions = GetSignOptions(tangemCard, preparedTx.hashToSign);

            // start tangem session
            await startTangemOfflineSession().catch((e) => {
                LoggerService.recordError('Unexpected error in startSession TangemSDK', e);
            });

            // console.log('tangem key', publicKey, AccountLib.utils.getAlgorithmFromKey(publicKey));
            // console.log('tangem options', tangemSignOptions);

            const serviceFee = await getServiceFeeTx(
                transaction, // The original TX, for Account, Fee, Sequence, NetworkID
                { signedTransaction: '' }, // The signed TX, for the TX ID
                undefined, // The instance so we can immediately sign again
                definitions, // The definitions so we can deal with the network
                AuthMethods.TANGEM, // The signing method, so we can replicate that on the output
            );

            if (serviceFee && !multiSign) {
                preparedFeeTx = AccountLib.rawSigning.prepare(
                    {
                        ...serviceFee.txJson,
                    },
                    publicKey,
                    multiSign,
                    definitions,
                );

                assertSigningBytes('transaction', preparedFeeTx.message);
                // console.log('tangem servicefee?', preparedFeeTx);
                if (preparedFeeTx.hashToSign) {
                    if (tangemSignOptions.hashes.length === 1) {
                        tangemSignOptions.hashes.push(preparedFeeTx.hashToSign);
                    }
                }
            }

            await TangemCard.sign(tangemSignOptions as unknown as OptionsSign)
                .then((resp) => {
                    const { signatures } = resp;

                    // console.log('tangem response', resp);

                    const sig = Array.isArray(signatures) ? signatures[0] : signatures;

                    let signedObject: SignedObjectType;
                    let signedFeeObject: SignedObjectType;

                    if (preparedMultiSign) {
                        signedObject = completeRawMultiSign(preparedMultiSign, sig, definitions);
                    } else {
                        signedObject = AccountLib.rawSigning.complete(preparedTx, sig, definitions);
                        assertSignedKind(reviewedClaim(transaction), (signedObject as any)?.type);
                        // console.log('a')
 
                        if (preparedFeeTx) {
                            if (Array.isArray(signatures) && signatures.length > 1) {
                                // console.log('b')
                                signedFeeObject = {
                                    ...AccountLib.rawSigning.complete(
                                        preparedFeeTx,
                                        signatures[1],
                                        definitions,
                                    ),
                                    signerPubKey: publicKey,
                                    signMethod: AuthMethods.TANGEM,
                                };
                                // console.log('c')
                                // console.log(signedFeeObject)
                            }
                        }
                    }

                    // console.log('d')

                    // include sign method
                    signedObject = { ...signedObject, signerPubKey: publicKey, signMethod: AuthMethods.TANGEM };
                    
                    if (isBatchCoSign) {
                        if ((signedObject?.txJson as any)?.BatchSigners?.[0]?.BatchSigner?.TxnSignature === '') {
                                ; (signedObject?.txJson as any).BatchSigners[0].BatchSigner.TxnSignature =
                                    (signedObject as any).txnSignature;

                            delete (signedObject?.txJson as any).SigningPubKey;

                            signedObject.signedTransaction = AccountLib.binary.encode(
                                signedObject.txJson as any,
                                definitions,
                            );

                            signedObject.id = computeBinaryTransactionHash(signedObject.signedTransaction);
                        }
                    }

                    // Resolve signed object
                    setTimeout(() => {
                        this.onSign(signedObject, signedFeeObject);
                    }, 2000);
                })
                .catch((error) => {
                    this.onSignError(AuthMethods.TANGEM, error);
                })
                .finally(() => {
                    // not a plain timer: a stop that arrives during the next try would end that scan
                    stopTangemSessionLater(10000);
                });
        } catch (error: any) {
            this.onSignError(AuthMethods.TANGEM, error);
        }
    };

    onSign = (signedObject: SignedObjectType, signedServiceFeeObject?: SignedObjectType) => {
        CrashReporter.breadcrumb('sign done');
        const { onSign } = this.props;

        // console.log('Vault overlay ONSIGN')

        // callback
        if (typeof onSign === 'function') {
            onSign(signedObject, signedServiceFeeObject);
        }

        // close the overlay
        this.close();
    };

    render() {
        const { step, preferredSigner } = this.state;

        // preferred signer has not been set yet, we should wait more
        if (!step || !preferredSigner) return null;

        let Step;

        switch (true) {
            case step === Steps.SelectSigner:
                Step = SelectSigner;
                break;
            case step === Steps.Authentication:
                switch (preferredSigner.encryptionLevel) {
                    case EncryptionLevels.Passcode:
                        Step = PasscodeMethod;
                        break;
                    case EncryptionLevels.Passphrase:
                        Step = PassphraseMethod;
                        break;
                    case EncryptionLevels.Physical:
                        Step = TangemMethod;
                        break;
                    default:
                        break;
                }
                break;
            default:
                break;
        }

        // NOTE: this should never happen
        if (!Step) return null;

        return (
            <MethodsContext.Provider
                value={{
                    ...this.state,
                    sign: this.sign,
                    onInvalidAuth: this.onInvalidAuth,
                    onPreferredSignerSelect: this.onPreferredSignerSelect,
                    dismiss: this.dismiss,
                }}
            >
                <Step />
            </MethodsContext.Provider>
        );
    }
}

/* Export Component ==================================================================== */
export default VaultOverlay;
