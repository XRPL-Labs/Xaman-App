/**
 * Feature test: Passkeys (issue 745)
 *
 * The native passkey module (`@common/libs/passkey`, docs/passkeys.md) on a test passkey of this page: status,
 * create, sign in, large blob write and read, the end of a request (cancel, forced end, time limit) and the
 * error values. Each call shows its raw result and its raw error.
 *
 * Rules of this page (README.md of the Feature tests folder has the rules of all pages):
 * - Nothing runs before the user opens the page. The page reads the status when it opens; every other call
 *   needs a tap.
 * - The page makes no server call and keeps nothing: the id of the test passkey is in the state of the
 *   component only. It reads and changes no account, no key of the app, no entry of the vault and not the
 *   passcode of the app.
 * - Passkeys of the relying party: the page makes, uses and writes to the test passkey only. "Sign in" without
 *   an id is the one request that another passkey can answer: the system then offers every passkey of the
 *   relying party. A result of `get` that is not of the test passkey (`isTestPasskeyResult`) is dropped: it is
 *   not shown, and its id is not kept. A large blob is written and read only with the id of the test passkey.
 * - When the user leaves the page: the timers stop, and a request that is still open is ended (`cancel()`).
 */
import React, { Component } from 'react';
import { NativeModules, Platform, Text } from 'react-native';

import { AppScreens } from '@common/constants';
import {
    Base64UrlString,
    Passkey,
    PasskeyAuthenticationResponse,
    PasskeyAuthenticators,
    PasskeyExtensionsInput,
    PasskeyGetSettings,
    PasskeyRegistrationResponse,
    base64UrlToBytes,
} from '@common/libs/passkey';

import { SettingsRow, SettingsSection } from '@screens/Settings/SettingsSection';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import {
    AUTHENTICATORS,
    CANCEL_DELAY_MS,
    CHALLENGE_BYTES,
    CREDENTIAL_ID_BYTES,
    Choices,
    DEFAULT_CHOICES,
    LARGE_BLOB_AT_CREATE,
    TEST_BLOB_TEXT,
    TEST_USER_ID,
    TIME_LIMITS,
    bytesToText,
    clientDataOf,
    commonSettings,
    creationOptions,
    isTestPasskeyResult,
    nextOf,
    randomBase64Url,
    requestOptions,
    textToBase64Url,
} from './requests';
import { TEXTS } from './texts';

import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.Passkeys;
// the start of every test id of this page
const ID = PAGE.id;

const LOG_LINES = 60;

/* types ==================================================================== */
export interface Props {}

// one result box of the page
type Box =
    | 'status'
    | 'create'
    | 'sign-in'
    | 'blob-write'
    | 'blob-read'
    | 'cancel'
    | 'unknown-credential'
    | 'excluded'
    | 'second-request';

// what a box shows: the raw result or the raw error of the last call, and a line of the page about it
interface Outcome {
    result?: unknown;
    error?: unknown;
    note?: string;
}

interface Shown extends Outcome {
    // the call gave the id of the test passkey
    credentialId?: Base64UrlString;
}

export interface State {
    boxes: Record<Box, Outcome>;
    choices: Choices;
    // the id of the test passkey: only here, gone when the user leaves the page
    credentialId?: Base64UrlString;
    log: string[];
}

