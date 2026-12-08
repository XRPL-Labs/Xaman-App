/**
 * Feature test: NFC transport (issue 745)
 *
 * A test page for the native NFC transport (`src/common/libs/nfcTransport.ts`, docs/nfc-transport.md), for the
 * checks of the module on a real phone with the store build (issues 605, 616, 630).
 *
 * Safety rules of this page:
 * - Read commands only for a wallet card. Every command for a card goes through `exchange()`, which sends it
 *   only after `checkReadOnlyCommand` (tangemRead.ts): READ and OPEN_SESSION, nothing else. The page has no
 *   field for a command and no field for an access code.
 * - One write: a test record to an empty NDEF memory tag, after a question, and only when
 *   `checkNdefWriteTarget` (ndefWriteGuard.ts) allows it, before and after the question.
 * - The page reads no account, no key, no vault entry and no sign request of the app.
 *
 * An action (READ, the loop, an NDEF call) that finds no session runs a session of its own: start, wait for
 * a tag, the action, end. iOS shows its system sheet over the page while a session is open, so there an
 * action can not be started by a button during a session.
 *
 * Nothing runs at import. The page looks for the native module when it opens, and it ends its session, its
 * listeners and its timers when it closes. A start of a session that has not answered when the page closes
 * gets its end after its answer: iOS can run an end that comes directly after a start before that start
 * (issue 745), and the session would then stay open after the page closed.
 *
 * Issue 630: "Time a call of another native module" (and "Timed calls on", 1 second into each exchange that is
 * still going) times a cheap call of another native module: on Android all native modules share one thread.
 */
