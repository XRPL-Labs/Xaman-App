/**
 * The update-needed screen (issue 608): what the user sees in each state, that it asks for the update by
 * itself and on "Try again", and that it offers nothing else (no reset, no wipe).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppState, InteractionManager } from 'react-native';

import UpdateService from '@services/UpdateService';
import { HideLaunchSplash } from '@common/helpers/device';

import UpdateRequiredView from '../UpdateRequiredView';

jest.mock('@services/UpdateService', () => ({
    __esModule: true,
    default: { fetchRequiredUpdate: jest.fn(), onUpdateRequired: jest.fn(), getAppFullVersion: () => '5.5.0.595' },
    RequiredUpdateResult: {
        Restarting: 'restarting',
        NotAvailable: 'notAvailable',
        Failed: 'failed',
        Disabled: 'disabled',
        OnDevice: 'onDevice',
    },
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, getImageIfLightModeIfDarkMode: (light: string) => ({ uri: light }) },
}));
jest.mock('@common/helpers/device', () => ({ HideLaunchSplash: jest.fn() }));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { screen: { width: 400, height: 800 } },
}));
jest.mock('@components/General/Button', () => ({ Button: 'Button' }));
jest.mock('@components/General/Footer', () => ({ Footer: 'Footer' }));

const fetchRequiredUpdate = UpdateService.fetchRequiredUpdate as jest.Mock;

// the app state listener of the screen
let appState: { change?: (state: string) => void; remove: jest.Mock };

/** a look for the update that the test ends by hand */
const pendingLook = () => {
    let finish: (result: string) => void = () => undefined;
    fetchRequiredUpdate.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    return (result: string) => finish(result);
};

const textOf = (tree: ReactTestRenderer, testID: string): string => {
    const node = tree.root.findByProps({ testID });
    return [].concat(node.props.children).join('');
};

const buttonsOf = (tree: ReactTestRenderer) => tree.root.findAllByType('Button' as any);

const mount = async (fileSchemaVersion = 24, codeSchemaVersion = 23) => {
    let tree: ReactTestRenderer;
    await act(async () => {
        tree = renderer.create(
            <UpdateRequiredView fileSchemaVersion={fileSchemaVersion} codeSchemaVersion={codeSchemaVersion} />,
        );
    });
    return tree!;
};

beforeEach(() => {
    jest.clearAllMocks();
    // run "after interactions" work at once
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((task: any) => {
        task();
        return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as any;
    });
    appState = { remove: jest.fn() };
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type: any, handler: any) => {
        appState.change = handler;
        return { remove: appState.remove } as any;
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

it('takes the launch image of Android away itself: the navigation service does not run in this state', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    await mount();
    expect(HideLaunchSplash).toHaveBeenCalledTimes(1);
});

it('marks the launch as healthy when it is drawn', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    expect(UpdateService.onUpdateRequired).not.toHaveBeenCalled();
    await mount();
    expect(UpdateService.onUpdateRequired).toHaveBeenCalledTimes(1);
});

it('looks again when the app comes back from the background, one look at a time', async () => {
    fetchRequiredUpdate.mockResolvedValue('notAvailable');
    const tree = await mount();
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(1);

    // the control centre or a system alert is not a return to the app
    await act(async () => appState.change!('inactive'));
    await act(async () => appState.change!('active'));
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(1);

    await act(async () => appState.change!('inactive'));
    await act(async () => appState.change!('background'));
    await act(async () => appState.change!('active'));
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);

    // while a look goes on, a return does not start a second one
    const finish = pendingLook();
    await act(async () => appState.change!('background'));
    await act(async () => appState.change!('active'));
    await act(async () => appState.change!('background'));
    await act(async () => appState.change!('active'));
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(3);
    await act(async () => finish('notAvailable'));

    // the listener goes with the screen
    await act(async () => tree.unmount());
    expect(appState.remove).toHaveBeenCalledTimes(1);
});

it('asks for the update at once and says so', async () => {
    const finish = pendingLook();
    const tree = await mount();

    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(1);
    // with the two schema versions, for the server
    expect(fetchRequiredUpdate).toHaveBeenCalledWith({ fileSchemaVersion: 24, codeSchemaVersion: 23 });
    expect(textOf(tree, 'update-required-title')).toBe('global.updateNeededTitle');
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededChecking');
    // the button shows that the app is busy and takes no press
    expect(buttonsOf(tree)).toHaveLength(1);
    expect(buttonsOf(tree)[0].props).toMatchObject({ isLoading: true, isDisabled: true });

    await act(async () => finish('notAvailable'));
});

