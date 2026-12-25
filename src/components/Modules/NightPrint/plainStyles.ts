import StyleService from '@services/StyleService';

// Keep the card geometry and typography, swapping only the theme-dependent inks and surfaces.
export default StyleService.create({
    card: { backgroundColor: '$tint' },
    primary: { color: '$textPrimary' },
    secondary: { color: '$textSecondary' },
    icon: { tintColor: '$textSecondary' },
    button: { backgroundColor: '$background' },
});
