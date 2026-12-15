import { NativeModules, Platform } from 'react-native';

import { ApiUrl, Endpoints } from '@common/constants/endpoints';
import Preferences from '@common/libs/preferences';
import ProfileRepository from '@store/repositories/profile';
import ApiService from '@services/ApiService';

type Offer = XamanBackend.PingResponse['deviceAttestation'];
type Proof = { proof: string; keyId?: string };

let attempted: string | undefined;
let running = false;
let last: { offer: Offer; device: string } | undefined;

// Only the authenticated API can confirm enrollment. This local marker merely avoids repeat requests.
const enroll = async (offer: Offer, device: string) => {
    const native = NativeModules.DeviceAttestationModule;
    const platform = Platform.OS;
    if (!device || !native || !offer) return;
    if (platform === 'ios') {
        if (!native.supported || !offer.ios || native.environment !== offer.ios) return;
    } else if (platform !== 'android' || offer.android !== true) {
        return;
    }

    const marker = [ApiUrl, device, platform, platform === 'ios' ? offer.ios : 'play'].join('/');
    if (attempted === marker) return;
    attempted = marker;
    if ((await Preferences.get(Preferences.keys.DEVICE_ATTESTATION)) === marker) return;

    const current = () => ProfileRepository.getProfile()?.deviceUUID === device;
    const ping = async (body: object) => {
        if (!current()) return undefined;
        const response = await ApiService.fetch(Endpoints.Ping, 'POST', null, {
            deviceAttestation: { platform, ...body },
        });
        return response?.deviceAttestation;
    };

    let result = await ping({ action: 'challenge' });
    if (result?.registered !== true) {
        const challenge = result?.challenge;
        if (!current() || typeof challenge !== 'string' || !/^xaman-v1\.[A-Za-z0-9_-]{43}$/.test(challenge)) return;

        // The proof covers the challenge and the access token of this registration. The server checks it with
        // the token of the device that hands it in: a proof of this phone is worth nothing for another
        // registration, also when something between the app and the server changed the challenge.
        const token = ProfileRepository.getProfile()?.accessToken;
        if (typeof token !== 'string' || token.length < 32) return;
        const bound = `${challenge}.${token.toLowerCase()}`;

        let proof: Proof;
        if (platform === 'ios') {
            proof = await native.appAttest(bound, device);
        } else {
            const project = result.cloudProjectNumber;
            if (typeof project !== 'string' || !/^[1-9][0-9]{0,17}$/.test(project)) return;
            proof = { proof: await native.playIntegrity(bound, project) };
        }
        result = await ping({ action: 'register', challenge, ...proof });
    }

    if (result?.registered === true && current()) {
        await Preferences.set(Preferences.keys.DEVICE_ATTESTATION, marker);
    }
};

// One attempt per process and device. An unsupported phone, a network failure or a missing native
// module (older binary running an OTA update) must never interrupt unlock or leak proof data to logs.
const run = (offer: Offer, device: string) => {
    if (running) return;
    running = true;
    enroll(offer, device)
        .catch(() => undefined)
        .finally(() => {
            running = false;
        });
};

export const startDeviceAttestation = (offer: Offer, device: string) => {
    last = { offer, device };
    run(offer, device);
};

// Settings > Advanced > "Re-register for push notifications": one more attempt in this process, with the
// offer of the last ping. No offer, an enrollment on record or the wait time of the server: nothing happens.
export const retryDeviceAttestation = () => {
    if (!last || running) return;
    attempted = undefined;
    run(last.offer, last.device);
};
