# Testing

## Requirements

Use Node.js 22.12 or newer in the 22.x line and npm. The repository has separate root and frontend npm lock files.

## Local checks

Install dependencies from the repository root:

```sh
npm ci
npm ci --prefix frontend
```

Compile the Solidity contract and run the complete Hardhat test suite:

```sh
npx hardhat compile
npm test
```

The Hardhat tests use simulated networks and do not require a Sepolia RPC URL, private key, API key, or testnet ETH.

From `frontend/`, run the TypeScript project check, lint, and production build:

```sh
npx tsc -b
npm run lint
npm run build
```

`npm run build` also runs the deployment synchronizer via `prebuild`. Without `VITE_NETWORK`, it selects the local deployment; set `VITE_NETWORK=sepolia` when validating a Sepolia-targeted build.

## CI

`.github/workflows/ci.yml` runs on pushes and pull requests targeting `main`. It installs both lockfiles, compiles the contract, runs the Hardhat suite, checks frontend TypeScript, lints, and builds the frontend. It does not need production credentials and does not deploy contracts.

## Manual smoke checks

For a local end-to-end check, start Hardhat, run the local deploy-and-seed script, and open the frontend with a local MetaMask account. Verify a matching and modified demo document, inspect the event timeline, and exercise an authorized and unauthorized registry action. For Sepolia history, confirm `/api/logs` returns paginated contract logs without exposing the API key in browser requests or built assets.
