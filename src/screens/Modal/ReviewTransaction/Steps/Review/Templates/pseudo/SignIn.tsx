import React, { Component } from 'react';
import { View } from 'react-native';

import { SignIn } from '@common/libs/ledger/transactions/pseudo';

import SignerRows from '../SignerRows';
import { TemplateProps } from '../types';
/* types ==================================================================== */
export interface Props extends Omit<TemplateProps, 'transaction'> {
    transaction: SignIn;
}

export interface State {}

/* Component ==================================================================== */
class SignInTemplate extends Component<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {};
    }

    render() {
        const { transaction, payload } = this.props;

        // A sign-in request for one of several signers can have the signers that signed already: the same
        // rows as in the review of a transaction (issue 733). No signers: an empty view, as before.
        return (
            <View>
                <SignerRows signers={transaction.Signers} multiSign={!!payload?.isMultiSign?.()} />
            </View>
        );
    }
}

export default SignInTemplate;
