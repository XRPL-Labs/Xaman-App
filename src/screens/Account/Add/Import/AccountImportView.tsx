/**
 * Import Account Screen
 */

import { dropRight, get, has, isEmpty, last } from 'lodash';
import React, { Component } from 'react';
import { Alert, Keyboard, View } from 'react-native';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';

import * as AccountLib from 'xrpl-accountlib';


import { XAppOrigin } from '@common/libs/payload';

import { Toast } from '@common/helpers/interface';
import { Navigator } from '@common/helpers/navigator';
import { WarnSecretReadAloud } from '@common/helpers/accessibility';

import { SHA256 } from '@common/libs/crypto';

import Vault from '@common/libs/vault';

import {
    DefaultDerivationPaths,
    GetCardId,
    GetWalletDerivedPublicKey,
    TangemCardMatchesAccount,
} from '@common/utils/tangem';
import { isTangemCardNotRead, startTangemOfflineSession, TangemCard } from '@common/utils/tangemSession';
import { showTangemCardNotRead } from '@common/helpers/tangemCardNotRead';

import { AppScreens } from '@common/constants';

import BackendService from '@services/BackendService';
import LedgerService from '@services/LedgerService';

import {
    AccountRepository,
    CoreRepository,
    ProfileRepository,
    NetworkRepository,
} from '@store/repositories';
import { AccountModel } from '@store/models';
import { AccessLevels, AccountTypes, EncryptionLevels } from '@store/types';

import { Header } from '@components/General';

import Localize from '@locale';

import { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';

import { AppStyles } from '@theme';

import Steps from './Steps';
import { StepsContext } from './Context';

import NetworkService from '@services/NetworkService';

/* types ==================================================================== */
import { ImportSteps, Props, SecretTypes, State } from './types';
import { shouldFinishTangemUpgrade, stateForSecretType } from './tangemUpgradeReset';
import { canUpgradeExisting, pickKnownCandidate } from './importIntent';

/* Constants ==================================================================== */
// the steps where the user types a secret: screen reader users are asked to use headphones first
export const SECRET_ENTRY_STEPS: ImportSteps[] = ['EnterSecretNumbers', 'EnterMnemonic', 'EnterSeed'];

/* Component ==================================================================== */
class AccountImportView extends Component<Props, State> {
    static screenName = AppScreens.Account.Import;

    static options() {
        return {
            topBar: {
                visible: false,
            },
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);

        let initStep: ImportSteps;

        switch (true) {
            case props.upgradeAccount !== undefined:
                initStep = 'SecretType';
                break;
            case props.tangemCard !== undefined:
                initStep = 'VerifySignature';
                break;
            case props.alternativeSeedAlphabet !== undefined:
                initStep = 'EnterSeed';
                break;
            case props.importOfflineSecretNumber !== undefined:
                initStep = 'EnterSecretNumbers';
                break;
            default:
                initStep = 'AccessLevel';
                break;
        }

        this.state = {
            currentStep: initStep,
            prevSteps: [],
            account: {
                type: AccountTypes.Regular,
            },
            importedAccount: undefined,
            passphrase: undefined,
            tangemSignature: undefined,
            scannedTangemCard: undefined,
            secretType: SecretTypes.SecretNumbers,
            upgradeAccount: props.upgradeAccount,
            alternativeSeedAlphabet: props.alternativeSeedAlphabet,
            importOfflineSecretNumber: props.importOfflineSecretNumber,
            isLoading: false,
        };
    }

    componentDidMount() {
        const { tangemCard } = this.props;
        const { upgradeAccount, alternativeSeedAlphabet, importOfflineSecretNumber } = this.state;

        // set the access level if it's upgrade or using alternative seed alphabet
        // as we just move to importing seed section setting this is mandatory
        if (upgradeAccount || alternativeSeedAlphabet || importOfflineSecretNumber) {
            this.setAccessLevel(AccessLevels.Full);
        }

        // populate tangem account details
        if (tangemCard) {
            this.populateTangemCard();
        }

        this.warnIfSecretEntryStep();
    }

    componentDidUpdate(prevProps: Props, prevState: State) {
        const { currentStep } = this.state;

        if (prevState.currentStep !== currentStep) {
            this.warnIfSecretEntryStep();
        }
    }

    warnIfSecretEntryStep = () => {
        const { currentStep } = this.state;

        if (SECRET_ENTRY_STEPS.includes(currentStep)) {
            WarnSecretReadAloud();
        }
    };

    populateTangemCard = () => {
        const { tangemCard } = this.props;

        if (!tangemCard) {
            throw new Error('Tangem card details is required for populating tangem card');
        }

        // get derived public key from card data
        const publicKey = GetWalletDerivedPublicKey(tangemCard);

        // derive XRPL address from normalized public key
        const address = AccountLib.utils.deriveAddress(publicKey);

        // generate XRPL account
        const account = new AccountLib.XRPL_Account({ address, keypair: { publicKey, privateKey: null } });

        // check if the public key and address is initiated in the account object
        if (!account?.keypair?.publicKey || !account.address) {
            throw new Error('Tangem account public key and account address is required!');
        }

        this.setState({
            importedAccount: account,
            account: {
                type: AccountTypes.Tangem,
                publicKey: account.keypair.publicKey,
                address: account.address,
                encryptionLevel: EncryptionLevels.Physical,
                accessLevel: AccessLevels.Full,
                additionalInfoString: JSON.stringify(tangemCard),
            },
        });
    };

    setEncryptionLevel = (encryptionLevel: EncryptionLevels, callback?: any) => {
        const { account } = this.state;
        this.setState(
            {
                account: Object.assign(account, {
                    encryptionLevel,
                    encryptionVersion:
                        encryptionLevel === EncryptionLevels.None ? undefined : Vault.getLatestCipherVersion(),
                }),
            },
            () => {
                if (typeof callback === 'function') {
                    callback();
                }
            },
        );
    };

    setLabel = (label: string, callback?: any) => {
        const { account } = this.state;
        this.setState({ account: Object.assign(account, { label }) }, () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    setPassphrase = (passphrase: string, callback?: any) => {
        this.setState({ passphrase }, () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    setAccessLevel = (accessLevel: AccessLevels, callback?: any) => {
        const { account } = this.state;
        this.setState({ account: Object.assign(account, { accessLevel }) }, () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    setAccountType = (type: AccountTypes, callback?: any) => {
        const { account } = this.state;
        this.setState({ account: Object.assign(account, { type }) }, () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    setAdditionalInfo = (info: Object, callback?: any) => {
        const { account } = this.state;
        this.setState({ account: Object.assign(account, { additionalInfoString: JSON.stringify(info) }) }, () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    setTangemSignature = (signature: string, callback?: any) => {
        this.setState({ tangemSignature: signature }, () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    tangemCardRejected = () => {
        Alert.alert(Localize.t('global.error'), Localize.t('account.tangemCardDoesNotMatchReadOnly'), [
            {
                text: Localize.t('global.ok'),
                onPress: () => Navigator.pop(),
            },
        ]);
    };

    beginTangemUpgrade = async () => {
        const { upgradeAccount } = this.state;

        if (!upgradeAccount?.address) {
            return;
        }

        try {
            await startTangemOfflineSession({
                defaultDerivationPaths: DefaultDerivationPaths,
            }).catch(() => {
                // The scan below still runs. Offline mode matches the other Tangem entry points.
            });

            const card = await TangemCard.scanCard();
            const publicKey = GetWalletDerivedPublicKey(card);
            const address = AccountLib.utils.deriveAddress(publicKey);

            if (!TangemCardMatchesAccount(address, upgradeAccount.address)) {
                this.tangemCardRejected();
                return;
            }

            const importedAccount = new AccountLib.XRPL_Account({
                address,
                keypair: { publicKey, privateKey: null },
            });

            this.setState(
                {
                    scannedTangemCard: card,
                    importedAccount,
                    account: {
                        type: AccountTypes.Tangem,
                        publicKey,
                        address,
                        encryptionLevel: EncryptionLevels.Physical,
                        accessLevel: AccessLevels.Full,
                        additionalInfoString: JSON.stringify(card),
                    },
                },
                () => {
                    this.goNext('VerifySignature');
                },
            );
        } catch (error: any) {
            if (error?.message === 'The user cancelled the operation') {
                return;
            }
            if (isTangemCardNotRead(error)) {
                showTangemCardNotRead();
                return;
            }
            this.tangemCardRejected();
        }
    };

    finishTangemUpgrade = async () => {
        const { account, upgradeAccount, tangemSignature, scannedTangemCard } = this.state;

        if (!upgradeAccount?.address || !scannedTangemCard) {
            return;
        }

        if (!TangemCardMatchesAccount(account.address, upgradeAccount.address)) {
            this.tangemCardRejected();
            return;
        }

        try {
            if (tangemSignature) {
                await BackendService.addAccount(
                    upgradeAccount.address,
                    tangemSignature,
                    GetCardId(scannedTangemCard),
                ).catch(() => {
                    // The local account still becomes a Tangem account if the backend is unreachable.
                });
            }

            const updated = await AccountRepository.update({
                address: upgradeAccount.address,
                type: AccountTypes.Tangem,
                accessLevel: AccessLevels.Full,
                encryptionLevel: EncryptionLevels.Physical,
                publicKey: account.publicKey,
                additionalInfoString: JSON.stringify(scannedTangemCard),
            });

            const settings = CoreRepository.getSettings();
            if (settings?.account?.address === updated.address) {
                CoreRepository.saveSettings({ account: updated });
            }

            Navigator.pop();
        } catch (error) {
            Alert.alert(
                Localize.t('global.error'),
                `${Localize.t('global.unexpectedErrorOccurred')} - ${(error as Error)?.message || 'Unknown error'}`,
            );
        }
    };

    setSecretType = (type: SecretTypes, callback?: any) => {
        this.setState((state) => stateForSecretType(state, type), () => {
            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    setImportedAccount = (importedAccount: AccountLib.XRPL_Account, callback?: any) => {
        const { account } = this.state;

        this.setState(
            {
                importedAccount,
                account: Object.assign(account, {
                    publicKey: importedAccount.keypair.publicKey,
                    address: importedAccount.address,
                }),
            },
            () => {
                if (typeof callback === 'function') {
                    callback();
                }
            },
        );
    };

    /**
     * Of the accounts a secret can give (one per curve), the one the app already knows:
     * the account that is being upgraded, or the only one that is in the app as read-only.
     */
    pickKnownAccount = (
        candidates: Array<AccountLib.XRPL_Account | undefined>,
        curvePickedByHand = false,
    ): AccountLib.XRPL_Account | undefined => {
        const { upgradeAccount } = this.state;

        return pickKnownCandidate({
            candidates,
            upgradeAddress: upgradeAccount?.address,
            isReadonlyInApp: (address) =>
                AccountRepository.findOne({ address })?.accessLevel === AccessLevels.Readonly,
            curvePickedByHand,
        });
    };

    goNext = async (nextStep?: ImportSteps) => {
        const {
            account, upgradeAccount, importedAccount, alternativeSeedAlphabet, currentStep, prevSteps,
            secretType, scannedTangemCard,
        } = this.state;

        // we are in the last screen, just import the account and close the screen
        if (currentStep === 'FinishStep') {
            await this.importAccount();
            return;
        }

        // Tangem upgrade follows the selected secret type, not a card left over from Back.
        if (shouldFinishTangemUpgrade({
            nextStep,
            hasUpgradeAccount: !!upgradeAccount,
            secretType,
            hasScannedCard: !!scannedTangemCard,
        })) {
            await this.finishTangemUpgrade();
            return;
        }

        // an upgrade: the entered secret has to belong to an account that can be upgraded
        let upgradeOther: AccountModel | undefined;

        if (nextStep === 'ConfirmPublicKey' && upgradeAccount) {
            if (importedAccount!.address !== upgradeAccount.address) {
                const other = AccountRepository.findOne({ address: importedAccount!.address! });

                if (other && canUpgradeExisting(other, account)) {
                    // the secret belongs to another read-only account in the app: continue with that
                    // one, and show its address first
                    upgradeOther = other;
                    this.setState({ upgradeAccount: other });
                } else if (other) {
                    Alert.alert(
                        Localize.t('global.error'),
                        Localize.t('account.importingSecretAccountExist', { address: importedAccount!.address }),
                    );
                    return;
                } else {
                    Alert.alert(Localize.t('global.error'), Localize.t('account.upgradeAccountSecretIsNotMatch'));
                    return;
                }
            }
        }

        // check if the account is already exist before move to next step
        // if it's exist and readonly move as upgrade
        if ((nextStep === 'ConfirmPublicKey' || nextStep === 'LabelStep') && !upgradeAccount) {
            // TODO: double check if imported account is defined
            const exist = AccountRepository.findOne({ address: importedAccount!.address! });

            if (exist) {
                if (!canUpgradeExisting(exist, account)) {
                    // alert the r address in case of importing full access
                    if (account.accessLevel === AccessLevels.Full && account.type === AccountTypes.Regular) {
                        Alert.alert(
                            Localize.t('global.error'),
                            Localize.t('account.importingSecretAccountExist', { address: importedAccount!.address }),
                        );
                        return;
                    }

                    Alert.alert(
                        Localize.t('global.error'),
                        Localize.t('account.accountAlreadyExist', { address: importedAccount!.address }),
                    );
                    return;
                }

                // set as upgrade
                this.setState({ upgradeAccount: exist });
            }
        }

        // check if account is activated
        // if not  -> show the activation explain step
        // skip this step when account imported with alternative alphabet
        if (currentStep === 'ConfirmPublicKey' && !alternativeSeedAlphabet) {
            this.setState({
                isLoading: true,
            });

            // TODO: double check if imported account is defined
            await LedgerService.getAccountInfo(importedAccount!.address!)
                .then((accountInfo: any) => {
                    if (!accountInfo || has(accountInfo, 'error')) {
                        if (get(accountInfo, 'error') === 'actNotFound') {
                            // account not activated
                            // override next step
                            nextStep = 'ExplainActivation';
                        }
                    }
                })
                .catch(() => {
                    // ignore
                })
                .finally(() => {
                    this.setState({
                        isLoading: false,
                    });
                });
        }

        prevSteps.push(currentStep);

        // ignore label if its in upgrade process
        if (nextStep === 'LabelStep' && upgradeAccount) {
            this.setState({
                currentStep: 'FinishStep',
                prevSteps,
            });
        } else if (nextStep === 'ConfirmPublicKey' && upgradeAccount && !upgradeOther) {
            this.setState({
                currentStep: 'SecurityStep',
                prevSteps,
            });
        } else {
            this.setState({
                currentStep: nextStep!,
                prevSteps,
            });
        }
    };

    goBack = () => {
        const { upgradeAccount: upgradeFromProps } = this.props;
        const { upgradeAccount, prevSteps, currentStep } = this.state;

        // an upgrade the import switched to by itself (the entered secret matched a read-only account)
        // belongs to that secret: on the way back, return to how the import was started, so another
        // secret is checked from scratch. an upgrade started from the account settings stays.
        if (currentStep === 'ConfirmPublicKey' && upgradeAccount !== upgradeFromProps) {
            this.setState({
                upgradeAccount: upgradeFromProps,
            });
        }

        if (isEmpty(prevSteps)) {
            Navigator.pop();
        } else {
            this.setState({
                currentStep: last(prevSteps)!,
                prevSteps: dropRight(prevSteps),
            });
        }
    };

    importAccount = async () => {
        const { tangemCard } = this.props;
        const { account, importedAccount, passphrase, alternativeSeedAlphabet, tangemSignature } = this.state;
        try {
            let encryptionKey;
            let createdAccount: AccountModel;

            // if account is imported as full access report to the backend for security checks
            if (account.accessLevel === AccessLevels.Full) {
                const persistPrivateAccountInfo = () => {
                    setTimeout(() => {
                        try {
                            BackendService.privateAccountInfo(account?.address, account?.label, true);
                        } catch (e) {
                            //
                        }
                    }, 2000);                
                };
                
                // get the signature and add account
                if (account.type === AccountTypes.Tangem) {
                    await BackendService.addAccount(account.address!, tangemSignature!, GetCardId(tangemCard!))
                        .then(async r => {
                            persistPrivateAccountInfo();
                            if (typeof r?.switch_to_network === 'string') {
                                if (NetworkService.getNetwork().key !== r.switch_to_network) {
                                    const toNetwork = NetworkRepository.findBy('key', r.switch_to_network);
                                    if (toNetwork.length === 1) {
                                        try {
                                            await NetworkService.switchNetwork(toNetwork[0]);
                                        } catch (e) {
                                            //
                                        }
                                    }
                                }
                            }
                        })
                        .catch(() => {
                            // ignore
                        });
                } else {
                    // include device UUID is signed transaction
                    const { deviceUUID, uuid } = ProfileRepository.requireProfile();
                    const imported = importedAccount!;
                    if (!imported.address || !imported.keypair?.publicKey || !imported.keypair?.privateKey) {
                        throw new Error('Imported account is missing address or keypair');
                    }
                    // Rebuild with this module's Account class so sign() instanceof checks pass
                    // for ed25519 mnemonic accounts from xrpl-accountlib 9.3.0.
                    const signableAccount = new AccountLib.XRPL_Account({
                        address: imported.address,
                        algorithm:
                            imported.keypair.publicKey.startsWith('ED') || imported.keypair.algorithm === 'ed25519'
                                ? 'ed25519'
                                : 'secp256k1',
                        keypair: {
                            publicKey: imported.keypair.publicKey,
                            privateKey: imported.keypair.privateKey,
                        },
                    });
                    const { signedTransaction } = AccountLib.sign(
                        {
                            Account: account.address,
                            InvoiceID: await SHA256(`${uuid}.${deviceUUID}.${account.address}`),
                        },
                        signableAccount,
                    );
                    BackendService.addAccount(account.address!, signedTransaction)
                        .then(() => {
                            persistPrivateAccountInfo();
                        })
                        .catch(() => {
                            // ignore
                        });
                }
            }

            // import account as full access
            if (account.accessLevel === AccessLevels.Full && account.type === AccountTypes.Regular) {
                // if passphrase present use it, instead use Passcode to encrypt the private key
                // WARNING: passcode should use just for low balance accounts
                if (account.encryptionLevel === EncryptionLevels.Passphrase) {
                    // check if passphrase is defined
                    if (!passphrase) {
                        throw new Error('Account encryption level set to passphrase but passphrase is undefined!');
                    }
                    encryptionKey = passphrase;
                } else if (account.encryptionLevel === EncryptionLevels.Passcode) {
                    encryptionKey = CoreRepository.getSettings().passcode;
                } else {
                    throw new Error('Account encryption level is not defined');
                }

                // import account as full access
                createdAccount = await AccountRepository.add(
                    {
                        ...account,
                        publicKey: importedAccount!.keypair.publicKey || account.publicKey,
                        address: importedAccount!.address || account.address,
                    },
                    importedAccount!.keypair.privateKey!,
                    encryptionKey,
                );
            } else {
                // import account as readonly or tangem card
                createdAccount = await AccountRepository.add(account);
            }

            // set the newly created account as default account
            CoreRepository.saveSettings({
                account: createdAccount,
            });

            if (has(alternativeSeedAlphabet, 'params.xapp')) {
                Navigator.popToRoot().then(() => {
                    // if account imported with alternative seed alphabet and xApp present
                    // route user to the xApp
                    const xappIdentifier = get(alternativeSeedAlphabet, 'params.xapp') as string;
    
                    Navigator.showModal<XAppBrowserModalProps>(
                        AppScreens.Modal.XAppBrowser,
                        {
                            account: createdAccount,
                            identifier: xappIdentifier,
                            origin: XAppOrigin.IMPORT_ACCOUNT,
                            originData: alternativeSeedAlphabet,
                        },
                        {
                            modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                            modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                        },
                    );
                });
            } else {
                Navigator.popToRoot().then(() => {
                    requestAnimationFrame(() => {
                        Navigator.navigateToTab('Home');
                    });
                });
            }

        } catch (error) {
            // this should never happen but in case just show error that something went wrong
            Toast(`${Localize.t('global.unexpectedErrorOccurred')} - ${(error as Error)?.message || 'Unknown error'}`);
            throw error;
        }
    };

    onHeaderBackPress = () => {
        Navigator.pop();
    };

    renderStep = () => {
        const { currentStep } = this.state;

        const Step = Steps[currentStep];

        return (
            <StepsContext.Provider
                value={{
                    ...this.state,
                    goNext: this.goNext,
                    goBack: this.goBack,

                    setAccessLevel: this.setAccessLevel,
                    setEncryptionLevel: this.setEncryptionLevel,
                    setLabel: this.setLabel,
                    setPassphrase: this.setPassphrase,
                    setImportedAccount: this.setImportedAccount,
                    pickKnownAccount: this.pickKnownAccount,
                    setAccountType: this.setAccountType,
                    setAdditionalInfo: this.setAdditionalInfo,
                    setTangemSignature: this.setTangemSignature,
                    setSecretType: this.setSecretType,
                    beginTangemUpgrade: this.beginTangemUpgrade,
                }}
            >
                <Step />
            </StepsContext.Provider>
        );
    };

    renderHeader = () => {
        const { currentStep, alternativeSeedAlphabet } = this.state;

        if (currentStep === 'FinishStep') return null;

        let title = '';

        switch (currentStep) {
            case 'AccessLevel':
                title = Localize.t('account.accountType');
                break;
            case 'SecretType':
                title = Localize.t('account.secretType');
                break;
            case 'EnterAddress':
                title = Localize.t('global.address');
                break;
            case 'EnterMnemonic':
            case 'MnemonicAlert':
                title = Localize.t('account.mnemonic');
                break;
            case 'EnterSecretNumbers':
                title = Localize.t('account.secretNumbers');
                break;
            case 'EnterSeed':
                if (alternativeSeedAlphabet) {
                    title = Localize.t('account.importSecret');
                } else {
                    title = Localize.t('account.familySeed');
                }
                break;
            case 'VerifySignature':
                title = Localize.t('account.verifyCard');
                break;
            case 'ConfirmPublicKey':
                title = Localize.t('account.publicAddress');
                break;
            case 'ExplainActivation':
                title = Localize.t('global.activation');
                break;
            case 'LabelStep':
                title = Localize.t('account.accountLabel');
                break;
            case 'PassphraseStep':
                title = Localize.t('global.password');
                break;
            case 'SecurityStep':
                title = Localize.t('account.extraSecurity');
                break;
            default:
                break;
        }

        return (
            <Header
                leftComponent={
                    currentStep === 'AccessLevel'
                        ? {
                              icon: 'IconChevronLeft',
                              onPress: this.onHeaderBackPress,
                          }
                        : undefined
                }
                centerComponent={{ text: title }}
            />
        );
    };

    render() {
        return (
            <View
                onResponderRelease={() => Keyboard.dismiss()}
                onStartShouldSetResponder={() => true}
                testID="account-import-view"
                style={AppStyles.container}
            >
                {this.renderHeader()}
                {this.renderStep()}
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default AccountImportView;
