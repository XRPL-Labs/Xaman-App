import StyleService from '@services/StyleService';

// Resolve the text and control tokens through StyleService.create when the app changes theme.
export const printColors = {
    title: StyleService.select({ light: '#090e1b', dark: '$textPrimary' }),
    amount: '#000000',
    // text and marks on dark artwork
    light: '#ffffff',
    secondary: StyleService.select({ light: '#090e1b', dark: '$textPrimary' }),
    badge: '$background',
    badgeText: StyleService.select({ light: '#5c667f', dark: '$textSecondary' }),
    ring: '#122342',
    selected: '#0732d0',
    check: '#ffffff',
    // The light theme's fallback. Dark fallbacks are blended into each theme's own surface.
    background: '#dce6fc',
};