it('no update yet: says so, and "Try again" asks the server again', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededNotAvailable');
    const [button] = buttonsOf(tree);
    expect(button.props).toMatchObject({
        testID: 'update-required-retry-button',
        label: 'global.tryAgain',
        isLoading: false,
        isDisabled: false,
    });

    const finish = pendingLook();
    // the press returns the promise of the look: do not wait for it here
    await act(async () => {
        button.props.onPress();
    });
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededChecking');

    // a second press while the app looks does not start a second look
    await act(async () => {
        buttonsOf(tree)[0].props.onPress();
    });
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);

    await act(async () => finish('restarting'));
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededRestarting');
    // a restart is on its way: nothing to press
    expect(buttonsOf(tree)).toHaveLength(0);
});

it('no network: says so, and the user can try again later', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('failed');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededCheckFailed');
    expect(buttonsOf(tree)).toHaveLength(1);

    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    await act(async () => buttonsOf(tree)[0].props.onPress());
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededNotAvailable');
});

it('a build without over-the-air updates: asks for the newest version, no button', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('disabled');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededInstallNewest');
    expect(buttonsOf(tree)).toHaveLength(0);
});

it('the update is on the device but did not start: says to close and open the app, and keeps the button', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('onDevice');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededCloseAndOpen');
    expect(buttonsOf(tree)).toHaveLength(1);
    expect(buttonsOf(tree)[0].props).toMatchObject({ isLoading: false, isDisabled: false });
});

it('a look that throws leaves the screen usable', async () => {
    fetchRequiredUpdate.mockRejectedValueOnce(new Error('never expected'));
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededCheckFailed');
    expect(buttonsOf(tree)[0].props).toMatchObject({ isLoading: false, isDisabled: false });

    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    await act(async () => {
        buttonsOf(tree)[0].props.onPress();
    });
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededNotAvailable');
});

it('a look that never answers ends after its time limit: the button and the foreground look work again', async () => {
    jest.useFakeTimers();
    try {
        fetchRequiredUpdate.mockImplementationOnce(
            () =>
                new Promise(() => {
                    // never settles
                }),
        );
        const tree = await mount();
        expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededChecking');
        expect(buttonsOf(tree)[0].props).toMatchObject({ isLoading: true, isDisabled: true });

        // just before the limit: still looking
        await act(async () => {
            jest.advanceTimersByTime(89 * 1000);
        });
        expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededChecking');

        await act(async () => {
            jest.advanceTimersByTime(2 * 1000);
        });
        expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededCheckFailed');
        expect(buttonsOf(tree)[0].props).toMatchObject({ isLoading: false, isDisabled: false });

        // "Try again" starts a new look
        fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
        await act(async () => {
            buttonsOf(tree)[0].props.onPress();
        });
        expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);
        expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededNotAvailable');

        // and so does the return from the background
        fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
        await act(async () => appState.change!('background'));
        await act(async () => appState.change!('active'));
        expect(fetchRequiredUpdate).toHaveBeenCalledTimes(3);
    } finally {
        jest.useRealTimers();
    }
});

it.each(['restarting', 'disabled'])('no new look after the background when the state is "%s"', async (state) => {
    fetchRequiredUpdate.mockResolvedValueOnce(state);
    await mount();

    await act(async () => appState.change!('background'));
    await act(async () => appState.change!('active'));
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(1);
});

it('shows the version of the app and the two schema versions, for support', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    const tree = await mount(24, 23);
    expect(textOf(tree, 'update-required-version')).toBe('5.5.0.595 · v23 < v24');
});

it('offers nothing but "Try again": no reset, no wipe', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('failed');
    const tree = await mount();

    const pressables = tree.root.findAll((node) => typeof node.props.onPress === 'function');
    expect(pressables.map((node) => node.props.testID)).toEqual(['update-required-retry-button']);
    expect(JSON.stringify(tree.toJSON())).not.toMatch(/wipe|reset|erase/i);
});

it('does not set state after it is gone', async () => {
    const finish = pendingLook();
    const tree = await mount();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await act(async () => tree.unmount());
    await act(async () => finish('notAvailable'));

    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
});
