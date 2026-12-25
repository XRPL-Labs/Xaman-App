/**
 * Feature test: Front record (issue #721). The reads of the page and the text of one log line.
 *
 * The reads are the helpers of the app (`src/common/helpers/device.ts`), the same that the lock rule
 * (`AuthenticationService`) uses. All three only read on the native side (Android `FrontRecord.read()`,
 * `BootIdentity.read()`, `SystemClock`; iOS atomic loads of the record and the clocks): a read does not move
 * the counter and does not change what the lock rule sees. This page does not use `AuthenticationService`.
 */
import { GetBootId, GetElapsedRealtime, GetFrontRecord, HasFrontRecord } from '@common/helpers/device';

export type FrontRecordValue = Awaited<ReturnType<typeof GetFrontRecord>>;

export const Reads = {
    /** this native build has the record */
    hasRecord: (): boolean => HasFrontRecord(),
    /** the record: leaves, last leave, now, asleep; undefined when the build has none or the answer is not usable */
    record: (): Promise<FrontRecordValue> => GetFrontRecord(),
    /** the identity of this run of the device; null: the system gives none; undefined: no such call */
    bootId: (): Promise<string | null | undefined> => GetBootId(),
    /** the elapsed real time of the device in seconds (rejects when the answer is not valid) */
    realTime: (): Promise<number> => GetElapsedRealtime(),
};

const FIELDS = ['leaves', 'lastLeaveAt', 'now', 'asleep', 'lastLeaveAsleep'] as const;
// the fields that get their change in the line, with the unit of the change
const DELTAS: Partial<Record<(typeof FIELDS)[number], string>> = { leaves: '', now: ' s', asleep: ' ms' };

const number = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const shown = (value: unknown): string => {
    const known = number(value);
    return known === undefined ? '?' : `${known}`;
};

/**
 * One line of the log: the time, the event, the app state, and each field of the record before → after.
 * `before` is the newest record that the page had before the event, `after` the record read at the event.
 */
export const logLine = (
    at: Date,
    event: string,
    appState: string,
    before: FrontRecordValue,
    after: FrontRecordValue,
): string => {
    const head = `${at.toISOString()} ${event} (app state ${appState})`;
    if (!after) return `${head} record: none (undefined)`;

    const parts = FIELDS.map((field) => {
        const from = number(before?.[field]);
        const to = number(after[field]);
        const unit = DELTAS[field];
        let change = '';
        if (unit !== undefined && from !== undefined && to !== undefined) {
            const difference = to - from;
            change = ` (${difference >= 0 ? '+' : ''}${difference}${unit})`;
        }
        return `${field} ${shown(before?.[field])}→${shown(after[field])}${change}`;
    });
    return `${head} ${parts.join(', ')}`;
};
