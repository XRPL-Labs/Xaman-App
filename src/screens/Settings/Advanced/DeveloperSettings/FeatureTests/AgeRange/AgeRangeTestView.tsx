/**
 * Feature test: Age range (issue 745)
 *
 * A test page for the dormant age range module (docs/age-range.md, `src/common/libs/ageRange.ts`):
 * - the availability of the system age range service on this phone, with the raw values;
 * - one request for each tap on a request row, through the JS layer or directly to the native module, after
 *   a question of the app that says what the system can show and what stays after it (Cancel / Continue);
 * - the raw result and the raw error of each request, with the platform and the OS version.
 *
 * The page only shows the answer. It stores nothing (the answers are in the state of this screen and go
 * away with it), sends nothing to a server and changes no setting and no behaviour of the app.
 *
 * Rules of the Feature tests folder (README.md): nothing runs at import. The availability check runs
 * when the page opens (no sheet, no question, no network). A request never starts without a tap on a
 * request row and "Continue" in the question.
 */
import React, { Component } from 'react';
import { NativeModules, Platform, Text } from 'react-native';

import { AppScreens } from '@common/constants';
import { Prompt } from '@common/helpers/interface';
import { AGE_RANGE_DEFAULT_GATES, AgeRange, AgeRangeOptions, AgeRangeResult, isAtLeast } from '@common/libs/ageRange';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import {
    ADULT_AGE,
    AGE_PRESETS,
    IDS,
    MAX_ANSWERS,
    QUESTION,
    TEXTS,
    availabilityVerdict,
    requestQuestion,
} from './texts';
import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.AgeRange;

/* types ==================================================================== */
export interface Props {}

/** what one call gave: a result or an error, never both */
interface Outcome {
    result?: unknown;
    error?: unknown;
}

type Route = 'layer' | 'native';

interface RequestRecord extends Outcome {
    /** 1 for the first request after the page opens */
    id: number;
    route: Route;
    /** the call as text, with what the page gave to it */
    call: string;
    done: boolean;
    /** the time from the tap to the answer */
    ms?: number;
}

interface Availability {
    verdict: string;
    /** facts about the native module in this app binary */
    module?: unknown;
    native: Outcome;
    layer: Outcome;
}

export interface State {
    availability: Availability;
    presetId: string;
    requests: RequestRecord[];
}

/* helpers ==================================================================== */
// A result box takes `undefined` as "no value yet". A call that gave `undefined` shows a text for it.
const shown = (value: unknown): unknown => (value === undefined ? TEXTS.noValue : value);

// Looked up when the page needs it, never at import. A build without the module gives undefined.
const getNativeModule = (): any => NativeModules.AgeRangeModule;

/** The platform and the OS version as text. Android: the API level, and the release name when known. */
const platformText = (): string => {
    if (Platform.OS !== 'android') return `${Platform.OS} ${Platform.Version}`;
    let release = '';
    try {
        const value = (Platform.constants as { Release?: unknown } | undefined)?.Release;
        if (typeof value === 'string' && value.length > 0) release = ` (Android ${value})`;
    } catch {
        // no constants: the API level alone
    }
    return `android API ${Platform.Version}${release}`;
};

/** The first number of the OS version (iOS), or the API level (Android). */
const osMajor = (): number => parseInt(String(Platform.Version), 10);

