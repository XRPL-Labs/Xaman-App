/**
 * Feature test: Vault store (issue 745)
 *
 * A tester can check the vault store (docs/vault-store.md) on a store build: the support values of the store on
 * this phone, one test entry that can be made, checked, read (with the authentication prompt of the system)
 * and deleted, two test hardware keys (sign, key agreement) whose results JavaScript checks, and the prompt
 * checks of issue 615 (reads at the same time, the prompt of the store and the prompt of the biometric module
 * in both orders). Each call shows its raw result and its raw error. "How to check" at the top has one line
 * per open row of issue 615.
 *
 * Safety: the page works on ONE entry and TWO keys with fixed names (constants.ts). All store calls are in
 * testEntry.ts: they go through the JS layer of the store, never to the native module, and no call takes a name
 * from this view. The page never reads, lists, changes or deletes another entry or key, a vault of an account,
 * the storage key or the passcode. The biometric prompt (biometricPrompt.ts) only answers: it unlocks nothing.
 *
 * Nothing runs at import. At mount the page reads the support values only (no item is touched). The test data
 * stays on the phone until the tester removes it ("Remove test data" is always there); the wipe of the app
 * removes it too. When the user leaves the page, a call that is still on its way changes nothing on screen, and
 * a second call of "one after the other" that did not start yet does not start.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { AppScreens } from '@common/constants';

import { Button, Switch } from '@components/General';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import {
    AGREEMENT_PEER_NUMBER,
    HOW_TO_CHECK,
    READS_AT_ONCE,
    RESOLVED_WITHOUT_VALUE,
    SECOND_CALL_AFTER_MS,
    SIGN_MESSAGE,
    TEST_ENTRY_NAME,
    TEST_ENTRY_VALUE,
    TEST_KEY_IDS,
    TestKeyPurpose,
    TEXTS,
} from './constants';
import { BiometricPrompt } from './biometricPrompt';
import { asciiBytes, hexOf, publicKeyOf, sharedSecretOf, verifySignature } from './p256';
import { TestEntry, TestKeys } from './testEntry';
import { OneAfterTheOther, runOneAfterTheOther, runTogether, TimedGroup } from './timing';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.VaultStore;
const ID = PAGE.viewTestID;

const CALL_NAMES = [
    'info',
    'create',
    'exists',
    'read',
    'remove',
    'keySignCreate',
    'keySignInfo',
    'keySignUse',
    'keyAgreementCreate',
    'keyAgreementInfo',
    'keyAgreementUse',
    'keysDelete',
    'cleanup',
] as const;

// these always run, whatever the other calls do: the test data must be removable at any time
const ALWAYS_RUN: CallName[] = ['remove', 'keysDelete', 'cleanup'];

const GROUP_NAMES = ['readAtOnce', 'storeThenBiometric', 'biometricThenStore'] as const;

/* types ==================================================================== */
export interface Props {}

type CallName = (typeof CALL_NAMES)[number];
type GroupName = (typeof GROUP_NAMES)[number];

interface CallState {
    running: boolean;
    /** the raw result of the last call; `undefined`: none */
    result?: unknown;
    /** the raw error of the last call; `undefined`: none */
    error?: unknown;
    /** how long the last call took */
    milliseconds?: number;
}

interface GroupState {
    running: boolean;
    group?: TimedGroup | OneAfterTheOther;
}

type EntryState = 'unknown' | 'present' | 'absent';
type ReadVerdict = 'matches' | 'doesNotMatch' | 'noEntry';
type KeyVerdict = 'good' | 'bad' | 'noKey';

export interface State {
    calls: Record<CallName, CallState>;
    groups: Record<GroupName, GroupState>;
    requireAuthentication: boolean;
    keyRequireAuthentication: boolean;
    entry: EntryState;
    readVerdict?: ReadVerdict;
    keyHardware: Partial<Record<TestKeyPurpose, string>>;
    signVerdict?: KeyVerdict;
    agreementVerdict?: KeyVerdict;
}

const NO_CALL: CallState = { running: false };
const NO_GROUP: GroupState = { running: false };

const allCalls = <T,>(value: T) => Object.fromEntries(CALL_NAMES.map((name) => [name, value])) as Record<CallName, T>;
const allGroups = <T,>(value: T) =>
    Object.fromEntries(GROUP_NAMES.map((name) => [name, value])) as Record<GroupName, T>;

