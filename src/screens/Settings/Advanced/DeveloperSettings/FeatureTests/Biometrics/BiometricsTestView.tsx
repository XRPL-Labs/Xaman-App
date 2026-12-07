/**
 * Feature test: Biometrics (issue #727)
 *
 * A tester can check the biometric prompt of the app on a phone with the store build: the sensor check and one
 * authentication, each with its raw result or its raw error (code, message, all fields), the error that the
 * code of the app gets, the time of the call, and a list of all tries that can be copied into the issue.
 *
 * Safety: the page calls only `isSensorAvailable` and `authenticate` of the biometric module (biometricCalls.ts).
 * It never calls `refreshAuthenticationKey`, never reads or changes a setting of the app (biometrics on or off,
 * the lock), and does nothing with the answer but show it. What the native side does for the two calls:
 * - Android: both read the state of the sensor and of the key of the module; `authenticate` shows a
 *   BiometricPrompt. No key is made, deleted or changed.
 * - iOS: `isSensorAvailable` makes the key of the module when it is missing (as each start of the app does);
 *   `authenticate` signs random bytes with that key (that is the prompt). No key is deleted or replaced.
 *
 * Nothing runs at import or at mount: each call starts with a tap. When the user leaves the page, a call that is
 * still on its way changes nothing on screen.
 */
import React, { Component } from 'react';
import { Platform, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';
import { GetDeviceBrand, GetDeviceOSVersion } from '@common/helpers/device';

import { Button } from '@components/General';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox, formatRaw } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { BiometricCalls } from './biometricCalls';
import { MAX_TRIES, NOT_IN_BUILD, PROMPT_REASON, RESOLVED_WITHOUT_VALUE, TEXTS } from './texts';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.Biometrics;
const ID = PAGE.viewTestID;

/* types ==================================================================== */
export interface Props {}

export type CallName = 'sensor' | 'authenticate';

interface CallState {
    running: boolean;
    /** the raw result of the last call; `undefined`: none */
    result?: unknown;
    /** the raw error of the last call; `undefined`: none */
    error?: unknown;
    /** how long the last call took */
    milliseconds?: number;
}

export interface Try {
    /** the time of the end of the call (ISO) */
    at: string;
    call: CallName;
    milliseconds: number;
    /** the raw result, or `undefined` */
    result?: unknown;
    /** the raw error, or `undefined` */
    error?: unknown;
}

export interface State {
    calls: Record<CallName, CallState>;
    tries: Try[];
    copied?: string;
}

const NO_CALL: CallState = { running: false };

const CALLS: Record<CallName, () => Promise<unknown>> = {
    sensor: BiometricCalls.isSensorAvailable,
    authenticate: BiometricCalls.authenticate,
};

