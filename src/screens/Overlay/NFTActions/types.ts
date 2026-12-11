import { AccountModel } from '@store/models';

import { NFTData } from '@components/Modules/AssetsList/NFTs/ListItem';
import { NFTActionBlock, NFTKind, NFTOpenOffer } from '@common/utils/nft';

export interface Props {
    account: AccountModel;
    nft: NFTData;
}

export interface State {
    kind: NFTKind;
    /** why the account can not send or sell this NFT; undefined: it can */
    block?: NFTActionBlock;
    /** the open sell offers of the account for this NFT; undefined: not known (yet) */
    offers?: NFTOpenOffer[];
    imageFailed: boolean;
    /** the measured heights of the header and of the content under the picture (0: not measured) */
    headerHeight: number;
    restHeight: number;
}
