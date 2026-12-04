# Smart contract

## Contract and deployment model

`IdentityAssetRegistry` is a Solidity 0.8.34 contract inheriting OpenZeppelin Contracts v5 `ERC721` and `AccessControl`. It uses the ERC-721 name `IdentityAssetRegistry` and symbol `IAR`. The contract is deployed directly, without a proxy or upgrade mechanism.

The constructor grants `DEFAULT_ADMIN_ROLE` to the deployer. It does not automatically register the deployer as an identity. Token IDs begin at 1 and increase for each mint.

## Identity records

An identity stores a DID string, registration timestamp, and active flag. `registerIdentity(address, did)` requires an Admin or Manager, rejects the zero address and duplicate registrations, and verifies that the DID is `did:ethr:` followed by the lowercase hexadecimal wallet address. A newly registered identity receives `USER_ROLE`.

`revokeIdentity(address)` is Admin-only and permanently marks a registered identity inactive. The contract does not support reactivation or registration of the same address again. Existing role assignments are not erased, but inactive identities cannot use role-gated operations or transfer their assets.

## Assets and lifecycle

Each minted ERC-721 stores a name, description, and `createdAt` timestamp. `mintAsset` is Admin-only and requires an active registered recipient. `getAsset`, `ownerOf`, `tokensOfOwner`, and the lifecycle views expose the record and ownership.

Admins can set an expiry once with `setAssetExpiry`; the expiry must be in the future. `assetStatus` returns:

| Value | Meaning |
| --- | --- |
| `0` | Not expired and not revoked |
| `1` | Expired |
| `2` | Revoked; this takes precedence over expiry |

The contract treats the expiry as an exclusive boundary: status changes to expired when `block.timestamp >= expiry`. The frontend date picker interprets the chosen date in the issuer's browser-local timezone and stores midnight at the start of the following local date (or the first representable local time if a timezone transition skips midnight), so the certificate remains valid throughout the chosen date. Calendar arithmetic is local-time and DST-aware; there is no fixed timezone offset.

Only the Unix expiry timestamp is stored on-chain. The issuer timezone and original date-only input are not persisted. The UI formats the selected calendar expiry date and exact timestamp using the viewer's browser-local timezone, so viewers in another timezone may see a different calendar date. The exact stored timestamp and contract status are authoritative. Existing on-chain expiry values are not modified to fit the newer date-picker semantics.

The frontend labels a status-`0` asset as **Expiring soon** when its expiry is within 30 days of the latest chain timestamp. This is a presentation rule, not a separate contract status.

`revokeAsset` permanently marks an asset revoked and records a reason. It does not burn the NFT: `ownerOf` continues to return its owner. Revoked assets cannot be transferred. Expiry is reported by the contract but does not itself block transfers.

Transfers require the sender, transaction authorizer, and recipient to satisfy the contract's active-identity and `USER_ROLE` checks. As every registered identity receives `USER_ROLE`, Admins, Managers, Auditors, and Users can transfer their own assets while active and authorized.

## Access control

The supported roles are `DEFAULT_ADMIN_ROLE` (displayed as Admin), `MANAGER_ROLE`, `AUDITOR_ROLE`, and `USER_ROLE`. Admins can assign or revoke supported roles for active registered identities. Managers may register identities but cannot administer roles or mint assets. The Auditor role does not grant write access to registry operations. Read functions are public and are not restricted to Auditors.

The final Admin cannot be removed by identity revocation, role revocation, or renunciation. See [Access Control](./ACCESS_CONTROL.md) for the action matrix and edge cases.

## Events

The contract emits identity events (`IdentityRegistered`, `IdentityRevoked`), role events (`RoleAssigned`, `RoleRevoked`), asset events (`AssetMinted`, `AssetTransferred`, `AssetExpirySet`, `AssetRevoked`), and approval events (`AssetApprovalUpdated`, `OperatorApprovalUpdated`). ERC-721 and AccessControl events are also part of the ABI. The frontend uses event logs for audit and custody history.

## Limitations

- Names, descriptions, DIDs, lifecycle details, event actors, and ownership history are public on-chain.
- The contract does not store document contents or enforce that a description's optional SHA-256 suffix corresponds to a real document.
- DIDs are address-derived strings; the contract does not resolve or validate external DID documents.
- Contract reads are public. Role restrictions apply to state-changing operations, not data confidentiality.
- This project has no documented independent smart-contract security audit.