/* Component ==================================================================== */
class BiometricsTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.Biometrics;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    // a call of this kind is on its way (set at once: a state is too late for two fast taps)
    private busy: Record<CallName, boolean> = { sensor: false, authenticate: false };

    constructor(props: Props) {
        super(props);

        this.state = {
            calls: { sensor: NO_CALL, authenticate: NO_CALL },
            tries: [],
            copied: undefined,
        };
    }

    componentDidMount() {
        // no call at mount: the sensor check of iOS can make the key of the module, so it waits for a tap
        this.mounted = true;
    }

    componentWillUnmount() {
        // the page started no listener and no timer; a call that is on its way must not set a state now.
        // A prompt that is still up ends with the page: the system ends it when the app leaves the front, and
        // the back button of the page can not be reached while it is up.
        this.mounted = false;
    }

    /**
     * Runs one call and keeps its raw result or raw error. One call of a kind at a time.
     */
    run = async (name: CallName) => {
        if (this.busy[name]) return;
        this.busy[name] = true;

        this.setCall(name, { running: true });
        const start = Date.now();

        let outcome: { result?: unknown; error?: unknown };
        try {
            const value = await CALLS[name]();
            outcome = { result: value === undefined ? RESOLVED_WITHOUT_VALUE : value };
        } catch (error: unknown) {
            // `undefined` is "no error" for the result box: a rejection without a value shows as text
            outcome = { error: error === undefined ? 'undefined' : error };
        }

        this.busy[name] = false;
        if (!this.mounted) return;

        const milliseconds = Date.now() - start;
        const entry: Try = { at: new Date().toISOString(), call: name, milliseconds, ...outcome };
        this.setState((state) => ({
            calls: { ...state.calls, [name]: { running: false, milliseconds, ...outcome } },
            tries: [...state.tries, entry].slice(-MAX_TRIES),
        }));
    };

    private setCall = (name: CallName, call: CallState) => {
        this.setState((state) => ({ calls: { ...state.calls, [name]: call } }));
    };

    checkSensor = () => this.run('sensor');

    authenticate = () => this.run('authenticate');

    private static isNotInBuild = (error: unknown) => (error as any)?.code === NOT_IN_BUILD;

    /** the outcome of a call in one line: the result, or the code of the error */
    private static outcomeText = ({ result, error }: { result?: unknown; error?: unknown }) => {
        if (error !== undefined) {
            const code = (error as any)?.code;
            return `${TEXTS.callRejected}: ${typeof code === 'string' ? code : formatRaw(error)}`;
        }
        return `${TEXTS.callResolved}: ${formatRaw(result)}`;
    };

    private callStatusText = (name: CallName) => {
        const { calls } = this.state;
        const { running, result, error, milliseconds } = calls[name];

        if (running) return TEXTS.callRunning;
        const time = typeof milliseconds === 'number' ? ` (${milliseconds} ms)` : '';
        if (error !== undefined && BiometricsTestView.isNotInBuild(error)) return `${TEXTS.callNotInBuild}${time}`;
        if (error !== undefined || result !== undefined) {
            return `${BiometricsTestView.outcomeText({ result, error })}${time}`;
        }
        return TEXTS.callNone;
    };

    private static systemText = () => `${Platform.OS} ${Platform.Version}`;

    private static deviceText = () => {
        try {
            return `${GetDeviceBrand()} (${GetDeviceOSVersion()})`;
        } catch {
            return TEXTS.unknownValue;
        }
    };

    private static tryLine = (entry: Try, index: number) =>
        `${index + 1}. ${entry.at} ${entry.call} ${entry.milliseconds} ms ${BiometricsTestView.outcomeText(entry)}`;

    /** the text for the issue: the phone, each call with its raw answer, and the list of tries */
    resultsText = (): string => {
        const { calls, tries } = this.state;
        const lines = [
            `Feature test: ${PAGE.title}`,
            `${TEXTS.system}: ${BiometricsTestView.systemText()}`,
            `${TEXTS.device}: ${BiometricsTestView.deviceText()}`,
            `${TEXTS.module}: ${BiometricCalls.inBuild() ? TEXTS.inThisBuild : TEXTS.notInThisBuild}`,
            `${TEXTS.reason}: ${PROMPT_REASON}`,
        ];
        (['sensor', 'authenticate'] as CallName[]).forEach((name) => {
            const { result, error, milliseconds } = calls[name];
            lines.push(
                '',
                `${name === 'sensor' ? TEXTS.sensorBox : TEXTS.authenticateBox}: ${this.callStatusText(name)}`,
            );
            if (result !== undefined) lines.push(`result: ${formatRaw(result)}`);
            if (error !== undefined) {
                lines.push(`raw error: ${formatRaw(error)}`);
                const appError = BiometricCalls.appError(error);
                if (appError) lines.push(`app gets: ${formatRaw(appError)}`);
            }
            if (milliseconds === undefined && result === undefined && error === undefined) lines.push('-');
        });
        lines.push('', `${TEXTS.triesTitle} (${tries.length}):`);
        tries.forEach((entry, index) => lines.push(BiometricsTestView.tryLine(entry, index)));
        return lines.join('\n');
    };

    copyResults = () => {
        try {
            Clipboard.setString(this.resultsText());
            this.setState({ copied: TEXTS.copied });
        } catch (error: any) {
            this.setState({ copied: `${TEXTS.copyFailed}: ${error?.message ?? error}` });
        }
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

    /** the raw answer of a call, and the error that the code of the app gets for it */
    renderBoxes = (name: CallName, title: string) => {
        const { calls } = this.state;
        const { result, error } = calls[name];
        const appError = error !== undefined ? BiometricCalls.appError(error) : undefined;

        return (
            <>
                <ResultBox testID={`${ID}-${name}-box`} title={title} result={result} error={error} />
                {appError && <ResultBox testID={`${ID}-${name}-app-box`} title={TEXTS.appBox} error={appError} />}
            </>
        );
    };

    renderTries = () => {
        const { tries, copied } = this.state;

        return (
            <>
                <Text style={styles.sectionTitle}>{TEXTS.triesTitle}</Text>
                <View style={styles.logBox}>
                    {tries.length === 0 ? (
                        <Text testID={`${ID}-tries-empty`} style={styles.logEmpty}>
                            {TEXTS.triesEmpty}
                        </Text>
                    ) : (
                        <Text testID={`${ID}-tries`} selectable style={styles.logText}>
                            {tries.map(BiometricsTestView.tryLine).join('\n')}
                        </Text>
                    )}
                </View>
                <Button
                    testID={`${ID}-copy-button`}
                    label={TEXTS.copy}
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

                <SettingsSection title={TEXTS.deviceTitle}>
                    <SettingsRow
                        label={TEXTS.system}
                        value={BiometricsTestView.systemText()}
                        valueTestID={`${ID}-system`}
                    />
                    <SettingsRow
                        label={TEXTS.device}
                        value={BiometricsTestView.deviceText()}
                        valueTestID={`${ID}-device`}
                    />
                    <SettingsRow
                        label={TEXTS.module}
                        value={BiometricCalls.inBuild() ? TEXTS.inThisBuild : TEXTS.notInThisBuild}
                        valueTestID={`${ID}-module`}
                    />
                </SettingsSection>

                <Text style={styles.sectionTitle}>{TEXTS.sensorTitle}</Text>
                {this.renderCall('sensor', TEXTS.sensor, this.checkSensor)}
                {this.renderBoxes('sensor', TEXTS.sensorBox)}

                <SettingsSection title={TEXTS.authenticateTitle}>
                    <SettingsRow
                        label={TEXTS.reason}
                        value={PROMPT_REASON}
                        valueTestID={`${ID}-reason`}
                        valueStyle={styles.mono}
                        selectableValue
                    />
                </SettingsSection>
                {this.renderCall('authenticate', TEXTS.authenticate, this.authenticate)}
                {this.renderBoxes('authenticate', TEXTS.authenticateBox)}

                {this.renderTries()}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default BiometricsTestView;
