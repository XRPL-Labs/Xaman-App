Real `server_definitions` answers of public nodes, read on 4 December 2026 (UTC). Each file holds the answer in `result` and, in `meta`, the node, the time, the server version and the validated ledger (sequence and hash) at that time.

| Fixture | Node | Server version | Validated ledger | Ledger hash | Definitions hash |
|---|---|---|---|---|---|
| xrpl-mainnet-1.json | wss://xrplcluster.com | 3.4.1 | 108768842 | FA0F35B0…3661CB46 | 1EA05B0F…820E0FF5 |
| xrpl-mainnet-2.json | wss://s2.ripple.com | (not given) | 108768842 | FA0F35B0…3661CB46 | E4538EC5…C7425191 |
| xrpl-mainnet-3.json | wss://xrpl.link | 3.4.1 | 108768842 | FA0F35B0…3661CB46 | 1EA05B0F…820E0FF5 |
| xrpl-testnet-1.json | wss://testnet.xrpl-labs.com | 3.5.0 | 230488 | 22FF84F0…AD34C405 | E4538EC5…C7425191 |
| xrpl-testnet-2.json | wss://s.altnet.rippletest.net:51233 | 3.5.0-rc6 | 230488 | 22FF84F0…AD34C405 | E4538EC5…C7425191 |
| xrpl-devnet.json | wss://s.devnet.rippletest.net:51233 | 3.5.0-rc6 | 249694 | 1898BBD9…AC13C3DD | E4538EC5…C7425191 |
| xahau-mainnet.json | wss://xahau.network | 2026.10.13-release+4119 | 27654953 | DC8D23AB…CE6D46A7 | 518A0902…B0ED8F96 |
| xahau-testnet.json | wss://xahau-test.net | 2026.10.16-tmp-dev | 14639684 | 47B0EE8B…F7A8F920 | B4ECDF4E…AC96C2F4 |

These are the nodes of the five networks of the app configuration (`src/common/constants/network.ts`). The full hashes are in the files.

`direct-rpc-nodes.json`: the direct RPC nodes of the app configuration (`directRpcEndpoints`), read on 5 December 2026 (UTC). Each one gave a table with the same hash as one of the files above, so no table is stored for them: the file holds the node, the time, the server version, the validated ledger and the definitions hash. One host of the list (`wss://rpc.xahau.network`) did not resolve at that time.

`checkDefinitions.test.ts` holds every file against the built-in table of its network family, and says which names are the only differences.
