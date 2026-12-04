# Document verification

## Fingerprint format and issuance

The frontend hashes the selected file bytes with the browser Web Crypto API using SHA-256. It formats the result as 64 lowercase hexadecimal characters without a `0x` prefix and appends it to the asset description:

```text
<description> | sha256:<64-hex-character-digest>
```

The file stays in the browser. The application writes only the description and fingerprint to the contract; no file upload, encrypted storage, or off-chain document service is implemented.

## Verification flow

1. The public Verify page reads `ownerOf`, `getAsset`, `assetStatus`, and `expiryOf` from the configured chain without requiring a connected wallet.
2. The page extracts the optional fingerprint from the on-chain description.
3. If a local file is selected, it hashes that file in the browser and compares the digest with the recorded fingerprint.
4. A matching digest means the file bytes match the recorded fingerprint. A mismatch is shown as **TAMPERED**. If no fingerprint is recorded, the page reports that no document fingerprint is on record.
5. Lifecycle status is read separately from history. Issuer and custody details are obtained from contract events on a best-effort basis and do not block the verification result.

The matching result is qualified by lifecycle status: a matching file can still belong to an expired or revoked certificate. The interface reports the file as matching while separately showing the expired or revoked status.

The issue date comes from the asset's on-chain `createdAt` value. Expiry is read from the stored on-chain timestamp and lifecycle status from the contract; history availability does not gate these values. The date-only expiry form uses the issuer browser's local timezone and stores the following local midnight, or its first representable local time when a timezone transition skips midnight. Since the chain stores only a timestamp, not the originating timezone or selected date, a viewer in a different timezone may see a different calendar expiry date. The exact timestamp, shown in the viewer's local timezone, is authoritative.

## What the result does and does not prove

- **Document integrity:** a match establishes that the selected bytes produce the same SHA-256 digest that is recorded in the asset description. It does not prove that the original file was truthful or accurate.
- **Issuer authenticity:** the issuer displayed by the Verify page is the actor address from the `AssetMinted` event. This establishes which address submitted the mint transaction according to the chain history. It does not establish that the address belongs to a real-world organization or authorized person. History may be unavailable, in which case issuer details are unavailable.
- **Real-world validity:** the application does not validate the document's legal status, real-world claims, author credentials, signatures, or issuer authority. An on-chain fingerprint is not a certificate authority or identity attestation.

SHA-256 is used as an integrity fingerprint, not encryption. Descriptions and fingerprints are public and immutable with this contract. A changed file format or any changed byte produces a different digest. The document is not stored by the contract, but users should avoid putting confidential content in public metadata or demo files.
