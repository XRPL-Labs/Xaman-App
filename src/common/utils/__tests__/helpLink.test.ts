import { WebLinks } from '@common/constants/endpoints';

import Localize from '@locale';

import { GetHelpLink } from '../helpLink';

describe('Utils.HelpLink', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('gives the redirect link with the locale of the app as the last part', () => {
        jest.spyOn(Localize, 'getCurrentLocale').mockReturnValue('nl');

        expect(GetHelpLink(WebLinks.FAQAccountSigningPasswordURL)).toBe(
            'https://xaman.app/redir/faq/account-signing-password/nl',
        );
        expect(GetHelpLink(WebLinks.FAQSecurityHardwareURL)).toBe('https://xaman.app/redir/faq/security-hardware/nl');
        expect(GetHelpLink(WebLinks.HelpCenterURL)).toBe('https://xaman.app/redir/faq/help-center/nl');
    });

    it('uses the locale of the moment of the call, also one with a region', () => {
        const locale = jest.spyOn(Localize, 'getCurrentLocale').mockReturnValue('en');
        expect(GetHelpLink(WebLinks.FAQAccountSigningPasswordURL)).toBe(
            `${WebLinks.FAQAccountSigningPasswordURL}/en`,
        );

        locale.mockReturnValue('pt-BR');
        expect(GetHelpLink(WebLinks.FAQAccountSigningPasswordURL)).toBe(
            `${WebLinks.FAQAccountSigningPasswordURL}/pt-BR`,
        );
    });
});