import React, { Component } from 'react';
import { NativeModules, Platform, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { Prompt } from '@common/helpers/interface';
import NfcTransport, {
    NfcApduResponse,
    NfcNdefMessage,
    NfcStatus,
    NfcTagInfo,
    NfcTransportEventName,
} from '@common/libs/nfcTransport';

import { Button } from '@components/General';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import { checkNdefWriteTarget, NdefWriteTarget, testRecord } from './ndefWriteGuard';
import {
    cardIdOf,
    checkReadOnlyCommand,
    decryptAnswer,
    openSession,
    readCommand,
    ReadEncryption,
    ReadMode,
    readPayload,
    summarize,
    TANGEM_AID,
} from './tangemRead';
import styles from './styles';
import TEXT from './texts';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.NfcTransport;

const EVENT_NAMES: NfcTransportEventName[] = [
    'tagFound',
    'tagLost',
    'multipleTags',
    'tagConnectFailed',
    'sessionEnded',
];
const TIMEOUT_CHOICES = [100, 3000, 10000, 60000];
const DEFAULT_TIMEOUT_MS = 10000;
const ENCRYPTION_CHOICES: Array<{ value: ReadEncryption; label: string; id: string }> = [
    { value: 'none', label: TEXT.encryptionNone, id: 'none' },
    { value: 'fast', label: TEXT.encryptionFast, id: 'fast' },
    { value: 'strong', label: TEXT.encryptionStrong, id: 'strong' },
];

const WAIT_FOR_TAG_MS = 30000;
const START_LATER_MS = 5000;
const MAX_EVENTS = 40;
const TICK_MS = 100;
const LOOP_MS = 20000;
const LOOP_MAX_FAILURES_IN_ROW = 5;
const LOOP_PAUSE_AFTER_FAILURE_MS = 200;
const LOOP_TAG_AGAIN_MS = 5000;
const LOOP_KEEP_FAILURES = 10;
const LOOP_SHOW_EVERY = 10;
// "Timed calls on": the calls start this long after the start of an exchange that is still going
const PROBE_AFTER_MS = 1000;
const PROBE_KEEP = 10;

const SW_OK = 0x9000;
// a card with an access code of its own gives these for the default code: no second try
const ACCESS_CODE_SW = [0x6a86, 0x6af1];
// the value that a wait gives when the Stop button of the loop ended it
const STOPPED = { stopped: true };
const SW_NOTES: { [sw: number]: string } = {
    0x6982: 'the card wants encryption, or a stronger encryption',
    0x6a86: 'not valid for the card (a card with an access code of its own gives this for a READ)',
    0x6af1: 'the access code is not the code of the card',
    0x6d00: 'the card does not know this command (not a Tangem card?)',
    0x9789: 'the card asks for a pause (security delay): do the READ again',
};

/* types ==================================================================== */
export interface Props {}

type BoxName =
    | 'status'
    | 'supported'
    | 'start'
    | 'startLater'
    | 'wait'
    | 'restart'
    | 'end'
    | 'tag'
    | 'read'
    | 'readSync'
    | 'readLong'
    | 'loop'
    | 'ndefRead'
    | 'ndefWrite'
    | 'otherModule'
    | 'probe';

interface Box {
    result?: unknown;
    error?: unknown;
    ms?: number;
    running?: boolean;
}

interface ExchangeLine {
    command: string;
    apdu: string;
    ms: number;
    answer?: NfcApduResponse;
    error?: unknown;
}

export interface State {
    moduleMissing: boolean;
    ndef: boolean;
    timeoutMs: number;
    encryption: ReadEncryption;
    boxes: { [name in BoxName]?: Box };
    events: any[];
    loopRunning: boolean;
    probe: boolean;
}

/* helpers ==================================================================== */
const testId = (name: string) => `${PAGE.viewTestID}-${name}`;

const now = (): number => {
    const clock = (global as any).performance;
    return clock && typeof clock.now === 'function' ? clock.now() : Date.now();
};
const round = (ms: number): number => Math.round(ms * 10) / 10;

/** the other native module of the timed call: looked up at the call, never at import */
const otherModuleCall = (): (() => Promise<unknown>) | undefined => {
    const module = NativeModules.DeviceUtilsModule;
    return module && typeof module.getElapsedRealtime === 'function' ? () => module.getElapsedRealtime() : undefined;
};
const swHex = (sw: number): string => sw.toString(16).toUpperCase().padStart(4, '0');

/* Component ==================================================================== */
class NfcTransportTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.NfcTransport;

    private mounted = false;
    private openedAt = 0;
    private offs: Array<() => void> = [];
    // the page called startSession: it ends the session when it closes
    private startedSession = false;
    private sessionId: number | null = null;
    // one exchange with a tag at a time (a READ, the loop, an NDEF call)
    private exchangeBusy = false;
    private loopStop = false;
    private wake: (() => void) | undefined;
    private endWait: (() => void) | undefined;
    // the tag of the READ that goes now, and the tags that gave 6A86 / 6AF1 while the page is open
    private cardKey = '';
    private refusedCards = new Set<string>();
    private sleepTimer: ReturnType<typeof setTimeout> | undefined;
    private laterTimer: ReturnType<typeof setTimeout> | undefined;
    private tickTimer: ReturnType<typeof setInterval> | undefined;
    private lastTick = 0;
    private longestGap = 0;
    // the start time of the exchange with a tag that goes now (undefined: none)
    private exchangeStartedAt: number | undefined;
    private probeTimer: ReturnType<typeof setTimeout> | undefined;
    private probeLines: object[] = [];
    // the starts of a session that have not answered yet
    private pendingStarts = new Set<Promise<unknown>>();

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            moduleMissing: false,
            ndef: false,
            timeoutMs: DEFAULT_TIMEOUT_MS,
            encryption: 'none',
            boxes: {},
            events: [],
            loopRunning: false,
            probe: false,
        };
    }

    componentDidMount() {
        this.mounted = true;
        this.openedAt = now();

        // the listeners are JavaScript only: the native module is not asked for until a call
        EVENT_NAMES.forEach((name) => {
            this.offs.push(NfcTransport.addListener(name, (payload: any) => this.onEvent(name, payload)));
        });

        if (!NativeModules.NFCTransportModule) {
            this.setState({ moduleMissing: true });
        }
    }

    componentWillUnmount() {
        this.mounted = false;

        this.offs.forEach((off) => off());
        this.offs = [];

        this.loopStop = true;
        if (this.sleepTimer) clearTimeout(this.sleepTimer);
        this.sleepTimer = undefined;
        if (this.laterTimer) clearTimeout(this.laterTimer);
        this.laterTimer = undefined;
        this.wake?.();
        this.endWait?.();
        this.stopTicks();
        this.stopProbe();

        if (this.startedSession) {
            this.startedSession = false;
            // no session: this resolves and does nothing
            NfcTransport.endSession().catch(() => {});
        }
        // a start that has not answered: its end after its answer (iOS can run the end above before the start)
        this.pendingStarts.forEach((start) => {
            start.then(
                () => NfcTransport.endSession().catch(() => {}),
                () => {},
            );
        });
        this.pendingStarts.clear();
    }

    /** startSession of the transport, and the page knows it until it answers */
    private startTracked = (options: { message: string; ndef: boolean; timeoutMs: number }) => {
        const start = NfcTransport.startSession(options);
        this.pendingStarts.add(start);
        const done = () => {
            this.pendingStarts.delete(start);
        };
        start.then(done, done);
        return start;
    };

    /* state ==================================================================== */
    private setBox = (name: BoxName, box: Box) => {
        if (!this.mounted) return;
        this.setState((state) => ({ boxes: { ...state.boxes, [name]: box } }));
    };

    private addLine = (line: object) => {
        if (!this.mounted) return;
        const entry = { atMs: round(now() - this.openedAt), ...line };
        this.setState((state) => ({ events: [entry, ...state.events].slice(0, MAX_EVENTS) }));
    };

    private onEvent = (name: NfcTransportEventName, payload: any) => {
        this.addLine({ event: name, ...payload });
        if (name === 'tagFound') {
            this.setBox('tag', { result: payload?.tag });
        }
        if (name === 'sessionEnded' && payload?.sessionId === this.sessionId) {
            this.sessionId = null;
            this.loopStop = true;
        }
    };

    /**
     * One call of the transport: its raw result or its raw error, and its time, in the box.
     */
    private run = async <T,>(name: BoxName, call: () => Promise<T>): Promise<T | undefined> => {
        this.setBox(name, { running: true });
        const started = now();
        try {
            const value = await call();
            this.setBox(name, { result: value === undefined ? TEXT.resolved : value, ms: round(now() - started) });
            return value;
        } catch (error) {
            this.setBox(name, { error, ms: round(now() - started) });
            return undefined;
        }
    };

    private claimExchange = (name: BoxName): boolean => {
        if (this.exchangeBusy) {
            this.setBox(name, { error: new Error(TEXT.busy) });
            return false;
        }
        this.exchangeBusy = true;
        return true;
    };

    private releaseExchange = () => {
        this.exchangeBusy = false;
    };

    /* the 100 ms timer: how long the JavaScript thread did not run ============================== */
    private startTicks = () => {
        this.stopTicks();
        this.longestGap = 0;
        this.lastTick = now();
        this.tickTimer = setInterval(() => {
            const time = now();
            this.longestGap = Math.max(this.longestGap, time - this.lastTick);
            this.lastTick = time;
        }, TICK_MS);
    };

    private stopTicks = (): number => {
        if (this.tickTimer) {
            clearInterval(this.tickTimer);
            this.tickTimer = undefined;
            this.longestGap = Math.max(this.longestGap, now() - this.lastTick);
        }
        const longest = round(this.longestGap);
        this.longestGap = 0;
        return longest;
    };

    private sleep = (ms: number): Promise<void> =>
        new Promise((resolve) => {
            this.wake = () => {
                this.wake = undefined;
                resolve();
            };
            this.sleepTimer = setTimeout(() => {
                this.sleepTimer = undefined;
                this.wake?.();
            }, ms);
        });

    /* status and session ==================================================================== */
    private status = async () => {
        const status = await this.run('status', () => NfcTransport.getStatus());
        if (status?.tag) {
            this.setBox('tag', { result: status.tag });
        }
    };

    private supported = () =>
        this.run('supported', async () => ({
            isSupported: await NfcTransport.isSupported(),
            isEnabled: await NfcTransport.isEnabled(),
        }));

    private startSession = (name: 'start' | 'startLater' = 'start') => {
        const { ndef, timeoutMs } = this.state;
        this.startedSession = true;
        return this.run(name, async () => {
            const session = await this.startTracked({ message: TEXT.sheetText, ndef, timeoutMs });
            this.sessionId = session.sessionId;
            this.addLine({ answer: 'startSession', ...session, ndef, timeoutMs });
            return session;
        });
    };

    /**
     * startSession after 5 seconds: the time to send the app to the background (a start while the app is
     * not in front). Android only: there the native module refuses that start (NO_ACTIVITY) and nothing
     * starts. iOS has no such control: a session there shows the system sheet.
     */
    private startSessionLater = () => {
        if (Platform.OS !== 'android' || this.laterTimer) return;
        this.setBox('startLater', { running: true });
        this.laterTimer = setTimeout(() => {
            this.laterTimer = undefined;
            if (this.mounted) this.startSession('startLater');
        }, START_LATER_MS);
    };

    private waitForTag = async () => {
        const tag = await this.run('wait', () => NfcTransport.waitForTag({ timeoutMs: WAIT_FOR_TAG_MS }));
        if (tag) {
            this.setBox('tag', { result: tag });
        }
    };

    private restartPolling = () =>
        this.run('restart', async () => {
            await NfcTransport.restartPolling();
            this.addLine({ answer: 'restartPolling' });
        });

    private endSession = () =>
        this.run('end', async () => {
            await NfcTransport.endSession();
            this.addLine({ answer: 'endSession' });
        });

    /* a command for a card: read only ==================================================================== */
    /**
     * The one place of this page that sends a command to a card. A command that is not a read command of
     * tangemRead.ts is not sent.
     */
    private exchange = async (
        command: string,
        apdu: string,
        blocking: boolean,
        lines: ExchangeLine[],
    ): Promise<NfcApduResponse> => {
        const refusal = checkReadOnlyCommand(apdu);
        if (refusal !== undefined) {
            throw new Error(`READ ONLY: the command is not sent (${refusal})`);
        }

        const started = now();
        this.exchangeStartedAt = started;
        if (!blocking) this.startProbe(started);
        try {
            const answer = blocking ? NfcTransport.transceiveSync(apdu) : await NfcTransport.transceive(apdu);
            lines.push({ command, apdu, ms: round(now() - started), answer });
            if (ACCESS_CODE_SW.indexOf(answer.sw) !== -1) {
                this.refusedCards.add(this.cardKey);
            }
            return answer;
        } catch (error) {
            lines.push({ command, apdu, ms: round(now() - started), error });
            throw error;
        } finally {
            if (this.exchangeStartedAt === started) this.exchangeStartedAt = undefined;
            this.stopProbe();
        }
    };

    /* other native calls during an exchange (issue 630) ============================================ */
    /** where the exchange of this page is, now */
    private exchangeFacts = (when: 'AtCall' | 'AtAnswer') => {
        const started = this.exchangeStartedAt;
        return {
            [`exchangeRunning${when}`]: started !== undefined,
            ...(started !== undefined ? { [`exchangeRunningForMs${when}`]: round(now() - started) } : {}),
        };
    };

    /** one timed call; its raw answer, its time, and where the exchange of this page was */
    private timedCall = async (call: () => Promise<unknown>): Promise<Record<string, unknown>> => {
        const atCall = this.exchangeFacts('AtCall');
        const started = now();
        try {
            const result = await call();
            return { ms: round(now() - started), ...atCall, ...this.exchangeFacts('AtAnswer'), result };
        } catch (error) {
            return { ms: round(now() - started), ...atCall, ...this.exchangeFacts('AtAnswer'), error };
        }
    };

    /** "Time a call of another native module" */
    private otherModule = async () => {
        const call = otherModuleCall();
        if (!call) {
            this.setBox('otherModule', { error: new Error(TEXT.otherModuleMissing) });
            return;
        }
        this.setBox('otherModule', { running: true });
        const { error, ...out } = await this.timedCall(call);
        this.setBox('otherModule', { result: out, error, ms: out.ms as number });
    };

    private startProbe = (exchangeStarted: number) => {
        this.stopProbe();
        const { probe } = this.state;
        if (!probe) return;
        this.probeTimer = setTimeout(() => {
            this.probeTimer = undefined;
            if (this.mounted && this.exchangeStartedAt === exchangeStarted) {
                this.probeNow();
            }
        }, PROBE_AFTER_MS);
    };

    private stopProbe = () => {
        if (this.probeTimer) clearTimeout(this.probeTimer);
        this.probeTimer = undefined;
    };

    /** the timed calls of "Timed calls on": the other module first, then getStatus() of the transport */
    private probeNow = async () => {
        const call = otherModuleCall();
        const line: Record<string, unknown> = { atMs: round(now() - this.openedAt) };
        line.otherModule = call ? await this.timedCall(call) : { error: new Error(TEXT.otherModuleMissing) };
        line.getStatus = await this.timedCall(() => NfcTransport.getStatus());
        this.probeLines = [line, ...this.probeLines].slice(0, PROBE_KEEP);
        this.setBox('probe', { result: this.probeLines });
    };

    /**
     * A tag for one action of the page.
     * - The page has a session (the Session buttons): the action uses it and leaves it open.
     * - No session: the action gets a session of its own. It starts one, waits for a tag, does its work and
     *   ends the session. iOS needs this: its system sheet is over the page while a session is open, so no
     *   button of the page can be used then.
     * - The page closed while the status or the start was on its way: no new session, no wait and no command
     *   (issue 745: a session that the page started after it closed stayed open until the wait for a tag ended).
     */
    private withTag = async <T,>(
        needsNdef: boolean,
        work: (tag: NfcTagInfo | null) => Promise<T>,
        wait: (timeoutMs: number) => Promise<NfcTagInfo> = (timeoutMs) => NfcTransport.waitForTag({ timeoutMs }),
    ): Promise<T> => {
        const status: NfcStatus = await NfcTransport.getStatus();
        if (!this.mounted) throw STOPPED;
        if (status.sessionActive) {
            return work(status.tag);
        }

        const { ndef, timeoutMs } = this.state;
        const options = { message: TEXT.sheetText, ndef: ndef || needsNdef, timeoutMs };
        this.startedSession = true;
        const session = await this.startTracked(options);
        this.sessionId = session.sessionId;
        this.addLine({ answer: 'startSession (for this action)', ...session, ndef: options.ndef, timeoutMs });
        try {
            // the page closed during the start: no wait for a tag; the session ends below
            if (!this.mounted) throw STOPPED;
            const tag = await wait(WAIT_FOR_TAG_MS);
            this.setBox('tag', { result: tag });
            return await work(tag);
        } finally {
            await NfcTransport.endSession().catch(() => {});
            this.addLine({ answer: 'endSession (for this action)' });
        }
    };

    /**
     * The check of a tag before it gets a command; each tag of the loop gets it too.
     * - A tag that selected an application that is not the Tangem application (iOS gives this fact) gets no
     *   command.
     * - A card that gave 6A86 / 6AF1 (an access code of its own) gets no second READ while the page is open:
     *   a card can count the tries with a wrong code, and a normal scan sends the default code one time.
     */
    private checkCardTag = (tag: NfcTagInfo | null) => {
        const aid = tag?.selectedAid;
        if (typeof aid === 'string' && aid.length > 0 && aid.toUpperCase() !== TANGEM_AID) {
            throw new Error(
                `READ ONLY: the tag selected the application ${aid}: not a Tangem card. No command is sent`,
            );
        }
        // (a tag without a UID: one entry for all of them)
        const key = typeof tag?.uid === 'string' ? tag.uid.toUpperCase() : '';
        if (this.refusedCards.has(key)) {
            throw new Error(TEXT.accessCodeCard);
        }
        this.cardKey = key;
    };

    /**
     * waitForTag that the Stop button of the loop can end. (The wait of the transport itself goes on to its
     * time limit or to the end of the session; its answer is not used then.)
     */
    private waitForTagOrStop = (timeoutMs: number): Promise<NfcTagInfo> =>
        new Promise((resolve, reject) => {
            if (this.loopStop) {
                reject(STOPPED);
                return;
            }
            let end = () => {};
            const done = () => {
                if (this.endWait === end) this.endWait = undefined;
            };
            end = () => {
                done();
                reject(STOPPED);
            };
            this.endWait = end;
            NfcTransport.waitForTag({ timeoutMs }).then(
                (tag) => {
                    done();
                    resolve(tag);
                },
                (error) => {
                    done();
                    reject(error);
                },
            );
        });

    private openCardSession = async (
        encryption: 'fast' | 'strong',
        blocking: boolean,
        lines: ExchangeLine[],
        tag: NfcTagInfo | null,
    ): Promise<string | undefined> => {
        const session = openSession(encryption);
        const answer = await this.exchange(`OPEN_SESSION (${encryption})`, session.apdu, blocking, lines);
        if (answer.sw !== SW_OK) {
            return undefined;
        }
        return session.sessionKey(answer.data, tag?.uid);
    };

    /**
     * One READ: the answer of the card and, for the status word 9000, its fields (decrypted when the READ
     * was encrypted).
     */
    private readExchange = async (
        mode: ReadMode,
        cardId: string | undefined,
        encryption: ReadEncryption,
        key: string | undefined,
        blocking: boolean,
        lines: ExchangeLine[],
    ): Promise<{ answer: NfcApduResponse; payload?: string }> => {
        const command = readCommand(readPayload(mode, cardId), encryption, key);
        const answer = await this.exchange(mode === 'card' ? 'READ' : 'READ (wallet list)', command, blocking, lines);
        if (answer.sw !== SW_OK) {
            return { answer };
        }
        return { answer, payload: encryption === 'none' || !key ? answer.data : decryptAnswer(key, answer.data) };
    };

    private describeAnswer = (answer: NfcApduResponse, payload?: string, decrypted?: boolean) => ({
        statusWord: swHex(answer.sw),
        note: SW_NOTES[answer.sw],
        answerBytes: answer.response.length / 2,
        // the fields of an encrypted answer, decrypted (a plain answer has them in `answer.data`)
        ...(payload !== undefined && decrypted ? { decrypted: payload } : {}),
        ...(payload !== undefined ? { fields: summarize(payload) } : {}),
    });

    /**
     * READ of the card (and, for the long answer, of the wallet list), with the encryption of the page.
     */
    private read = async (name: 'read' | 'readSync' | 'readLong', mode: ReadMode, blocking: boolean) => {
        if (!this.claimExchange(name)) return;

        const { encryption } = this.state;
        const exchanges: ExchangeLine[] = [];
        const out: any = { encryption, call: blocking ? 'transceiveSync' : 'transceive', exchanges };

        this.setBox(name, { running: true });
        const started = now();
        let failure: unknown;
        try {
            await this.withTag(false, async (tag) => {
                this.checkCardTag(tag);
                this.startTicks();
                let key: string | undefined;
                let opened = true;
                if (encryption !== 'none') {
                    key = await this.openCardSession(encryption, blocking, exchanges, tag);
                    opened = key !== undefined;
                }
                if (opened) {
                    const card = await this.readExchange('card', undefined, encryption, key, blocking, exchanges);
                    out.card = this.describeAnswer(card.answer, card.payload, encryption !== 'none');
                    if (mode === 'wallets' && card.payload !== undefined) {
                        const wallets = await this.readExchange(
                            'wallets',
                            cardIdOf(card.payload),
                            encryption,
                            key,
                            blocking,
                            exchanges,
                        );
                        out.walletList = this.describeAnswer(wallets.answer, wallets.payload, encryption !== 'none');
                    }
                } else {
                    const { answer } = exchanges[exchanges.length - 1];
                    out.openSession = answer ? this.describeAnswer(answer) : undefined;
                }
            });
        } catch (error) {
            failure = error;
        } finally {
            out.jsThreadLongestGapMs = this.stopTicks();
            this.releaseExchange();
        }
        this.setBox(name, { result: out, error: failure, ms: round(now() - started) });
    };

    /**
     * READ after READ for 20 seconds (from the first tag): the time of each exchange, and each exchange that
     * failed with its raw error. For the checks with a card that is taken away or that is at the edge of the
     * field.
     */
    private loop = async () => {
        if (!this.claimExchange('loop')) return;

        const { encryption } = this.state;
        const times: number[] = [];
        const failures: any[] = [];
        let good = 0;
        let failed = 0;
        let waitsFailed = 0;
        let inRow = 0;
        let stopped = 'time';
        let failure: unknown;
        let tagAfterMs: number | undefined;

        const summary = () => {
            const sorted = [...times].sort((a, b) => a - b);
            return {
                encryption,
                tagAfterMs,
                exchanges: good + failed,
                good,
                failed,
                waitsFailed,
                ms: sorted.length
                    ? { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1] }
                    : undefined,
                failures: failures.slice(-LOOP_KEEP_FAILURES),
            };
        };

        this.loopStop = false;
        if (this.mounted) this.setState({ loopRunning: true });
        this.setBox('loop', { running: true });
        const started = now();
        try {
            await this.withTag(
                false,
                async (firstTag) => {
                    // (an open session without a tag: the tag first)
                    let tag = firstTag ?? (await this.waitForTagOrStop(WAIT_FOR_TAG_MS));
                    this.checkCardTag(tag);
                    this.startTicks();
                    // the 20 seconds start with the tag
                    const loopStarted = now();
                    tagAfterMs = round(loopStarted - started);
                    let key: string | undefined;
                    let last: any;
                    let needTag = false;
                    while (now() - loopStarted < LOOP_MS) {
                        if (this.loopStop || !this.mounted) {
                            stopped = 'stop';
                            break;
                        }

                        // after a failed exchange: the tag again, and its check, before the next READ
                        let ready = !needTag;
                        if (needTag) {
                            const waitStarted = now();
                            try {
                                tag = await this.waitForTagOrStop(LOOP_TAG_AGAIN_MS);
                                last.tagAgain = { ms: round(now() - waitStarted) };
                                ready = true;
                            } catch (waitError) {
                                if (waitError === STOPPED) {
                                    stopped = 'stop';
                                    break;
                                }
                                last.tagAgain = { ms: round(now() - waitStarted), error: waitError };
                                waitsFailed += 1;
                                inRow += 1;
                                if (inRow >= LOOP_MAX_FAILURES_IN_ROW) {
                                    stopped = TEXT.loopFailures;
                                    break;
                                }
                                await this.sleep(LOOP_PAUSE_AFTER_FAILURE_MS);
                            }
                            if (ready) {
                                this.checkCardTag(tag);
                                needTag = false;
                            }
                        }

                        if (ready) {
                            const lines: ExchangeLine[] = [];
                            try {
                                if (encryption !== 'none' && key === undefined) {
                                    key = await this.openCardSession(encryption, false, lines, tag);
                                    if (key === undefined) {
                                        throw new Error(
                                            `OPEN_SESSION: status word ${swHex(lines[lines.length - 1].answer!.sw)}`,
                                        );
                                    }
                                }
                                const { answer } = await this.readExchange(
                                    'card',
                                    undefined,
                                    encryption,
                                    key,
                                    false,
                                    lines,
                                );
                                if (answer.sw !== SW_OK) {
                                    throw new Error(`READ: status word ${swHex(answer.sw)}`);
                                }
                                times.push(lines[lines.length - 1].ms);
                                good += 1;
                                inRow = 0;
                            } catch (error) {
                                failed += 1;
                                inRow += 1;
                                key = undefined;
                                last = { atMs: round(now() - loopStarted), exchanges: lines, error };
                                failures.push(last);
                                const refused = lines.find(
                                    (line) => line.answer && ACCESS_CODE_SW.indexOf(line.answer.sw) !== -1,
                                );
                                if (refused) {
                                    stopped = `status word ${swHex(refused.answer!.sw)}: ${TEXT.loopAccessCode}`;
                                    break;
                                }
                                if (inRow >= LOOP_MAX_FAILURES_IN_ROW) {
                                    stopped = TEXT.loopFailures;
                                    break;
                                }
                                needTag = true;
                            }
                            if ((good + failed) % LOOP_SHOW_EVERY === 0) {
                                this.setBox('loop', { running: true, result: summary() });
                            }
                        }
                    }
                },
                this.waitForTagOrStop,
            );
        } catch (error) {
            if (error === STOPPED) {
                stopped = 'stop';
            } else {
                stopped = 'error';
                failure = error;
            }
        } finally {
            this.releaseExchange();
        }
        const longestGap = this.stopTicks();
        if (this.mounted) this.setState({ loopRunning: false });
        this.setBox('loop', {
            result: { ...summary(), stopped, jsThreadLongestGapMs: longestGap },
            error: failure,
            ms: round(now() - started),
        });
    };

    private stopLoop = () => {
        this.loopStop = true;
        this.wake?.();
        this.endWait?.();
    };

    /* NDEF ==================================================================== */
    private ndefRead = async () => {
        if (!this.claimExchange('ndefRead')) return;
        try {
            await this.run('ndefRead', () => this.withTag(true, () => NfcTransport.ndefRead()));
        } finally {
            this.releaseExchange();
        }
    };

    private askForWrite = (): Promise<boolean> =>
        new Promise((resolve) => {
            let answered = false;
            const answer = (value: boolean) => () => {
                if (answered) return;
                answered = true;
                resolve(value);
            };
            Prompt(
                TEXT.writeTitle,
                TEXT.writeQuestion,
                [
                    { text: TEXT.writeCancel, style: 'cancel', onPress: answer(false) },
                    { text: TEXT.writeConfirm, style: 'destructive', onPress: answer(true) },
                ],
                { type: 'default', cancelable: true, onDismiss: answer(false) },
            );
        });

    /**
     * The facts of the tag now, and the answer of the write rule for them. Throws when the write is refused.
     */
    private checkWriteTarget = async (out: any, step: string, first?: NdefWriteTarget): Promise<NdefWriteTarget> => {
        const status: NfcStatus = await NfcTransport.getStatus();
        const message: NfcNdefMessage = await NfcTransport.ndefRead();
        const verdict = checkNdefWriteTarget(status, message, first);
        out[step] = { tag: status.tag, ndef: message, allowed: verdict.allowed, reasons: verdict.reasons };
        if (!verdict.allowed || !verdict.target) {
            throw new Error(`NO WRITE: ${verdict.reasons.join('; ')}`);
        }
        return verdict.target;
    };

    private ndefWrite = async () => {
        if (!this.claimExchange('ndefWrite')) return;

        const out: any = {};
        this.setBox('ndefWrite', { running: true });
        const started = now();
        let failure: unknown;
        try {
            const first = await this.withTag(true, () => this.checkWriteTarget(out, 'checkBeforeTheQuestion'));
            // (with a session of its own, that session is closed now: on iOS the question is not under the sheet)
            const yes = await this.askForWrite();
            out.answer = yes ? 'write' : 'cancel';
            if (yes && this.mounted) {
                await this.withTag(true, async () => {
                    // the tag can be another one now: check again, with the tag of the first check
                    await this.checkWriteTarget(out, 'checkAfterTheQuestion', first);
                    const records = [testRecord()];
                    const writeStarted = now();
                    await NfcTransport.ndefWrite(records);
                    out.write = { records, ms: round(now() - writeStarted) };
                    out.readBack = await NfcTransport.ndefRead();
                });
            }
        } catch (error) {
            failure = error;
        } finally {
            this.releaseExchange();
        }
        this.setBox('ndefWrite', { result: out, error: failure, ms: round(now() - started) });
    };

    /* render ==================================================================== */
    private renderBox = (name: BoxName, title: string) => {
        const { boxes } = this.state;
        const box = boxes[name] ?? {};
        const parts = [title];
        if (box.running) parts.push(TEXT.running);
        if (box.ms !== undefined) parts.push(`${box.ms} ms`);
        return (
            <ResultBox testID={testId(`${name}-box`)} title={parts.join(' · ')} result={box.result} error={box.error} />
        );
    };

    private renderButton = (id: string, label: string, onPress: () => void, selected?: boolean) => (
        <Button
            key={id}
            testID={testId(id)}
            roundedSmall
            secondary={selected === undefined}
            light={selected === false}
            isSelected={selected}
            label={label}
            onPress={onPress}
            style={styles.button}
        />
    );

    render() {
        const { moduleMissing, ndef, timeoutMs, encryption, events, loopRunning, probe } = this.state;

        return (
            <FeatureTestScreen page={PAGE}>
                {moduleMissing && (
                    <Text testID={testId('no-module')} style={styles.warning}>
                        {TEXT.noModule}
                    </Text>
                )}
                <Text testID={testId('read-only-note')} style={styles.note}>
                    {TEXT.readOnly}
                </Text>
                <View testID={testId('how-to')} style={styles.howTo}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>
                        {TEXT.howToTitle}
                    </Text>
                    {TEXT.howTo.map((line, index) => (
                        <Text key={line} testID={testId(`how-to-${index + 1}`)} selectable style={styles.howToLine}>
                            {`${index + 1}. ${line}`}
                        </Text>
                    ))}
                </View>

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXT.sectionStatus}
                </Text>
                <View style={styles.buttons}>
                    {this.renderButton('status-button', TEXT.status, this.status)}
                    {this.renderButton('supported-button', TEXT.supported, this.supported)}
                </View>
                {this.renderBox('status', TEXT.status)}
                {this.renderBox('supported', TEXT.supported)}

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXT.sectionSession}
                </Text>
                <Text style={styles.optionLabel}>{TEXT.ndefOption}</Text>
                <View style={styles.buttons}>
                    {this.renderButton('ndef-off', TEXT.ndefOff, () => this.setState({ ndef: false }), !ndef)}
                    {this.renderButton('ndef-on', TEXT.ndefOn, () => this.setState({ ndef: true }), ndef)}
                </View>
                <Text style={styles.note}>{TEXT.ndefOptionNote}</Text>
                <Text style={styles.optionLabel}>{TEXT.timeoutOption}</Text>
                <View style={styles.buttons}>
                    {TIMEOUT_CHOICES.map((value) =>
                        this.renderButton(
                            `timeout-${value}`,
                            `${value} ms`,
                            () => this.setState({ timeoutMs: value }),
                            timeoutMs === value,
                        ),
                    )}
                </View>
                <Text style={styles.note}>{TEXT.timeoutNote}</Text>
                <Text style={styles.note}>{TEXT.sessionNote}</Text>
                <View style={styles.buttons}>
                    {this.renderButton('start-button', TEXT.start, () => this.startSession())}
                    {Platform.OS === 'android' &&
                        this.renderButton('start-later-button', TEXT.startLater, this.startSessionLater)}
                    {this.renderButton('wait-button', TEXT.wait, this.waitForTag)}
                    {this.renderButton('restart-button', TEXT.restart, this.restartPolling)}
                    {this.renderButton('end-button', TEXT.end, this.endSession)}
                </View>
                {this.renderBox('start', TEXT.start)}
                {Platform.OS === 'android' && this.renderBox('startLater', TEXT.startLater)}
                {this.renderBox('wait', TEXT.wait)}
                {this.renderBox('restart', TEXT.restart)}
                {this.renderBox('end', TEXT.end)}
                {this.renderBox('tag', TEXT.tag)}
                <View style={styles.buttons}>
                    {this.renderButton('events-clear-button', TEXT.eventsClear, () => this.setState({ events: [] }))}
                </View>
                <ResultBox
                    testID={testId('events-box')}
                    title={TEXT.events}
                    result={events.length > 0 ? events : undefined}
                />
                <Text style={styles.note}>{TEXT.eventsNote}</Text>

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXT.sectionRead}
                </Text>
                <Text style={styles.optionLabel}>{TEXT.encryptionOption}</Text>
                <View style={styles.buttons}>
                    {ENCRYPTION_CHOICES.map((choice) =>
                        this.renderButton(
                            `encryption-${choice.id}`,
                            choice.label,
                            () => this.setState({ encryption: choice.value }),
                            encryption === choice.value,
                        ),
                    )}
                </View>
                <View style={styles.buttons}>
                    {this.renderButton('read-button', TEXT.read, () => this.read('read', 'card', false))}
                    {this.renderButton('read-sync-button', TEXT.readSync, () => this.read('readSync', 'card', true))}
                    {this.renderButton('read-long-button', TEXT.readLong, () =>
                        this.read('readLong', 'wallets', false),
                    )}
                    {loopRunning
                        ? this.renderButton('loop-stop-button', TEXT.loopStop, this.stopLoop)
                        : this.renderButton('loop-button', TEXT.loopStart, this.loop)}
                </View>
                {this.renderBox('read', TEXT.read)}
                {this.renderBox('readSync', TEXT.readSync)}
                {this.renderBox('readLong', TEXT.readLong)}
                {this.renderBox('loop', TEXT.loop)}
                <Text style={styles.note}>{TEXT.readNote}</Text>

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXT.sectionThreads}
                </Text>
                <View style={styles.buttons}>
                    {this.renderButton('other-module-button', TEXT.otherModule, this.otherModule)}
                </View>
                <Text style={styles.optionLabel}>{TEXT.probeOption}</Text>
                <View style={styles.buttons}>
                    {this.renderButton('probe-off', TEXT.probeOff, () => this.setState({ probe: false }), !probe)}
                    {this.renderButton('probe-on', TEXT.probeOn, () => this.setState({ probe: true }), probe)}
                </View>
                {this.renderBox('otherModule', TEXT.otherModuleBox)}
                {this.renderBox('probe', TEXT.probeBox)}
                <Text style={styles.note}>{TEXT.threadsNote}</Text>

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXT.sectionNdef}
                </Text>
                <View style={styles.buttons}>
                    {this.renderButton('ndef-read-button', TEXT.ndefRead, this.ndefRead)}
                    {this.renderButton('ndef-write-button', TEXT.ndefWrite, this.ndefWrite)}
                </View>
                {this.renderBox('ndefRead', TEXT.ndefRead)}
                {this.renderBox('ndefWrite', TEXT.ndefWrite)}
                <Text style={styles.note}>{TEXT.ndefNote}</Text>
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default NfcTransportTestView;
