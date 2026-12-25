import React, { useContext } from 'react';

import TransactionProgress from '@components/Modules/TransactionProgress';

import { StepsContext } from '../../Context';
import { Steps } from '../../types';

const SubmittingStep = () => {
    const { currentStep } = useContext(StepsContext);
    return <TransactionProgress verifying={currentStep === Steps.Verifying} />;
};

export default SubmittingStep;
