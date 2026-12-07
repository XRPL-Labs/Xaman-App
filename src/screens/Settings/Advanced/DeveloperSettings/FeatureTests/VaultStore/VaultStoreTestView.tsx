/**
 * Feature test: Vault store (issue 745)
 *
 * A tester can check the vault store (docs/vault-store.md) on a store build: the support values of the store on
 * this phone, and one test entry that can be made, checked, read (with the authentication prompt of the system)
 * and deleted. Each call shows its raw result and its raw error.
 *
 * Safety: the page works on ONE entry with a fixed name and a fixed value that is not a secret (constants.ts).
 * All calls are in testEntry.ts: they go through the JS layer of the store, never to the native module, and no
 * call takes a name from this view. The page never reads, lists, changes or deletes another entry, a vault of
 * an account, the storage key or the passcode.
 *
 * Nothing runs at import. At mount the page reads the support values only (no item is touched). The test entry
 * stays on the phone until the tester deletes it ("Delete test entry" is always there); the wipe of the app
 * removes it too. When the user leaves the page, a call that is still on its way changes nothing on screen.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { AppScreens } from '@common/constants';

import { Button, Switch } from '@components/General';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { RESOLVED_WITHOUT_VALUE, TEST_ENTRY_NAME, TEST_ENTRY_VALUE, TEXTS } from './constants';
import { TestEntry } from './testEntry';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.VaultStore;
const ID = PAGE.viewTestID;

/* types ==================================================================== */
export interface Props {}

type CallName = 'info' | 'create' | 'exists' | 'read' | 'remove';

interface CallState {
    running: boolean;
    /** the raw result of the last call; `undefined`: none */
    result?: unknown;
    /** the raw error of the last call; `undefined`: none */
    error?: unknown;
    /** how long the last call took */
    milliseconds?: number;
}

type EntryState = 'unknown' | 'present' | 'absent';
type ReadVerdict = 'matches' | 'doesNotMatch' | 'noEntry';

export interface State {
    calls: Record<CallName, CallState>;
    requireAuthentication: boolean;
    entry: EntryState;
    readVerdict?: ReadVerdict;
}

const NO_CALL: CallState = { running: false };

