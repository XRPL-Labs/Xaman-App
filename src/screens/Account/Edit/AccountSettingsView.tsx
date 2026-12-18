/**
 * Accounts Edit Screen
 */

import { first, filter } from 'lodash';
import React, { Component } from 'react';
import { Alert, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { Payload } from '@common/libs/payload';
import { TransactionTypes } from '@common/libs/ledger/types/enums';
import LedgerService from '@services/LedgerService';
import AccountService from '@services/AccountService';
import LoggerService from '@services/LoggerService';
import NetworkService from '@services/NetworkService';
import NavigationService from '@services/NavigationService';
import { issuerDefaultRippleWarning } from '@common/utils/trustLineSide';
import PushNotificationsService from '@services/PushNotificationsService';

import { ActionSheet, Prompt } from '@common/helpers/interface';
import { Navigator } from '@common/helpers/navigator';

import { GetCardEnforcedSecurity, GetCardId, TangemSecurity } from '@common/utils/tangem';
import { AppConfig, AppScreens } from '@common/constants';

import { AccountRepository, CoreRepository } from '@store/repositories';
import { AccountModel } from '@store/models';
import { AccessLevels, AccountTypes, EncryptionLevels } from '@store/types';

import { Button, Header, Switch, LoadingIndicator } from '@components/General';

import Localize from '@locale';

import { PickerModalProps } from '@screens/Global/Picker';
import { AccountImportViewProps } from '@screens/Account/Add/Import';
import { ChangePassphraseViewProps } from '@screens/Account/Edit/ChangePassphrase';
import { ChangeTangemSecurityViewProps } from '@screens/Account/Edit/ChangeTangemSecurity';
import { IdentifyTangemCardViewProps } from '@screens/Account/Edit/IdentifyTangemCard';
import { AuthenticateOverlayProps } from '@screens/Overlay/Authenticate';
import { PassphraseAuthenticationOverlayProps } from '@screens/Overlay/PassphraseAuthentication';

import styles from './styles';
import sectionStyles from '@screens/Settings/sectionStyles';
import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';
import NightPrint from '@components/Modules/NightPrint/NightPrint';
import { accountIconsEnabled } from '@components/Modules/NightPrint/preference';
import plain from '@components/Modules/NightPrint/plainStyles';
import { accountListLabel } from '@common/helpers/accountListLabel';
import { accountsBackedUpBy } from '@common/helpers/tangemBackupOf';
import BackendService from '@services/BackendService';

/* types ==================================================================== */
export interface Props {
    account: AccountModel;
    nativeAccountInfo?: XamanBackend.MultiAddressNativeInfoItem;
}

export interface State {
    account: AccountModel;
    fetchingPushState: boolean;
    pushAvailable: boolean;
    pushEnabled: boolean;
    accountCanSign: boolean;
    // issue 725: the AccountSet of DefaultRipple is being read / built
    enablingDefaultRipple?: boolean;
}

const CardDetails = ({ cardId, onIdentify }: { cardId: string; onIdentify: () => void }) => {
    const { fontScale } = useWindowDimensions();
    return (
        <View style={styles.cardRow}>
            <Text style={styles.cardIdLabel} testID="tangem-card-id">{Localize.t('account.cardId')}</Text>
            <View style={[styles.cardControls, fontScale > 1.2 && styles.cardControlsStacked]}>
                <Text selectable textBreakStrategy="simple"
                    style={[styles.cardDetailValue, fontScale > 1.2 && styles.cardDetailValueStacked]}>
                    {cardId}
                </Text>
                <Button testID="identify-tangem-button" label={Localize.t('account.identify')}
                    icon="IconScanCard" onPress={onIdentify} roundedMini nonBlock allowFontScaling
                    style={[styles.identifyButton, fontScale > 1.2 && styles.identifyButtonStacked]} />
            </View>
        </View>
    );
};

// Another account named in these settings (the back-up card, the card this one backs up): the same print
// as everywhere else, so the account is recognised by its colour, artwork and name.
const AccountReference = ({ address, label }: { address: string; label?: string }) => {
    const icons = accountIconsEnabled();
    return (
        <View testID={`account-reference-${address}`} style={styles.reference}>
            <NightPrint address={address} variant="reference" />
            {!!label && <Text numberOfLines={1} style={[styles.referenceName, !icons && plain.primary]}>{label}</Text>}
            <Text selectable numberOfLines={1} adjustsFontSizeToFit
                style={[styles.referenceAddress, !icons && plain.secondary]}>{address}</Text>
        </View>
    );
};

// The cards in the app that this card is the back-up card of (issue 550). Without this, the set-up row below is all
// a back-up card shows, as if it were no part of a back-up yet.
const BackupOfDetails = ({ originals }: { originals: AccountModel[] }) => {
    if (originals.length === 0) return null;
    return <View testID="tangem-backup-of-details" style={styles.cardRow}>
        <Text style={styles.cardIdLabel}>{Localize.t('tangemBackup.backupFor')}</Text>
        {originals.map((original, index) => (
            <View key={original.address} style={[styles.backupValue, index > 0 && styles.backupOfNext]}>
                <AccountReference
                    address={original.address}
                    label={original.label ? accountListLabel(original) : undefined}
                />
            </View>
        ))}
    </View>;
};

const BackupCardDetails = ({ account, onSetup, isBackup }: {
    account: AccountModel; onSetup: () => void; isBackup: boolean;
}) => {
    const key = account.regularKey;
    const known = key ? AccountRepository.findOne({ address: key }) : undefined;
    return <View testID="tangem-backup-details" style={styles.cardRow}>
        <View style={styles.backupControls}>
            <Text style={[styles.cardIdLabel, styles.backupHeadingLabel]}>
                {Localize.t(isBackup ? 'tangemBackup.hasBackup' : 'tangemBackup.title')}
            </Text>
            <Button testID="tangem-backup-button"
                label={Localize.t(key ? 'global.update' : 'tangemBackup.setUp')}
                onPress={onSetup} roundedMini nonBlock allowFontScaling
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                style={styles.backupButton} textStyle={styles.backupButtonText} />
        </View>
        <View style={styles.backupValue}>
            {!!key && <AccountReference address={key} label={known?.label ? accountListLabel(known) : undefined} />}
            {!!key && !known && <Text style={styles.backupNote}>{Localize.t('tangemBackup.notImported')}</Text>}
            {!key && <Text style={styles.backupNotSet}>{Localize.t('tangemBackup.notSet')}</Text>}
        </View>
    </View>;
};

/* Component ==================================================================== */
class AccountSettingsView extends Component<Props, State> {
    static screenName = AppScreens.Account.Edit.Settings;
    private backupAlive = true;
    private backupMenuOpen = false;
    // issue 725: one AccountSet of DefaultRipple at a time (a second tap while the first one reads the ledger)
    private enablingDefaultRipple = false;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);
        const { nativeAccountInfo } = props;

        this.state = {
            account: props.account,
            fetchingPushState: true,
            pushAvailable: false,
            pushEnabled: !!nativeAccountInfo?.hasPush,
            accountCanSign: false,
        };
    }

    componentDidMount() {
        const { account } = this.state;

        AccountRepository.on('accountUpdate', this.onAccountUpdate);
        NetworkService.on('networkChange', this.refreshBackup);
        this.refreshBackup();

        const accountCanSign = this.canAccountSign(account);
        this.setState({ accountCanSign });

        if (accountCanSign) {
            Promise.all([
                PushNotificationsService.checkPermission(),
                BackendService.privateAccountInfo(account.address, account.label),
            ]).then(pushState => {
                this.setState({
                    fetchingPushState: false,
                    pushAvailable: pushState[0],
                    pushEnabled: !!pushState[1]?.push,
                });
            });
        }
    }

    componentWillUnmount() {
        this.backupAlive = false;
        AccountRepository.off('accountUpdate', this.onAccountUpdate);
        NetworkService.off('networkChange', this.refreshBackup);
    }

    onAccountUpdate = (updateAccount: AccountModel) => {
        const { account } = this.state;

        if (account?.isValid() && updateAccount?.address === account.address) {           
            this.setState({
                account: updateAccount,
            });
        }
    };

    refreshBackup = () => {
        const { account } = this.state;
        if (account.type === AccountTypes.Tangem) {
            AccountService.updateAccountInfo(account.address).catch(error =>
                LoggerService.recordError('Unable to refresh Tangem back-up details', error));
        }
    };

    showTangemBackup = () => {
        const { account } = this.state;
        const key = account.regularKey;
        if (!key) {
            Navigator.push(AppScreens.Account.Edit.BackupTangemCard, { account });
            return;
        }
        if (this.backupMenuOpen) return;
        const network = NetworkService.getNetwork().id.toString();
        const current = () => this.backupAlive && account.isValid() && account.regularKey === key &&
            NavigationService.getCurrentOverlay() !== AppScreens.Overlay.Lock &&
            NetworkService.getNetwork().id.toString() === network;
        this.backupMenuOpen = true;
        let selected = false;
        ActionSheet({
            options: [
                Localize.t('tangemBackup.remove'),
                Localize.t('tangemBackup.replaceAction'),
                Localize.t('tangemBackup.identify'),
                ...(Platform.OS === 'ios' ? [Localize.t('global.cancel')] : []),
            ],
            cancelButtonIndex: 3,
            destructiveButtonIndex: 0,
        }, (index: number) => {
            if (selected) return;
            selected = true;
            this.backupMenuOpen = false;
            if (!current()) return;
            if (index === 0) {
                let confirmed = false;
                Navigator.showAlertModal({
                    testID: 'backup-remove-warning',
                    type: 'warning',
                    title: Localize.t('tangemBackup.remove'),
                    text: Localize.t('tangemBackup.removeWarning'),
                    buttons: [
                        { text: Localize.t('global.cancel'), testID: 'backup-remove-cancel', type: 'dismiss' },
                        {
                            text: Localize.t('global.remove'), testID: 'backup-remove-confirm',
                            light: true, destructive: true,
                            onPress: () => {
                                if (confirmed || !current()) return;
                                confirmed = true;
                                Navigator.push(AppScreens.Account.Edit.BackupTangemCard, { account, removeKey: key });
                            },
                        },
                    ],
                }).catch(error => LoggerService.recordError('Unable to show back-up removal warning', error));
            } else if (index === 1) {
                Navigator.push(AppScreens.Account.Edit.BackupTangemCard, { account });
            } else if (index === 2) {
                Navigator.push<IdentifyTangemCardViewProps>(AppScreens.Account.Edit.IdentifyTangemCard, {
                    account, backupAddress: key,
                });
            }
        });
    };

    accountLabelPressed = () => {
        const { account } = this.state;

        Prompt(
            Localize.t('account.accountLabel'),
            Localize.t('account.pleaseEnterLabel'),
            [
                { text: Localize.t('global.cancel') },
                {
                    text: Localize.t('global.save'),
                    onPress: this.changeAccountLabel,
                },
            ],
            { type: 'plain-text', defaultValue: account.label },
        );
    };

    changeAccountLabel = (label: string) => {
        const { account } = this.state;

        if (!label || label === account.label) return;

        if (label.length > AppConfig.accountLabelLimit) {
            Alert.alert(Localize.t('global.error'), Localize.t('account.accountLabelCannotBeMoreThan'));
            return;
        }

        const labelClean = label.replace(/\n/g, '');

        AccountRepository.update({
            address: account.address,
            label: labelClean,
        });

        // Update name.
        BackendService.privateAccountInfo(account.address, labelClean);
    };

    showAccessLevelPicker = () => {
        const { account } = this.state;

        Navigator.push<PickerModalProps>(AppScreens.Global.Picker, {
            title: Localize.t('account.accessLevel'),
            description: Localize.t('account.accessLevelChangeAlert'),
            items: [
                { title: Localize.t('account.readOnly'), value: AccessLevels.Readonly },
                { title: Localize.t('account.fullAccess'), value: AccessLevels.Full },
            ],
            selected: account.accessLevel,
            onSelect: this.onAccessLevelSelected,
        });
    };

    onAccountDowngradeRequest = () => {
        const { account } = this.state;

        // auth with passcode for accounts with Passcode as encryption level
        if (account.encryptionLevel === EncryptionLevels.Passcode) {
            Navigator.showOverlay<AuthenticateOverlayProps>(AppScreens.Overlay.Auth, {
                canAuthorizeBiometrics: false,
                onSuccess: this.downgradeAccountAccessLevel,
            });
            // for accounts with passphrase auth with passphrase
        } else if (account.encryptionLevel === EncryptionLevels.Passphrase) {
            Navigator.showOverlay<PassphraseAuthenticationOverlayProps>(AppScreens.Overlay.PassphraseAuthentication, {
                account,
                onSuccess: this.downgradeAccountAccessLevel,
            });
        }
    };

    downgradeAccountAccessLevel = () => {
        const { account } = this.state;

        // downgrade the access level
        AccountRepository.downgrade(account).catch(() => {
            Alert.alert('Error', 'Unexpected error happened');
        });
    };

    onAccessLevelSelected = (item: any) => {
        const { account } = this.state;

        const accessLevel = item.value;

        // nothing changed
        if (accessLevel === account.accessLevel) return;

        // downgrading
        if (accessLevel === AccessLevels.Readonly && account.accessLevel === AccessLevels.Full) {
            Prompt(
                Localize.t('global.pleaseNote'),
                account.type === AccountTypes.Regular
                    ? Localize.t('account.downgradingAccessLevelWarning')
                    : Localize.t('account.downgradingAccessLevelWarningPhysical'),
                [
                    { text: Localize.t('global.cancel') },
                    {
                        text: Localize.t('global.doIt'),
                        onPress: this.onAccountDowngradeRequest,
                        style: 'destructive',
                    },
                ],
                { type: 'default' },
            );
            return;
        }

        // upgrading
        Prompt(
            Localize.t('global.notice'),
            Localize.t('account.upgradingAccessLevelWarning'),
            [
                { text: Localize.t('global.cancel') },
                {
                    text: Localize.t('global.doIt'),
                    testID: 'yes-iam-sure-button',
                    onPress: () => {
                        Navigator.push<AccountImportViewProps>(AppScreens.Account.Import, { upgradeAccount: account });
                    },
                },
            ],
            { type: 'default' },
        );
    };

    showChangePassphrase = () => {
        const { account } = this.props;
        Navigator.push<ChangePassphraseViewProps>(AppScreens.Account.Edit.ChangePassphrase, { account });
    };

    showIdentifyTangemCard = () => {
        const { account } = this.state;

        Navigator.push<IdentifyTangemCardViewProps>(AppScreens.Account.Edit.IdentifyTangemCard, { account });
    };

    showChangeTangemSecurity = () => {
        const { account } = this.props;
        Navigator.push<ChangeTangemSecurityViewProps>(AppScreens.Account.Edit.ChangeTangemSecurityEnforce, { account });
    };

    selectNextAccount = (skipAddress?: string) => {
        // check if we are removing default account, then we need to select another account as default
        const accounts = AccountRepository.getAccounts();
        const newAccount = first(filter(accounts, (a: any) => a.address !== skipAddress && !a?.hidden));
        CoreRepository.saveSettings({ account: newAccount });

        setTimeout(() => {
            this.reEnableFirstAccountIfNeeded(skipAddress);
        }, 100);
    };

    removeAccount = () => {
        const { account } = this.state;

        // Disable push
        BackendService.privateAccountInfo(account.address, '[REMOVED]', false);

        // get current core settings
        // const coreSettings = CoreRepository.getSettings();
        // check if we are removing default account, then we need to select another account as default
        // if (account.address === coreSettings.account?.address) {
        // }

        // remove account
        const skipAddress = account?.address;
        this.selectNextAccount(skipAddress);
        AccountRepository.purge(account);

        // pop the screen
        Navigator.pop();
    };

    onAccountRemoveRequest = () => {
        const { account } = this.state;

        // for readonly accounts just remove without any auth
        if (account.accessLevel === AccessLevels.Readonly) {
            this.removeAccount();
            return;
        }

        // auth with passcode for full access accounts
        Navigator.showOverlay<AuthenticateOverlayProps>(AppScreens.Overlay.Auth, {
            canAuthorizeBiometrics: false,
            onSuccess: this.removeAccount,
        });
    };

    onRemovePress = () => {
        const { account } = this.state;
        const tangemCard = account.type === AccountTypes.Tangem;

        Prompt(
            Localize.t('global.warning'),
            Localize.t(tangemCard ? 'account.accountRemoveTangemWarning' : 'account.accountRemoveWarning'),
            [
                { text: Localize.t('global.cancel') },
                {
                    text: Localize.t(tangemCard ? 'global.ok' : 'global.doIt'),
                    onPress: this.onAccountRemoveRequest,
                    style: 'destructive',
                },
            ],
            { type: 'default' },
        );
    };

    onTxPushChange = (value: boolean) => {
        const { account } = this.props;

        this.setState({
            pushEnabled: value,
            fetchingPushState: true,
        });

        BackendService.privateAccountInfo(account.address, account.label, value).then(() => {
            this.setState({
                fetchingPushState: false,
            });    
        });
    };

    reEnableFirstAccountIfNeeded = (skipAddress?: string) => {
        // If everything is hidden now, then re-enable the first one.
        setTimeout(() => {
            const visibleAccounts = AccountRepository
                .getAccounts({ hidden: false })
                .filter(a => a.address !== skipAddress);

            if (visibleAccounts.length === 0) {
                const allAccounts = AccountRepository
                    .getAccounts()
                    .filter(a => a.address !== skipAddress);

                if (allAccounts.length > 0) {
                    const firstAccount = first(allAccounts);
                    if (firstAccount) {
                        AccountRepository.update({ address: firstAccount.address, hidden: false });
                        CoreRepository.saveSettings({ account: firstAccount });
                    }
                }
            }
        }, 100);
    };

    onHiddenChange = (value: boolean) => {
        const { account } = this.props;

        // const coreSettings = CoreRepository.getSettings();

        if (value) {
            // const allAccounts = AccountRepository.getAccounts();
            // const hiddenAccounts = AccountRepository.getAccounts({ hidden: true });
            const visibleAccounts = AccountRepository.getAccounts({ hidden: false });

            // check if we are hiding all accounts
            if (visibleAccounts.filter(a => a.address !== account.address).length === 0) {
                Alert.alert(Localize.t('global.error'), Localize.t('account.unableToHideAllAccountsError'));
                return;
            }

            // // check if we are hiding the default account
            // if (coreSettings.account?.address === account.address) {
            //     // Alert.alert(Localize.t('global.error'), Localize.t('account.unableToHideDefaultAccountError'));
            //     // return;
            //     this.selectNextAccount(account);
            // }
        }

        // update account hidden value
        AccountRepository.update({
            address: account.address,
            hidden: value,
        });

        this.reEnableFirstAccountIfNeeded();
    };

    canAccountSign = (account: AccountModel) => {
        if (account.accessLevel === AccessLevels.Full) {
            return true;
        };
        
        if (account.accessLevel === AccessLevels.Readonly && account.regularKey) {
            const regularKeyAccount = AccountRepository.findOne({ address: account.regularKey });
            if (regularKeyAccount && regularKeyAccount.accessLevel === AccessLevels.Full) {
                return true;
            }
        };

        return false;
    };

    /**
     * Issue 725: the AccountSet that sets DefaultRipple, into the review screen. The flag is read from the ledger
     * first: when it is on already, the stored account details are updated (the section goes) and nothing is signed.
     */
    enableDefaultRipple = async () => {
        const { account, accountCanSign } = this.state;
        const network = NetworkService.getNetwork();
        if (!accountCanSign || !network || this.enablingDefaultRipple) return;
        this.enablingDefaultRipple = true;
        this.setState({ enablingDefaultRipple: true });
        try {
            const info = await LedgerService.getAccountInfo(account.address);
            const currentNetwork = NetworkService.getNetwork()?.id?.toString();
            if (!this.backupAlive || !account.isValid() || currentNetwork !== network.id.toString()) return;
            if (!info || 'error' in info || !info.account_flags) throw new Error('Ledger state unavailable');
            if (info.account_flags.defaultRipple) {
                await AccountService.updateAccountInfo(account.address);
                return;
            }
            const payload = Payload.build({
                TransactionType: TransactionTypes.AccountSet,
                Account: account.address,
                SetFlag: 8, // asfDefaultRipple
            });
            // display only: the review explains what DefaultRipple does (not signed)
            payload.issuerRepair = 'defaultRipple';
            Navigator.showModal(AppScreens.Modal.ReviewTransaction, { payload });
        } catch {
            if (this.backupAlive) {
                Alert.alert(Localize.t('global.error'),
                    Localize.t('global.unableToConnectToXRPLNodePleaseCheckYourConnection'));
            }
        } finally {
            this.enablingDefaultRipple = false;
            if (this.backupAlive) this.setState({ enablingDefaultRipple: false });
        }
    };

    render() {
        const icons = accountIconsEnabled();
        const {
            account, fetchingPushState, pushAvailable, pushEnabled, accountCanSign, enablingDefaultRipple,
        } = this.state;
        if (!account?.isValid()) return null;
        // The cards in the app that have this card as their back-up card. The regular key of an account is not a
        // field of the database (it comes from the details of the account on the network that is in use), so every
        // account is asked for it.
        const backupOf = account.type === AccountTypes.Tangem
            ? accountsBackedUpBy(account, AccountRepository.getAccounts()).filter((other) => other.isValid())
            : [];
        const cardSecurity = {
            [TangemSecurity.Passcode]: Localize.t('global.passcode'),
            [TangemSecurity.AccessCode]: Localize.t('global.accessCode'),
            [TangemSecurity.LongTap]: Localize.t('global.longTap'),
        };
        return (
            <View testID="account-settings-screen" style={styles.container}>
                <Header
                    leftComponent={{ testID: 'back-button', icon: 'IconChevronLeft', onPress: Navigator.pop }}
                    centerComponent={{ text: Localize.t('account.accountSettings') }}
                />
                <ScrollView contentContainerStyle={sectionStyles.content}>
                    <View style={[styles.identity, !icons && plain.card]}>
                        {icons && <NightPrint address={account.address} variant="detail" />}
                        <Text accessibilityRole="header" style={[styles.accountName, !icons && plain.primary]}>
                            {accountListLabel(account)}
                        </Text>
                        <Text testID="address-label" style={[styles.addressLabel, !icons && plain.secondary]}>
                            {Localize.t('global.address')}
                        </Text>
                        <Text selectable textBreakStrategy="simple" style={[styles.address, !icons && plain.secondary]}>
                            {account.address}
                        </Text>
                    </View>
                    {/* issue 725: an issuer without DefaultRipple */}
                    {issuerDefaultRippleWarning(
                        account.flags?.defaultRipple,
                        account.lines,
                    ) && (
                        <SettingsSection
                            title={Localize.t('account.transfersBetweenHolders')}
                            footer={Localize.t('asset.issuerDefaultRippleOff')}
                        >
                            {accountCanSign && (
                                <SettingsRow
                                    testID="enable-default-ripple"
                                    label={Localize.t('account.turnOnDefaultRipple')}
                                    onPress={this.enableDefaultRipple}
                                >
                                    {enablingDefaultRipple && <LoadingIndicator />}
                                </SettingsRow>
                            )}
                        </SettingsSection>
                    )}
                    <SettingsSection title={Localize.t('global.general')}>
                        <SettingsRow
                            testID="account-label-button"
                            label={Localize.t('account.accountLabel')}
                            value={account.label}
                            onPress={this.accountLabelPressed}
                        />
                        {account.type === AccountTypes.Tangem && (
                            <CardDetails cardId={GetCardId(account.additionalInfo!)}
                                onIdentify={this.showIdentifyTangemCard} />
                        )}
                    </SettingsSection>
                    <SettingsSection title={Localize.t('global.security')}>
                        {account.type === AccountTypes.Regular && (
                            <SettingsRow
                                testID="account-access-level-button"
                                label={Localize.t('account.accessLevel')}
                                valueTestID="account-access-level-value"
                                onPress={this.showAccessLevelPicker}
                                value={Localize.t(
                                    account.accessLevel === AccessLevels.Full
                                        ? 'account.fullAccess'
                                        : 'account.readOnly',
                                )}
                            />
                        )}
                        {account.accessLevel === AccessLevels.Full &&
                            account.type !== AccountTypes.Tangem && (
                                <SettingsRow
                                    label={Localize.t('account.securityLevel')}
                                    value={
                                        account.encryptionLevel === EncryptionLevels.Passphrase
                                            ? 'Password'
                                            : account.encryptionLevel
                                    }
                                />
                            )}
                        {account.accessLevel === AccessLevels.Full &&
                            account.type !== AccountTypes.Tangem &&
                            account.encryptionLevel === EncryptionLevels.Passphrase && (
                                <SettingsRow
                                    testID="change-password-button"
                                    label={Localize.t('account.changePassword')}
                                    onPress={this.showChangePassphrase}
                                />
                            )}
                        {account.type === AccountTypes.Tangem && (
                            <SettingsRow
                                label={Localize.t('account.cardEnforcedSecurity')}
                                onPress={this.showChangeTangemSecurity}
                                value={
                                    cardSecurity[
                                        GetCardEnforcedSecurity(
                                            account.additionalInfo!,
                                        ) as keyof typeof cardSecurity
                                    ]
                                }
                            />
                        )}
                        {account.type === AccountTypes.Tangem && (
                            <BackupOfDetails originals={backupOf} />
                        )}
                        {account.type === AccountTypes.Tangem && (
                            <BackupCardDetails
                                account={account}
                                onSetup={this.showTangemBackup}
                                isBackup={backupOf.length > 0}
                            />
                        )}
                    </SettingsSection>
                    <SettingsSection title={Localize.t('global.settings')}>
                        {accountCanSign && (
                            <SettingsRow label={Localize.t('global.accounttxpush')}>
                                {fetchingPushState && <LoadingIndicator style={styles.inlineLoader} />}
                                <Switch
                                    checked={pushEnabled}
                                    isDisabled={fetchingPushState || !pushAvailable}
                                    onChange={this.onTxPushChange}
                                />
                            </SettingsRow>
                        )}
                        <SettingsRow label={Localize.t('global.hidden')}>
                            <Switch checked={account.hidden} onChange={this.onHiddenChange} />
                        </SettingsRow>
                    </SettingsSection>
                    <Button
                        label={Localize.t('account.removeFromXaman')}
                        icon="IconTrash"
                        light
                        allowFontScaling
                        iconStyle={styles.removeIcon}
                        textStyle={styles.removeText}
                        style={styles.removeButton}
                        onPress={this.onRemovePress}
                    />
                </ScrollView>
            </View>
        );
    }
}

export default AccountSettingsView;
