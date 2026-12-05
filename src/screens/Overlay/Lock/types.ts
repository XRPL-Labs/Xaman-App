import { CoreModel } from '@store/models';

export interface Props {
    onUnlock?: () => void;
    // Android: when the lock came, no main screen was on the screen (the start of the app)
    plainBackdrop?: boolean;
}

export interface State {
    coreSettings: CoreModel;
    isBiometricAvailable: boolean;
    error?: string;
}
