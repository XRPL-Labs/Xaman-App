/**
 * The signers that signed already, in the review of a request for one of several signers: a row with the
 * account of each one. For a transaction and for a sign-in request (issue 733).
 *
 * An entry that names no valid account is not a signer: it has no row, and it is not in the signed result.
 * A multi sign review tells the user in one line that such an entry was left out.
 */
import React from 'react';
import { Text, View } from 'react-native';

import { accountOfSigner } from '@common/libs/ledger/utils/rawMultiSign';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';

import Localize from '@locale';

import styles from './styles';

/* types ==================================================================== */
interface Props {
    // `Signers` of the transaction, as its class gives them (the inner object of each entry)
    signers: unknown;
    multiSign: boolean;
}

/* Component ==================================================================== */
const SignerRows = ({ signers, multiSign }: Props) => {
    if (!Array.isArray(signers) || !signers.length) return null;
    const accounts = signers
        .map((signer) => accountOfSigner(signer))
        .filter((account): account is string => account !== undefined);

    const omitted = accounts.length < signers.length && multiSign;

    return (
        <>
            {omitted && <InfoMessage type="warning" label={Localize.t('global.invalidSignersOmitted')} />}
            {accounts.length > 0 && <Text style={styles.label}>{Localize.t('global.signers')}</Text>}
            <View style={styles.signersContainer}>
                {accounts.map((account, index) => {
                    // eslint-disable-next-line react/no-array-index-key
                    return <AccountElement key={`${account}-${index}`} address={account} />;
                })}
            </View>
        </>
    );
};

export default SignerRows;
