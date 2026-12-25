/**
 * Which freezes of a line stop a payment, and who set them (issue 718): `sendFreezeCauses`,
 * `receiveFreezeCauses`, `peerFrozeTrustLine`.
 *
 * The rules come from what two test networks did (fixtures/freezeEffectCases.json: payments of a holder, with
 * the validated result of the ledger, for a freeze and a deep freeze of each side). The lines are real
 * RippleState entries (fixtures/unfreezeCases.json) read by the parser, as the app reads them. A line with a
 * freeze of BOTH sides is the same real entry with the flags of the two sides.
 */
import { RippleStateToTrustLine } from '@common/libs/ledger/parser/entry';

import { isFrozenForPayment, peerFrozeTrustLine, receiveFreezeCauses, sendFreezeCauses } from '../trustLineSide';

import unfreezeCases from './fixtures/unfreezeCases.json';
import freezeEffectCases from './fixtures/freezeEffectCases.json';

const lsfLowFreeze = 0x00400000;
const lsfHighFreeze = 0x00800000;
const lsfLowDeepFreeze = 0x02000000;
const lsfHighDeepFreeze = 0x04000000;

type NetworkName = keyof typeof unfreezeCases.networks;
const NETWORKS = Object.keys(unfreezeCases.networks) as NetworkName[];

const snapshot = (network: NetworkName, label: string) =>
    (unfreezeCases.networks[network].snapshots as any)[label] as { who: string; peer: string; node: any };

/**
 * A real line of a holder (H2 and its issuer ISS, case C/D of unfreezeCases.json) with the freezes of `holder` and
 * `issuer` on it: the flags of the entry for those freezes, nothing else changed. As the holder sees it.
 */
const holderLine = (
    network: NetworkName,
    freezes: { holder?: 'freeze' | 'deep'; issuer?: 'freeze' | 'deep' },
) => {
    // D2: the line of H2 after it lifted its own freeze; the issuer side has no freeze either (C2)
    const { who, node } = snapshot(network, 'D2-holder-unfroze');
    const holderIsLow = node.LowLimit.issuer === who;
    /* eslint-disable no-bitwise */
    let flags = node.Flags & ~(lsfLowFreeze | lsfHighFreeze | lsfLowDeepFreeze | lsfHighDeepFreeze);
    const set = (side: 'low' | 'high', kind?: 'freeze' | 'deep') => {
        if (!kind) return;
        flags |= side === 'low' ? lsfLowFreeze : lsfHighFreeze;
        if (kind === 'deep') flags |= side === 'low' ? lsfLowDeepFreeze : lsfHighDeepFreeze;
    };
    set(holderIsLow ? 'low' : 'high', freezes.holder);
    set(holderIsLow ? 'high' : 'low', freezes.issuer);
    /* eslint-enable no-bitwise */
    return RippleStateToTrustLine({ ...node, Flags: flags >>> 0 }, who);
};

describe.each(NETWORKS)('the freezes that stop a payment of a holder, as the ledger did it (%s)', (network) => {
    const effect = freezeEffectCases.networks[network];
    const NO = 'tecPATH_DRY';

    // the cases of freezeEffectCases.json, with the line of the holder that has that freeze
    const CASES = [
        ['noFreeze', {}],
        ['freezeByIssuer', { issuer: 'freeze' }],
        ['deepFreezeByIssuer', { issuer: 'deep' }],
        ['freezeByHolder', { holder: 'freeze' }],
        ['deepFreezeByHolder', { holder: 'deep' }],
    ] as const;

    it.each(CASES)('%s: a cause for each payment that the ledger refused, none for each one it took', (
        name,
        freezes,
    ) => {
        const line = holderLine(network, freezes);
        const results = (effect as any)[name];
        const send = sendFreezeCauses(line);
        const receive = receiveFreezeCauses(line);

        expect(send.issuer || send.own).toBe(results.holderSendsToOtherHolder === NO);
        expect(receive.issuer || receive.own).toBe(results.holderReceivesFromOtherHolder === NO);
        // the send check of the app gives the same answer
        expect(isFrozenForPayment(line, 'rIssuer', 'rOtherHolder')).toBe(send.issuer || send.own);
        // the cause is the side that set the freeze
        if (send.issuer || receive.issuer) expect(freezes).toHaveProperty('issuer');
        if (send.own || receive.own) expect(freezes).toHaveProperty('holder');
    });

    it('reads the flags of each side of the real entry, as the holder sees them', () => {
        expect(holderLine(network, { holder: 'deep', issuer: 'freeze' })).toMatchObject({
            freeze: true,
            deep_freeze: true,
            freeze_peer: true,
            deep_freeze_peer: false,
        });
    });

    it.each([
        // a send: the freeze of the issuer and the own DEEP freeze stop it, an own ordinary freeze does not
        [{ issuer: 'freeze', holder: 'deep' }, { issuer: true, own: true }, { issuer: false, own: true }],
        [{ issuer: 'deep', holder: 'deep' }, { issuer: true, own: true }, { issuer: true, own: true }],
        [{ issuer: 'deep', holder: 'freeze' }, { issuer: true, own: false }, { issuer: true, own: true }],
        // a receipt: the DEEP freeze of the issuer and any own freeze stop it, an ordinary freeze of the issuer not
        [{ issuer: 'freeze', holder: 'freeze' }, { issuer: true, own: false }, { issuer: false, own: true }],
    ] as const)('both sides froze the line %o: send %o, receive %o', (freezes, send, receive) => {
        const line = holderLine(network, freezes);
        expect(sendFreezeCauses(line)).toEqual(send);
        expect(receiveFreezeCauses(line)).toEqual(receive);
        expect(peerFrozeTrustLine(line)).toBe(true);
    });

    it('the other account of the line froze it: a freeze or a deep freeze of that account, not an own one', () => {
        expect(peerFrozeTrustLine(holderLine(network, {}))).toBe(false);
        expect(peerFrozeTrustLine(holderLine(network, { holder: 'deep' }))).toBe(false);
        expect(peerFrozeTrustLine(holderLine(network, { issuer: 'freeze' }))).toBe(true);
        // the real lines of the issuer of case B: its own deep freeze; for the holder, a deep freeze of the peer
        const { who, peer, node } = snapshot(network, 'B1-after-deep-freeze-try');
        expect(peerFrozeTrustLine(RippleStateToTrustLine(node, who))).toBe(false);
        expect(peerFrozeTrustLine(RippleStateToTrustLine(node, peer))).toBe(true);
    });
});

it('no line: no cause', () => {
    expect(sendFreezeCauses(undefined)).toEqual({ issuer: false, own: false });
    expect(receiveFreezeCauses(undefined)).toEqual({ issuer: false, own: false });
    expect(peerFrozeTrustLine(undefined)).toBe(false);
});
