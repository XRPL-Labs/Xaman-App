/**
 * Settings > Security: the "Block taking screenshots" row. Android has it always, iOS only when the app can keep
 * itself out of a screenshot there. The switch sets it for this run of the app.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import SecuritySettingsView from '../SecuritySettingsView';

let mockCanBlock = true;
let mockDeveloperMode = false;
const mockSetFlagSecure = jest.fn();

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, value: () => '#000' },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb' }, small: { size: 12, family: 'f' } },
    AppColors: new Proxy({}, { get: () => '#000' }),
}));
jest.mock('@store/repositories', () => ({
    CoreRepository: {
        getSettings: () => ({ developerMode: mockDeveloperMode, discreetMode: false, minutesAutoLock: 1 }),
        on: jest.fn(),
        off: jest.fn(),
        saveSettings: jest.fn(),
    },
}));
jest.mock('@store/types', () => ({ BiometryType: {} }));
jest.mock('@common/constants', () => ({
    AppScreens: { Settings: { Security: 'app.Settings.Security' }, Overlay: {}, Global: {} },
}));
jest.mock('@common/libs/biometric', () => ({
    Biometric: { isSensorAvailable: () => Promise.reject(new Error('none')) },
    BiometricErrors: {},
}));
jest.mock('@common/utils/biometricText', () => ({ biometricFailedText: () => '' }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@common/helpers/app', () => ({
    CanBlockScreenshots: () => mockCanBlock,
    IsDebugBuild: () => false,
    IsFlagSecure: () => Promise.resolve(true),
    SetFlagSecure: (value: boolean) => mockSetFlagSecure(value),
}));
jest.mock('@components/General', () => ({ Header: 'Header', Switch: 'Switch', InfoMessage: 'InfoMessage' }));
jest.mock('../../SettingsSection', () => ({ SettingsRow: 'SettingsRow', SettingsSection: 'SettingsSection' }));
jest.mock('../../sectionStyles', () => ({ __esModule: true, default: {} }));
jest.mock('../styles', () => ({ __esModule: true, default: {} }));

const render = async (): Promise<ReactTestRenderer> => {
    let tree: ReactTestRenderer;
    await act(async () => {
        tree = renderer.create(<SecuritySettingsView />);
    });
    return tree!;
};

const ROW_LABEL = 'settings.blockTakingScreenshots';

const screenshotRow = (tree: ReactTestRenderer) =>
    tree.root.findAll((node: any) => node.type === 'SettingsRow' && node.props.label === ROW_LABEL);

describe('Settings > Security: block taking screenshots', () => {
    beforeEach(() => {
        mockCanBlock = true;
        mockDeveloperMode = false;
        mockSetFlagSecure.mockClear();
    });

    it('shows the row when the app can block screenshots, with the state of the app', async () => {
        const tree = await render();
        const rows = screenshotRow(tree);
        expect(rows).toHaveLength(1);
        const toggle = rows[0].findByType('Switch' as any);
        expect(toggle.props.checked).toBe(true);
        expect(toggle.props.isDisabled).toBe(false);
    });

    it('has no row when the app cannot block screenshots', async () => {
        mockCanBlock = false;
        const tree = await render();
        expect(screenshotRow(tree)).toHaveLength(0);
        expect(tree.root.findAllByType('InfoMessage' as any).map((node: any) => node.props.label)).not.toContain(
            'settings.blockingTakingScreenShotsIsDisabled',
        );
    });

    it('the switch sets it', async () => {
        const tree = await render();
        const toggle = screenshotRow(tree)[0].findByType('Switch' as any);
        await act(async () => {
            toggle.props.onChange(false);
        });
        expect(mockSetFlagSecure).toHaveBeenCalledWith(false);
        expect(screenshotRow(tree)[0].findByType('Switch' as any).props.checked).toBe(false);
    });

    it('developer mode: the switch is locked and the screen says that screenshots are possible', async () => {
        mockDeveloperMode = true;
        const tree = await render();
        expect(screenshotRow(tree)[0].findByType('Switch' as any).props.isDisabled).toBe(true);
        expect(tree.root.findAllByType('InfoMessage' as any).map((node: any) => node.props.label)).toContain(
            'settings.blockingTakingScreenShotsIsDisabled',
        );
    });
});
