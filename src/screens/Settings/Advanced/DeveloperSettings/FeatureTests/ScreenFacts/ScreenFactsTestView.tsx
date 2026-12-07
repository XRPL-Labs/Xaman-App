/**
 * Feature test: Screen facts (issue 716)
 *
 * A tester can check the window facts of the app on a real device with the store build: a real iPad, Split View
 * with another app, Stage Manager, an external display, a start in landscape (and on Android split screen and a
 * fold phone). The page shows the facts that matter for the layout, a log with one line per change event of the
 * screen facts module, and the raw answers of the read calls; the log and the snapshot can be copied into the
 * issue.
 *
 * Safety: the page only reads (facts.ts has all calls). It never changes a layout rule of the app, and it reads
 * no account, key or setting.
 *
 * Nothing runs at import. At mount the page adds one listener (all groups) and reads one snapshot. When the user
 * leaves the page, the listener goes, and a call that is still on its way changes nothing on screen.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';

import { Button } from '@components/General';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox, formatRaw } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { Facts, eventLine, keyFacts, localTime, logHeader } from './facts';
import type { ScreenFactsEvent, ScreenFactsSnapshot } from './facts';
import { MAX_LOG_LINES, RESOLVED_WITHOUT_VALUE, TEXTS } from './texts';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.ScreenFacts;
const ID = PAGE.viewTestID;

/* types ==================================================================== */
export interface Props {}

type CallName = 'snapshot' | 'stats' | 'rules';

interface CallState {
    running: boolean;
    /** the raw result of the last call; `undefined`: none */
    result?: unknown;
    /** the raw error of the last call; `undefined`: none */
    error?: unknown;
    /** how long the last call took */
    milliseconds?: number;
}

interface Latest {
    snapshot: ScreenFactsSnapshot;
    source: 'call' | 'event';
    at: Date;
}

export interface State {
    /** the module is in this build; `undefined` until the page is open */
    available?: boolean;
    listening: boolean;
    calls: Record<CallName, CallState>;
    /** the newest snapshot: of a change event or of a call */
    latest?: Latest;
    /** the lines of the change log, the oldest first */
    log: string[];
    /** the lines that went because the log was full */
    dropped: number;
    snapshotCopy?: string;
    logCopy?: string;
}

const NO_CALL: CallState = { running: false };

