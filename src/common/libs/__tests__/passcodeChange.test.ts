import { createPasscodeChange, PASSCODE_CHANGE_JOURNAL } from '../passcodeChange';

jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@store/repositories/account', () => ({ __esModule: true, default: {} }));

const setup = () => {
    const blobs = new Map<string, { data: string; key: string }>();
    let current = 'old';
    const vault = {
        exist: jest.fn(async (name: string) => blobs.has(name)),
        open: jest.fn(async (name: string, key: string) => {
            const item = blobs.get(name);
            return item?.key === key ? item.data : undefined;
        }),
        create: jest.fn(async (name: string, data: string, key: string) => {
            if (blobs.has(name)) throw new Error('exists');
            blobs.set(name, { data, key });
            return true;
        }),
        purge: jest.fn(async (name: string) => {
            blobs.delete(name);
            return true;
        }),
        getStorageEncryptionKey: jest.fn(async () => Buffer.from('device-realm-key')),
        reKeyBatch: jest.fn(async (names: string[], oldKey: string, newKey: string) => {
            for (const name of names) {
                const item = blobs.get(name)!;
                if (item.key !== oldKey) throw new Error('bad old key');
                blobs.set(name, { ...item, key: newKey });
            }
            return true;
        }),
    };
    const deps = {
        vault,
        readHash: () => current,
        writeHash: jest.fn((hash: string) => {
            current = hash;
        }),
        hash: jest.fn(async () => 'new'),
        names: () => ['A', 'B'],
    };
    const seed = async (committed = 'old') => {
        current = committed;
        blobs.set(PASSCODE_CHANGE_JOURNAL, {
            data: JSON.stringify({
                version: 1,
                oldKey: 'old',
                newKey: 'new',
                names: ['A', 'B'],
            }),
            key: Buffer.from('device-realm-key').toString('hex'),
        });
    };
    for (const name of ['A', 'B']) blobs.set(name, { data: `secret-${name}`, key: 'old' });
    return { blobs, vault, deps, seed, service: createPasscodeChange(deps) };
};

describe('durable passcode change', () => {
    it('commits settings only after vault rekey succeeds and deletes the journal', async () => {
        const { service, vault, deps, blobs } = setup();
        vault.reKeyBatch.mockImplementationOnce(async () => {
            expect(deps.readHash()).toBe('old');
            expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(true);
            for (const name of ['A', 'B']) blobs.set(name, { data: `secret-${name}`, key: 'new' });
            return true;
        });
        await service.change('123456');
        expect(deps.readHash()).toBe('new');
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
    });

    it('rejects failed hashing without changing a vault or leaving a pending task', async () => {
        const { service, deps, vault } = setup();
        deps.hash.mockResolvedValueOnce('');
        await expect(service.change('123456')).rejects.toThrow('Unable to store');
        expect(vault.reKeyBatch).not.toHaveBeenCalled();
        expect(deps.writeHash).not.toHaveBeenCalled();
    });

    it('does not start rekey if durable journal storage fails', async () => {
        const { service, vault, deps } = setup();
        vault.create.mockRejectedValueOnce(new Error('storage full'));
        await expect(service.change('123456')).rejects.toThrow('storage full');
        expect(vault.reKeyBatch).not.toHaveBeenCalled();
        expect(deps.readHash()).toBe('old');
    });

    it('rolls back a partially replaced batch and reports failure', async () => {
        const { service, vault, deps, blobs } = setup();
        vault.reKeyBatch.mockImplementationOnce(async () => {
            blobs.set('A', { data: 'secret-A', key: 'new' });
            blobs.set('B_RECOVER', blobs.get('B')!);
            blobs.delete('B');
            throw new Error('injected native write failure');
        });
        await expect(service.change('123456')).rejects.toThrow('injected native');
        expect(deps.readHash()).toBe('old');
        expect(await vault.open('A', 'old')).toBe('secret-A');
        expect(await vault.open('B', 'old')).toBe('secret-B');
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
        expect(blobs.has('B_RECOVER')).toBe(false);
    });

    it.each(['before rekey', 'partial rekey', 'after commit'])('recovers on launch: %s', async (phase) => {
        const { service, seed, vault, blobs, deps } = setup();
        await seed(phase === 'after commit' ? 'new' : 'old');
        if (phase !== 'before rekey') blobs.set('A', { data: 'secret-A', key: 'new' });
        if (phase === 'partial rekey') {
            blobs.set('B_RECOVER', blobs.get('B')!);
            blobs.delete('B');
        } else if (phase === 'after commit') blobs.set('B', { data: 'secret-B', key: 'new' });
        await service.recover();
        for (const name of ['A', 'B']) expect(await vault.open(name, deps.readHash())).toBe(`secret-${name}`);
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
    });

    it('retains recovery material if restoration fails, then resumes on another launch', async () => {
        const { service, seed, vault, blobs, deps } = setup();
        await seed();
        blobs.set('A', { data: 'secret-A', key: 'new' });
        const create = vault.create.getMockImplementation()!;
        vault.create.mockImplementation(async (name, data, key) => {
            if (name === 'A') throw new Error('storage unavailable');
            return create(name, data, key);
        });
        await expect(service.recover()).rejects.toThrow('storage unavailable');
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(true);
        expect(blobs.has('A_PASSCODE_RECOVER')).toBe(true);
        vault.create.mockImplementation(create);
        await createPasscodeChange(deps).recover();
        expect(await vault.open('A', 'old')).toBe('secret-A');
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
    });

    it('restores old-key vaults if committing settings fails', async () => {
        const { service, deps, vault } = setup();
        deps.writeHash.mockImplementationOnce(() => {
            throw new Error('Realm full');
        });
        await expect(service.change('123456')).rejects.toThrow('Realm full');
        for (const name of ['A', 'B']) expect(await vault.open(name, 'old')).toBe(`secret-${name}`);
    });
});

