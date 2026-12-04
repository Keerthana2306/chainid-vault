# Architecture

ChainID Vault is a browser application backed by one ERC-721 registry contract. It has no application database or separate authentication server.

```mermaid
flowchart LR
  UI["React + Vite browser app"]
  Wallet["MetaMask"]
  Contract["IdentityAssetRegistry<br/>Sepolia or local Hardhat"]
  RPC["JSON-RPC providers"]
  Vercel["Vercel /api/logs function"]
  Etherscan["Etherscan V2 logs API"]
  Fingerprint["Browser SHA-256"]

  UI <-->|"sign-in and transactions"| Wallet
  UI -->|"state reads"| RPC
  Wallet -->|"signed transactions"| Contract
  RPC --> Contract
  Contract -->|"state and emitted events"| RPC
  UI -->|"GET /api/logs"| Vercel
  Vercel -->|"fixed chain and contract query"| Etherscan
  Etherscan --> Vercel
  Vercel --> UI
  Fingerprint -->|"digest in asset description"| Contract
  UI --> Fingerprint
```

## Components and trust boundaries

- **React frontend:** dashboard, registry actions, public document verification, Audit Trail, and Governance & Risk views. Contract reads and transaction construction use ethers v6.
- **MetaMask:** supplies the connected wallet, signature, and transaction approval. The application does not receive or persist wallet private keys.
- **IdentityAssetRegistry:** owns identity, role, ERC-721 ownership, lifecycle state, and event history. It is not upgradeable.
- **State RPC:** reads contract state from the selected local or Sepolia network. `VITE_RPC_URLS` may configure comma-separated read providers; `VITE_RPC_URL` is a single-provider fallback.
- **History proxy:** `frontend/api/logs.ts` is a Vercel Node function. It accepts a limited set of query parameters and supplies the fixed Sepolia chain ID and contract address itself. Its Etherscan API key is read from the server environment and is not a Vite variable.
- **Local Vite middleware:** serves the same `/api/logs` handler during development. Local-network history uses the local JSON-RPC endpoint directly.
- **Document fingerprinting:** file bytes are hashed in the browser. The file is not sent to Vercel, Etherscan, or the contract.

## State and history loading

Verification reads `ownerOf`, `getAsset`, `assetStatus`, and `expiryOf` independently of event history. It can show the record and lifecycle status even when history retrieval fails. Issuer and custody details are derived from events and are best effort.

For Sepolia, the frontend retrieves contract logs through `/api/logs` and Etherscan V2. Results are filtered and decoded in the browser and cached in memory and `sessionStorage` for 60 seconds. Empty-hex zero indexes are normalized, and Etherscan timestamps are retained through event decoding so Audit Trail and Governance do not fetch each event's block timestamp. Rate limits receive bounded exponential-backoff retries. Other proxy/upstream failures are surfaced to the views; Sepolia does not fall back to a broad historical JSON-RPC scan. Local mode uses direct, chunked JSON-RPC history queries.

The event-history cache is limited to 20 Etherscan pages of 1,000 logs each. An empty successful response is represented as an empty history; request failures remain errors. Neither the page cap nor upstream availability guarantees complete history beyond the configured limits.

## Expiry timestamps and display timezones

The expiry form treats a selected date as a calendar date in the issuer's browser-local timezone and converts it using local calendar arithmetic to midnight at the start of the following date. If a timezone transition skips midnight, the boundary is the first representable local time on that date. This is DST-aware and avoids fixed UTC offsets. The contract stores only the resulting Unix timestamp and considers the asset expired when the chain timestamp is greater than or equal to that value.

The UI shows the selected expiry calendar date and the exact stored timestamp. Both are formatted in the viewing browser's local timezone. The contract does not store the issuer's timezone or original date-only input, so users in different timezones can see different calendar dates for the same timestamp; the exact timestamp is authoritative. Existing on-chain values are not normalized or changed by display formatting.

## Deployment configuration

`frontend/scripts/sync-deployment.mjs` copies the selected deployment JSON into `frontend/src/contract/deployment.json`; the Vite `predev` and `prebuild` scripts run this synchronizer. Keep the root deployment records and the frontend ABI/deployment asset intact. See [Deployment](./DEPLOYMENT.md) for Vercel and network setup.