/* Component ==================================================================== */
class AgeRangeTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.AgeRange;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    private lastRequestId = 0;
    private lastAvailabilityCheck = 0;

    constructor(props: Props) {
        super(props);

        this.state = {
            availability: { verdict: TEXTS.verdictChecking, native: {}, layer: {} },
            presetId: AGE_PRESETS[0].id,
            requests: [],
        };
    }

    componentDidMount() {
        this.mounted = true;
        // no sheet, no question to the user, no network: only "can this phone be asked"
        this.checkAvailability();
    }

    componentWillUnmount() {
        // The page started nothing that it can end: a request of the system has no cancel. An answer that
        // comes after this point is dropped, it is not kept anywhere.
        this.mounted = false;
    }

    /**
     * The availability: is the module in the build, what the native module says (raw), and what the JS
     * layer makes of it. Shows nothing to the user and never starts a request.
     */
    checkAvailability = async () => {
        this.lastAvailabilityCheck += 1;
        const check = this.lastAvailabilityCheck;

        let nativeModule: any;
        let moduleFacts: unknown;
        try {
            nativeModule = getNativeModule();
            moduleFacts = {
                inBuild: nativeModule !== undefined && nativeModule !== null,
                isAvailable: typeof nativeModule?.isAvailable,
                requestAgeRange: typeof nativeModule?.requestAgeRange,
            };
        } catch (error) {
            nativeModule = undefined;
            moduleFacts = { inBuild: false, lookUpError: error };
        }

        let native: Outcome;
        let nativeFailed = false;
        if (typeof nativeModule?.isAvailable === 'function') {
            try {
                native = { result: shown(await nativeModule.isAvailable()) };
            } catch (error) {
                nativeFailed = true;
                native = { error: shown(error) };
            }
        } else {
            native = { error: TEXTS.notCalled };
        }

        let layer: Outcome;
        try {
            layer = { result: shown(await AgeRange.isAvailable()) };
        } catch (error) {
            layer = { error: shown(error) };
        }

        // the page is gone, or a later check has started
        if (!this.mounted || check !== this.lastAvailabilityCheck) return;

        this.setState({
            availability: {
                verdict: availabilityVerdict({
                    moduleInBuild: typeof nativeModule?.isAvailable === 'function',
                    nativeValue: native.result,
                    nativeFailed,
                    os: Platform.OS,
                    osMajor: osMajor(),
                }),
                module: moduleFacts,
                native,
                layer,
            },
        });
    };

    selectPreset = (presetId: string) => {
        this.setState({ presetId });
    };

    /**
     * A tap on a request row: the question first. A request can have effects outside the app (the store
     * account keeps the choice; on iOS the first "Continue" of the system turns a setting of the Apple
     * Account on), so the user reads what and why before the system flow starts.
     *
     * Only "Continue" starts the request. "Cancel", and a dialog that goes because the app locks, start
     * nothing: no native call. `Prompt` is the dialog helper of the app, so the rules of the lock screen hold.
     */
    askBeforeRequest = (route: Route) => {
        const { title, message } = requestQuestion(Platform.OS, osMajor());
        Prompt(
            title,
            message,
            [
                { text: QUESTION.cancel, style: 'cancel' },
                {
                    text: QUESTION.continue,
                    onPress: () => {
                        // the page is gone: nothing can show the answer, so no request
                        if (this.mounted) this.startRequest(route);
                    },
                },
            ],
            { type: 'default' },
        );
    };

    /** One "Continue" = one call of this function = one request. */
    private startRequest = (route: Route) => {
        const { presetId } = this.state;
        const preset = AGE_PRESETS.find((item) => item.id === presetId) ?? AGE_PRESETS[0];

        let call: string;
        let work: () => Promise<Outcome>;

        if (route === 'layer') {
            // no ages: the layer uses its default
            const options: AgeRangeOptions | undefined = preset.ageGates
                ? { ageGates: [...preset.ageGates] }
                : undefined;
            call = `AgeRange.requestAgeRange(${options ? JSON.stringify(options) : ''})`;
            work = async () => ({ result: await AgeRange.requestAgeRange(options) });
        } else {
            // the same argument that the layer gives to the native module; the layer does not check it here
            const options = { ageGates: [...(preset.ageGates ?? AGE_RANGE_DEFAULT_GATES)] };
            call = `AgeRangeModule.requestAgeRange(${JSON.stringify(options)})`;
            work = async () => {
                const nativeModule = getNativeModule();
                if (typeof nativeModule?.requestAgeRange !== 'function') {
                    // no call: the box shows why
                    return { error: TEXTS.notCalled };
                }
                return { result: await nativeModule.requestAgeRange(options) };
            };
        }

        this.lastRequestId += 1;
        const id = this.lastRequestId;

        this.setState(({ requests }) => ({ requests: [{ id, route, call, done: false }, ...requests] }));
        this.runRequest(id, work);
    };

    private runRequest = async (id: number, work: () => Promise<Outcome>) => {
        const startedAt = Date.now();

        let outcome: Outcome;
        try {
            const given = await work();
            outcome = 'error' in given ? { error: shown(given.error) } : { result: shown(given.result) };
        } catch (error) {
            outcome = { error: shown(error) };
        }

        if (!this.mounted) return;

        const ms = Date.now() - startedAt;
        this.setState(({ requests }) => {
            let answers = 0;
            return {
                requests: requests
                    .map((request) => (request.id === id ? { ...request, ...outcome, done: true, ms } : request))
                    // newest first: the oldest answers go when there are too many; an open request stays
                    .filter((request) => {
                        if (!request.done) return true;
                        answers += 1;
                        return answers <= MAX_ANSWERS;
                    }),
            };
        });
    };

    clearAnswers = () => {
        this.setState(({ requests }) => ({ requests: requests.filter((request) => !request.done) }));
    };

    renderRequest = (request: RequestRecord) => {
        const facts = [platformText()];
        if (!request.done) {
            facts.push(TEXTS.waiting);
        } else {
            facts.push(TEXTS.answerAfter(request.ms ?? 0));
            if (request.route === 'layer' && request.error === undefined) {
                facts.push(TEXTS.adult(isAtLeast(request.result as AgeRangeResult, ADULT_AGE)));
            }
        }

        return (
            <React.Fragment key={request.id}>
                <ResultBox
                    testID={IDS.requestBox(request.id)}
                    title={TEXTS.requestTitle(
                        request.id,
                        request.route === 'layer' ? TEXTS.routeLayer : TEXTS.routeNative,
                        request.call,
                    )}
                    result={request.result}
                    error={request.error}
                />
                <Text testID={IDS.requestFacts(request.id)} selectable style={styles.facts}>
                    {facts.join(' · ')}
                </Text>
            </React.Fragment>
        );
    };

    render() {
        const { availability, presetId, requests } = this.state;
        const open = requests.filter((request) => !request.done).length;

        return (
            <FeatureTestScreen page={PAGE}>
                <Text testID={IDS.note} style={styles.note}>
                    {TEXTS.note}
                </Text>
                <Text testID={IDS.effects} selectable style={styles.note}>
                    {requestQuestion(Platform.OS, osMajor()).message}
                </Text>

                <SettingsSection title={TEXTS.sectionPhone}>
                    <SettingsRow
                        label={TEXTS.platform}
                        value={platformText()}
                        valueTestID={IDS.platform}
                        selectableValue
                    />
                </SettingsSection>

                <SettingsSection title={TEXTS.sectionAvailability} footer={TEXTS.availabilityFooter}>
                    <SettingsRow
                        testID={IDS.availabilityButton}
                        label={TEXTS.checkAgain}
                        onPress={() => {
                            this.checkAvailability();
                        }}
                    />
                </SettingsSection>
                <Text testID={IDS.verdict} selectable style={styles.verdict}>
                    {availability.verdict}
                </Text>
                <ResultBox testID={IDS.moduleBox} title={TEXTS.moduleBox} result={availability.module} />
                <ResultBox
                    testID={IDS.nativeAvailableBox}
                    title={TEXTS.nativeAvailableBox}
                    result={availability.native.result}
                    error={availability.native.error}
                />
                <ResultBox
                    testID={IDS.layerAvailableBox}
                    title={TEXTS.layerAvailableBox}
                    result={availability.layer.result}
                    error={availability.layer.error}
                />

                <SettingsSection title={TEXTS.sectionAges} footer={TEXTS.agesFooter}>
                    {AGE_PRESETS.map((preset) => (
                        <SettingsRow
                            key={preset.id}
                            testID={IDS.agesRow(preset.id)}
                            label={preset.label}
                            value={preset.id === presetId ? TEXTS.selected : undefined}
                            valueTestID={`${IDS.agesRow(preset.id)}-selected`}
                            onPress={() => this.selectPreset(preset.id)}
                        />
                    ))}
                </SettingsSection>

                <SettingsSection title={TEXTS.sectionRequest} footer={TEXTS.requestFooter}>
                    <SettingsRow
                        testID={IDS.requestLayerButton}
                        label={TEXTS.requestLayer}
                        onPress={() => this.askBeforeRequest('layer')}
                    />
                    <SettingsRow
                        testID={IDS.requestNativeButton}
                        label={TEXTS.requestNative}
                        onPress={() => this.askBeforeRequest('native')}
                    />
                    <SettingsRow testID={IDS.clearButton} label={TEXTS.clear} onPress={this.clearAnswers} />
                </SettingsSection>

                <Text testID={IDS.openCount} style={styles.line}>
                    {TEXTS.openCount(open)}
                </Text>

                <Text accessibilityRole="header" style={styles.title}>
                    {TEXTS.sectionAnswers}
                </Text>
                {requests.length === 0 && (
                    <Text testID={IDS.noRequestYet} style={styles.line}>
                        {TEXTS.noRequestYet}
                    </Text>
                )}
                {requests.map(this.renderRequest)}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default AgeRangeTestView;
