/**
 * The commands of an xApp page that come while the user is not in the unlocked app (the app is
 * locked or away). A command shows something or changes something, so it waits for the user. A page
 * can send any number of commands in that time: one waits per command (the newest one, at the
 * place of the newest), and a command of a page that was started again in that time is dropped.
 */
import { isUserInApp, whenUserInApp } from '@common/helpers/lockGate';

interface Actions<Command, Data> {
    // handle the command now
    run: (command: Command, data: Data) => void;
    // the screen of the xApp is still there
    isAlive: () => boolean;
}

class WaitingCommands<Command, Data> {
    private waiting = new Map<Command, { data: Data; page: number }>();
    // goes up at every start of the page
    private page = 0;
    private readonly actions: Actions<Command, Data>;

    constructor(actions: Actions<Command, Data>) {
        this.actions = actions;
    }

    /** The page starts (again): what the page from before asked for does not count any more. */
    pageStarted = () => {
        this.page += 1;
    };

    /**
     * @returns true when the command waits for the user in the unlocked app (the caller does nothing
     * now: `run` gets the command later), false when the user is there: the caller handles it now
     */
    hold = (command: Command, data: Data): boolean => {
        if (isUserInApp()) return false;
        const first = this.waiting.size === 0;
        this.waiting.delete(command);
        this.waiting.set(command, { data, page: this.page });
        if (first) {
            whenUserInApp().then(() => {
                const commands = [...this.waiting];
                this.waiting.clear();
                if (!this.actions.isAlive()) return;
                commands.forEach(([waited, { data: waitedData, page }]) => {
                    if (page === this.page) this.actions.run(waited, waitedData);
                });
            });
        }
        return true;
    };
}

export { WaitingCommands };