/* Component ==================================================================== */
class PasskeysTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.Passkeys;

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    private mounted = false;
    // the number of the last call, for the log
    private calls = 0;
    // `create` and `get` calls that have no answer yet
    private openRequests = 0;
    private timers = new Set<ReturnType<typeof setTimeout>>();

    constructor(props: Props) {
        super(props);

        this.state = {
            boxes: {
                status: {},
                create: {},
                'sign-in': {},
                'blob-write': {},
                'blob-read': {},
                cancel: {},
                'unknown-credential': {},
                excluded: {},
                'second-request': {},
            },
            choices: DEFAULT_CHOICES,
            credentialId: undefined,
            log: [],
        };
    }

    componentDidMount() {
        this.mounted = true;
        this.readStatus();
    }

    componentWillUnmount() {
        this.mounted = false;

        this.timers.forEach((timer) => clearTimeout(timer));
        this.timers.clear();

        // End the request that this page started and that has no answer yet. Without force: where the app cannot
        // close the system sheet (Android 9 to 13) the request then ends when the user ends that sheet.
        if (this.openRequests > 0) {
            Passkey.cancel().catch(() => {});
        }
    }

    /* The calls ==================================================================== */
    private show = (box: Box, shown: Shown, line: string) => {
        if (!this.mounted) {
            return;
        }
        const { credentialId, ...outcome } = shown;
        this.setState((state) => ({
            boxes: { ...state.boxes, [box]: outcome },
            credentialId: credentialId ?? state.credentialId,
            log: [...state.log, line].slice(-LOG_LINES),
        }));
    };

    /**
     * One call: its raw result or its raw error goes to its box, and the log gets a line at the start and at
     * the end.
     *
     * @param call makes the call. All of it runs here, so an error before the native call shows in the box too.
     * @param read what the box shows for a result (the default: the result as it is)
     * @param request a `create` or a `get`: the page ends it when the user leaves
     */
    private run = async <T,>(
        box: Box,
        name: string,
        call: () => Promise<T>,
        read?: (result: T) => Shown,
        request = false,
    ) => {
        this.calls += 1;
        const label = `#${this.calls} ${name}`;
        const started = Date.now();
        const time = () => `after ${Date.now() - started} ms`;

        this.show(box, { note: TEXTS.open }, `${label}: started`);
        if (request) {
            this.openRequests += 1;
        }
        try {
            const result = await call();
            const shown = read ? read(result) : { result };
            this.show(box, shown, `${label}: ${shown.result === undefined ? 'no result shown' : 'result'} ${time()}`);
        } catch (error: any) {
            this.show(box, { error }, `${label}: error ${error?.code ?? error?.name ?? ''} ${time()}`);
        } finally {
            if (request) {
                this.openRequests -= 1;
            }
        }
    };

    readStatus = () =>
        this.run(
            'status',
            'status',
            async () => {
                let moduleInBuild = false;
                try {
                    moduleInBuild = !!NativeModules.PasskeyModule;
                } catch {
                    moduleInBuild = false;
                }
                const [isSupported, isPrfSupported, isLargeBlobSupported] = await Promise.all([
                    Passkey.isSupported(),
                    Passkey.isPrfSupported(),
                    Passkey.isLargeBlobSupported(),
                ]);
                return {
                    platform: Platform.OS,
                    osVersion: Platform.Version,
                    moduleInBuild,
                    isSupported,
                    isPrfSupported,
                    isLargeBlobSupported,
                };
            },
            (result) => {
                let note = TEXTS.statusSupported;
                if (!result.moduleInBuild) {
                    note = TEXTS.statusNoModule;
                } else if (!result.isSupported) {
                    note = TEXTS.statusNotSupported;
                }
                return { result, note };
            },
        );

    private challengeNote = (result: any, challenge: Base64UrlString): string => {
        const data = clientDataOf(result);
        if (!data) {
            return TEXTS.challengeNotRead;
        }
        return data.challenge === challenge
            ? `${TEXTS.challengeSame} (type ${String(data.type)}, origin ${String(data.origin)}).`
            : TEXTS.challengeOther;
    };

    /**
     * @param excludeId `create` with `excludeCredentials` of this id
     * @param authenticators this kind of authenticator, and not the one of the settings
     */
    private registration = (
        box: Box,
        name: string,
        excludeId?: Base64UrlString,
        authenticators?: PasskeyAuthenticators,
    ) => {
        const { choices: chosen } = this.state;
        const choices = authenticators ? { ...chosen, authenticators } : chosen;
        let challenge = '';
        return this.run<PasskeyRegistrationResponse>(
            box,
            name,
            () => {
                challenge = randomBase64Url(CHALLENGE_BYTES);
                return Passkey.create(creationOptions(challenge, choices, excludeId), commonSettings(choices));
            },
            // the new passkey is the test passkey of this page
            (result) => ({ result, note: this.challengeNote(result, challenge), credentialId: result.id }),
            true,
        );
    };

    /**
     * A `get`. Its result shows only when the test passkey answered.
     *
     * @param allowId `allowCredentials` with this id; when it is the id of the test passkey, give it as
     * `testId` too
     * @param unknownId `allowCredentials` with a new random id, which no passkey has
     * @param note a line of the page about a result that is shown
     */
    private assertion = (
        box: Box,
        name: string,
        request: {
            allowId?: Base64UrlString;
            testId?: Base64UrlString;
            unknownId?: boolean;
            extensions?: PasskeyExtensionsInput;
            settings?: PasskeyGetSettings;
            note?: (result: PasskeyAuthenticationResponse) => string;
        } = {},
    ) => {
        const { choices } = this.state;
        let challenge = '';
        return this.run<PasskeyAuthenticationResponse>(
            box,
            name,
            () => {
                challenge = randomBase64Url(CHALLENGE_BYTES);
                const allowId = request.unknownId ? randomBase64Url(CREDENTIAL_ID_BYTES) : request.allowId;
                return Passkey.get(requestOptions(challenge, allowId, request.extensions), {
                    ...commonSettings(choices),
                    ...request.settings,
                });
            },
            (result) => {
                if (!isTestPasskeyResult(result, request.testId)) {
                    return { error: TEXTS.notTheTestPasskey };
                }
                const notes = [
                    this.challengeNote(result, challenge),
                    result.response?.userHandle === TEST_USER_ID ? TEXTS.userHandleTest : TEXTS.userHandleNone,
                ];
                if (request.note) {
                    notes.push(request.note(result));
                }
                return { result, note: notes.join('\n'), credentialId: result.id };
            },
            true,
        );
    };

    // a call that is for the test passkey only, while the page has no id of it
    private refuseWithoutId = (box: Box, name: string) => {
        this.calls += 1;
        this.show(box, { error: TEXTS.needsCredentialId }, `#${this.calls} ${name}: no call, no test passkey id`);
    };

    create = () => this.registration('create', 'create');

    signIn = () => {
        const { credentialId } = this.state;
        return this.assertion('sign-in', 'get', { allowId: credentialId, testId: credentialId });
    };

    forget = () => {
        this.setState({ credentialId: undefined });
    };

    blobWrite = () => {
        const { credentialId } = this.state;
        if (!credentialId) {
            this.refuseWithoutId('blob-write', 'get, largeBlob write');
            return undefined;
        }
        return this.assertion('blob-write', 'get, largeBlob write', {
            allowId: credentialId,
            testId: credentialId,
            extensions: { largeBlob: { write: textToBase64Url(TEST_BLOB_TEXT) } },
            note: (result) => {
                const written = result.clientExtensionResults?.largeBlob?.written;
                return `${TEXTS.blobWritten}: ${written === undefined ? TEXTS.notInResult : String(written)}`;
            },
        });
    };

    blobRead = () => {
        const { credentialId } = this.state;
        if (!credentialId) {
            this.refuseWithoutId('blob-read', 'get, largeBlob read');
            return undefined;
        }
        return this.assertion('blob-read', 'get, largeBlob read', {
            allowId: credentialId,
            testId: credentialId,
            extensions: { largeBlob: { read: true } },
            note: (result) => {
                const blob = result.clientExtensionResults?.largeBlob?.blob;
                if (typeof blob !== 'string') {
                    return TEXTS.blobNone;
                }
                let text;
                try {
                    text = bytesToText(base64UrlToBytes(blob));
                } catch {
                    text = undefined;
                }
                if (text === undefined) {
                    return TEXTS.blobNotText;
                }
                const same = text === TEST_BLOB_TEXT ? TEXTS.blobEqual : TEXTS.blobOther;
                return `${TEXTS.blobAsText}: "${text}" (${same})`;
            },
        });
    };

    cancel = (force: boolean) =>
        this.run('cancel', force ? 'cancel({ force: true })' : 'cancel()', () =>
            Passkey.cancel(force ? { force: true } : undefined),
        );

    cancelPlain = () => this.cancel(false);

    cancelForce = () => this.cancel(true);

    // The sheet of the system is over the page while a request is open, so the tester cannot tap "cancel()":
    // a timer of the page does it. (Android runs no timer of the app while the sheet is open: see the footer.)
    // `cancel()` ends the open request of the module, whichever it is. So the timer is for this sign-in only:
    // it stops when this sign-in has its answer, and then it cannot end a later request.
    signInThenCancel = () => {
        const timer = setTimeout(() => {
            this.timers.delete(timer);
            this.cancel(false);
        }, CANCEL_DELAY_MS);
        this.timers.add(timer);

        return this.signIn().then(() => {
            clearTimeout(timer);
            this.timers.delete(timer);
        });
    };

    // A passkey id that no passkey has, and only passkeys that are on this device: no sheet, NO_CREDENTIAL.
    // Always the passkey provider of the phone: for a security key the system shows its sheet (iOS uses
    // "only on this device" for platform passkeys only).
    unknownCredential = () =>
        this.assertion('unknown-credential', 'get, unknown id', {
            unknownId: true,
            settings: { authenticators: 'platform', preferImmediatelyAvailableCredentials: true },
        });

    excluded = () => {
        const { credentialId } = this.state;
        if (!credentialId) {
            this.refuseWithoutId('excluded', 'create, excludeCredentials');
            return undefined;
        }
        // Always the passkey provider of the phone: another kind of authenticator does not have the test
        // passkey of that provider, and makes a second one.
        return this.registration('excluded', 'create, excludeCredentials', credentialId, 'platform');
    };

    // the module has one request at a time: the second one must end with IN_PROGRESS
    secondRequest = () => {
        const { credentialId } = this.state;
        this.signIn();
        return this.assertion('second-request', 'get, second request', {
            allowId: credentialId,
            testId: credentialId,
        });
    };

    /* The choices ==================================================================== */
    private choose = (change: (choices: Choices) => Partial<Choices>) => {
        this.setState((state) => ({ choices: { ...state.choices, ...change(state.choices) } }));
    };

    nextAuthenticators = () => this.choose((c) => ({ authenticators: nextOf(AUTHENTICATORS, c.authenticators) }));

    nextTimeLimit = () => this.choose((c) => ({ timeLimit: nextOf(TIME_LIMITS, c.timeLimit) }));

    nextLargeBlob = () => this.choose((c) => ({ largeBlob: nextOf(LARGE_BLOB_AT_CREATE, c.largeBlob) }));

    togglePrf = () => this.choose((c) => ({ prf: !c.prf }));

    toggleSkipUnsupported = () => this.choose((c) => ({ skipUnsupported: !c.skipUnsupported }));

    /* Render ==================================================================== */
    renderBox = (box: Box, title: string) => {
        const { boxes } = this.state;
        const { result, error, note } = boxes[box];
        return (
            <>
                <ResultBox testID={`${ID}-${box}`} title={title} result={result} error={error} />
                {!!note && (
                    <Text testID={`${ID}-${box}-note`} selectable style={styles.boxNote}>
                        {note}
                    </Text>
                )}
            </>
        );
    };

    render() {
        const { choices, credentialId, log } = this.state;

        return (
            <FeatureTestScreen page={PAGE}>
                <Text testID={`${ID}-intro`} style={styles.note}>
                    {TEXTS.intro}
                </Text>
                <Text testID={`${ID}-remove-note`} style={styles.note}>
                    {TEXTS.remove}
                </Text>
                <Text testID={`${ID}-other-passkeys-note`} style={styles.note}>
                    {TEXTS.otherPasskeys}
                </Text>

                <SettingsSection title={TEXTS.sectionStatus}>
                    <SettingsRow testID={`${ID}-status-button`} label={TEXTS.readStatus} onPress={this.readStatus} />
                </SettingsSection>
                {this.renderBox('status', TEXTS.statusBox)}

                <SettingsSection title={TEXTS.sectionSettings} footer={TEXTS.settingsFooter}>
                    <SettingsRow
                        testID={`${ID}-authenticators-button`}
                        valueTestID={`${ID}-authenticators-value`}
                        label={TEXTS.authenticators}
                        value={choices.authenticators}
                        onPress={this.nextAuthenticators}
                    />
                    <SettingsRow
                        testID={`${ID}-time-limit-button`}
                        valueTestID={`${ID}-time-limit-value`}
                        label={TEXTS.timeLimit}
                        value={TEXTS.timeLimitValues[choices.timeLimit]}
                        onPress={this.nextTimeLimit}
                    />
                    <SettingsRow
                        testID={`${ID}-large-blob-support-button`}
                        valueTestID={`${ID}-large-blob-support-value`}
                        label={TEXTS.largeBlob}
                        value={choices.largeBlob}
                        onPress={this.nextLargeBlob}
                    />
                    <SettingsRow
                        testID={`${ID}-prf-button`}
                        valueTestID={`${ID}-prf-value`}
                        label={TEXTS.prf}
                        value={choices.prf ? TEXTS.prfValues.on : TEXTS.prfValues.off}
                        onPress={this.togglePrf}
                    />
                    <SettingsRow
                        testID={`${ID}-unsupported-extensions-button`}
                        valueTestID={`${ID}-unsupported-extensions-value`}
                        label={TEXTS.unsupportedExtensions}
                        value={choices.skipUnsupported ? 'skip' : 'fail'}
                        onPress={this.toggleSkipUnsupported}
                    />
                </SettingsSection>

                <SettingsSection title={TEXTS.sectionPasskey} footer={TEXTS.passkeyFooter}>
                    <SettingsRow testID={`${ID}-create-button`} label={TEXTS.create} onPress={this.create} />
                    <SettingsRow testID={`${ID}-sign-in-button`} label={TEXTS.signIn} onPress={this.signIn} />
                    <SettingsRow
                        testID={`${ID}-credential-id`}
                        valueTestID={`${ID}-credential-id-value`}
                        label={TEXTS.credentialId}
                        value={credentialId ?? TEXTS.noCredentialId}
                        selectableValue
                    />
                    <SettingsRow testID={`${ID}-forget-button`} label={TEXTS.forget} onPress={this.forget} />
                </SettingsSection>
                {this.renderBox('create', TEXTS.createBox)}
                {this.renderBox('sign-in', TEXTS.signInBox)}

                <SettingsSection title={TEXTS.sectionLargeBlob} footer={TEXTS.largeBlobFooter}>
                    <SettingsRow testID={`${ID}-blob-write-button`} label={TEXTS.blobWrite} onPress={this.blobWrite} />
                    <SettingsRow testID={`${ID}-blob-read-button`} label={TEXTS.blobRead} onPress={this.blobRead} />
                </SettingsSection>
                {this.renderBox('blob-write', TEXTS.blobWriteBox)}
                {this.renderBox('blob-read', TEXTS.blobReadBox)}

                <SettingsSection title={TEXTS.sectionCancel} footer={TEXTS.cancelFooter}>
                    <SettingsRow
                        testID={`${ID}-sign-in-then-cancel-button`}
                        label={TEXTS.signInThenCancel}
                        onPress={this.signInThenCancel}
                    />
                    <SettingsRow testID={`${ID}-cancel-button`} label={TEXTS.cancel} onPress={this.cancelPlain} />
                    <SettingsRow
                        testID={`${ID}-cancel-force-button`}
                        label={TEXTS.cancelForce}
                        onPress={this.cancelForce}
                    />
                </SettingsSection>
                {this.renderBox('cancel', TEXTS.cancelBox)}

                <SettingsSection title={TEXTS.sectionErrors} footer={TEXTS.errorsFooter}>
                    <SettingsRow
                        testID={`${ID}-unknown-credential-button`}
                        label={TEXTS.unknownCredential}
                        onPress={this.unknownCredential}
                    />
                    <SettingsRow testID={`${ID}-excluded-button`} label={TEXTS.excluded} onPress={this.excluded} />
                    <SettingsRow
                        testID={`${ID}-second-request-button`}
                        label={TEXTS.secondRequest}
                        onPress={this.secondRequest}
                    />
                </SettingsSection>
                {this.renderBox('unknown-credential', TEXTS.unknownCredentialBox)}
                {this.renderBox('excluded', TEXTS.excludedBox)}
                {this.renderBox('second-request', TEXTS.secondRequestBox)}

                <ResultBox
                    testID={`${ID}-log`}
                    title={TEXTS.logBox}
                    result={log.length > 0 ? log.join('\n') : undefined}
                />
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default PasskeysTestView;
