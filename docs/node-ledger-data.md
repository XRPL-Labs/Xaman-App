# The ledger data of the node: fresh, or no connection

How the app makes sure that it does not sign with old ledger data, and what it does with a node that has old data.
Issue #571, app 5.5.0.

## The problem

Two fields of a transaction are filled in by the app at the moment of the signature, with data of the node:

| Field | Source |
|---|---|
| `Sequence` | `account_info` on the **validated** ledger of the node (`Sign.mixin` → `prepare`) |
| `LastLedgerSequence` | the last validated ledger the node told about, + 20 (+ 150 for a Tangem card) (`populateFields`) |

A node can keep answering while its validated ledger does not move any more, or is far behind. Both values are then
old: the transaction fails with `tefPAST_SEQ` or `tefMAX_LEDGER`. A signature is deterministic, so the same request
signed again on that node gives the same bytes, and fails again.

The connection library (xrpl-client) does not notice this. It closes a socket once after 10 seconds without a ledger,
connects to the same node again, and says "online" from then on. The app said "Connected".

A socket that is open and silent is another case: a request gets no answer there, so nothing is signed (and the
connection watch replaces it, see `NetworkService`).

## What the app does

A node with old ledger data is treated as **no connection**.

### Fresh

`NetworkService` keeps the moment at which it last knew of a validated ledger that was new at that time
(`isLedgerFresh()`: less than 30 seconds ago). It learns this from:

- each validated ledger of the node (the `ledger` event). When the time of the node is known, the close time of the
  ledger is compared with it: a node that is far behind and catches up sends new ledgers too, and those do not count;
- the answer of the node to `server_info` at each connect: `validated_ledger.age` (how old the node says its
  validated ledger is) and `time`. The clock of the phone is not used for an age, only to measure time that passes.

### Margins

Measured: a validated ledger about every 4 seconds; the longest gap on a healthy node in two minutes was 9 seconds. A
slow connection (3 seconds for a request) does not change that. A drop of 8 seconds gives one gap of 12 seconds.

| Number | Value | Why |
|---|---|---|
| No new validated ledger | 30 s | More than 3 times the longest healthy gap. A transaction stays valid for 20 ledgers (about 70 s) |
| No judgement after a connect by the app or the user | 25 s | The first connect, another network, back in the app, Wi-Fi to cellular, a move to another node: time to catch up |
| A node that was left is tried last | 5 minutes | |
| A signature waits for fresh data | 25 s | |

A reconnect that the connection library does by itself (to the same node) does not start the 30 seconds again.

### A stale node

The connection watch (every 10 seconds, only while the app is in use and the phone has a network) and the wait of a
signature both look at this.

1. The app makes a new connection with the **next node** of the network first. The node it left comes last in the
   list for 5 minutes.
2. A network with one node: a new connection to that node (it can be another machine behind the same name).
3. When every node was tried and none has fresh data: the tries go on with a pause that doubles (2, 4, 8, 16, then 30
   seconds), as for a connection that died.

The status in that time is not "Connected": "Connecting" while a next node is tried, "Disconnected" when every node
was tried. "Connected" comes back with fresh ledger data, not with an open socket.

A node that says at the connect that its validated ledger is old is left at once, without the 30 seconds.

### A signature

`prepare` (before the `Sequence`) and the vault (before the `LastLedgerSequence`, after the passcode) call
`NetworkService.whenLedgerFresh()`:

- fresh: no wait, no extra request;
- not fresh: a stale node is left at once (not at the next turn of the watch), and the signature goes on when a node
  gives fresh data;
- no fresh data in 25 seconds: nothing is signed. The user gets the message "Unable to get last closed ledger…".
  This comes in the place of a transaction that would fail.

Not for a multi sign request (its `Sequence` comes with the request) and not for a pseudo transaction (a sign in).

### A transaction that is on its way

- **Submit:** the app does not go to another node while a submit waits for its answer
  (`NetworkService.keepConnectionFor`). When the connection dies in that time, the transaction is looked up on the
  connection the app has then (`submitRecovery.ts`).
- **Verification:** what listens on the client (`NetworkService.onEvent`) goes on with the next client. A
  verification looks the transaction up at every validated ledger and at once when the app is connected again. It
  waits 30 seconds of time with a connection, and 90 seconds in all.

## Where the code is

| File | Part |
|---|---|
| `src/services/NetworkService.ts` | `isLedgerFresh`, `whenLedgerFresh`, `onLedger`, `askNodeLedgerAge`, `staleLedgerProblem`, `leaveStaleNode`, the order of the nodes in `connect`, `onEvent` / `offEvent`, `keepConnectionFor` |
| `src/services/LedgerService.ts` | `submitTransaction`, `verifyTransaction` |
| `src/common/libs/ledger/mixin/Sign.mixin.ts` | `prepare` waits for fresh data |
| `src/screens/Overlay/Vault/VaultOverlay.tsx` | the wait before `populateFields` |

## How to test

### Automated

```bash
npx jest --forceExit src/services/__tests__/networkStaleLedger.test.ts src/services/__tests__/networkStaleNodeReal.test.ts src/common/libs/ledger/mixin/__tests__/signFreshLedger.test.ts src/services/__tests__/networkNeverGivesUp.test.ts
```

- `networkStaleLedger.test.ts`: the rules, with a fake client and the clock of the test (stale node, node far behind,
  every node stale, one node, the margins, the wait of a signature, a submit in flight, listeners).
- `networkStaleNodeReal.test.ts`: the real client against nodes on this machine
  (`src/services/__tests__/helpers/testNode.ts`), with short times: the client does not notice a stale node; the app
  leaves it; a verification that started on the first node ends on the second one.

### In the app

No phone or simulator can make a node stale. `repro/issue-571` on the branch `docs/issue-571-screenshots` has a test
node (`stale-node-proxy.js`: a proxy in front of a real node, with the modes `stale`, `silent` and `slow`) and the
steps to send a Debug build to it through Metro's inspector.

## Known limits

- A node that is behind by less than 30 seconds is not left. The transaction is valid for about 70 seconds, so that
  is inside the margin.
- The age of a ledger needs the time of the node (`server_info`). Without it, a new ledger of the client counts as
  fresh.
- The message at a refused signature is the existing text about the last closed ledger and the internet connection.
