# Device enrollment at first unlock

Xaman 5.5.0 can enroll an existing registration when the user first opens the update, or a new one after setup. The normal authenticated ping response advertises supported providers. Without an offer, a compatible native module and a matching build environment, the app does nothing.

The enrollment runs in the background. Two small authenticated pings request a one-time challenge and submit proof. They go directly through ApiService, so they never repeat profile, badge, terms, push token or account synchronization. The backend decides whether to record the enrollment. Existing app behavior stays the same on every outcome.

- iOS uses DeviceCheck's DCAppAttestService. Enable the App Attest capability on the explicit app identifier and refresh signing profiles before distribution. The entitlement and the bridge use the same Xcode setting, development for Debug and production for Release. Use a physical phone for testing. The private key never leaves the Secure Enclave.
- Android uses standard Play Integrity. The server supplies the public linked Cloud project number. Verify the Play signing certificate and API quota in the Play Console before rollout. Test with a Play-installed build on a licensed account.
- Both platforms hash one UTF-8 text with SHA-256: the challenge, a dot, and the access token of this registration in lower case. The server checks the proof with the token of the device that hands it in, so a proof is of use only for the registration that made it. Android encodes the hash as unpadded base64url. No store credential belongs in this project.

A local preference remembers only a server acknowledgment for this API, device UUID and provider. Clearing it causes a server check. An existing enrollment is acknowledged without a new provider call. Failed attempts can retry on another launch, and one time more from Settings > Advanced > "Re-register for push notifications" (with no message). The server accepts one attempt per device per day. No attestation result relaxes any check or guarantees the origin of a future request.

## Release checks

1. Test an upgrade on an enrolled wallet. Confirm the normal ping and UI finish while the provider response is pending.
2. Check that the backend receives exactly one registration per device. Relaunch and verify the provider is skipped.
3. Verify that an older server, offline startup, missing native bridge and unavailable provider leave unlock and normal sync working. Use an isolated test backend for these checks.
4. Run the tests in `src/services/__tests__/deviceAttestation.test.ts` and `pingVersionFields.test.ts`. Check the signed iOS entitlement and Android release permissions when building the store binaries.
