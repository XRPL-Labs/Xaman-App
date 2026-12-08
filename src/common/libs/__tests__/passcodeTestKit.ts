/**
 * Test tools for the passcode scheme tests (issue 621). Not a test file.
 *
 * - A deterministic stand-in for the native Argon2id and the native random bytes (the Jest set-up has neither).
 *   It is NOT Argon2id: the same input gives the same output, and every input value changes the output. The one
 *   test with a published Argon2id answer is in passcodeScheme.test.ts.
 * - A vault store in memory in place of the native vault module, with a hook that can stop a call (the app is
 *   ended at that point: the call never gives an answer).
 */
import { NativeModules } from 'react-native';

const crypto = jest.requireActual('crypto');

/* Argon2id stand-in ==================================================================== */
export type Argon2idCall = {
    password: string;
    salt: string;
    iterations: number;
    memoryKiB: number;
    parallelism: number;
    length: number;
};

export const fakeArgon2idValue = (params: Argon2idCall): string => {
    const input = [
        params.password,
        params.salt,
        params.iterations,
        params.memoryKiB,
        params.parallelism,
        params.length,
    ].join('|');
    let out = Buffer.alloc(0);
    for (let block = 0; out.length < params.length; block += 1) {
        out = Buffer.concat([out, crypto.createHash('sha256').update(`fake-argon2id|${block}|${input}`).digest()]);
    }
    return out.subarray(0, params.length).toString('hex');
};

export const installFakeArgon2id = () => {
    const argon2id = jest.fn(async (params: Argon2idCall) => fakeArgon2idValue(params));
    const randomBytes = jest.fn(async (params: { length: number }) =>
        crypto.randomBytes(params.length).toString('hex'),
    );
    const CryptoModule = NativeModules.CryptoModule as any;
    CryptoModule.argon2id = argon2id;
    CryptoModule.randomBytes = randomBytes;
    return { argon2id, randomBytes };
};

export const removeFakeArgon2id = () => {
    const CryptoModule = NativeModules.CryptoModule as any;
    delete CryptoModule.argon2id;
    delete CryptoModule.randomBytes;
};

/* Vault store in memory ==================================================================== */
export type VaultCall = { operation: string; args: any[]; index: number };

// a promise that never gives an answer: the app was ended during this call
const never = () => new Promise<never>(() => {});

export const installMemoryVault = () => {
    const blobs = new Map<string, { data: string; key: string }>();
    const calls: VaultCall[] = [];
    const state: {
        // 'before': the call has no effect; 'after': the call has its effect; in both cases no answer comes
        stop?: (call: VaultCall) => 'before' | 'after' | 'partial' | undefined;
        stopped: boolean;
    } = { stopped: false };

    const VaultManagerModule = NativeModules.VaultManagerModule as any;
    const original = { ...VaultManagerModule };

    const wrap = (operation: string, effect: (...args: any[]) => any, partial?: (...args: any[]) => void) => {
        return jest.fn(async (...args: any[]) => {
            if (state.stopped) return never();
            const call = { operation, args, index: calls.length };
            calls.push(call);
            const stop = state.stop?.(call);
            if (stop === 'before') {
                state.stopped = true;
                return never();
            }
            if (stop === 'partial' && partial) {
                partial(...args);
                state.stopped = true;
                return never();
            }
            const result = effect(...args);
            if (stop === 'after') {
                state.stopped = true;
                return never();
            }
            return result;
        });
    };

    const reject = (code: string, message: string) => {
        throw Object.assign(new Error(message), { code });
    };

    VaultManagerModule.vaultExist = wrap('exist', (name: string) => blobs.has(name));
    VaultManagerModule.openVault = wrap('open', (name: string, key: string) => {
        const item = blobs.get(name);
        if (!item) return reject('VAULT_NOT_EXIST', 'no such vault');
        if (item.key !== key) return reject('-1', 'wrong key');
        return item.data;
    });
    VaultManagerModule.createVault = wrap('create', (name: string, data: string, key: string) => {
        if (blobs.has(name)) return reject('VAULT_ALREADY_EXIST', 'exists');
        blobs.set(name, { data, key });
        return true;
    });
    VaultManagerModule.purgeVault = wrap('purge', (name: string) => {
        blobs.delete(name);
        return true;
    });
    VaultManagerModule.reKeyBatchVaults = wrap(
        'reKeyBatch',
        (names: string[], oldKey: string, newKey: string) => {
            for (const name of names) {
                const item = blobs.get(name);
                if (!item || item.key !== oldKey) return reject('-1', 'bad old key');
            }
            for (const name of names) blobs.set(name, { data: blobs.get(name)!.data, key: newKey });
            return true;
        },
        // ended halfway: the first vault has the new key, the second one is moved to its native recovery name
        (names: string[], oldKey: string, newKey: string) => {
            const [first, second] = names;
            if (first && blobs.get(first)?.key === oldKey) {
                blobs.set(first, { data: blobs.get(first)!.data, key: newKey });
            }
            if (second && blobs.has(second)) {
                blobs.set(`${second}_RECOVER`, blobs.get(second)!);
                blobs.delete(second);
            }
        },
    );

    return {
        blobs,
        calls,
        state,
        // the app starts again: the stopped calls stay without an answer, new calls work
        restart: () => {
            state.stop = undefined;
            state.stopped = false;
            calls.length = 0;
        },
        remove: () => {
            Object.keys(VaultManagerModule).forEach((key) => delete VaultManagerModule[key]);
            Object.assign(VaultManagerModule, original);
        },
    };
};
