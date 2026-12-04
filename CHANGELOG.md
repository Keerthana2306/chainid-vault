# Changelog

## [1.0.0] - 2026-12-04

Initial stable release of ChainID Vault.

### Implemented

- On-chain wallet identity registration with address-derived `did:ethr` identifiers and Admin, Manager, Auditor, and User role checks.
- ERC-721 asset issuance, ownership and custody events, one-time expiry, and permanent revocation.
- Public verification of asset state and lifecycle, with optional browser-side SHA-256 comparison.
- Browser-side document hashing recorded in an asset description. Original document files are not uploaded or stored on-chain.
- Sepolia event history through a server-side Etherscan V2 proxy, with local Hardhat history served through JSON-RPC.
- MetaMask wallet transactions and nonce-bearing wallet-signature demonstration.
- Audit Trail and Governance & Risk views, frontend and contract regression suites, and GitHub Actions CI.

### Improvements

- Verification state reads remain available independently of best-effort event history.
- Etherscan history handling covers pagination, short rate-limit retries, empty results, timestamps, and explicit failures.
- Expiry dates use the issuer browser's local calendar and expire at the following local date boundary. The interface distinguishes the selected date, exact timestamp, and lifecycle status.

### Known limitations

- Documents are not uploaded or stored by the application. Only an optional SHA-256 digest in the public asset description is recorded; this proves byte-level integrity against that digest, not authenticity or real-world validity.
- Encrypted off-chain storage, IPFS integration, and document retrieval are future enhancements.
- Contract metadata and event history are public. Sepolia is a test network, and event history depends on Etherscan availability and is capped at 20,000 logs per retrieval.
- Expiry input uses the issuer's browser-local timezone, which is not stored on-chain; viewers in other timezones may see a different calendar date.
- The deployed contract is not upgradeable and has no documented independent security audit.
