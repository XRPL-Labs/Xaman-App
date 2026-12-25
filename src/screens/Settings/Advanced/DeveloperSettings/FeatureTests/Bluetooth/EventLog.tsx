/**
 * Feature test: Bluetooth LE (issue 745). The event log of the page.
 *
 * A device near sets the rate of the events (the module lets 200 in a second through), so the log must cost
 * the same for one event and for many:
 * - `add()` only keeps the entry; the text on the screen changes on a timer, one time for all entries of that
 *   time. The log has its own state: a new entry does not render the page again.
 * - The log is limited in characters: a long entry is cut (with its full length noted), and the oldest entries
 *   go when the whole log is over its limit.
 * - The timer ends when the page goes.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { Clipboard } from '@common/helpers/clipboard';

import { Button } from '@components/General';

import { ResultBox, formatRaw } from '../components';

import { FLUSH_MS, MAX_LOG_CHARACTERS, MAX_LOG_ENTRY_CHARACTERS, TEXTS } from './testService';

import styles from './styles';

/* types ==================================================================== */
export interface Props {
    /** the test id of a part of the page, from its name */
    testID: (name: string) => string;
}

export interface State {
    // the log as it shows: all entries, the oldest first
    text: string;
    // what the last tap on "Copy log" did
    copied?: string;
}

/* Component ==================================================================== */
class EventLog extends Component<Props, State> {
    private entries: string[] = [];
    private characters = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(props: Props) {
        super(props);

        this.state = { text: '', copied: undefined };
    }

    componentWillUnmount() {
        if (this.timer !== undefined) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    /**
     * A new entry: the time, the name of the event and its raw payload. It shows at the next tick of the timer.
     */
    add = (name: string, payload: unknown) => {
        const full = `${new Date().toISOString()} ${name} ${formatRaw(payload)}`;
        const entry =
            full.length > MAX_LOG_ENTRY_CHARACTERS
                ? `${full.slice(0, MAX_LOG_ENTRY_CHARACTERS)}… (the first ${MAX_LOG_ENTRY_CHARACTERS} of ${
                      full.length
                  } characters)`
                : full;

        this.entries.push(entry);
        this.characters += entry.length + 1;
        while (this.characters > MAX_LOG_CHARACTERS && this.entries.length > 1) {
            this.characters -= (this.entries.shift() as string).length + 1;
        }

        if (this.timer === undefined) {
            this.timer = setTimeout(this.show, FLUSH_MS);
        }
    };

    private show = () => {
        this.timer = undefined;
        this.setState({ text: this.entries.join('\n') });
    };

    // The clipboard call gives no answer: the box says what was sent, not that it arrived. A clipboard module that
    // is missing or that throws must not stop the app: the box shows the error.
    private copy = () => {
        try {
            Clipboard.setString(this.entries.join('\n'));
            this.setState({ copied: `${this.entries.length} log entries sent to the clipboard` });
        } catch (error: unknown) {
            this.setState({ copied: `Copy failed: ${formatRaw(error === undefined ? 'undefined' : error)}` });
        }
    };

    private clear = () => {
        this.entries = [];
        this.characters = 0;
        this.setState({ text: '', copied: undefined });
    };

    render() {
        const { testID } = this.props;
        const { text, copied } = this.state;

        return (
            <View>
                <View style={styles.buttons}>
                    <Button
                        testID={testID('copy-log-button')}
                        label="Copy log"
                        onPress={this.copy}
                        light
                        roundedSmall
                        allowFontScaling
                        style={styles.button}
                    />
                    <Button
                        testID={testID('clear-log-button')}
                        label="Clear log"
                        onPress={this.clear}
                        light
                        roundedSmall
                        allowFontScaling
                        style={styles.button}
                    />
                </View>
                <ResultBox testID={testID('copyLog-box')} title="Copy log" result={copied} />
                <View style={styles.logBox}>
                    {text.length === 0 ? (
                        <Text testID={testID('log-empty')} style={styles.note}>
                            {TEXTS.logEmpty}
                        </Text>
                    ) : (
                        <Text testID={testID('log')} selectable style={styles.logText}>
                            {text}
                        </Text>
                    )}
                </View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default EventLog;
