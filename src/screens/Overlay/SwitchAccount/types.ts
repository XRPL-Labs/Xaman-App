import { AccountModel } from '@store/models';
import type { accountListDetails } from '@common/helpers/accountListDetails';

export interface Props {
    discreetMode: boolean;
    showAddAccountButton: boolean;
    onClose?: () => void;
    onSwitch?: (account: AccountModel) => void;
}

export interface State {
    defaultAccount?: AccountModel;
    accounts?: AccountModel[];
    details?: ReturnType<typeof accountListDetails>;
    contentHeight: number;
    paddingBottom: number;
    balanceRevision: number;
}
