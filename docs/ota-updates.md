# Over-the-air updates

Xaman can receive JS-only updates over the air (self-hosted, signed expo-updates; every store build is its own
runtime).

The documentation lives in the backend repository, which is private:
**[XRPL-Labs/Xaman-API](https://github.com/XRPL-Labs/Xaman-API), [`docs/ota-updates.md`](https://github.com/XRPL-Labs/Xaman-API/blob/master/docs/ota-updates.md)**.
It covers how updates work, what may ship over the air, publishing, store builds and troubleshooting.

This page has the part that lives in this repository: which certificate a build trusts.

## Which updates a build accepts

A build runs an update only when the update is signed. The build configuration says which signature it accepts.
There are two modes. A build has exactly one, the same on iOS and Android, and
[`scripts/ota/check-config.js`](../scripts/ota/check-config.js) (pre-commit hook and the endpoints check) refuses
anything else.

| | Single certificate | Certificate chain |
|---|---|---|
| File in this repository | `certs/ota-certificate.pem` | `certs/ota-root-certificate.pem` |
| What the build embeds | The code signing certificate | A root certificate. It can not sign an update |
| Who signs an update | The key of that certificate | The key of a signing certificate that the root issued |
| What the server sends | The update and its signature | The update, its signature and the signing certificate |
| New signing key | Needs a new store build | Needs no new build: the root issues a new signing certificate |
| iOS, `ios/Xaman/Expo.plist` | `EXUpdatesCodeSigningMetadata` keyid `main` | keyid `root`, `EXUpdatesCodeSigningIncludeManifestResponseCertificateChain` true |
| Android, `AndroidManifest.xml` | `CODE_SIGNING_METADATA` keyid `main` | keyid `root`, `CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN` true |

A store build keeps the mode it was built with: the configuration is part of the native build, and an update can not
change it (`ota-rules.json` refuses `ios/**`, `android/**` and `certs/**`). So a build with the single certificate
keeps taking updates signed with that certificate, also after later builds use a chain.

### What expo-updates checks in chain mode

Read from expo-updates 0.25.28 (`ios/EXUpdates/CodeSigning/`, `android/.../updates/codesigning/`) and tested on an
iOS simulator and an Android emulator with release builds.

- The app puts its embedded root after the certificates from the server and checks that chain. The root is the only
  trust anchor. Nothing is fetched from the network.
- Every certificate, the root too, must be inside its validity period at the moment of the check.
- The root must be self-signed, must be a CA and must have the key usage "certificate sign".
- The first certificate must have the key usage "digital signature" and the extended key usage "code signing". A
  response without a certificate leaves the root as the first certificate. The Xaman root has neither usage, so such
  a response is always refused.
- The signature of the update must be made with the key of the first certificate (RSA, SHA-256).
- The root in this repository has path length 0: no certificate between the root and the signing certificate is
  accepted.
- A certificate can name an Expo project. The Xaman certificates do not.
- There is no way to call a signing certificate back. It stops being accepted when its validity period ends.

`check-config.js` refuses a root that does not fit: not a CA, no path length 0, a root that could sign an update
itself, an RSA key under 3072 bits, a test certificate.

### Put a root certificate in the build

```
node scripts/ota/set-root-certificate.js <root certificate .pem>
```

The script takes the public certificate only (a file with a private key is refused). It checks the certificate,
writes `certs/ota-root-certificate.pem`, removes `certs/ota-certificate.pem`, sets the certificate, the keyid and the
chain setting for both platforms, and runs `check-config.js`. It prints the SHA-256 of the root: compare it with the
value from the machine that made the root. Then commit the changed files. The next store build is a chain build;
`scripts/ota/build-record.js` writes that into its build record, and the publish tooling signs for it with the
signing key under that root.

The keys, where they are kept, and the steps to make and replace them are in the backend repository
(`docs/ota-certificate-chain.md`).

### Tests

- `scripts/ota/__tests__/checkConfig.test.js` (Jest): the check and the switch on good and bad configurations, with
  certificates made for the run.
- The device test (release builds on a simulator and an emulator against a local server: a good update, each kind of
  refused update, a new signing certificate without a new build, the store version coming back after a bad update)
  is part of the backend repository (`tools/ota/chain-test`).
