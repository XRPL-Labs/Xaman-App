import { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { AccountModel, TrustLineModel } from '@store/models';

export interface Props {
    account: AccountModel;
    token: TrustLineModel;
    holderCount?: number;
    displayOnly?: boolean;
}

export interface State {
    isFavorite: boolean;
    isRemoving: boolean;
    isLoading: boolean;
    isReviewScreenVisible: boolean;
    hasXAppIdentifier: boolean;
    latestLineBalance: number;
    /** the line as the ledger had it at the last look (not for an MPT) */
    latestLine?: AccountLinesTrustline;
    canRemove: boolean;
    /** the account itself froze this line: the sheet says so and offers "Unfreeze" */
    canUnfreeze: boolean;
    isUnfreezing: boolean;
    issuerTransferFee?: number;
}
