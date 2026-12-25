import { WebLinks } from '@common/constants/endpoints';
import TokenAvatar from '../TokenAvatar';

jest.mock('@services', () => ({
    NetworkService: { getNativeAssetIcons: () => ({ asset: 'native-icon' }) },
    StyleService: { getImage: (uri: string) => ({ uri }) },
}));

const avatar = (obligation: boolean, avatarUrl?: string, pool = false) => {
    const token = {
        obligation,
        currency: { issuer: 'rIssuer', avatarUrl },
        isLiquidityPoolToken: () => pool,
    };
    return new TokenAvatar({ token: token as any }).getAvatar();
};

it('uses the account avatar only for an issued total with no token artwork', () => {
    expect(avatar(true, 'token-icon')).toBe('token-icon');
    expect(avatar(true)).toBe(`${WebLinks.AvatarURL}/rIssuer_180_50.png`);
    expect(avatar(true, '')).toBe(avatar(true));
    expect(avatar(false)).toBe('ImageUnknownTrustLine');
    expect(avatar(false, 'held-icon')).toBe('held-icon');
    expect(avatar(false, undefined, true)).toBe('ImageUnknownAMM');
    expect(new TokenAvatar({ token: 'Native' }).getAvatar()).toBe('native-icon');
});
