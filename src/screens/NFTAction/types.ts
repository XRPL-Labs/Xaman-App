import { AccountModel, TrustLineModel } from '@store/models';

import { AccountAdvisoryResolveType } from '@services/ResolverService';

import { Destination } from '@common/libs/ledger/parser/types';
import { NFTAction, NFTActionStep, NFTKind, NFTOpenOffer } from '@common/utils/nft';

import { NFTData } from '@components/Modules/AssetsList/NFTs/ListItem';

export interface Props {
    account: AccountModel;
    nft: NFTData;
    action: NFTAction;
    kind: NFTKind;
    /** the open sell offers of the account for the NFT, when the dialog knew them */
    offers?: NFTOpenOffer[];
}

export interface State {
    /** the keyboard is on the screen */
    keyboardOpen: boolean;
    currentStep: NFTActionStep;
    /** Sell: the offer is for any account, not for one recipient */
    toAnyone: boolean;
    /** the asset of the price: the native asset (its code) or a token of the account */
    priceToken: TrustLineModel | string;
    priceValue: string;
    destination?: Destination;
    destinationInfo?: AccountAdvisoryResolveType;
    /** the open sell offers of the account for the NFT: from the dialog, else asked here; undefined: not known */
    offers?: NFTOpenOffer[];
}
