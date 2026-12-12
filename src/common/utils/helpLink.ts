import { WebLinks } from '@common/constants/endpoints';

import Localize from '@locale';

/** The help links of the app. Each one is a redirect link: the backend chooses the help article. */
export type HelpLink = WebLinks.FAQSecurityHardwareURL | WebLinks.FAQAccountSigningPasswordURL;

/**
 * Gives the link to open for a help article: `<redirect link>/<locale>`.
 *
 * The backend chooses the article in the language of the app, thus a help link always has the locale.
 *
 * @param {HelpLink} link - The redirect link of the help article.
 * @returns {string} The link to open.
 */
const GetHelpLink = (link: HelpLink): string => {
    return `${link}/${Localize.getCurrentLocale()}`;
};

/* Export ==================================================================== */
export { GetHelpLink };
