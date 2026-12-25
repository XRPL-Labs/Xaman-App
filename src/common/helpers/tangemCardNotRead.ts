/**
 * The message of the app for "the card was not read".
 *
 * A card prompt can end with no result: a command to the card got no answer, or no card came to the phone
 * in time (see `TangemCardNotReadError` in @common/utils/tangemSession). The prompt is closed then. The app
 * shows this alert, and the user starts again with the button they came from.
 */
import { Navigator } from '@common/helpers/navigator';

import LoggerService from '@services/LoggerService';

import Localize from '@locale';

export const showTangemCardNotRead = () => {
    Navigator.showAlertModal({
        testID: 'tangem-card-not-read-alert',
        type: 'error',
        title: Localize.t('account.tangemCardNotRead'),
        text: Localize.t('account.tangemCardNotReadExplain'),
        buttons: [{ text: Localize.t('global.ok'), testID: 'tangem-card-not-read-ok' }],
    }).catch((error) => LoggerService.recordError('Unable to show the Tangem card not read alert', error));
};
