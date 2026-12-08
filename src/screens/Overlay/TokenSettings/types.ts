import { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { AccountModel, TrustLineModel } from '@store/models';

export interface Props {
    account: AccountModel;
    token: TrustLineModel;
    /** issue 725: a line of the holders of this issued total blocks transfers on the issuer side */
    holderLinesBlock?: boolean;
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
    /** the other account of the line froze it too (issue 718): "Unfreeze" lifts only the own freeze */
    peerFroze: boolean;
    isUnfreezing: boolean;
    issuerTransferFee?: number;
    /** issue 725: the ledger said that this line of the issuer does not block transfers (any more) */
    issuerLineRepaired?: boolean;
}
