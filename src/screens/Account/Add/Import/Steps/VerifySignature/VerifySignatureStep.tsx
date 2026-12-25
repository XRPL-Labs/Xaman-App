/**
 * Import Account/Verify Signature
 */

import React, { Component } from 'react';
import { SafeAreaView, View, Text, Alert, Image } from 'react-native';

import * as AccountLib from 'xrpl-accountlib';

import { Card, OptionsSign } from 'tangem-sdk-react-native';

import { SHA256 } from '@common/libs/crypto';
import { Images } from '@common/helpers/images';
import { GetWalletDerivedPublicKey, GetSignOptions } from '@common/utils/tangem';
import {
    isTangemCardNotRead,
    isTangemWrongCard,
    startTangemOfflineSession,
    stopTangemSessionLater,
    TangemCard,
} from '@common/utils/tangemSession';
import { showTangemWrongCard } from '@common/helpers/tangemWrongCard';
import { showTangemCardNotRead } from '@common/helpers/tangemCardNotRead';

import { ProfileRepository } from '@store/repositories';

// components
import { Button, Footer, Spacer } from '@components/General';

// locale
import Localize from '@locale';

// style
import { AppStyles } from '@theme';

import { StepsContext } from '../../Context';

import styles from './styles';

/* types ==================================================================== */
export interface Props {}

export interface State {
    isLoading: boolean;
}
/* Component ==================================================================== */
class VerifySignatureStep extends Component<Props, State> {
    static contextType = StepsContext;
    declare context: React.ContextType<typeof StepsContext>;

    constructor(props: Props) {
        super(props);

        this.state = {
            isLoading: false,
        };
    }

    componentDidMount(): void {
        startTangemOfflineSession().catch(() => {
            // ignore
        });
    }

    componentWillUnmount(): void {
        stopTangemSessionLater(5000);
    }

    goBack = () => {
        const { goBack } = this.context;

        goBack();
    };

    signAndVerify = async () => {
        const { account, setTangemSignature } = this.context;

        // get derived address
        // NOTE: as this the address that been shown to the user with get it from account object
        const { address } = account;

        const tangemCard = JSON.parse(account.additionalInfoString!) as Card;
        // we can get public key from account object
        // but as we use card data to sign in the other parts we get it from card data
        const publicKey = GetWalletDerivedPublicKey(tangemCard);

        // include device UUID and user uuid is signed transaction
        const { uuid, deviceUUID } = ProfileRepository.requireProfile();

        // prepare the transaction for signing
        const preparedTx = AccountLib.rawSigning.prepare(
            { Account: address, InvoiceID: await SHA256(`${uuid}.${deviceUUID}.${account.address}`) },
            publicKey,
        );

        // get sign options base on HD wallet support
        const tangemSignOptions = GetSignOptions(tangemCard, preparedTx.hashToSign) as OptionsSign;

        // sign with tangem card
        const { signatures } = await TangemCard.sign(tangemSignOptions).catch((e) => {
            throw e;
        });

        // get signature
        const signature = signatures instanceof Array ? signatures[0] : signatures;

        const { txJson, signedTransaction } = AccountLib.rawSigning.complete(preparedTx, signature);

        // verify signature
        const verified = AccountLib.utils.verifySignature(
            AccountLib.binary.encodeForSigning(txJson),
            txJson.TxnSignature as string,
            publicKey,
        );

        // set signature if verified
        if (verified) {
            setTangemSignature(signedTransaction);
        }

        return verified;
    };

    goNext = async () => {
        const { goNext } = this.context;

        try {
            this.setState({
                isLoading: true,
            });

            const verified = await this.signAndVerify();

            if (verified) {
                goNext('ConfirmPublicKey');
            } else {
                Alert.alert(Localize.t('global.error'), Localize.t('account.unableToVerifyTheSignature'));
            }
        } catch (error: any) {
            // ignore use cancel operation
            if (error?.message && error?.message === 'The user cancelled the operation') {
                return;
            }
            // another card than the one scanned in the step before: the Next button starts a new scan
            if (isTangemWrongCard(error)) {
                const { account } = this.context;
                showTangemWrongCard(account?.label);
                return;
            }
            // the card was not read (no answer, or no card in time): the Verify button starts a new scan
            if (isTangemCardNotRead(error)) {
                showTangemCardNotRead();
                return;
            }
            Alert.alert(Localize.t('global.error'), Localize.t('account.unableToVerifyTheSignature'));
        } finally {
            this.setState({
                isLoading: false,
            });
        }
    };

    render() {
        const { isLoading } = this.state;

        return (
            <SafeAreaView testID="account-import-verify-signature-view" style={AppStyles.container}>
                <View style={[AppStyles.centerAligned, AppStyles.marginVerticalSml]}>
                    <Image style={styles.headerImage} source={Images.ImageSecurityFirst} />
                </View>

                <View style={[AppStyles.contentContainer, AppStyles.centerAligned, AppStyles.padding]}>
                    <Text style={[AppStyles.p, AppStyles.bold, AppStyles.textCenterAligned]}>
                        {Localize.t('account.signatureVerification')}
                    </Text>
                    <Spacer size={40} />
                    <Text style={[AppStyles.subtext, AppStyles.textCenterAligned]}>
                        {Localize.t('account.signatureVerificationExplain')}
                    </Text>
                    <Spacer size={20} />
                    <Text style={[AppStyles.subtext, AppStyles.bold, AppStyles.textCenterAligned]}>
                        {Localize.t('account.yourXRPLedgerAccountWillNotBeTouched')}
                    </Text>
                    <Spacer size={20} />
                </View>

                <Footer style={[AppStyles.row, AppStyles.centerAligned]}>
                    <View style={[AppStyles.flex3, AppStyles.paddingRightSml]}>
                        <Button
                            testID="back-button"
                            light
                            label={Localize.t('global.back')}
                            icon="IconChevronLeft"
                            onPress={this.goBack}
                        />
                    </View>
                    <View style={AppStyles.flex5}>
                        <Button
                            testID="next-button"
                            textStyle={AppStyles.strong}
                            label={Localize.t('global.verify')}
                            onPress={this.goNext}
                            isLoading={isLoading}
                        />
                    </View>
                </Footer>
            </SafeAreaView>
        );
    }
}

/* Export Component ==================================================================== */
export default VerifySignatureStep;
