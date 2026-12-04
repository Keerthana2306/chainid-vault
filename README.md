# ChainID Vault

ChainID Vault is a blockchain prototype for registering wallet-based identities, enforcing role-based permissions, and tracking digital asset and certificate ownership on Ethereum. The project was developed for Smart India Hackathon problem statement SIH26125.

**Live application:** [chainid-vault.vercel.app](https://chainid-vault.vercel.app)<br>
**Verified Sepolia contract:** [IdentityAssetRegistry on Etherscan](https://sepolia.etherscan.io/address/0x5BE761Ff5783f22e4eEAf4ac10fDa6b34b2420e7#code)

## Problem and solution

Identity, access permissions, and asset ownership are often recorded in disconnected systems. This prototype puts identity records, roles, NFT ownership, and lifecycle changes in one publicly inspectable smart contract. Contract rules restrict who can register identities, issue or revoke assets, and transfer tokens; event history provides an audit trail.

This is a test-network demonstration, not a production identity provider or a replacement for legal document validation.

## Features

- Register wallet addresses with address-derived `did:ethr` identifiers.
- Enforce Admin, Manager, Auditor, and User permissions in the contract.
- Mint ERC-721 assets to active registered identities and restrict transfers to active identities.
- Set a one-time asset expiry or permanently revoke an asset with an on-chain reason.
- Verify an asset without connecting a wallet and compare a local file's SHA-256 digest with its on-chain fingerprint.
- Browse identity, role, asset, approval, and custody events in the Audit Trail and Governance & Risk views.
- Retrieve Sepolia event history through the Etherscan V2 API behind a server-side Vercel function; local Hardhat history uses JSON-RPC.
- Sign a nonce-bearing DID challenge with MetaMask to demonstrate wallet control.

## Architecture

```mermaid
flowchart LR
  UI["React + Vite browser app"]
  Wallet["MetaMask"]
  Contract["IdentityAssetRegistry"]
  RPC["Local / Sepolia JSON-RPC"]
  Proxy["Vercel /api/logs"]
  Etherscan["Etherscan V2"]
  Hash["Browser SHA-256"]

  UI <-->|"sign-in and transactions"| Wallet
  UI -->|"state reads"| RPC
  Wallet -->|"signed transactions"| Contract
  RPC --> Contract
  UI -->|"event history"| Proxy
  Proxy -->|"server-side API key"| Etherscan
  Etherscan --> Proxy
  Hash -->|"digest in asset description"| Contract
  UI --> Hash
```

The browser reads contract state from JSON-RPC and submits transactions through MetaMask. In Sepolia mode, the Vercel function requests event logs from Etherscan without exposing its API key to the browser. Files selected for fingerprinting are hashed locally and are not uploaded.

## Technology

- Solidity 0.8.34; OpenZeppelin Contracts v5 (`ERC721`, `AccessControl`)
- Hardhat 3, TypeScript, Mocha, ethers v6
- React, Vite, TypeScript, and Oxlint
- MetaMask, Ethereum Sepolia (chain ID `11155111`), and a local Hardhat network (chain ID `31337`)
- Etherscan V2 API for Sepolia event history

## Roles and permissions

| Role | Contract permissions |
| --- | --- |
| Admin | Register and revoke identities; assign and revoke roles; mint assets; set expiry; revoke assets. The last Admin cannot be removed. |
| Manager | Register identities. Cannot assign roles or change asset state. |
| Auditor | No Auditor-specific write permissions. Registry reads and event history are public. |
| User | Hold and transfer owned assets to active registered identities. |

Every registered identity is also granted `USER_ROLE`, so an active Admin, Manager, or Auditor may transfer an asset they own. The deployer receives Admin at deployment but must register separately to obtain an identity and User role. See [Access Control](./docs/ACCESS_CONTROL.md).

## Identity and DID sign-in

The contract stores a `did:ethr:<lowercase-wallet-address>` string with a registration timestamp and active flag. The DID is address-derived; there is no DID resolver or external identity registry.

For sign-in, the browser creates a random nonce-bearing message, asks MetaMask to sign it, and verifies the recovered address locally. This demonstrates control of the connected wallet; it is not server-side authentication or proof of a real-world identity.

## Asset lifecycle

An Admin can set an expiry once. The date picker interprets the selected calendar date in the issuer's browser-local timezone and stores the timestamp for midnight at the start of the following local date (or the first representable local time if a timezone transition skips midnight). The selected date therefore remains valid through that day; the contract treats the timestamp as an exclusive boundary (`block.timestamp >= expiry`). The UI shows **Expiring soon** when an otherwise valid asset expires within 30 days. An Admin can also permanently revoke an asset and record a reason. Revocation takes precedence over expiry and blocks transfers; expiry alone is reported as a status and does not block transfers. Revocation does not burn the NFT.

The contract stores the resulting Unix timestamp, not the originating timezone or selected date. Dates and exact timestamps are rendered in each viewer's browser-local timezone, so a viewer in another timezone may see a different calendar date. The exact on-chain timestamp is authoritative; existing records are displayed from their stored value and are not rewritten.

## Document verification

When issuing an asset, the browser can hash a selected file with SHA-256 and append the lowercase digest to the on-chain description as `| sha256:<digest>`. The on-chain record stores the document hash in the asset description, not the original document. The file itself is not uploaded or stored by the application.

The public Verify page compares a selected file's digest with that fingerprint. A match establishes byte-level integrity relative to the stored digest only. The issuer shown is the actor address from the mint event; it does not prove that the address belongs to a real-world authority. The app does not validate document claims, signatures, legal status, or issuer credentials. See [Document Verification](./docs/DOCUMENT_VERIFICATION.md).

## Event history

The Audit Trail and Governance & Risk views use the contract's events. On Sepolia, the frontend fetches up to 20 pages of 1,000 logs through `/api/logs`, caches them in memory and `sessionStorage` for 60 seconds, then filters and decodes them in the browser. Etherscan zero indexes encoded as `"0x"` are normalized, and log timestamps are retained to avoid unnecessary block lookups. Rate limits are retried; other Etherscan failures are shown as history errors and do not trigger an unreliable full-history RPC scan. Local mode uses chunked JSON-RPC directly. Verification state reads are independent of history, so a history-provider failure does not hide the verification result.

History completeness depends on Etherscan availability and is subject to the 20,000-log page cap. An empty successful response is distinct from a failed history request. See [Architecture](./docs/ARCHITECTURE.md).

## Repository structure

```text
contracts/                 Solidity registry contract
test/                      Hardhat contract tests
scripts/                   Local and Sepolia deployment/seed/verify scripts
deployments/               ABI and network deployment records
frontend/api/              Vercel serverless logs proxy
frontend/src/components/   React pages and registry views
frontend/src/lib/          Contract, network, fingerprint, and log helpers
frontend/scripts/          Frontend deployment synchronizer
docs/                      Architecture, contract, security, and operations docs
```

The original challenge statement is retained in [SPEC.md](./SPEC.md).

## Local setup

Requirements: Node.js 22.12 or newer in the 22.x line, npm, Git, and MetaMask for wallet interactions.

Install dependencies and compile from the repository root:

```sh
npm ci
npm ci --prefix frontend
npx hardhat compile
```

Start a local node in one terminal:

```sh
npm run node
```

Deploy and seed in another terminal:

```sh
npm run deploy:local
```

Start the app:

```sh
cd frontend
npm run dev
```

Configure MetaMask for `http://127.0.0.1:8545`, chain ID `31337`, currency symbol `ETH`. The local Hardhat account keys are public development keys; do not use them on a public network or with real funds.

## Environment configuration

The root [.env.example](./.env.example) contains empty placeholders for Hardhat keystore variable names. Frontend [`.env.example`](./frontend/.env.example) documents the network and optional RPC configuration. Do not put real credentials in either file.

For a Vercel frontend deployment:

1. Set the project root directory to `frontend`.
2. Set `VITE_NETWORK=sepolia`.
3. Optionally set `VITE_RPC_URLS` (comma-separated) or `VITE_RPC_URL` for state reads.
4. Set `ETHERSCAN_API_KEY` as a server-side Vercel environment variable. **Never prefix it with `VITE_`.**

Vercel discovers `frontend/api/logs.ts` as `/api/logs`. The application uses hash-based routes such as `/#/verify/1`, so it does not require an SPA rewrite. See [Deployment](./docs/DEPLOYMENT.md).

For Hardhat Sepolia deployment credentials, use the local Hardhat keystore:

```sh
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
npx hardhat keystore set ETHERSCAN_API_KEY
```

## Compile, test, and build

From the repository root:

```sh
npx hardhat compile
npm test
```

The verified suite contains 26 passing Hardhat tests. From `frontend/`, run the frontend regressions as well:

```sh
npm test
```

The verified frontend suite contains 14 regression tests, including timezone-aware expiry boundaries, lifecycle states, Etherscan empty/failure/success handling, timestamp preservation, and local/Sepolia network configuration.

From `frontend/`:

```sh
npx tsc -b
npm run lint
npm run build
```

The production build synchronizes the selected deployment JSON before Vite builds the app. The complete CI workflow is documented in [Testing](./docs/TESTING.md).

## Sepolia deployment

| Property | Value |
| --- | --- |
| Network | Ethereum Sepolia |
| Chain ID | `11155111` |
| Contract | [`0x5BE761Ff5783f22e4eEAf4ac10fDa6b34b2420e7`](https://sepolia.etherscan.io/address/0x5BE761Ff5783f22e4eEAf4ac10fDa6b34b2420e7#code) |
| Deployment block | `12133745` |
| Source verification | [Verified contract source on Etherscan](https://sepolia.etherscan.io/address/0x5BE761Ff5783f22e4eEAf4ac10fDa6b34b2420e7#code) |

Deployment, verification, and seed scripts are available as `npm run deploy:sepolia`, `npm run verify:sepolia`, and `npm run seed:sepolia`. They require Sepolia credentials and testnet ETH and are not run by CI. See [Deployment](./docs/DEPLOYMENT.md).

## Security and known limitations

- The contract and its metadata are public. A fingerprint is not encryption, and no document upload or encrypted off-chain storage is implemented.
- The address-based DID is not externally resolvable; signature login is verified in the browser and is not server-backed.
- The application does not establish real-world document validity or issuer credentials.
- Event history depends on public Etherscan/RPC services and can be temporarily unavailable or incomplete.
- The contract is not upgradeable and has no documented independent security audit. Sepolia is a test network, not a production environment.

More detail is in [Security](./docs/SECURITY.md) and [Smart Contract](./docs/SMART_CONTRACT.md).

## Future enhancements

The following are not implemented:

- Encrypted off-chain document storage and access-controlled document retrieval.
- IPFS integration for storing and retrieving encrypted document content.
- A governed contract upgrade or migration strategy. The deployed contract is not upgradeable.
- External DID resolution, a dedicated on-chain `bytes32` document-hash field, richer event indexing, and an independent contract security audit.

## Author and license

Maintainer: [@Keerthana2306](https://github.com/Keerthana2306). Team and third-party attribution for this SIH project still needs confirmation. No repository-wide `LICENSE` file is present; the root npm metadata declares ISC while the Solidity source uses an MIT SPDX identifier. A project-wide license has therefore not been selected pending ownership confirmation.
