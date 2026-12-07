/**
 * Feature test: Front record (issue #721)
 *
 * A tester can see on a phone which system events move the native count of the leaves of the front (the record
 * that the lock rule by time away uses), and what the record shows after a sleep of the device: the record now,
 * the identity of this run of the device, the elapsed real time, and a log with one line for each event of the
 * app state (time, event, the record before → after), which can be copied into the issue.
 *
 * Safety: the page only reads, with the helpers of the app (records.ts). It does not use the lock service
 * (`AuthenticationService`) and changes no state of the lock rule and no setting.
 *
 * Nothing runs at import. At mount the page reads the record once and listens to the events of the app state;
 * it removes its listeners when the user leaves the page. A read that ends after that sets no state.
 */
import React, { Component } from 'react';
import { AppState, NativeEventSubscription, Platform, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';

import { Button } from '@components/General';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { FrontRecordValue, Reads, logLine } from './records';
import { MAX_LOG_LINES, RESOLVED_WITHOUT_VALUE, TEXTS } from './texts';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.FrontRecord;
const ID = PAGE.viewTestID;

/* types ==================================================================== */
export interface Props {}

type CallName = 'record' | 'boot' | 'realTime';

interface CallState {
    /** the raw result of the last call; `undefined`: none */
    result?: unknown;
    /** the raw error of the last call; `undefined`: none */
    error?: unknown;
}

export interface State {
    reading: boolean;
    calls: Record<CallName, CallState>;
    /** the newest record (from a read or from an event) */
    record: FrontRecordValue;
    appState: string;
    lines: string[];
    /** how many old lines went because of the limit */
    dropped: number;
    copied?: string;
}

/* Component ==================================================================== */
class FrontRecordTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.FrontRecord;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    private subscriptions: NativeEventSubscription[] = [];
    // the newest record that the page has: the "before" of the next line
    private last: FrontRecordValue = undefined;
    // the reads of the record one after the other, so that "before" and "after" of a line are in order
    private queue: Promise<void> = Promise.resolve();
    // a "Read now" is on its way (set at once: a state is too late for two fast taps)
    private busy = false;

    constructor(props: Props) {
        super(props);

        this.state = {
            reading: false,
            calls: { record: {}, boot: {}, realTime: {} },
            record: undefined,
            appState: `${AppState.currentState}`,
            lines: [],
            dropped: 0,
            copied: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;

        this.subscriptions.push(AppState.addEventListener('change', this.onAppStateChange));
        // Android only: the app stays in the front, but another window has the focus (for example the shade)
        if (Platform.OS === 'android') {
            this.subscriptions.push(AppState.addEventListener('blur', () => this.onEvent('blur')));
            this.subscriptions.push(AppState.addEventListener('focus', () => this.onEvent('focus')));
        }

        this.readNow('open');
    }

    componentWillUnmount() {
        this.mounted = false;
        this.subscriptions.forEach((subscription) => subscription.remove());
        this.subscriptions = [];
    }

    private enqueue = (work: () => Promise<void>) => {
        this.queue = this.queue.then(work).catch(() => {});
        return this.queue;
    };

    onAppStateChange = (state: string) => {
        if (this.mounted) this.setState({ appState: `${state}` });
        this.onEvent(`change:${state}`);
    };

    /** an event of the app state: read the record, and add the line */
    onEvent = (event: string) =>
        this.enqueue(async () => {
            const after = await Reads.record();
            if (!this.mounted) return;
            this.addLine(event, after);
            this.setState((state) => ({
                record: after,
                calls: { ...state.calls, record: FrontRecordTestView.outcome(after, TEXTS.noRecord) },
            }));
        });

    /** all three reads, with their raw answers, and a line of the log */
    readNow = (event = 'read') => {
        if (this.busy) return Promise.resolve();
        this.busy = true;
        this.setState({ reading: true });

        return this.enqueue(async () => {
            const settle = <T,>(call: () => Promise<T>, missing: string): Promise<CallState & { value?: T }> =>
                call().then(
                    (value) => ({ value, ...FrontRecordTestView.outcome(value, missing) }),
                    (error: unknown) => ({ error: error === undefined ? 'undefined' : error }),
                );
            const [record, boot, realTime] = await Promise.all([
                settle(Reads.record, TEXTS.noRecord),
                settle(Reads.bootId, TEXTS.noBoot),
                settle(Reads.realTime, RESOLVED_WITHOUT_VALUE),
            ]);
            this.busy = false;
            if (!this.mounted) return;

            this.addLine(event, record.value);
            this.setState({
                reading: false,
                record: record.value,
                calls: {
                    record: { result: record.result, error: record.error },
                    boot: { result: boot.result, error: boot.error },
                    realTime: { result: realTime.result, error: realTime.error },
                },
            });
        });
    };

    /** the raw result of a read; `missing`: the text for `undefined` (the result box shows `undefined` as none) */
    private static outcome = (value: unknown, missing: string): CallState => ({
        result: value === undefined ? missing : value,
    });

    private addLine = (event: string, after: FrontRecordValue) => {
        const line = logLine(new Date(), event, `${AppState.currentState}`, this.last, after);
        if (after) this.last = after;
        this.setState((state) => {
            const lines = [...state.lines, line];
            const over = Math.max(0, lines.length - MAX_LOG_LINES);
            return { lines: lines.slice(over), dropped: state.dropped + over };
        });
    };

    onReadPress = () => {
        this.readNow();
    };

    clearLog = () => {
        this.setState({ lines: [], dropped: 0, copied: undefined });
    };

    /** the text for the issue: the phone, the identity of the run, and all lines */
    logText = (): string => {
        const { calls, lines, dropped } = this.state;
        return [
            `Feature test: ${PAGE.title}`,
            `System: ${Platform.OS} ${Platform.Version}`,
            `${TEXTS.hasRecord}: ${Reads.hasRecord() ? TEXTS.yes : TEXTS.no}`,
            `${TEXTS.bootId}: ${FrontRecordTestView.text(calls.boot.result ?? calls.boot.error)}`,
            `${TEXTS.logLines}: ${lines.length}${dropped ? ` (${dropped} older lines are gone)` : ''}`,
            ...lines,
        ].join('\n');
    };

    copyLog = () => {
        try {
            Clipboard.setString(this.logText());
            this.setState({ copied: TEXTS.copied });
        } catch (error: any) {
            this.setState({ copied: `${TEXTS.copyFailed}: ${error?.message ?? error}` });
        }
    };

    private static text = (value: unknown): string => {
        if (value === undefined) return TEXTS.unknownValue;
        if (value instanceof Error) return `${value.name}: ${value.message}`;
        return `${value}`;
    };

    private static field = (record: FrontRecordValue, name: keyof NonNullable<FrontRecordValue>): string => {
        const value = record?.[name];
        if (typeof value !== 'number') return TEXTS.unknownValue;
        if (name === 'lastLeaveAt' && value < 0) return TEXTS.noLeave;
        return `${value}`;
    };

    renderRecord = () => {
        const { calls, record, appState, reading } = this.state;
        const rows: Array<[string, string, string]> = [
            [TEXTS.hasRecord, Reads.hasRecord() ? TEXTS.yes : TEXTS.no, 'has-record'],
            [TEXTS.leaves, FrontRecordTestView.field(record, 'leaves'), 'leaves'],
            [TEXTS.lastLeaveAt, FrontRecordTestView.field(record, 'lastLeaveAt'), 'last-leave-at'],
            [TEXTS.now, FrontRecordTestView.field(record, 'now'), 'now'],
            [TEXTS.asleep, FrontRecordTestView.field(record, 'asleep'), 'asleep'],
            [TEXTS.lastLeaveAsleep, FrontRecordTestView.field(record, 'lastLeaveAsleep'), 'last-leave-asleep'],
            [TEXTS.bootId, FrontRecordTestView.text(calls.boot.result ?? calls.boot.error), 'boot-id'],
            [TEXTS.realTime, FrontRecordTestView.text(calls.realTime.result ?? calls.realTime.error), 'real-time'],
            [TEXTS.appState, appState, 'app-state'],
        ];

        return (
            <>
                <SettingsSection title={TEXTS.recordTitle}>
                    {rows.map(([label, value, key]) => (
                        <SettingsRow
                            key={key}
                            label={label}
                            value={value}
                            valueTestID={`${ID}-${key}`}
                            valueStyle={styles.mono}
                            selectableValue
                        />
                    ))}
                </SettingsSection>
                <Button
                    testID={`${ID}-read-button`}
                    label={TEXTS.read}
                    onPress={this.onReadPress}
                    isDisabled={reading}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <ResultBox
                    testID={`${ID}-record-box`}
                    title={TEXTS.recordBox}
                    result={calls.record.result}
                    error={calls.record.error}
                />
                <ResultBox
                    testID={`${ID}-boot-box`}
                    title={TEXTS.bootBox}
                    result={calls.boot.result}
                    error={calls.boot.error}
                />
                <ResultBox
                    testID={`${ID}-real-time-box`}
                    title={TEXTS.realTimeBox}
                    result={calls.realTime.result}
                    error={calls.realTime.error}
                />
            </>
        );
    };

    renderLog = () => {
        const { lines, dropped, copied } = this.state;

        return (
            <>
                <Text style={styles.sectionTitle}>{TEXTS.logTitle}</Text>
                <Text testID={`${ID}-log-count`} style={styles.status}>
                    {`${TEXTS.logLines}: ${lines.length}${dropped ? ` (${dropped} older lines are gone)` : ''}`}
                </Text>
                <View style={styles.logBox}>
                    {lines.length === 0 ? (
                        <Text testID={`${ID}-log-empty`} style={styles.logEmpty}>
                            {TEXTS.logEmpty}
                        </Text>
                    ) : (
                        <Text testID={`${ID}-log`} selectable style={styles.logText}>
                            {lines.join('\n')}
                        </Text>
                    )}
                </View>
                <Button
                    testID={`${ID}-copy-log-button`}
                    label={TEXTS.copyLog}
                    onPress={this.copyLog}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <Button
                    testID={`${ID}-clear-log-button`}
                    label={TEXTS.clearLog}
                    onPress={this.clearLog}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                {!!copied && (
                    <Text testID={`${ID}-copy-status`} style={styles.status}>
                        {copied}
                    </Text>
                )}
            </>
        );
    };

    render() {
        return (
            <FeatureTestScreen page={PAGE}>
                <View testID={`${ID}-how-to`} style={styles.howTo}>
                    <Text style={styles.howToTitle}>{TEXTS.howToTitle}</Text>
                    {TEXTS.howTo.map((line) => (
                        <Text key={line} style={styles.howToLine}>
                            {line}
                        </Text>
                    ))}
                </View>
                <Text testID={`${ID}-note`} style={styles.note}>
                    {TEXTS.note}
                </Text>
                {this.renderRecord()}
                {this.renderLog()}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default FrontRecordTestView;
