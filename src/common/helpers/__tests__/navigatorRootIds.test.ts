import { InteractionManager } from 'react-native';
import { Navigation } from 'react-native-navigation';

import NavigationService, { RootType } from '@services/NavigationService';
import AppScreens from '@common/constants/screens';
import AuthenticationService from '@services/AuthenticationService';

import { Navigator } from '../navigator';

// The services know a root by the id of its layout: NavigationService passes `layout.root.id` of the
// `setRoot` command on, and the services compare it with RootType. A root that Navigator makes with another
// id is a root that no service knows. For the set-up screens that closed the lock gate for all of the
// set-up: no alert, no toast ("the passcodes do not match") until the first authentication.
describe('the id of the root that Navigator makes for the set-up screens', () => {
    const madeRootId = (start: () => void): string => {
        // the mock of the navigation library in this project has no setDefaultOptions / setRoot
        const setRoot = jest.fn().mockResolvedValue('');
        (Navigation as any).setDefaultOptions = jest.fn();
        (Navigation as any).setRoot = setRoot;
        jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((task: any) => {
            if (typeof task === 'function') task();
            return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as any;
        });
        start();
        expect(setRoot).toHaveBeenCalledTimes(1);
        const { root } = setRoot.mock.calls[0][0] as any;
        return (root.stack ?? root.bottomTabs ?? root.sideMenu).id;
    };

    beforeEach(() => {
        jest.restoreAllMocks();
    });

    it('is RootType.OnboardingRoot', () => {
        expect(madeRootId(() => Navigator.startOnboarding())).toBe(RootType.OnboardingRoot);
    });

    it('is also the name of the first set-up screen: Navigator.push from that screen pushes on this id', () => {
        const id = madeRootId(() => Navigator.startOnboarding());
        expect(id).toBe(AppScreens.Onboarding);

        const push = jest.fn().mockResolvedValue('');
        (Navigation as any).push = push;
        NavigationService.setCurrentScreen(AppScreens.Onboarding);
        Navigator.push(AppScreens.Setup.Passcode, {});
        expect(push).toHaveBeenCalledWith(id, expect.anything());
    });

    it('reaches the services as RootType.OnboardingRoot: AuthenticationService takes it as the set-up', async () => {
        await AuthenticationService.initialize();
        const id = madeRootId(() => Navigator.startOnboarding());

        const seen = jest.fn();
        NavigationService.on('setRoot', seen);
        // what React Native Navigation gives the command listener: the parsed layout, its root with the id
        NavigationService.navigatorCommandListener('setRoot', { layout: { root: { id } } });
        NavigationService.off('setRoot', seen);

        expect(seen).toHaveBeenCalledWith(RootType.OnboardingRoot);
        expect((AuthenticationService as any).onboarding).toBe(true);

        // and the main screens end that state
        NavigationService.navigatorCommandListener('setRoot', { layout: { root: { id: RootType.DefaultRoot } } });
        expect((AuthenticationService as any).onboarding).toBe(false);
    });
});
