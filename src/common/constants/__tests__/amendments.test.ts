/**
 * The table of amendment names and IDs (issue 628).
 *
 * The ID of an amendment is SHA-512Half of its name: the first 32 bytes of SHA-512, as upper case hex.
 * A wrong ID makes `isFeatureEnabled(name)` test another amendment (or none), and nothing shows that
 * while the networks in use have both amendments on or both off.
 */
import Amendments from '../amendments';

import xahauReply from '@common/libs/ledger/utils/__tests__/fixtures/definitions/live-xahau.json';

const { createHash } = jest.requireActual('crypto');

const sha512Half = (name: string): string => createHash('sha512').update(name).digest('hex').slice(0, 64).toUpperCase();

const table = Object.entries(Amendments) as Array<[string, string]>;

describe('Amendments table', () => {
    it('has the known names', () => {
        expect(table.length).toBeGreaterThanOrEqual(42);
        expect(Object.keys(Amendments)).toEqual(expect.arrayContaining(['Hooks', 'URIToken']));
    });

    it.each(table)('%s: the ID is SHA-512Half of the name', (name, id) => {
        expect(id).toBe(sha512Half(name));
    });

    it('has no ID twice', () => {
        const ids = table.map(([, id]) => id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    // an answer of a real Xahau node (`server_definitions`), recorded in the repository
    describe('against the recorded answer of a Xahau node', () => {
        const features = (xahauReply as any).result.features as Record<string, { name: string }>;
        const nodeIdByName = new Map(Object.entries(features).map(([id, feature]) => [feature.name, id]));

        it('the node knows Hooks and URIToken', () => {
            expect(nodeIdByName.has('Hooks')).toBe(true);
            expect(nodeIdByName.has('URIToken')).toBe(true);
        });

        it('each name that the node knows has the ID of the node', () => {
            const known = table.filter(([name]) => nodeIdByName.has(name));
            expect(known.length).toBeGreaterThan(30);
            for (const [name, id] of known) {
                expect(`${name} ${id}`).toBe(`${name} ${nodeIdByName.get(name)}`);
            }
        });

        it('each name of the node gives its ID with SHA-512Half', () => {
            for (const [id, feature] of Object.entries(features)) {
                expect(`${feature.name} ${sha512Half(feature.name)}`).toBe(`${feature.name} ${id}`);
            }
        });
    });
});
