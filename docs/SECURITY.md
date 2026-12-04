# Security

ChainID Vault is a test-network prototype, not a production identity provider or audited document repository. This document describes the current implementation and its limits.

## Key handling

- Wallet private keys are managed by MetaMask and are not sent to the frontend application.
- Hardhat deployment credentials are intended for the local Hardhat keystore. Keep `.env` files, keys, and keystore material out of Git.
- The Etherscan API key is used only by the Vercel serverless function and the local Vite development middleware. Set it as `ETHERSCAN_API_KEY` on the server; never use a `VITE_` prefix.
- Public Hardhat development accounts and keys are for local testing only. Never fund or reuse them on public networks.

## On-chain data

The registry is public. Addresses, DIDs, names, descriptions, roles, ownership, expiry/revocation state, and events can be read by anyone. The document fingerprint is not secret and does not encrypt a document. Do not write confidential data to contract metadata.

No document upload, encrypted off-chain document storage, or access-controlled document retrieval is implemented. No backend database or server-side user authentication is present.

## Verification limitations

A matching SHA-256 fingerprint checks byte-level integrity against the on-chain description only. It does not prove the document's claims, legal status, origin, or real-world issuer authority. The DID format is address-derived and has no external resolver. The issuer address is derived from the mint event and may be unavailable if event history cannot be queried.

## Contract and network limitations

- The contract is not upgradeable and has no documented independent security audit.
- Expiry is reported as a lifecycle status but does not block transfers. Asset revocation is permanent and blocks transfers.
- Etherscan may rate-limit or become unavailable. Sepolia event-history requests retry rate limits and surface other failures; they do not silently trigger a large historical RPC scan. History is still best effort and limited to 20,000 Etherscan logs per retrieval. Local Hardhat history uses JSON-RPC.
- Expiry input uses the issuer browser's local timezone, while the contract stores only a Unix timestamp. If a timezone transition skips midnight, the next date's first representable local time is used as the boundary. The original timezone/date is not stored, so viewers in other timezones may see a different calendar date. Always compare the exact on-chain timestamp; display conversion does not change stored records.
- Sepolia is a public test network. Do not use the test deployment as a production registry or store data whose disclosure would cause harm.

## Secret review

The repository cleanup review scans tracked files and added lines in reachable Git history for common RPC credentials, provider/API keys, private-key formats, seed phrases, and environment files. Results are reported without printing matched values. The scan does not inspect ignored local environment files or prove that a secret was never exposed outside reachable Git history.

If a credential is ever exposed, treat it as compromised and rotate it with its provider. Do not rewrite shared history or force-push as a substitute for rotation.