it('keeps committed rekey recovery available when journal cleanup fails', async () => {
    const { service, deps, vault, blobs } = setup();
    const purge = vault.purge.getMockImplementation()!;
    let fail = true;
    vault.purge.mockImplementation(async (name) => {
        if (name === PASSCODE_CHANGE_JOURNAL && fail) {
            fail = false;
            throw new Error('cleanup unavailable');
        }
        return purge(name);
    });
    await expect(service.change('123456')).resolves.toBeUndefined();
    expect(deps.readHash()).toBe('new');
    expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(true);
    await createPasscodeChange(deps).recover();
    expect(await vault.open('A', 'new')).toBe('secret-A');
    expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
});

it('retains recovery copies until every primary is restored, then removes all recovery variants', async () => {
    const { service, seed, vault, blobs, deps } = setup();
    await seed();
    blobs.set('A', { data: 'secret-A', key: 'new' });
    blobs.set('B_RECOVER', blobs.get('B')!);
    blobs.delete('B');
    const create = vault.create.getMockImplementation()!;
    vault.create.mockImplementation(async (name, data, key) => {
        if (name === 'B') throw new Error('storage unavailable');
        return create(name, data, key);
    });
    await expect(service.recover()).rejects.toThrow('storage unavailable');
    expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(true);
    expect(blobs.has('A_PASSCODE_RECOVER')).toBe(true);
    expect(blobs.has('B_RECOVER')).toBe(true);
    vault.create.mockImplementation(create);
    await createPasscodeChange(deps).recover();
    for (const name of ['A', 'B']) {
        expect(await vault.open(name, 'old')).toBe(`secret-${name}`);
        expect(blobs.has(`${name}_RECOVER`)).toBe(false);
        expect(blobs.has(`${name}_PASSCODE_RECOVER`)).toBe(false);
    }
    expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
});

describe('the marker of the passcode scheme (issue 621)', () => {
    it('commits the hash with the marker of its scheme, after the vault rekey', async () => {
        const { service, deps, vault } = setup();
        deps.hash.mockResolvedValueOnce({ hash: 'new', scheme: 'marker of new' } as any);
        vault.reKeyBatch.mockImplementationOnce(async (names: string[], oldKey: string, newKey: string) => {
            expect(deps.writeHash).not.toHaveBeenCalled();
            expect([oldKey, newKey]).toEqual(['old', 'new']);
            return true;
        });
        await service.change('123456');
        expect(deps.writeHash).toHaveBeenCalledTimes(1);
        expect(deps.writeHash).toHaveBeenCalledWith('new', 'marker of new');
    });

    it('commits a hash without a marker with no marker (scheme 1)', async () => {
        const { service, deps } = setup();
        await service.change('123456');
        expect(deps.writeHash).toHaveBeenCalledWith('new', undefined);

        const second = setup();
        second.deps.hash.mockResolvedValueOnce({ hash: 'new' } as any);
        await second.service.change('123456');
        expect(second.deps.writeHash).toHaveBeenCalledWith('new', undefined);
    });

    it('keeps the marker out of the journal: it holds the two vault keys and the names only', async () => {
        const { service, deps, vault, blobs } = setup();
        deps.hash.mockResolvedValueOnce({ hash: 'new', scheme: 'marker of new' } as any);
        let journal = '';
        vault.reKeyBatch.mockImplementationOnce(async () => {
            journal = blobs.get(PASSCODE_CHANGE_JOURNAL)!.data;
            throw new Error('stop');
        });
        await expect(service.change('123456')).rejects.toThrow('stop');
        expect(JSON.parse(journal)).toEqual({ version: 1, oldKey: 'old', newKey: 'new', names: ['A', 'B'] });
    });

    it('rejects an empty hash with a marker without changing a vault', async () => {
        const { service, deps, vault } = setup();
        deps.hash.mockResolvedValueOnce({ hash: '', scheme: 'marker' } as any);
        await expect(service.change('123456')).rejects.toThrow('Unable to store');
        expect(vault.reKeyBatch).not.toHaveBeenCalled();
        expect(deps.writeHash).not.toHaveBeenCalled();
    });
});

