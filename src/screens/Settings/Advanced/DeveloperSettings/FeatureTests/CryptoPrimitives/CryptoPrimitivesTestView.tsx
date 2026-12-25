/**
 * Feature test: Crypto primitives (issues 615 and 621)
 *
 * A tester can check the native crypto module (docs/crypto-module.md) on a store build of a real phone:
 * - known answers: a small copy of the known-answer cases of the repository (vectorCases.json, test data only)
 *   runs through the module, with the count of passed cases per function and the first failing case raw
 *   (issue 615: the crypto vectors on the providers of a vendor build);
 * - timing: Argon2id and scrypt with a few fixed cost choices, the time of each run in milliseconds (issue 621:
 *   the cost values of a slow passcode hash). The 64 MiB choices run only with their own button, after a question:
 *   on an Android phone with a small heap limit they can fail, and an app that is short of memory can stop.
 * Each call shows its raw result and its raw error; "Copy results" puts a report on the clipboard.
 *
 * Safety: public test vectors and a fixed test password and salt only. All calls go through the JS layer of the
 * module (`@common/libs/cryptoPrimitives`), in knownAnswers.ts and timing.ts; the page never reads or changes an
 * account, a key, the vault or a setting of the user.
 *
 * Nothing runs at import. At mount the page reads the capabilities of the module (no input). One run at a time
 * (the key derivation functions share one native thread: two runs at once would give wrong times). When the
 * user leaves the page, a run stops after its current call, and nothing changes on screen.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';
import { Prompt } from '@common/helpers/interface';
import CryptoPrimitives from '@common/libs/cryptoPrimitives';

import { Button } from '@components/General';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox, formatRaw } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { VectorOutcome, VectorSummary, failureReport, getVectors, runVector, summarize } from './knownAnswers';
import { LARGE_CHOICES, STANDARD_CHOICES, TIMING_CHOICES, TimingChoice, TimingRun, runTiming } from './timing';
import { TEXTS } from './texts';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.CryptoPrimitives;
const ID = PAGE.viewTestID;

/* types ==================================================================== */
export interface Props {}

type Job = 'vectors' | 'timing';

interface CallState {
    running: boolean;
    result?: unknown;
    error?: unknown;
}

export interface State {
    capabilities: CallState;
    job?: Job;
    vectors: { status: 'none' | 'running' | 'done'; done: number; summary?: VectorSummary };
    // runs: the newest run of each row (a run of the 64 MiB rows keeps the other rows); done / total: this run
    timing: { status: 'none' | 'running' | 'done'; runs: TimingRun[]; current?: string; done: number; total: number };
    copied?: string;
}