/** the labels of the calls of each group, in the order of their start */
const GROUP_CALLS: Record<GroupName, string[]> = {
    readAtOnce: Array.from({ length: READS_AT_ONCE }, (_, index) => `${TEXTS.readAtOnceBox} ${index + 1}`),
    storeThenBiometric: [TEXTS.storeRead, TEXTS.biometricPrompt],
    biometricThenStore: [TEXTS.biometricPrompt, TEXTS.storeRead],
};

/** the value of a part of a multi-part call (delete of the keys, remove of the test data) */
type Part = { result?: unknown; error?: unknown };

const part = async (call: () => Promise<unknown>): Promise<Part> => {
    try {
        return { result: await call() };
    } catch (error: unknown) {
        return { error: error === undefined ? 'undefined' : error };
    }
};

/** the `hardware` value of a key info, or the text for "no key" */
const hardwareOf = (info: unknown): string | undefined => {
    if (info === null) return TEXTS.noKey;
    if (info && typeof info === 'object' && typeof (info as any).hardware === 'string') return (info as any).hardware;
    return undefined;
};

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
    private busy = allCalls(false);
    // the number of the newest call of each kind: an older call that ends later does not show
    private newest = allCalls(0);
    private groupBusy = allGroups(false);
    // the waits of "one after the other": ended (with false) when the page closes
    private waits = new Set<{ timer: ReturnType<typeof setTimeout>; done: (goOn: boolean) => void }>();

    constructor(props: Props) {
        super(props);

        this.state = {
            calls: allCalls(NO_CALL),
            groups: allGroups(NO_GROUP),
            requireAuthentication: true,
            keyRequireAuthentication: true,
            entry: 'unknown',
            readVerdict: undefined,
            keyHardware: {},
            signVerdict: undefined,
            agreementVerdict: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;
        // the support values only: this reads no item, and asks for nothing
        this.readInfo();
    }

    componentWillUnmount() {
        // the page started no session and no listener; a call that is on its way must not set a state now,
        // and the second call of "one after the other" must not start
        this.mounted = false;
        this.waits.forEach((wait) => {
            clearTimeout(wait.timer);
            wait.done(false);
        });
        this.waits.clear();
    }

    /**
     * Runs one call and keeps its raw result or raw error for the result box.
     * One call of a kind at a time, but the removes always run: they must work whatever the other calls do.
     */
    private run = async <T,>(name: CallName, call: () => Promise<T>, onResult?: (value: T) => Partial<State>) => {
        if (this.busy[name] && ALWAYS_RUN.indexOf(name) === -1) return;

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

    /** Runs a group of calls (at once, or one after the other); one group of a kind at a time. */
    private runGroup = async (name: GroupName, work: () => Promise<TimedGroup | OneAfterTheOther>) => {
        if (this.groupBusy[name]) return;
        this.groupBusy[name] = true;
        this.setGroup(name, { running: true });
        const group = await work();
        this.groupBusy[name] = false;
        if (this.mounted) this.setGroup(name, { running: false, group });
    };

    private setGroup = (name: GroupName, group: GroupState) => {
        this.setState((state) => ({ ...state, groups: { ...state.groups, [name]: group } }));
    };

    /** a wait of the page: true after the time, false when the page closed */
    private pageWait = (ms: number): Promise<boolean> =>
        new Promise((resolve) => {
            if (!this.mounted) {
                resolve(false);
                return;
            }
            const wait = {
                timer: setTimeout(() => {
                    this.waits.delete(wait);
                    resolve(this.mounted);
                }, ms),
                done: resolve,
            };
            this.waits.add(wait);
        });

    /* the test entry ==================================================================== */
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

    /* the prompt checks ==================================================================== */
    readAtOnce = () =>
        this.runGroup('readAtOnce', () =>
            runTogether(GROUP_CALLS.readAtOnce.map((label) => ({ label, call: () => TestEntry.read() }))),
        );

    storeThenBiometric = () =>
        this.runGroup('storeThenBiometric', () =>
            runOneAfterTheOther(
                { label: TEXTS.storeRead, call: () => TestEntry.read() },
                { label: TEXTS.biometricPrompt, call: () => BiometricPrompt.authenticate() },
                SECOND_CALL_AFTER_MS,
                this.pageWait,
            ),
        );

    biometricThenStore = () =>
        this.runGroup('biometricThenStore', () =>
            runOneAfterTheOther(
                { label: TEXTS.biometricPrompt, call: () => BiometricPrompt.authenticate() },
                { label: TEXTS.storeRead, call: () => TestEntry.read() },
                SECOND_CALL_AFTER_MS,
                this.pageWait,
            ),
        );

    /* the test keys ==================================================================== */
    onKeyRequireAuthenticationChange = (value: boolean) => {
        this.setState({ keyRequireAuthentication: value });
    };

    private keyHardware = (purpose: TestKeyPurpose, info: unknown): Partial<State> => {
        const { keyHardware } = this.state;
        return { keyHardware: { ...keyHardware, [purpose]: hardwareOf(info) } };
    };

    createKey = (purpose: TestKeyPurpose) => {
        const { keyRequireAuthentication } = this.state;
        return this.run(
            purpose === 'sign' ? 'keySignCreate' : 'keyAgreementCreate',
            () => TestKeys.create(purpose, keyRequireAuthentication),
            (info) => this.keyHardware(purpose, info),
        );
    };

    keyInfo = (purpose: TestKeyPurpose) =>
        this.run(
            purpose === 'sign' ? 'keySignInfo' : 'keyAgreementInfo',
            () => TestKeys.info(purpose),
            (info) => this.keyHardware(purpose, info),
        );

    /** signs the fixed message with the test key, and checks the signature with its public key in JavaScript */
    signAndCheck = () => {
        this.setState({ signVerdict: undefined });
        return this.run(
            'keySignUse',
            async () => {
                const info = await TestKeys.info('sign');
                if (!info) return { keyInfo: info, check: TEXTS.noKey };
                const messageHex = hexOf(asciiBytes(SIGN_MESSAGE));
                const signature = await TestKeys.sign(messageHex);
                let check: unknown;
                try {
                    check = verifySignature(info.publicKey, messageHex, signature) ? TEXTS.valid : TEXTS.notValid;
                } catch (error: unknown) {
                    check = { notValid: error };
                }
                return { message: SIGN_MESSAGE, messageHex, publicKey: info.publicKey, signature, check };
            },
            (value) => ({
                signVerdict: value.check === TEXTS.noKey ? 'noKey' : value.check === TEXTS.valid ? 'good' : 'bad',
            }),
        );
    };

    /** key agreement of the test key with a fixed public key, and the same value calculated in JavaScript */
    agreeAndCheck = () => {
        this.setState({ agreementVerdict: undefined });
        return this.run(
            'keyAgreementUse',
            async () => {
                const info = await TestKeys.info('keyAgreement');
                if (!info) return { keyInfo: info, check: TEXTS.noKey };
                const otherPublicKey = publicKeyOf(AGREEMENT_PEER_NUMBER);
                const hardwareValue = await TestKeys.agree(otherPublicKey);
                let javaScriptValue: unknown;
                let check = TEXTS.otherValue;
                try {
                    javaScriptValue = sharedSecretOf(AGREEMENT_PEER_NUMBER, info.publicKey);
                    if (typeof hardwareValue === 'string' && hardwareValue.toLowerCase() === javaScriptValue) {
                        check = TEXTS.sameValue;
                    }
                } catch (error: unknown) {
                    javaScriptValue = error;
                }
                return { publicKey: info.publicKey, otherPublicKey, hardwareValue, javaScriptValue, check };
            },
            (value) => ({
                agreementVerdict:
                    value.check === TEXTS.noKey ? 'noKey' : value.check === TEXTS.sameValue ? 'good' : 'bad',
            }),
        );
    };

    /** deletes both test keys; rejects (with the answer of each) when one delete failed */
    deleteKeys = () =>
        this.run(
            'keysDelete',
            async () => {
                const out = { sign: await part(() => TestKeys.remove('sign')) } as Record<string, Part>;
                out.keyAgreement = await part(() => TestKeys.remove('keyAgreement'));
                if (Object.values(out).some((value) => 'error' in value)) throw out;
                return out;
            },
            () => ({ keyHardware: {}, signVerdict: undefined, agreementVerdict: undefined }),
        );

    /** removes all test data of the page: the test entry and both test keys */
    removeTestData = () =>
        this.run(
            'cleanup',
            async () => {
                const out = { testEntry: await part(() => TestEntry.remove()) } as Record<string, Part>;
                out.signKey = await part(() => TestKeys.remove('sign'));
                out.keyAgreementKey = await part(() => TestKeys.remove('keyAgreement'));
                if (Object.values(out).some((value) => 'error' in value)) throw out;
                return out;
            },
            () => ({
                entry: 'absent',
                readVerdict: undefined,
                keyHardware: {},
                signVerdict: undefined,
                agreementVerdict: undefined,
            }),
        );

    /* texts ==================================================================== */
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

    private static keyVerdictText = (verdict: KeyVerdict | undefined, good: string, bad: string) => {
        if (verdict === 'good') return good;
        if (verdict === 'bad') return bad;
        if (verdict === 'noKey') return TEXTS.noKey;
        return TEXTS.unknownValue;
    };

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

    private groupStatusText = (name: GroupName) => {
        const { groups } = this.state;
        const { running, group } = groups[name];

        if (running) return TEXTS.callRunning;
        if (group) return `${TEXTS.groupDone} (${group.totalMs} ms)`;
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

    /* render ==================================================================== */
    renderHowTo = () => (
        <View testID={`${ID}-how-to`} style={styles.howTo}>
            <Text accessibilityRole="header" style={styles.howToTitle}>
                {TEXTS.howToTitle}
            </Text>
            {HOW_TO_CHECK.map((line, index) => (
                <Text key={line} testID={`${ID}-how-to-${index + 1}`} selectable style={styles.howToLine}>
                    {`${index + 1}. ${line}`}
                </Text>
            ))}
        </View>
    );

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
                  .filter((value) => value !== '')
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
    renderCall = (name: CallName, label: string, onPress: () => void) => {
        const { calls } = this.state;
        const alwaysEnabled = ALWAYS_RUN.indexOf(name) !== -1;

        return (
            <View>
                <Button
                    testID={`${ID}-${name}-button`}
                    label={label}
                    onPress={onPress}
                    isDisabled={!alwaysEnabled && calls[name].running}
                    style={styles.button}
                    secondary={!alwaysEnabled}
                    roundedSmallBlock
                />
                <Text testID={`${ID}-${name}-status`} style={styles.status}>
                    {this.callStatusText(name)}
                </Text>
            </View>
        );
    };

    /** a call with its button, its status line and its result box */
    renderCallWithBox = (name: CallName, label: string, onPress: () => void, boxTitle: string) => {
        const { calls } = this.state;
        return (
            <>
                {this.renderCall(name, label, onPress)}
                <ResultBox
                    testID={`${ID}-${name}-box`}
                    title={boxTitle}
                    result={calls[name].result}
                    error={calls[name].error}
                />
            </>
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

                {this.renderCallWithBox('create', TEXTS.create, this.createEntry, TEXTS.createBox)}
                {this.renderCallWithBox('exists', TEXTS.exists, this.checkEntry, TEXTS.existsBox)}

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

                {this.renderCallWithBox('remove', TEXTS.remove, this.deleteEntry, TEXTS.removeBox)}
            </>
        );
    };

    /** a group of calls: its button, its status line, the order of the answers, and one box per call */
    renderGroup = (name: GroupName, label: string, onPress: () => void) => {
        const { groups } = this.state;
        const { running, group } = groups[name];

        const summary = group
            ? {
                  answerOrder: group.answerOrder,
                  totalMs: group.totalMs,
                  ...('firstAnsweredBeforeSecondStarted' in group
                      ? { firstAnsweredBeforeSecondStarted: group.firstAnsweredBeforeSecondStarted }
                      : {}),
                  calls: group.calls.map(({ label: callLabel, startedAtMs, ms, answer, notStarted }) => ({
                      label: callLabel,
                      startedAtMs,
                      ms,
                      answer,
                      ...(notStarted ? { notStarted } : {}),
                  })),
              }
            : undefined;

        return (
            <View>
                <Button
                    testID={`${ID}-${name}-button`}
                    label={label}
                    onPress={onPress}
                    isDisabled={running}
                    style={styles.button}
                    secondary
                    roundedSmallBlock
                />
                <Text testID={`${ID}-${name}-status`} style={styles.status}>
                    {this.groupStatusText(name)}
                </Text>
                <ResultBox testID={`${ID}-${name}-summary-box`} title={TEXTS.groupSummary} result={summary} />
                {GROUP_CALLS[name].map((callLabel, index) => {
                    const call = group?.calls[index];
                    return (
                        <ResultBox
                            key={callLabel}
                            testID={`${ID}-${name}-${index + 1}-box`}
                            title={TEXTS.groupCallTitle(callLabel, call?.answer, call?.ms)}
                            result={call?.notStarted ? TEXTS.notStarted : call?.result}
                            error={call?.error}
                        />
                    );
                })}
            </View>
        );
    };

    renderPrompts = () => (
        <>
            <SettingsSection title={TEXTS.promptTitle} footer={TEXTS.promptFooter}>
                <SettingsRow
                    label={TEXTS.entryState}
                    value={this.entryStateText()}
                    valueTestID={`${ID}-prompts-entry-state`}
                />
            </SettingsSection>
            {this.renderGroup('readAtOnce', TEXTS.readAtOnce, this.readAtOnce)}
            {this.renderGroup('storeThenBiometric', TEXTS.storeThenBiometric, this.storeThenBiometric)}
            {this.renderGroup('biometricThenStore', TEXTS.biometricThenStore, this.biometricThenStore)}
        </>
    );

    renderKeys = () => {
        const { keyRequireAuthentication, keyHardware, signVerdict, agreementVerdict } = this.state;

        return (
            <>
                <SettingsSection title={TEXTS.keysTitle} footer={TEXTS.keysFooter}>
                    <SettingsRow
                        label={TEXTS.keySignId}
                        value={TEST_KEY_IDS.sign}
                        valueTestID={`${ID}-key-sign-id`}
                        valueStyle={styles.mono}
                        selectableValue
                    />
                    <SettingsRow
                        label={TEXTS.keyAgreementId}
                        value={TEST_KEY_IDS.keyAgreement}
                        valueTestID={`${ID}-key-agreement-id`}
                        valueStyle={styles.mono}
                        selectableValue
                    />
                    <SettingsRow label={TEXTS.keyRequireAuthentication}>
                        <Switch
                            testID={`${ID}-key-require-authentication-switch`}
                            checked={keyRequireAuthentication}
                            onChange={this.onKeyRequireAuthenticationChange}
                        />
                    </SettingsRow>
                    <SettingsRow
                        label={TEXTS.keyHardwareSign}
                        value={keyHardware.sign ?? TEXTS.unknownValue}
                        valueTestID={`${ID}-key-sign-hardware`}
                    />
                    <SettingsRow
                        label={TEXTS.keyHardwareAgreement}
                        value={keyHardware.keyAgreement ?? TEXTS.unknownValue}
                        valueTestID={`${ID}-key-agreement-hardware`}
                    />
                    <SettingsRow
                        label={TEXTS.signVerdict}
                        value={VaultStoreTestView.keyVerdictText(signVerdict, TEXTS.valid, TEXTS.notValid)}
                        valueTestID={`${ID}-key-sign-verdict`}
                    />
                    <SettingsRow
                        label={TEXTS.agreementVerdict}
                        value={VaultStoreTestView.keyVerdictText(agreementVerdict, TEXTS.sameValue, TEXTS.otherValue)}
                        valueTestID={`${ID}-key-agreement-verdict`}
                    />
                </SettingsSection>

                {this.renderCallWithBox(
                    'keySignCreate',
                    TEXTS.keySignCreate,
                    () => this.createKey('sign'),
                    TEXTS.keySignCreateBox,
                )}
                {this.renderCallWithBox(
                    'keySignInfo',
                    TEXTS.keySignInfo,
                    () => this.keyInfo('sign'),
                    TEXTS.keySignInfoBox,
                )}
                {this.renderCallWithBox('keySignUse', TEXTS.keySignUse, this.signAndCheck, TEXTS.keySignUseBox)}
                {this.renderCallWithBox(
                    'keyAgreementCreate',
                    TEXTS.keyAgreementCreate,
                    () => this.createKey('keyAgreement'),
                    TEXTS.keyAgreementCreateBox,
                )}
                {this.renderCallWithBox(
                    'keyAgreementInfo',
                    TEXTS.keyAgreementInfo,
                    () => this.keyInfo('keyAgreement'),
                    TEXTS.keyAgreementInfoBox,
                )}
                {this.renderCallWithBox(
                    'keyAgreementUse',
                    TEXTS.keyAgreementUse,
                    this.agreeAndCheck,
                    TEXTS.keyAgreementUseBox,
                )}
                {this.renderCallWithBox('keysDelete', TEXTS.keysDelete, this.deleteKeys, TEXTS.keysDeleteBox)}
            </>
        );
    };

    render() {
        return (
            <FeatureTestScreen page={PAGE}>
                <Text testID={`${ID}-note`} style={styles.note}>
                    {TEXTS.note}
                </Text>
                {this.renderHowTo()}
                {this.renderSupport()}
                {this.renderEntry()}
                {this.renderPrompts()}
                {this.renderKeys()}
                {this.renderCallWithBox('cleanup', TEXTS.cleanup, this.removeTestData, TEXTS.cleanupBox)}
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default VaultStoreTestView;
