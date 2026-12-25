/**
 * The alert of the app for "the card was not read" (issue 659).
 */
import { Navigator } from '@common/helpers/navigator';
import LoggerService from '@services/LoggerService';
import Localize from '@locale';

import { showTangemCardNotRead } from '../tangemCardNotRead';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { showAlertModal: jest.fn(async () => true) } }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: { recordError: jest.fn() } }));

const realFs = jest.requireActual('fs');
const realPath = jest.requireActual('path');

beforeEach(() => jest.clearAllMocks());

describe('the "Card not read" alert', () => {
    it('says what to do, with one button', () => {
        showTangemCardNotRead();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        const alert = jest.mocked(Navigator.showAlertModal).mock.calls[0][0];
        expect(alert).toMatchObject({
            testID: 'tangem-card-not-read-alert',
            type: 'error',
            title: Localize.t('account.tangemCardNotRead'),
            text: Localize.t('account.tangemCardNotReadExplain'),
        });
        expect(alert.title).toBe('Card not read');
        expect(alert.text).toContain('try again');
        expect(alert.buttons).toHaveLength(1);
    });

    it('an alert that cannot be shown is recorded, not thrown', async () => {
        jest.mocked(Navigator.showAlertModal).mockRejectedValueOnce(new Error('no overlay'));
        expect(() => showTangemCardNotRead()).not.toThrow();
        await Promise.resolve();
        await Promise.resolve();
        expect(LoggerService.recordError).toHaveBeenCalledTimes(1);
    });

    it('every screen that shows a card error knows this error', () => {
        // a card flow that forgets it shows "unexpected error" for a card that was only held badly
        const files = [
            'src/screens/Account/Add/AccountAddView.tsx',
            'src/screens/Account/Add/Import/AccountImportView.tsx',
            'src/screens/Account/Add/Import/Steps/VerifySignature/VerifySignatureStep.tsx',
            'src/screens/Account/Edit/ChangeTangemSecurity/ChangeTangemSecurity.tsx',
            'src/screens/Account/Edit/IdentifyTangemCard/IdentifyTangemCard.tsx',
            'src/screens/Overlay/Vault/VaultOverlay.tsx',
        ];
        for (const file of files) {
            const source = realFs.readFileSync(realPath.join(process.cwd(), file), 'utf8');
            expect([file, source.includes('isTangemCardNotRead(error)')]).toEqual([file, true]);
            expect([file, source.includes('showTangemCardNotRead()')]).toEqual([file, true]);
        }
        const backup = realFs.readFileSync(
            realPath.join(process.cwd(), 'src/common/libs/tangemBackup/native.ts'),
            'utf8',
        );
        expect(backup).toContain('new TangemBackupError(\'cardNotRead\')');
    });
});