/* Component ==================================================================== */
class ScreenFactsTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.ScreenFacts;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    private removeListener: (() => void) | undefined;
    // the event before, for the diff of the next line
    private lastEvent: ScreenFactsEvent | undefined;
    // a call of this kind is on its way (set at once: a state is too late for two fast taps)
    private busy: Record<CallName, boolean> = { snapshot: false, stats: false, rules: false };

    constructor(props: Props) {
        super(props);

        this.state = {
            available: undefined,
            listening: false,
            calls: { snapshot: NO_CALL, stats: NO_CALL, rules: NO_CALL },
            latest: undefined,
            log: [],
            dropped: 0,
            snapshotCopy: undefined,
            logCopy: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;

        const available = Facts.isAvailable();
        if (available) {
            this.removeListener = Facts.listen(this.onEvent);
        }
        this.setState({ available, listening: available });

        this.readSnapshot();
    }

    componentWillUnmount() {
        this.mounted = false;
        if (this.removeListener) {
            this.removeListener();
            this.removeListener = undefined;
        }
    }

    onEvent = (event: ScreenFactsEvent) => {
        if (!this.mounted) return;

        const at = new Date();
        const line = eventLine(event, this.lastEvent, at);
        this.lastEvent = event;

        this.setState((state) => {
            const log = [...state.log, line];
            const over = Math.max(0, log.length - MAX_LOG_LINES);
            return {
                log: over > 0 ? log.slice(over) : log,
                dropped: state.dropped + over,
                latest: { snapshot: event, source: 'event', at },
            };
        });
    };

    /** Runs one read call and keeps its raw result or raw error for the result box. One call of a kind at a time. */
    private run = async (name: CallName, call: () => Promise<unknown>, onResult?: (value: unknown) => void) => {
        if (this.busy[name]) return;

        this.busy[name] = true;
        this.setCall(name, { running: true });
        const start = Date.now();

        let value: unknown;
        try {
            value = await call();
        } catch (error: unknown) {
            this.busy[name] = false;
            if (this.mounted) {
                // `undefined` is "no error" for the result box: a rejection without a value shows as text
                this.setCall(name, {
                    running: false,
                    error: error === undefined ? 'undefined' : error,
                    milliseconds: Date.now() - start,
                });
            }
            return;
        }

        this.busy[name] = false;
        if (this.mounted) {
            this.setCall(name, {
                running: false,
                result: value === undefined ? RESOLVED_WITHOUT_VALUE : value,
                milliseconds: Date.now() - start,
            });
            if (onResult) onResult(value);
        }
    };

    private setCall = (name: CallName, call: CallState) => {
        this.setState((state) => ({ calls: { ...state.calls, [name]: call } }));
    };

    readSnapshot = () =>
        this.run('snapshot', Facts.snapshot, (value) => {
            if (value && typeof value === 'object') {
                this.setState({ latest: { snapshot: value as ScreenFactsSnapshot, source: 'call', at: new Date() } });
            }
        });

    readStats = () => this.run('stats', Facts.stats);

    readLayoutRules = () => this.run('rules', Facts.layoutRules);

    private copy = (text: string, done: string): string => {
        try {
            Clipboard.setString(text);
            return done;
        } catch (error: unknown) {
            return `Copy failed: ${formatRaw(error)}`;
        }
    };

    copySnapshot = () => {
        const { latest } = this.state;
        if (!latest) {
            this.setState({ snapshotCopy: TEXTS.nothingToCopy });
            return;
        }
        this.setState({ snapshotCopy: this.copy(formatRaw(latest.snapshot), TEXTS.copiedSnapshot) });
    };

    copyLog = () => {
        const { log, dropped, latest } = this.state;
        if (!log.length) {
            this.setState({ logCopy: TEXTS.nothingToCopy });
            return;
        }
        const text = [logHeader(latest?.snapshot, log.length, dropped), ...log].join('\n');
        this.setState({ logCopy: this.copy(text, TEXTS.copiedLog) });
    };

    clearLog = () => {
        // the event before stays: the next line still shows what changed since then
        this.setState({ log: [], dropped: 0, logCopy: undefined });
    };

    private callStatusText = (name: CallName) => {
        const { calls } = this.state;
        const { running, result, error, milliseconds } = calls[name];

        if (running) return TEXTS.callRunning;
        const time = typeof milliseconds === 'number' ? ` (${milliseconds} ms)` : '';
        if (error !== undefined) return `${TEXTS.callRejected}${time}`;
        if (result !== undefined) return `${TEXTS.callResolved}${time}`;
        return TEXTS.callNone;
    };

    private moduleText = () => {
        const { available } = this.state;
        if (available === undefined) return '-';
        return available ? TEXTS.inThisBuild : TEXTS.notInThisBuild;
    };

    private fromText = () => {
        const { latest } = this.state;
        if (!latest) return TEXTS.noSnapshot;
        const source = latest.source === 'call' ? TEXTS.fromCall : TEXTS.fromEvent;
        return `${source}, seq ${latest.snapshot.seq}, ${localTime(latest.at)}`;
    };

    /** the button of a call and the line that says how its last call ended */
    renderCall = (name: CallName, label: string, onPress: () => void) => {
        const { calls } = this.state;

        return (
            <View>
                <Button
                    testID={`${ID}-${name}-button`}
                    label={label}
                    onPress={onPress}
                    isDisabled={calls[name].running}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <Text testID={`${ID}-${name}-status`} style={styles.status}>
                    {this.callStatusText(name)}
                </Text>
            </View>
        );
    };

    renderFacts = () => {
        const { listening, latest, snapshotCopy } = this.state;
        const facts = latest ? keyFacts(latest.snapshot) : [];

        return (
            <>
                <SettingsSection title={TEXTS.factsTitle} footer={TEXTS.factsFooter}>
                    <SettingsRow label={TEXTS.module} value={this.moduleText()} valueTestID={`${ID}-module`} />
                    <SettingsRow
                        label={TEXTS.listening}
                        value={listening ? TEXTS.yes : TEXTS.no}
                        valueTestID={`${ID}-listening`}
                    />
                    <SettingsRow label={TEXTS.from} value={this.fromText()} valueTestID={`${ID}-source`} />
                    {facts.map((fact) => (
                        <SettingsRow
                            key={fact.key}
                            label={fact.label}
                            value={fact.value}
                            valueTestID={`${ID}-fact-${fact.key}`}
                            valueStyle={styles.mono}
                            selectableValue
                        />
                    ))}
                </SettingsSection>

                {this.renderCall('snapshot', TEXTS.snapshotRead, this.readSnapshot)}
                <Button
                    testID={`${ID}-copy-snapshot-button`}
                    label={TEXTS.copySnapshot}
                    onPress={this.copySnapshot}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <Text testID={`${ID}-copy-snapshot-status`} style={styles.status}>
                    {snapshotCopy ?? ''}
                </Text>
            </>
        );
    };

    renderLog = () => {
        const { available, log, dropped, logCopy } = this.state;
        const count = dropped > 0 ? `${log.length} (${dropped} older lines not kept)` : `${log.length}`;

        return (
            <>
                <SettingsSection title={TEXTS.logTitle}>
                    <SettingsRow label={TEXTS.logLines} value={count} valueTestID={`${ID}-log-count`} />
                </SettingsSection>
                <View style={styles.logBox}>
                    {log.length ? (
                        <Text testID={`${ID}-log`} selectable style={styles.logText}>
                            {log.join('\n')}
                        </Text>
                    ) : (
                        <Text testID={`${ID}-log-empty`} style={styles.logEmpty}>
                            {available === false ? TEXTS.logNoModule : TEXTS.logEmpty}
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
                <Text testID={`${ID}-copy-log-status`} style={styles.status}>
                    {logCopy ?? ''}
                </Text>
            </>
        );
    };

    renderCalls = () => {
        const { calls } = this.state;

        return (
            <>
                <ResultBox
                    testID={`${ID}-snapshot-box`}
                    title={TEXTS.snapshotBox}
                    result={calls.snapshot.result}
                    error={calls.snapshot.error}
                />

                {this.renderCall('stats', TEXTS.statsRead, this.readStats)}
                <ResultBox
                    testID={`${ID}-stats-box`}
                    title={TEXTS.statsBox}
                    result={calls.stats.result}
                    error={calls.stats.error}
                />

                {this.renderCall('rules', TEXTS.rulesRead, this.readLayoutRules)}
                <ResultBox
                    testID={`${ID}-rules-box`}
                    title={TEXTS.rulesBox}
                    result={calls.rules.result}
                    error={calls.rules.error}
                />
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
                {this.renderFacts()}
                {this.renderLog()}
                {this.renderCalls()}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default ScreenFactsTestView;
