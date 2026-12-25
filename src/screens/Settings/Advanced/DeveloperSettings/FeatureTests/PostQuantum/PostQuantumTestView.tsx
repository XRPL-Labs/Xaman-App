/**
 * Feature test: Post-quantum engine (issue 745)
 *
 * What this build has (the raw answer of getCapabilities), and the known answers of SHAKE, UOV and the ML-DSA
 * engine through the JS layer (`@common/libs/cryptoPrimitives`), with the time of each call.
 *
 * The page uses public test vectors only (./vectors) and signatures that it makes from the seeds of those
 * vectors. It never reads an account, a key of the user, the vault or a sign request, and it stores nothing.
 *
 * Nothing runs at import. The capabilities are read when the page opens; a run starts with a tap. One call at a
 * time; a run ends when the user stops it or leaves the page (after the call that runs: a call cannot be
 * cancelled).
 */
import React, { Component, memo } from 'react';
import { NativeModules, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import CryptoPrimitives from '@common/libs/cryptoPrimitives';

import { Button } from '@components/General';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { Group, GROUPS, RUN_CHOICES, runGroup, VectorRecord, Verdict, VERDICT_TEXT, verdictOf } from './runner';
import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.PostQuantum;
const ID = PAGE.viewTestID;

// the texts of a test page are English only
const TEXT = {
    intro:
        'Known answers of the post-quantum engine, through the JS layer. The page uses public test vectors only, ' +
        'and signatures that it makes from the seeds of those vectors. It reads no account, no key of the user, ' +
        'no vault and no sign request, and it stores nothing.',
    build: 'This build',
    moduleAbsent: 'Module not in this build: NativeModules.CryptoModule is absent.',
    primitivesAbsent: 'Module not in this build: CryptoModule has no getCapabilities().',
    algorithmAbsent: 'algorithm not in this build',
    readAgain: 'Read again',
    knownAnswers: 'Known answers',
    runsNote:
        'Each call runs this number of times. The record of a step has the time of each run in ms (the call ' +
        'through the JS layer, not the engine alone), with min / median / max.',
    waitNote:
        'After a run that was stopped, or after you left the page during a run, wait some seconds before the next ' +
        'run. A native call cannot be cancelled, and the UOV and ML-DSA calls run one at a time: the call of the ' +
        'earlier run holds up the first call of the new run, and that time is then too high.',
    runAll: 'Run all',
    runGroup: 'Run known answers',
    stop: 'Stop',
    fullOn: 'Results in full: on',
    fullOff: 'Results in full: off',
    idle: 'Idle',
    running: 'Running',
    stopping: 'Stopping after the call that runs',
    stopped: 'Stopped',
    done: 'Done',
    notRun: 'Not run yet',
};

/* types ==================================================================== */
export interface Props {}

interface State {
    moduleNote?: string;
    capabilities?: unknown;
    capabilitiesError?: unknown;
    runs: number;
    fullResults: boolean;
    running: boolean;
    status: string;
    records: Record<string, VectorRecord>;
}

/* helpers ==================================================================== */
const list = (value: unknown): string | undefined =>
    Array.isArray(value) && value.length > 0 ? value.join(', ') : undefined;

/** What the build has, one line per algorithm, from the raw capabilities. */
export const buildLines = (capabilities: unknown): { id: string; text: string }[] => {
    if (capabilities === null || typeof capabilities !== 'object') return [];
    const { xof, uov, mldsa, kem, signature } = capabilities as Record<string, any>;
    const osSignatures = Array.isArray(signature)
        ? signature.filter((name) => typeof name === 'string' && name.startsWith('mldsa'))
        : [];
    return [
        { id: 'shake', text: `SHAKE: ${list(xof) ?? TEXT.algorithmAbsent}` },
        {
            id: 'uov',
            text:
                uov !== null && typeof uov === 'object'
                    ? `UOV: fields ${list(uov.fields)}; hash ${list(uov.hash)}; expander ${list(uov.expander)}; ` +
                      `key forms ${list(uov.keyForms)}`
                    : `UOV: ${TEXT.algorithmAbsent}`,
        },
        {
            id: 'mldsa',
            text:
                mldsa !== null && typeof mldsa === 'object'
                    ? `ML-DSA engine: ${mldsa.engine}, version ${mldsa.version}; sets ${list(mldsa.parameterSets)}`
                    : `ML-DSA engine: ${TEXT.algorithmAbsent}`,
        },
        {
            id: 'os',
            text: `Of the OS (no known answers on this page): KEM ${list(kem) ?? 'none'}; signatures ${
                list(osSignatures) ?? 'none'
            }`,
        },
    ];
};

/** The verdict and the counts of a list of vectors, as one line. */
export const verdictLine = (vectors: { id: string }[], records: Record<string, VectorRecord>): string => {
    const verdicts = vectors.filter((vector) => records[vector.id]).map((vector) => records[vector.id].verdict);
    const verdict = verdictOf(verdicts);
    if (!verdict) return TEXT.notRun;
    const count = (value: Verdict) => verdicts.filter((item) => item === value).length;
    return (
        `${VERDICT_TEXT[verdict]}: ${count('PASS')} pass, ${count('FAIL')} fail, ` +
        `${count('NOT_IN_BUILD')} not in this build, ${count('STOPPED')} stopped; ` +
        `${verdicts.length} of ${vectors.length} vectors run`
    );
};

const verdictStyle = (line: string) => {
    if (line.startsWith(VERDICT_TEXT.PASS)) return styles.verdictPass;
    if (line.startsWith(VERDICT_TEXT.FAIL)) return styles.verdictFail;
    return line === TEXT.notRun ? undefined : styles.verdictOther;
};

const firstError = (record?: VectorRecord): unknown => record?.steps.find((item) => item.error !== undefined)?.error;

/* The vectors of one group ==================================================================== */
interface GroupSectionProps {
    group: Group;
    records: Record<string, VectorRecord>;
    running: boolean;
    onRun: (group: Group) => Promise<void>;
}

// Memo: a change of the status line of the page does not make the text of the records again
const GroupSection = memo(({ group, records, running, onRun }: GroupSectionProps) => {
    const line = verdictLine(group.vectors, records);
    return (
        <>
            <Text style={styles.sectionTitle}>{group.title}</Text>
            <View style={styles.buttonRow}>
                <Button
                    roundedSmall
                    light
                    testID={`${ID}-run-${group.id}`}
                    label={TEXT.runGroup}
                    isDisabled={running}
                    onPress={() => onRun(group)}
                    style={styles.button}
                />
            </View>
            <Text testID={`${ID}-${group.id}-verdict`} style={[styles.verdict, verdictStyle(line)]}>
                {line}
            </Text>
            {group.vectors.map((vector) => {
                const record = records[vector.id];
                return (
                    <ResultBox
                        key={vector.id}
                        testID={`${ID}-${vector.id}`}
                        title={record ? `${vector.name}: ${VERDICT_TEXT[record.verdict]}` : vector.name}
                        result={record}
                        error={firstError(record)}
                    />
                );
            })}
        </>
    );
});

/* Component ==================================================================== */
class PostQuantumTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.PostQuantum;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    // the number of the run; a stop, and the end of the page, give it a new value: the run with the old value ends
    private runId = 0;

    constructor(props: Props) {
        super(props);
        this.state = { runs: RUN_CHOICES[0], fullResults: false, running: false, status: TEXT.idle, records: {} };
    }

    componentDidMount() {
        this.mounted = true;
        this.readCapabilities();
    }

    componentWillUnmount() {
        // ends the run: no call starts after the one that runs now, and nothing is written to the page
        this.mounted = false;
        this.runId += 1;
    }

    readCapabilities = async () => {
        // the module is looked up here, when the page is open: never at import
        const module = NativeModules.CryptoModule as unknown as Record<string, unknown> | undefined | null;
        let moduleNote: string | undefined;
        if (!module) moduleNote = TEXT.moduleAbsent;
        else if (typeof module.getCapabilities !== 'function') moduleNote = TEXT.primitivesAbsent;

        let capabilities: unknown;
        let capabilitiesError: unknown;
        try {
            capabilities = await CryptoPrimitives.getCapabilities();
        } catch (error) {
            capabilitiesError = error;
        }
        if (this.mounted) this.setState({ moduleNote, capabilities, capabilitiesError });
    };

    // shows the step on the page, and waits until it is on the page: the time of a call must not hold the
    // time that the page needs for its own text
    showProgress = (runId: number, text: string): Promise<void> =>
        new Promise((resolve) => {
            if (!this.mounted || runId !== this.runId) {
                resolve();
                return;
            }
            this.setState({ status: `${TEXT.running}: ${text}` }, resolve);
        });

    addRecord = (record: VectorRecord) => {
        if (!this.mounted) return;
        this.setState((state) => ({ records: { ...state.records, [record.id]: record } }));
    };

    run = async (groups: Group[]) => {
        const { running, runs, fullResults, records } = this.state;
        if (running || !this.mounted) return;

        this.runId += 1;
        const { runId } = this;
        const isStopped = () => !this.mounted || runId !== this.runId;

        // the old records of the groups of this run go away
        const kept = { ...records };
        groups.forEach((group) => group.vectors.forEach((vector) => delete kept[vector.id]));
        this.setState({ running: true, status: TEXT.running, records: kept });

        let finished = true;
        for (const group of groups) {
            finished = await runGroup(
                group,
                { runs, fullResults, isStopped, onProgress: (text) => this.showProgress(runId, text) },
                this.addRecord,
            );
            if (!finished) break;
        }
        if (this.mounted) this.setState({ running: false, status: finished ? TEXT.done : TEXT.stopped });
    };

    runAll = () => this.run(GROUPS);

    runOne = (group: Group) => this.run([group]);

    stop = () => {
        const { running } = this.state;
        if (!running) return;
        this.runId += 1;
        this.setState({ status: TEXT.stopping });
    };

    toggleFullResults = () => this.setState((state) => ({ fullResults: !state.fullResults }));

    render() {
        const { moduleNote, capabilities, capabilitiesError, runs, fullResults, running, status, records } = this.state;
        const all = GROUPS.flatMap((group) => group.vectors);
        const line = verdictLine(all, records);

        return (
            <FeatureTestScreen page={PAGE}>
                <Text style={styles.note}>{TEXT.intro}</Text>

                <Text style={styles.sectionTitle}>{TEXT.build}</Text>
                {!!moduleNote && (
                    <Text testID={`${ID}-module-note`} style={[styles.verdict, styles.verdictOther]}>
                        {moduleNote}
                    </Text>
                )}
                {buildLines(capabilities).map((item) => (
                    <Text key={item.id} testID={`${ID}-build-${item.id}`} selectable style={styles.line}>
                        {item.text}
                    </Text>
                ))}
                <View style={styles.buttonRow}>
                    <Button
                        roundedSmall
                        light
                        testID={`${ID}-capabilities-read`}
                        label={TEXT.readAgain}
                        onPress={this.readCapabilities}
                        style={styles.button}
                    />
                </View>
                <ResultBox
                    testID={`${ID}-capabilities`}
                    title="getCapabilities()"
                    result={capabilities}
                    error={capabilitiesError}
                />

                <Text style={styles.sectionTitle}>{TEXT.knownAnswers}</Text>
                <Text style={styles.note}>{TEXT.runsNote}</Text>
                <View style={styles.buttonRow}>
                    {RUN_CHOICES.map((choice) => (
                        <Button
                            key={choice}
                            roundedSmall
                            light={runs !== choice}
                            isSelected={runs === choice}
                            testID={`${ID}-runs-${choice}`}
                            label={`${choice} ×`}
                            isDisabled={running}
                            onPress={() => this.setState({ runs: choice })}
                            style={styles.button}
                        />
                    ))}
                    <Button
                        roundedSmall
                        light={!fullResults}
                        isSelected={fullResults}
                        testID={`${ID}-full-results`}
                        label={fullResults ? TEXT.fullOn : TEXT.fullOff}
                        isDisabled={running}
                        onPress={this.toggleFullResults}
                        style={styles.button}
                    />
                </View>
                <View style={styles.buttonRow}>
                    <Button
                        roundedSmall
                        testID={`${ID}-run-all`}
                        label={TEXT.runAll}
                        isDisabled={running}
                        onPress={this.runAll}
                        style={styles.button}
                    />
                    <Button
                        roundedSmall
                        secondary
                        testID={`${ID}-stop`}
                        label={TEXT.stop}
                        isDisabled={!running}
                        onPress={this.stop}
                        style={styles.button}
                    />
                </View>
                <Text testID={`${ID}-wait-note`} style={styles.note}>
                    {TEXT.waitNote}
                </Text>
                <Text testID={`${ID}-status`} style={styles.status}>
                    {status}
                </Text>
                <Text testID={`${ID}-verdict`} style={[styles.verdict, verdictStyle(line)]}>
                    {line}
                </Text>

                {GROUPS.map((group) => (
                    <GroupSection
                        key={group.id}
                        group={group}
                        records={records}
                        running={running}
                        onRun={this.runOne}
                    />
                ))}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default PostQuantumTestView;
