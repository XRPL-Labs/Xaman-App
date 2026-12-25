import React from 'react';

import NetworkService from '@services/NetworkService';
import StyleService from '@services/StyleService';
import Sizes from '@theme/sizes';

import TransactionProgress from './TransactionProgress';

const Submitting = ({ verifying }: { verifying: boolean }) => {
    return (
        <TransactionProgress
            verifying={verifying}
            network={NetworkService.getNetwork().name}
            theme={StyleService.getCurrentTheme()}
            bottomInset={Sizes.safeAreaBottomInset}
            topInset={Sizes.safeAreaTopInset}
        />
    );
};

export default Submitting;
