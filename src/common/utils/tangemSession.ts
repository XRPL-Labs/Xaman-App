import { DeviceEventEmitter, Platform } from 'react-native';
import RNTangemSdk, { OptionsStartSession } from 'tangem-sdk-react-native';

import LoggerService from '@services/LoggerService';

import { TangemCardNotReadError, isTangemCardNotRead } from './tangemCardNotReadError';

let stopLater: ReturnType<typeof setTimeout> | undefined;

/*
 * Android: a call to the NFC manager of the Tangem SDK that threw (issue 651).
 *
 * The native module goes on after such a call (it finishes a stop step by step, it does not let the
 * exception stop the app), so nothing else would show that it happened. It sends this event once per
 * step and app run. It becomes one non-fatal error report with the step, the class of the exception and
 * the place in the code. No message text and no card data: the module does not send them.
 */
export const TANGEM_NFC_MANAGER_FAILURE = 'TangemNfcManagerFailure';

// the steps that the native module names (TangemNfcSession.kt)
const MANAGER_STEPS = ['onStart', 'onStop', 'reader stopSession', 'disableReaderMode', 'clear listener', 'onDestroy'];

// a class name, or a place "Class.method:line": names from code only
const codeName = (value: unknown): string =>
    typeof value === 'string' && /^[\w.$<>]{1,120}(:-?\d{1,6})?$/.test(value) ? value : 'unknown';

export const reportTangemNfcManagerFailure = (event?: { step?: unknown; exception?: unknown; at?: unknown }) => {
    const step = MANAGER_STEPS.includes(event?.step as string) ? (event?.step as string) : 'unknown';
    const exception = new Error(`${codeName(event?.exception)} at ${codeName(event?.at)}`);
    exception.name = 'TangemNfcManagerFailure';
    LoggerService.recordError(`Tangem NFC manager: ${step}`, exception);
};

if (Platform.OS === 'android') {
    DeviceEventEmitter.addListener(TANGEM_NFC_MANAGER_FAILURE, reportTangemNfcManagerFailure);
}

/** Every Tangem card action starts here so attestation stays offline. */
export const startTangemOfflineSession = (
    options: Omit<OptionsStartSession, 'attestationMode'> = {},
): Promise<void> => {
    // a stop that was planned for the session before this one must not end this one
    if (stopLater) {
        clearTimeout(stopLater);
        stopLater = undefined;
    }
    return RNTangemSdk.startSession({
        ...options,
        attestationMode: 'offline',
    });
};

/**
 * Stops the session after a delay (the prompt of the SDK needs a moment to close), unless a new session
 * starts before that. On Android a stop turns the NFC reader off: a stop that arrives late would end the
 * scan of the next try, and that scan would never see a card.
 */
export const stopTangemSessionLater = (delay: number) => {
    if (stopLater) clearTimeout(stopLater);
    stopLater = setTimeout(() => {
        stopLater = undefined;
        RNTangemSdk.stopSession().catch(() => {
            // ignore
        });
    }, delay);
};

/*
 * The right card.
 *
 * The app does not give the card id of the card it expects to the session of the Tangem SDK. With a card
 * id the SDK handles another card itself: it shows "wrong card", keeps the session open and starts the
 * NFC polling again. On some Android phones that polling never finds the next card (issue 564). Without
 * a card id another card ends the session: the app shows its own message, and the next scan is a new
 * session, started by the user with the same button.
 *
 * - sign: the card is known by its wallet key. A card without that wallet answers "wallet not found".
 *   The card id in the answer is checked here.
 * - createWallet and the code changes write to the card, so the check must come before the operation.
 *   The native module does it (`ExpectedCard` in patches/tangem-sdk-react-native): it compares the card
 *   id after the SDK read the card, and ends the session with "wrong card number" before anything is
 *   sent to another card. (iOS resetUserCodes still uses the check of the SDK.)
 */

// TangemSdkError codes, the same on Android and iOS
const WALLET_NOT_FOUND = '30008';
const WRONG_CARD_NUMBER = '50005';

/** The user scanned another card than the one the app asked for. The session is over. */
export class TangemWrongCardError extends Error {
    code = 'WRONG_CARD';

    constructor() {
        super('The scanned Tangem card is not the card the app asked for');
        this.name = 'TangemWrongCardError';
    }
}

export const isTangemWrongCard = (error: unknown): boolean =>
    (error as any)?.name === 'TangemWrongCardError' && (error as any)?.code === 'WRONG_CARD';