describe('one change at a time, from the committed hash', () => {
    it('gives a second call with the same passcode the promise of the change that runs: one journal', async () => {
        const { service, deps, vault, blobs } = setup();
        const first = service.change('123456');
        const second = service.change('123456');
        expect(second).toBe(first);
        await first;
        expect(deps.hash).toHaveBeenCalledTimes(1);
        expect(vault.reKeyBatch).toHaveBeenCalledTimes(1);
        expect(deps.writeHash).toHaveBeenCalledTimes(1);
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
    });

    it('refuses another passcode while a change runs, before any vault call', async () => {
        const { service, deps, vault } = setup();
        const first = service.change('123456');
        const calls = () => Object.values(vault).reduce((sum, mock) => sum + mock.mock.calls.length, 0);
        const before = calls();
        await expect(service.change('654321')).rejects.toThrow('A passcode change runs already');
        expect(calls()).toBe(before);
        await first;
        expect(deps.hash).toHaveBeenCalledTimes(1);
        expect(deps.readHash()).toBe('new');
    });

    it.each(['a change that worked', 'a change that failed'])('lets the next change start after %s', async (kind) => {
        const { service, deps, vault } = setup();
        if (kind === 'a change that failed') {
            vault.reKeyBatch.mockRejectedValueOnce(new Error('injected'));
            await expect(service.change('123456')).rejects.toThrow('injected');
        } else {
            await service.change('123456');
            deps.hash.mockResolvedValueOnce('newer');
        }
        await service.change('123456');
        expect(deps.readHash()).toBe(kind === 'a change that failed' ? 'new' : 'newer');
    });

    it('starts the journal from the hash that is committed after the new hash is made', async () => {
        const { service, deps, vault, blobs } = setup();
        // the committed hash changes while the new hash is made (what a second change would do)
        deps.hash.mockImplementationOnce(async () => {
            for (const name of ['A', 'B']) blobs.set(name, { data: `secret-${name}`, key: 'mid' });
            deps.writeHash('mid');
            deps.writeHash.mockClear();
            return 'new';
        });
        let journal: any;
        vault.reKeyBatch.mockImplementationOnce(async (names: string[], oldKey: string, newKey: string) => {
            journal = JSON.parse(blobs.get(PASSCODE_CHANGE_JOURNAL)!.data);
            for (const name of names) blobs.set(name, { data: blobs.get(name)!.data, key: newKey });
            expect(oldKey).toBe('mid');
            return true;
        });
        await service.change('123456');
        expect(journal).toMatchObject({ oldKey: 'mid', newKey: 'new' });
        expect(deps.readHash()).toBe('new');
        for (const name of ['A', 'B']) expect(await vault.open(name, 'new')).toBe(`secret-${name}`);
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
    });
});

describe('a journal that is not of the committed hash', () => {
    const stale = async () => {
        const kit = setup();
        await kit.seed('other');
        for (const name of ['A', 'B']) kit.blobs.set(name, { data: `secret-${name}`, key: 'other' });
        return kit;
    };

    it('is removed with its leftovers when every named vault opens with the committed hash', async () => {
        const { service, blobs, vault, deps } = await stale();
        blobs.set('A_RECOVER', { data: 'secret-A', key: 'old' });
        blobs.set('B_PASSCODE_RECOVER', { data: 'secret-B', key: 'new' });
        await service.recover();
        expect(blobs.has(PASSCODE_CHANGE_JOURNAL)).toBe(false);
        expect([...blobs.keys()].sort()).toEqual(['A', 'B']);
        for (const name of ['A', 'B']) expect(await vault.open(name, 'other')).toBe(`secret-${name}`);
        expect(deps.readHash()).toBe('other');
        expect(deps.writeHash).not.toHaveBeenCalled();
        expect(vault.create).not.toHaveBeenCalled();
        expect(vault.reKeyBatch).not.toHaveBeenCalled();
    });

    it.each(['old', 'new', 'gone'])('stops, and changes nothing, when one named vault is on "%s"', async (where) => {
        const { service, blobs, vault } = await stale();
        if (where === 'gone') blobs.delete('B');
        else blobs.set('B', { data: 'secret-B', key: where });
        const before = JSON.stringify([...blobs.entries()]);
        await expect(service.recover()).rejects.toThrow('Passcode recovery hash mismatch');
        expect(JSON.stringify([...blobs.entries()])).toBe(before);
        expect(vault.purge).not.toHaveBeenCalled();
        expect(vault.create).not.toHaveBeenCalled();
    });

    it('stops when there is no committed hash', async () => {
        const { service, blobs, seed } = await stale();
        await seed('');
        const before = JSON.stringify([...blobs.entries()]);
        await expect(service.recover()).rejects.toThrow('Passcode recovery hash mismatch');
        expect(JSON.stringify([...blobs.entries()])).toBe(before);
    });
});
