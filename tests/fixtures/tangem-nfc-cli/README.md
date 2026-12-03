# Tangem NFC CLI utility: protocol files (test fixture)

Source: https://github.com/WietseWind/Tangem-NFC-CLI-Utility, commit
`99e8764124b47b465e7fb5c1913dd82dba4628fe` (2026-11-03). MIT licence, see `LICENSE`.

These five files are the protocol layer of that utility (session, encryption, TLV, constants, card
parser). They are here **without any change**: `src/common/libs/__tests__/nfcTransport.tangem.test.ts`
runs them on top of the NFC transport of the app, to prove that the transport has the form that the
protocol code needs. The test compares each file with the SHA-256 below and fails when a file changes.

The transport of the utility (`src/pcsc.ts`, PC/SC over USB) is not here: `NfcCardConnection` in
`src/common/libs/nfcTransport.ts` takes its place.

| File | SHA-256 |
| --- | --- |
| `src/card.ts` | `376280ebf341a0e8e849e775f417c38f68c78b6246c8d197567a0ede470331e6` |
| `src/constants.ts` | `a0cc98e274b92599ab73f483423a6cd1729c0a38d1258869dd31b823425da65e` |
| `src/crypto.ts` | `32ebd729ac94dc250c419bb3957671a0f06ce67b775bbb37f00c89bff3375f8f` |
| `src/session.ts` | `a8eeaad0891d379c8005b7ce54b9f0e3474154bf70b1d503e5cb9095974f4cc4` |
| `src/tlv.ts` | `2b4cb9ed20b59488ff430eb762cc582eee6d84566d81f6a43f38868d69d686ba` |

The files are not part of the app: nothing in `src/` imports them, the TypeScript check of the app does
not include this folder, and ESLint ignores it (`.eslintrc`), because the files keep the code style of
their repository.
