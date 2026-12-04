# Access control

The registry enforces permissions in the contract. Frontend visibility and labels are not the security boundary. All registered identities receive `USER_ROLE`; additional roles are granted separately.

| Operation | Admin | Manager | Auditor | User |
| --- | --- | --- | --- | --- |
| Read registry state and public history | Yes | Yes | Yes | Yes |
| Register an identity | Yes | Yes | No | No |
| Revoke an identity | Yes | No | No | No |
| Assign or revoke supported roles | Yes | No | No | No |
| Mint an asset | Yes | No | No | No |
| Set an asset expiry | Yes | No | No | No |
| Permanently revoke an asset | Yes | No | No | No |
| Transfer an owned asset | Yes, as an active User | Yes, as an active User | Yes, as an active User | Yes, as an active User |

Transfer authorization also requires an active registered recipient. An approved operator must satisfy the contract's User and active-identity checks when making the transfer.

## Roles

- **Admin (`DEFAULT_ADMIN_ROLE`):** the deployer receives this role at deployment. Admins can register/revoke identities, assign/revoke roles, mint assets, set expiry, and revoke assets. The last Admin cannot be removed or renounce the role.
- **Manager (`MANAGER_ROLE`):** may register identities. A Manager cannot grant roles, revoke identities, mint assets, or change asset lifecycle state.
- **Auditor (`AUDITOR_ROLE`):** has no Auditor-specific write permission. Registry data is readable by any address, not just Auditors.
- **User (`USER_ROLE`):** assigned automatically at identity registration. Active Users can hold assets and transfer them to active registered identities.

One account may have multiple roles. For example, an account can be both Manager and User because registration grants User before an Admin assigns Manager.

## Identity state

An identity is registered once. Revocation changes its `active` flag to false; it does not delete the record or remove its role hashes. Inactive identities cannot perform role-gated actions. A token held by an inactive identity remains owned by that identity but cannot be transferred because the contract checks the sender's active status.

The initial deployer Admin is not automatically an identity. Registering the deployer is a separate operation. Role grants target active registered identities, and the final-admin protections apply when revoking an Admin role, renouncing it, or revoking the Admin's identity.

## Security boundary

Reads and event history are public. The contract enforces write permissions regardless of the frontend. MetaMask signs transactions for the selected account; the application does not custody wallet keys. See [Security](./SECURITY.md) for operational limitations.
