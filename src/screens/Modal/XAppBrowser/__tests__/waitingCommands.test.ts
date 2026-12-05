/**
 * The commands of an xApp page wait while the user is not in the unlocked app: one per command, and
 * nothing of a page that was started again.
 */
import { setUserInApp } from '@common/helpers/lockGate';

import { WaitingCommands } from '../waitingCommands';

const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe('the commands of an xApp page while the app is locked or away', () => {
    let alive: boolean;
    let run: jest.Mock;
    let commands: WaitingCommands<string, any>;

    beforeEach(() => {
        alive = true;
        run = jest.fn();
        commands = new WaitingCommands<string, any>({ run, isAlive: () => alive });
        commands.pageStarted();
    });
    afterEach(() => {
        setUserInApp(true);
    });

    it('with the user in the unlocked app a command does not wait', () => {
        expect(commands.hold('openBrowser', { url: 'https://example.com' })).toBe(false);
        expect(run).not.toHaveBeenCalled();
    });

    it('a command waits while the app is locked, and runs after the unlock', async () => {
        setUserInApp(false);
        expect(commands.hold('openBrowser', { url: 'https://example.com' })).toBe(true);
        await flush();
        expect(run).not.toHaveBeenCalled();
        setUserInApp(true);
        await flush();
        expect(run.mock.calls).toEqual([['openBrowser', { url: 'https://example.com' }]]);
    });

    it('a page that sends the same command 50 times while locked: one runs, the newest', async () => {
        setUserInApp(false);
        for (let i = 0; i < 50; i++) commands.hold('openBrowser', { url: `https://example.com/${i}` });
        commands.hold('share', { text: 'a' });
        commands.hold('share', { text: 'b' });
        setUserInApp(true);
        await flush();
        expect(run.mock.calls).toEqual([
            ['openBrowser', { url: 'https://example.com/49' }],
            ['share', { text: 'b' }],
        ]);
    });

    it('the order is the order of the newest commands', async () => {
        setUserInApp(false);
        commands.hold('share', { text: 'a' });
        commands.hold('openBrowser', { url: 'https://example.com' });
        commands.hold('share', { text: 'b' });
        setUserInApp(true);
        await flush();
        expect(run.mock.calls.map((call) => call[0])).toEqual(['openBrowser', 'share']);
    });

    it('a command of a page that was started again in that time is dropped', async () => {
        setUserInApp(false);
        commands.hold('openBrowser', { url: 'https://old.example.com' });
        commands.pageStarted();
        commands.hold('share', { text: 'of the new page' });
        setUserInApp(true);
        await flush();
        expect(run.mock.calls).toEqual([['share', { text: 'of the new page' }]]);
    });

    it('nothing runs when the screen of the xApp is gone', async () => {
        setUserInApp(false);
        commands.hold('openBrowser', { url: 'https://example.com' });
        alive = false;
        setUserInApp(true);
        await flush();
        expect(run).not.toHaveBeenCalled();
    });

    it('commands that waited do not run a second time at the next unlock', async () => {
        setUserInApp(false);
        commands.hold('openBrowser', { url: 'https://example.com' });
        setUserInApp(true);
        await flush();
        setUserInApp(false);
        setUserInApp(true);
        await flush();
        expect(run).toHaveBeenCalledTimes(1);
    });
});