/* Component ==================================================================== */
class VaultStoreTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.VaultStore;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    // a call of this kind is on its way (set at once: a state is too late for two fast taps)
    private busy: Record<CallName, boolean> = { info: false, create: false, exists: false, read: false, remove: false };
    // the number of the newest call of each kind: an older call that ends later does not show
    private newest: Record<CallName, number> = { info: 0, create: 0, exists: 0, read: 0, remove: 0 };

    constructor(props: Props) {
        super(props);

        this.state = {
            calls: { info: NO_CALL, create: NO_CALL, exists: NO_CALL, read: NO_CALL, remove: NO_CALL },
            requireAuthentication: true,
            entry: 'unknown',
            readVerdict: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;
        // the support values only: this reads no item, and asks for nothing
        this.readInfo();
    }

    componentWillUnmount() {
        // the page started no session and no listener; a call that is on its way must not set a state now
        this.mounted = false;
    }

    /**
     * Runs one call and keeps its raw result or raw error for the result box.
     * One call of a kind at a time, but the delete always runs: it must work whatever the other calls do.
     */
    private run = async <T,>(name: CallName, call: () => Promise<T>, onResult?: (value: T) => Partial<State>) => {
        if (this.busy[name] && name !== 'remove') return;

        this.busy[name] = true;
        this.newest[name] += 1;
        const number = this.newest[name];
        const isNewest = () => this.mounted && this.newest[name] === number;

        this.setCall(name, { running: true });
        const start = Date.now();

        let value: T;
        try {
            value = await call();
        } catch (error: unknown) {
            if (this.newest[name] === number) this.busy[name] = false;
            if (isNewest()) {
                // `undefined` is "no error" for the result box: a rejection without a value shows as text
                this.setCall(name, {
                    running: false,
                    error: error === undefined ? 'undefined' : error,
                    milliseconds: Date.now() - start,
                });
            }
            return;
        }

        if (this.newest[name] === number) this.busy[name] = false;
        if (isNewest()) {
            this.setCall(
                name,
                {
                    running: false,
                    result: value === undefined ? RESOLVED_WITHOUT_VALUE : value,
                    milliseconds: Date.now() - start,
                },
                onResult ? onResult(value) : undefined,
            );
        }
    };

    private setCall = (name: CallName, call: CallState, more?: Partial<State>) => {
        this.setState((state) => ({ ...state, ...more, calls: { ...state.calls, [name]: call } }));
    };

    readInfo = () => this.run('info', TestEntry.info);

    createEntry = () => {
        const { requireAuthentication } = this.state;
        return this.run(
            'create',
            () => TestEntry.create(requireAuthentication),
            () => ({ entry: 'present' }),
        );
    };

    checkEntry = () =>
        this.run('exists', TestEntry.exists, (exists) =>
            typeof exists === 'boolean' ? { entry: exists ? 'present' : 'absent' } : {},
        );

    readEntry = () => {
        // the verdict belongs to one read: no verdict of a read before shows next to a new error
        this.setState({ readVerdict: undefined });
        return this.run('read', TestEntry.read, (value) => {
            if (value === null) return { entry: 'absent', readVerdict: 'noEntry' };
            return { entry: 'present', readVerdict: value === TEST_ENTRY_VALUE ? 'matches' : 'doesNotMatch' };
        });
    };

    deleteEntry = () => this.run('remove', TestEntry.remove, () => ({ entry: 'absent', readVerdict: undefined }));

    onRequireAuthenticationChange = (value: boolean) => {
        this.setState({ requireAuthentication: value });
    };

    /** the facts of the last `getInfo`, when it gave an object */
    private info = (): Record<string, any> | undefined => {
        const { calls } = this.state;
        const { result } = calls.info;
        return result && typeof result === 'object' ? (result as Record<string, any>) : undefined;
    };

    private static isNotSupported = (error: unknown) => (error as any)?.code === 'NOT_SUPPORTED';

    private static yesNo = (value: unknown) => {
        if (typeof value !== 'boolean') return TEXTS.unknownValue;
        return value ? TEXTS.yes : TEXTS.no;
    };

    private static text = (value: unknown) =>
        typeof value === 'string' || typeof value === 'number' ? `${value}` : TEXTS.unknownValue;

    private storeFunctionsText = () => {
        const { calls } = this.state;
        const { running, result, error } = calls.info;

        if (running) return TEXTS.reading;
        if (error !== undefined) return VaultStoreTestView.isNotSupported(error) ? TEXTS.notInThisBuild : TEXTS.failed;
        if (result !== undefined) return TEXTS.inThisBuild;
        return TEXTS.notRead;
    };

    private callStatusText = (name: CallName) => {
        const { calls } = this.state;
        const { running, result, error, milliseconds } = calls[name];

        if (running) return TEXTS.callRunning;
        const time = typeof milliseconds === 'number' ? ` (${milliseconds} ms)` : '';
        if (error !== undefined) {
            const status = VaultStoreTestView.isNotSupported(error) ? TEXTS.callNotSupported : TEXTS.callRejected;
            return `${status}${time}`;
        }
        if (result !== undefined) return `${TEXTS.callResolved}${time}`;
        return TEXTS.callNone;
    };

    private entryStateText = () => {
        const { entry } = this.state;

        if (entry === 'present') return TEXTS.entryPresent;
        if (entry === 'absent') return TEXTS.entryAbsent;
        return TEXTS.entryUnknown;
    };

    private readVerdictText = () => {
        const { readVerdict } = this.state;

        if (readVerdict === 'matches') return TEXTS.matches;
        if (readVerdict === 'doesNotMatch') return TEXTS.doesNotMatch;
        if (readVerdict === 'noEntry') return TEXTS.noEntry;
        return TEXTS.unknownValue;
    };

    renderSupport = () => {
        const { calls } = this.state;
        const info = this.info();
        const hardwareKeys = info && typeof info.hardwareKeys === 'object' ? info.hardwareKeys : undefined;

        const system = info
            ? [
                  VaultStoreTestView.text(info.platform),
                  VaultStoreTestView.text(info.osVersion),
                  typeof info.osApiLevel === 'number' ? `(API ${info.osApiLevel})` : '',
              ]
                  .join(' ')
                  .trim()
            : TEXTS.unknownValue;
        const limits = info
            ? `${VaultStoreTestView.text(info.maxKeyLength)} / ${VaultStoreTestView.text(info.maxValueBytes)} bytes`
            : TEXTS.unknownValue;
        const keys = hardwareKeys
            ? [
                  VaultStoreTestView.yesNo(hardwareKeys.available),
                  VaultStoreTestView.text(hardwareKeys.hardware),
                  Array.isArray(hardwareKeys.purposes) ? hardwareKeys.purposes.join(' + ') : '',
              ]
                  .filter((part) => part !== '')
                  .join(', ')
            : TEXTS.unknownValue;

        return (
            <>
                <SettingsSection title={TEXTS.supportTitle}>
                    <SettingsRow
                        label={TEXTS.storeFunctions}
                        value={this.storeFunctionsText()}
                        valueTestID={`${ID}-support-store`}
                    />
                    <SettingsRow label={TEXTS.system} value={system} valueTestID={`${ID}-support-system`} />
                    <SettingsRow
                        label={TEXTS.screenLock}
                        value={VaultStoreTestView.yesNo(info?.authentication)}
                        valueTestID={`${ID}-support-authentication`}
                    />
                    {typeof info?.authenticationValiditySeconds === 'number' && (
                        <SettingsRow
                            label={TEXTS.readWithoutPrompt}
                            value={`${info.authenticationValiditySeconds} s`}
                            valueTestID={`${ID}-support-validity`}
                        />
                    )}
                    <SettingsRow label={TEXTS.limits} value={limits} valueTestID={`${ID}-support-limits`} />
                    <SettingsRow label={TEXTS.hardwareKeys} value={keys} valueTestID={`${ID}-support-hardware-keys`} />
                    <SettingsRow
                        label={TEXTS.wipePending}
                        value={VaultStoreTestView.yesNo(info?.clearPending ?? (info ? false : undefined))}
                        valueTestID={`${ID}-support-clear-pending`}
                    />
                </SettingsSection>
                {info?.authentication === false && (
                    <Text testID={`${ID}-no-screen-lock`} style={styles.warning}>
                        {TEXTS.noScreenLock}
                    </Text>
                )}
                {this.renderCall('info', TEXTS.supportRead, this.readInfo)}
                <ResultBox
                    testID={`${ID}-info-box`}
                    title={TEXTS.infoBox}
                    result={calls.info.result}
                    error={calls.info.error}
                />
            </>
        );
    };

    /** the button of a call and the line that says how its last call ended */
    renderCall = (name: CallName, label: string, onPress: () => void, alwaysEnabled = false) => {
        const { calls } = this.state;

        return (
            <View>
                <Button
                    testID={`${ID}-${name}-button`}
                    label={label}
                    onPress={onPress}
                    isDisabled={!alwaysEnabled && calls[name].running}
                    style={styles.button}
                    secondary={name !== 'remove'}
                    roundedSmallBlock
                />
                <Text testID={`${ID}-${name}-status`} style={styles.status}>
                    {this.callStatusText(name)}
                </Text>
            </View>
        );
    };

    renderEntry = () => {
        const { calls, requireAuthentication } = this.state;

        return (
            <>
                <SettingsSection title={TEXTS.entryTitle} footer={TEXTS.requireAuthenticationFooter}>
                    <SettingsRow
                        label={TEXTS.entryName}
                        value={TEST_ENTRY_NAME}
                        valueTestID={`${ID}-entry-name`}
                        valueStyle={styles.mono}
                        selectableValue
                    />
                    <SettingsRow
                        label={TEXTS.entryValue}
                        value={TEST_ENTRY_VALUE}
                        valueTestID={`${ID}-entry-value`}
                        valueStyle={styles.mono}
                        selectableValue
                    />
                    <SettingsRow
                        label={TEXTS.entryState}
                        value={this.entryStateText()}
                        valueTestID={`${ID}-entry-state`}
                    />
                    <SettingsRow label={TEXTS.requireAuthentication}>
                        <Switch
                            testID={`${ID}-require-authentication-switch`}
                            checked={requireAuthentication}
                            onChange={this.onRequireAuthenticationChange}
                        />
                    </SettingsRow>
                </SettingsSection>

                {this.renderCall('create', TEXTS.create, this.createEntry)}
                <ResultBox
                    testID={`${ID}-create-box`}
                    title={TEXTS.createBox}
                    result={calls.create.result}
                    error={calls.create.error}
                />

                {this.renderCall('exists', TEXTS.exists, this.checkEntry)}
                <ResultBox
                    testID={`${ID}-exists-box`}
                    title={TEXTS.existsBox}
                    result={calls.exists.result}
                    error={calls.exists.error}
                />

                {this.renderCall('read', TEXTS.read, this.readEntry)}
                <SettingsSection>
                    <SettingsRow
                        label={TEXTS.readVerdict}
                        value={this.readVerdictText()}
                        valueTestID={`${ID}-read-verdict`}
                    />
                </SettingsSection>
                <ResultBox
                    testID={`${ID}-read-box`}
                    title={TEXTS.readBox}
                    result={calls.read.result}
                    error={calls.read.error}
                />

                {this.renderCall('remove', TEXTS.remove, this.deleteEntry, true)}
                <ResultBox
                    testID={`${ID}-remove-box`}
                    title={TEXTS.removeBox}
                    result={calls.remove.result}
                    error={calls.remove.error}
                />
            </>
        );
    };

    render() {
        return (
            <FeatureTestScreen page={PAGE}>
                <Text testID={`${ID}-note`} style={styles.note}>
                    {TEXTS.note}
                </Text>
                {this.renderSupport()}
                {this.renderEntry()}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default VaultStoreTestView;