/*
 * A card prompt that the native module ended (Android, issue 659).
 *
 * The session of the Tangem SDK waited for ever in two cases: a command that got no answer while the phone
 * says that the card is still there, and a prompt with no card at all. The module now ends both: a command
 * with no answer fails (90001), and a prompt with no card contact for one minute is closed (90002). The
 * user did not cancel and the card did not refuse: the card was not read. One error and one text for both.
 */
const CARD_NO_ANSWER = '90001';
const PROMPT_TIME_LIMIT = '90002';

export { TangemCardNotReadError, isTangemCardNotRead };

export const sameTangemCardId = (one?: string, other?: string): boolean =>
    !!one && !!other && String(one).toUpperCase() === String(other).toUpperCase();

/*
 * Card prompts.
 *
 * A card operation (scan, sign, create a wallet, change a code) shows the NFC prompt of the Tangem
 * SDK until the card answered or the user cancelled. On Android the scan can pause and resume the
 * app. That is not the user leaving Xaman. AuthenticationService asks `tangemCardPromptOpen` and
 * does not run its lock check for such a pause: a lock in the middle of a flow that needs several
 * scans (the back-up card set-up) closed that flow.
 *
 * Every card operation goes through `TangemCard`, so no flow is left out (a test checks that no
 * other file calls these SDK methods).
 */

// the resume of the app can arrive a moment after the SDK gave its answer
const AFTER_PROMPT_MS = 2000;
// a prompt that never answers does not keep the lock away
const LONGEST_PROMPT_MS = 2 * 60 * 1000;

let open: number[] = [];
let lastClosed = 0;

export const tangemCardPromptOpen = (now: number = Date.now()): boolean => {
    open = open.filter((started) => now - started < LONGEST_PROMPT_MS);
    return open.length > 0 || (lastClosed > 0 && now - lastClosed < AFTER_PROMPT_MS);
};

const withPrompt = async <T>(operation: () => Promise<T>): Promise<T> => {
    const started = Date.now();
    open.push(started);
    try {
        return await operation();
    } catch (error: any) {
        if ([CARD_NO_ANSWER, PROMPT_TIME_LIMIT].includes(String(error?.code))) {
            throw new TangemCardNotReadError(String(error.code));
        }
        throw error;
    } finally {
        const at = open.indexOf(started);
        if (at !== -1) open.splice(at, 1);
        lastClosed = Date.now();
    }
};

const forExpectedCard = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
        return await withPrompt(operation);
    } catch (error: any) {
        if ([WALLET_NOT_FOUND, WRONG_CARD_NUMBER].includes(String(error?.code))) {
            throw new TangemWrongCardError();
        }
        throw error;
    }
};

type Sdk = typeof RNTangemSdk;
type SignOptions = Parameters<Sdk['sign']>[0];

/** The card operations of the Tangem SDK. Use these, not `RNTangemSdk`, for anything that shows the NFC prompt. */
export const TangemCard = {
    scanCard: (...args: Parameters<Sdk['scanCard']>) => withPrompt(() => RNTangemSdk.scanCard(...args)),
    /** `cardId` is the card the app expects. The SDK does not get it; the answer is checked against it. */
    sign: async (options: SignOptions) => {
        const { cardId, ...withoutCardId } = options;
        if (!cardId) throw new Error('cardId is required');
        const result = await forExpectedCard(() => RNTangemSdk.sign(withoutCardId as SignOptions));
        if (!sameTangemCardId(result?.cardId, cardId)) throw new TangemWrongCardError();
        return result;
    },
    createWallet: (...args: Parameters<Sdk['createWallet']>) =>
        forExpectedCard(() => RNTangemSdk.createWallet(...args)),
    setAccessCode: (...args: Parameters<Sdk['setAccessCode']>) =>
        forExpectedCard(() => RNTangemSdk.setAccessCode(...args)),
    setPasscode: (...args: Parameters<Sdk['setPasscode']>) =>
        forExpectedCard(() => RNTangemSdk.setPasscode(...args)),
    resetUserCodes: (...args: Parameters<Sdk['resetUserCodes']>) =>
        forExpectedCard(() => RNTangemSdk.resetUserCodes(...args)),
};

/** For tests. */
export const resetTangemCardPrompts = () => {
    open = [];
    lastClosed = 0;
    if (stopLater) clearTimeout(stopLater);
    stopLater = undefined;
};
