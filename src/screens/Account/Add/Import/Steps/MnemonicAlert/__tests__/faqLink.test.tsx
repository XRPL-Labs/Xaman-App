/**
 * The "Read more in the FAQ" link of the mnemonic alert step of the account import.
 * The link is a redirect link: the backend chooses the help article and needs the locale of the app.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Linking } from 'react-native';

import { WebLinks } from '@common/constants/endpoints';

import Localize from '@locale';

import MnemonicAlertStep from '../MnemonicAlertStep';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, getImage: () => ({ uri: 'image' }) },
}));
jest.mock('@components/General', () => ({
    TouchableDebounce: 'TouchableDebounce',
    Button: 'Button',
    Icon: 'Icon',
    Footer: 'Footer',
    Spacer: 'Spacer',
}));
jest.mock('@theme', () => ({ AppStyles: {} }));
jest.mock('../../../Context', () => {
    const { createContext } = jest.requireActual('react');
    return { StepsContext: createContext({ goNext: jest.fn(), goBack: jest.fn() }) };
});

describe('Import, mnemonic alert step: the FAQ link', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it.each(['nl', 'pt-BR'])('opens the help link with the locale of the app (%s)', (locale) => {
        jest.spyOn(Localize, 'getCurrentLocale').mockReturnValue(locale);
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);

        let tree: renderer.ReactTestRenderer;
        act(() => {
            tree = renderer.create(<MnemonicAlertStep />);
        });
        const link = tree!.root.findAll((node) => (node.type as any) === 'TouchableDebounce')[0];
        act(() => {
            link.props.onPress();
        });

        expect(openURL).toHaveBeenCalledTimes(1);
        expect(openURL).toHaveBeenCalledWith(`${WebLinks.FAQSecurityHardwareURL}/${locale}`);
        expect(openURL.mock.calls[0][0].endsWith(`/redir/faq/security-hardware/${locale}`)).toBe(true);
    });
});
