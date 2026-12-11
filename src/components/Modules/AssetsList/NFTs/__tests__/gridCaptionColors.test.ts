/**
 * The band of a tile of the grid (issue 829): its colour follows the picture of the NFT, with a text
 * colour that reads on it, in the light and in the dark theme.
 */
import { gridCaptionColors } from '../GridItem/GridItem';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, select: (spec: any) => spec.light, value: (name: string) => name },
}));
jest.mock('@components/General', () => ({ TouchableDebounce: 'TouchableDebounce' }));
jest.mock('@common/helpers/xappPalette', () => ({ getXAppPalette: jest.fn() }));
jest.mock('@common/helpers/images', () => ({ Images: {} }));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));

const LIGHT = { surface: '#f8f8fb', text: '#000000' };
const DARK = { surface: '#1c1d26', text: '#ffffff' };

describe('the colours of the band of a tile', () => {
    it('the colour of the picture, a little see-through, with the text colour that the picture asks for', () => {
        expect(gridCaptionColors({ background: '#102030', foreground: '#ffffff' }, LIGHT)).toEqual({
            tint: '#102030e0',
            solid: '#102030',
            text: '#ffffff',
            fromImage: true,
        });
        expect(gridCaptionColors({ background: '#F0E0D0', foreground: '#000000' }, DARK)).toEqual({
            tint: '#F0E0D0e0',
            solid: '#F0E0D0',
            text: '#000000',
            fromImage: true,
        });
    });

    it('the same band for a picture in the light and in the dark theme: the text reads on the picture colour', () => {
        const palette = { background: '#102030', foreground: '#ffffff' as const };

        expect(gridCaptionColors(palette, LIGHT)).toEqual(gridCaptionColors(palette, DARK));
    });

    it('the surface and the text of the theme without a colour of the picture', () => {
        expect(gridCaptionColors(undefined, LIGHT)).toEqual({
            tint: '#f8f8fb',
            solid: '#f8f8fb',
            text: '#000000',
            fromImage: false,
        });
        expect(gridCaptionColors(undefined, DARK)).toMatchObject({ tint: '#1c1d26', text: '#ffffff' });
    });

    it('the theme also for a colour that is no colour', () => {
        expect(gridCaptionColors({ background: 'red', foreground: '#ffffff' }, DARK).fromImage).toBe(false);
        expect(gridCaptionColors({ background: '#12345', foreground: '#ffffff' }, DARK).fromImage).toBe(false);
        expect(gridCaptionColors({ background: '', foreground: '#000000' }, LIGHT).text).toBe('#000000');
    });
});