/* Component ==================================================================== */
class CryptoPrimitivesTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.CryptoPrimitives;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    // a run is on its way (set at once: a state is too late for two fast taps)
    private job: Job | undefined;
    // the number of the newest capabilities call: an older call that ends later does not show
    private capabilitiesCall = 0;

    constructor(props: Props) {
        super(props);

        this.state = {
            capabilities: { running: false },
            job: undefined,
            vectors: { status: 'none', done: 0 },
            timing: { status: 'none', runs: [], done: 0, total: 0 },
            copied: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;
        // the capabilities only: no input, nothing changes
        this.readCapabilities();
    }

    componentWillUnmount() {
        // a run checks this after each call and stops; a call on its way sets no state
        this.mounted = false;
    }

    readCapabilities = async () => {
        this.capabilitiesCall += 1;
        const number = this.capabilitiesCall;
        const isNewest = () => this.mounted && this.capabilitiesCall === number;

        this.setState({ capabilities: { running: true } });
        try {
            const result = await CryptoPrimitives.getCapabilities();
            if (isNewest()) this.setState({ capabilities: { running: false, result } });
        } catch (error: unknown) {
            if (isNewest()) {
                this.setState({ capabilities: { running: false, error: error === undefined ? 'undefined' : error } });
            }
        }
    };

    /** the signature algorithms that give the same signature each time, when the capabilities say it */
    private deterministic = (): string[] | undefined => {
        const { capabilities } = this.state;
        const list = (capabilities.result as any)?.deterministicSignature;
        return Array.isArray(list) ? list : undefined;
    };

    runVectors = async () => {
        if (this.job) return;
        this.job = 'vectors';
        this.setState({ job: 'vectors', vectors: { status: 'running', done: 0 }, copied: undefined });

        const deterministic = this.deterministic();
        const outcomes: VectorOutcome[] = [];
        for (const vector of getVectors()) {
            // eslint-disable-next-line no-await-in-loop
            const outcome = await runVector(vector, deterministic);
            // the user left the page: stop, and set no state
            if (!this.mounted) return;
            outcomes.push(outcome);
            this.setState({ vectors: { status: 'running', done: outcomes.length } });
        }

        this.job = undefined;
        this.setState({
            job: undefined,
            vectors: { status: 'done', done: outcomes.length, summary: summarize(outcomes) },
        });
    };

    /**
     * One run of each of these choices, one after the other. The runs of the other rows stay: the 64 MiB rows
     * run on their own, after "Run timing".
     */
    private runChoices = async (choices: TimingChoice[]) => {
        if (this.job) return;
        this.job = 'timing';

        const ids = choices.map((choice) => choice.id);
        const { timing } = this.state;
        const runs: TimingRun[] = timing.runs.filter((run) => ids.indexOf(run.id) === -1);
        // the runs in the order of the rows
        const ordered = () =>
            [...runs].sort(
                (a, b) =>
                    TIMING_CHOICES.findIndex((choice) => choice.id === a.id) -
                    TIMING_CHOICES.findIndex((choice) => choice.id === b.id),
            );
        const total = choices.length;
        this.setState({
            job: 'timing',
            timing: { status: 'running', runs: ordered(), done: 0, total },
            copied: undefined,
        });

        let done = 0;
        for (const choice of choices) {
            this.setState({ timing: { status: 'running', runs: ordered(), current: choice.id, done, total } });
            // eslint-disable-next-line no-await-in-loop
            const run = await runTiming(choice);
            if (!this.mounted) return;
            runs.push(run);
            done += 1;
        }

        this.job = undefined;
        this.setState({ job: undefined, timing: { status: 'done', runs: ordered(), done, total } });
    };

    /** "Run timing": every row but the 64 MiB ones */
    runTimings = () => this.runChoices(STANDARD_CHOICES);

    /**
     * "Run the 64 MiB rows": the question first. Only "Continue" starts the run; "Cancel", and a question that
     * goes because the app locks (`Prompt` keeps the rules of the lock screen), start nothing.
     */
    askBeforeLargeTimings = () => {
        if (this.job) return;
        Prompt(
            TEXTS.largeQuestionTitle,
            TEXTS.largeQuestion,
            [
                { text: TEXTS.largeCancel, style: 'cancel' },
                {
                    text: TEXTS.largeContinue,
                    onPress: () => {
                        // the page is gone: nothing can show the times, so no run
                        if (this.mounted) this.runChoices(LARGE_CHOICES);
                    },
                },
            ],
            { type: 'default' },
        );
    };

    /** the text of "Copy results": the system, the counts, the first failing case and the times */
    report = (): string => {
        const { capabilities, vectors } = this.state;
        const lines: string[] = [`${PAGE.title} (feature test)`, `${TEXTS.system}: ${this.systemText()}`];

        lines.push(`${TEXTS.vectorsTitle}: ${this.vectorsStatusText()}`);
        if (vectors.summary) {
            Object.keys(vectors.summary.perFunction).forEach((fn) => {
                const count = vectors.summary!.perFunction[fn];
                lines.push(`  ${fn}: ${TEXTS.perFunction(count.passed, count.total)}`);
            });
            if (vectors.summary.firstFailure) {
                lines.push(`${TEXTS.firstFailureBox}:`, formatRaw(failureReport(vectors.summary.firstFailure)));
            }
        }

        lines.push(`${TEXTS.timingTitle}: ${this.timingStatusText()}`);
        TIMING_CHOICES.forEach((choice) => {
            lines.push(`  ${choice.label}: ${this.timingRowText(choice.id)}`);
        });

        if (capabilities.error !== undefined) {
            lines.push(`${TEXTS.capabilitiesBox}:`, formatRaw(capabilities.error));
        }
        return lines.join('\n');
    };

    copyResults = () => {
        const { vectors, timing, capabilities } = this.state;
        if (vectors.status === 'none' && timing.status === 'none' && capabilities.result === undefined) {
            this.setState({ copied: TEXTS.notCopied });
            return;
        }
        // a clipboard module that is missing or that throws must not stop the app: the page shows the error
        try {
            Clipboard.setString(this.report());
            this.setState({ copied: TEXTS.copied });
        } catch (error: unknown) {
            this.setState({ copied: TEXTS.copyFailed(formatRaw(error === undefined ? 'undefined' : error)) });
        }
    };

    private systemText = (): string => {
        const { capabilities } = this.state;
        const info = capabilities.result as Record<string, any> | undefined;
        if (!info || typeof info !== 'object') return TEXTS.unknownValue;
        return [info.platform, info.osVersion, typeof info.osApiLevel === 'number' ? `(API ${info.osApiLevel})` : '']
            .filter((part) => typeof part === 'string' && part !== '')
            .join(' ');
    };

    private moduleStateText = (): string => {
        const { capabilities } = this.state;
        const { running, result, error } = capabilities;
        if (running) return TEXTS.reading;
        if (error !== undefined) {
            return (error as any)?.code === 'NOT_SUPPORTED' ? TEXTS.notInThisBuild : TEXTS.failed;
        }
        if (result !== undefined) return TEXTS.inThisBuild;
        return TEXTS.notRead;
    };

    private vectorsStatusText = (): string => {
        const { vectors } = this.state;
        if (vectors.status === 'running') return TEXTS.vectorsRunning(vectors.done, getVectors().length);
        if (vectors.summary) {
            const { total, passed, failed } = vectors.summary;
            return failed === 0 ? TEXTS.vectorsAllPassed(total) : TEXTS.vectorsSomeFailed(passed, total, failed);
        }
        return TEXTS.vectorsNone;
    };

    private timingStatusText = (): string => {
        const { timing } = this.state;
        if (timing.status === 'running') return TEXTS.timingRunning(timing.done, timing.total);
        if (timing.status === 'done') return TEXTS.timingDone;
        return TEXTS.timingNone;
    };

    private timingRowText = (id: string): string => {
        const { timing } = this.state;
        const run = timing.runs.find((item) => item.id === id);
        if (run) {
            if (run.error !== undefined) {
                const code = typeof (run.error as any)?.code === 'string' ? (run.error as any).code : 'error';
                return `${TEXTS.timingRowFailed(code)} (${TEXTS.timingRowTime(run.milliseconds)})`;
            }
            return TEXTS.timingRowTime(run.milliseconds);
        }
        if (timing.status === 'running' && timing.current === id) return TEXTS.timingRowRunning;
        if (LARGE_CHOICES.some((choice) => choice.id === id)) return TEXTS.timingRowLarge;
        return TEXTS.timingRowNotRun;
    };

    renderHowTo = () => (
        <View testID={`${ID}-how-to`} style={styles.howTo}>
            <Text style={styles.howToTitle}>{TEXTS.howToTitle}</Text>
            {TEXTS.howTo.map((line, index) => (
                <Text key={`how-to-${index}`} testID={`${ID}-how-to-${index}`} style={styles.howToLine}>
                    {line}
                </Text>
            ))}
        </View>
    );

    renderModule = () => {
        const { capabilities } = this.state;

        return (
            <>
                <SettingsSection title={TEXTS.moduleTitle}>
                    <SettingsRow
                        label={TEXTS.moduleState}
                        value={this.moduleStateText()}
                        valueTestID={`${ID}-module-state`}
                    />
                    <SettingsRow label={TEXTS.system} value={this.systemText()} valueTestID={`${ID}-system`} />
                </SettingsSection>
                <Button
                    testID={`${ID}-capabilities-button`}
                    label={TEXTS.readCapabilities}
                    onPress={this.readCapabilities}
                    isDisabled={capabilities.running}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <ResultBox
                    testID={`${ID}-capabilities-box`}
                    title={TEXTS.capabilitiesBox}
                    result={capabilities.result}
                    error={capabilities.error}
                />
            </>
        );
    };

    renderVectors = () => {
        const { job, vectors } = this.state;
        const { summary } = vectors;
        const statusStyle = summary ? (summary.failed === 0 ? styles.statusPass : styles.statusFail) : undefined;

        return (
            <>
                <SettingsSection title={TEXTS.vectorsTitle} footer={TEXTS.vectorsFooter}>
                    <SettingsRow
                        label={TEXTS.runVectors}
                        value={`${getVectors().length}`}
                        valueTestID={`${ID}-vectors-count`}
                    />
                </SettingsSection>
                <Button
                    testID={`${ID}-vectors-button`}
                    label={TEXTS.runVectors}
                    onPress={this.runVectors}
                    isDisabled={job !== undefined}
                    style={styles.button}
                    roundedSmallBlock
                />
                <Text testID={`${ID}-vectors-status`} style={[styles.status, statusStyle]}>
                    {this.vectorsStatusText()}
                </Text>
                {summary && (
                    <SettingsSection title={TEXTS.perFunctionTitle}>
                        {Object.keys(summary.perFunction).map((fn) => (
                            <SettingsRow
                                key={fn}
                                label={fn}
                                value={TEXTS.perFunction(summary.perFunction[fn].passed, summary.perFunction[fn].total)}
                                valueTestID={`${ID}-vectors-fn-${fn}`}
                            />
                        ))}
                    </SettingsSection>
                )}
                <ResultBox
                    testID={`${ID}-failure-box`}
                    title={TEXTS.firstFailureBox}
                    result={
                        summary
                            ? summary.firstFailure
                                ? failureReport(summary.firstFailure)
                                : TEXTS.noFailure
                            : undefined
                    }
                />
            </>
        );
    };

    renderTiming = () => {
        const { job, timing } = this.state;

        return (
            <>
                <SettingsSection title={TEXTS.timingTitle} footer={TEXTS.timingFooter}>
                    {TIMING_CHOICES.map((choice) => (
                        <SettingsRow
                            key={choice.id}
                            label={choice.label}
                            value={this.timingRowText(choice.id)}
                            valueTestID={`${ID}-timing-${choice.id}`}
                        />
                    ))}
                </SettingsSection>
                <Button
                    testID={`${ID}-timing-button`}
                    label={TEXTS.runTiming}
                    onPress={this.runTimings}
                    isDisabled={job !== undefined}
                    style={styles.button}
                    roundedSmallBlock
                />
                <Button
                    testID={`${ID}-timing-large-button`}
                    label={TEXTS.runLargeTiming}
                    onPress={this.askBeforeLargeTimings}
                    isDisabled={job !== undefined}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <Text testID={`${ID}-timing-status`} style={styles.status}>
                    {this.timingStatusText()}
                </Text>
                <ResultBox
                    testID={`${ID}-timing-box`}
                    title={TEXTS.timingBox}
                    result={timing.runs.length > 0 ? timing.runs : undefined}
                />
            </>
        );
    };

    renderCopy = () => {
        const { copied } = this.state;

        return (
            <>
                <Button
                    testID={`${ID}-copy-button`}
                    label={TEXTS.copyResults}
                    onPress={this.copyResults}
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
                {this.renderHowTo()}
                {this.renderModule()}
                {this.renderVectors()}
                {this.renderTiming()}
                {this.renderCopy()}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default CryptoPrimitivesTestView;
