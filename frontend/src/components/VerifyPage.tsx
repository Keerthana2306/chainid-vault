import { useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react'
import { Contract, JsonRpcProvider } from 'ethers'
import { contractAbi, contractAddress, labelFor } from '../lib/contract'
import { cleanAssetDescription, hashFile, parseDocumentFingerprint } from '../lib/documentFingerprint'
import { addressExplorerUrl, chainId, chainName, deployment, explorerUrl, isLocal, rpcUrls, tokenExplorerUrl, transactionExplorerUrl } from '../lib/network'
import { clearLogCache, queryAssetHistory } from '../lib/queryLogs'
import {
  certificateLifecycleStatus,
  formatExpiryDate,
  formatLocalDateTime,
} from '../lib/certificateLifecycle'

interface CustodyEvent {
  name: 'AssetMinted' | 'AssetTransferred'
  actor: string
  from: string | null
  to: string
  timestamp: number
  blockNumber: number
  logIndex: number
  transactionHash: string
}

interface VerificationRecord {
  name: string
  description: string
  tokenId: string
  issuer: string | null
  issuedAt: number
  owner: string
  ownerDid: string | null
  fingerprint: string | null
  lifecycleStatus: 'Valid' | 'Expiring soon' | 'Expired' | 'Revoked'
  expiresAt: number | null
  revokeReason: string | null
  timeline: CustodyEvent[]
}

interface VerifyPageProps {
  initialTokenId: string
}

const NODE_ERROR = isLocal
  ? 'Cannot reach the local blockchain node. Run npm run node and npm run deploy:local.'
  : 'Cannot reach the Sepolia RPC. Check VITE_RPC_URL and your network connection.'

interface ProviderErrorDetails {
  info?: { error?: { message?: unknown } }
  error?: { message?: unknown }
  shortMessage?: unknown
  message?: unknown
  code?: unknown
  data?: unknown
}

class ProviderCallError extends Error {
  readonly method: string
  readonly originalError: unknown

  constructor(
    method: string,
    originalError: unknown,
  ) {
    super(providerErrorMessage(originalError))
    this.method = method
    this.originalError = originalError
  }
}

function errorDetails(error: unknown): ProviderErrorDetails {
  if (error instanceof ProviderCallError) {
    return errorDetails(error.originalError)
  }
  return typeof error === 'object' && error !== null ? error as ProviderErrorDetails : {}
}

function diagnosticString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted URL]')
}

function diagnosticValue(value: unknown): string | number | undefined {
  if (typeof value === 'string') return diagnosticString(value)
  return typeof value === 'number' ? value : undefined
}

function providerErrorMessage(error: unknown): string {
  const details = errorDetails(error)
  const infoMessage = diagnosticString(details.info?.error?.message)
  const nestedMessage = diagnosticString(details.error?.message)
  const shortMessage = diagnosticString(details.shortMessage)
  const message = diagnosticString(details.message)
  const code = diagnosticValue(details.code)
  const data = diagnosticValue(details.data)
  return (
    infoMessage ??
    nestedMessage ??
    shortMessage ??
    message ??
    (code !== undefined
      ? `RPC error ${code}${data === undefined ? '' : ` (${data})`}`
      : 'The RPC request failed.')
  )
}

function logProviderFailure(method: string, error: unknown): void {
  const actualMethod = error instanceof ProviderCallError ? error.method : method
  const details = errorDetails(error)
  console.error('Verify page provider call failed', {
    method: actualMethod,
    infoMessage: diagnosticString(details.info?.error?.message),
    errorMessage: diagnosticString(details.error?.message),
    shortMessage: diagnosticString(details.shortMessage),
    code: diagnosticValue(details.code),
    data: diagnosticValue(details.data),
  })
}

async function providerCall<T>(method: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof ProviderCallError) throw error
    throw new ProviderCallError(method, error)
  }
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

function displayAddress(address: string): string {
  return `${labelFor(address)} · ${shortAddress(address)}`
}

function formatTime(timestamp: number): string {
  return formatLocalDateTime(timestamp) ?? 'Date unavailable'
}

function isAddress(value: unknown): value is string {
  return typeof value === 'string' && /^0x[a-fA-F0-9]{40}$/.test(value)
}

export function VerifyPage({ initialTokenId }: VerifyPageProps) {
  const providers = useMemo(
    () => rpcUrls.map((url) => new JsonRpcProvider(
      url,
      chainId,
      { staticNetwork: true, batchMaxCount: 1 },
    )),
    [],
  )
  const [tokenId, setTokenId] = useState(initialTokenId)
  const [record, setRecord] = useState<VerificationRecord | null>(null)
  const [loading, setLoading] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fileHash, setFileHash] = useState<string | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [hashingFile, setHashingFile] = useState(false)
  const historyRequestId = useRef(0)
  const verificationRequestId = useRef(0)

  const loadHistory = async (verifiedRecord: VerificationRecord) => {
    const requestId = ++historyRequestId.current
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const contract = new Contract(contractAddress, contractAbi, providers[0])
      const logs = await queryAssetHistory(contract, verifiedRecord.tokenId)
      const mintLog = logs.find((log) => log.fragment.name === 'AssetMinted')
      const revokeLog = logs.find((log) => log.fragment.name === 'AssetRevoked')
      const custodyLogs = logs.filter(
        (log) => log.fragment.name === 'AssetMinted' || log.fragment.name === 'AssetTransferred',
      )
      const timeline = custodyLogs.map((log): CustodyEvent => {
        const isMint = log.fragment.name === 'AssetMinted'
        const actor = log.args.actor
        const from = isMint ? null : log.args.from
        const to = log.args.to
        if (!isAddress(actor) || !isAddress(to) || (from !== null && !isAddress(from))) {
          throw new Error(`Invalid custody event arguments for token ${verifiedRecord.tokenId}`)
        }
        return {
          name: isMint ? 'AssetMinted' : 'AssetTransferred',
          actor,
          from,
          to,
          timestamp: log.timeStamp ?? Number(log.args.timestamp),
          blockNumber: log.blockNumber,
          logIndex: log.index,
          transactionHash: log.transactionHash,
        }
      })
      const issuer = mintLog && isAddress(mintLog.args.actor) ? mintLog.args.actor : null
      if (requestId === historyRequestId.current) {
        setRecord((current) => current?.tokenId === verifiedRecord.tokenId
          ? {
              ...current,
              issuer,
              revokeReason: revokeLog ? String(revokeLog.args.reason) : null,
              timeline,
            }
          : current)
      }
    } catch (loadError) {
      if (requestId === historyRequestId.current) {
        setHistoryError(loadError instanceof Error ? loadError.message : 'Could not load asset history.')
      }
    } finally {
      if (requestId === historyRequestId.current) setHistoryLoading(false)
    }
  }

  const loadOwnerDid = async (verifiedRecord: VerificationRecord) => {
    for (const provider of providers) {
      try {
        const contract = new Contract(contractAddress, contractAbi, provider)
        const identity = await providerCall(
          'getIdentity(owner)',
          () => contract.getIdentity(verifiedRecord.owner),
        )
        setRecord((current) => current?.tokenId === verifiedRecord.tokenId
          ? { ...current, ownerDid: identity.did }
          : current)
        return
      } catch (identityError) {
        if (identityError instanceof ProviderCallError) {
          logProviderFailure('getIdentity(owner)', identityError)
        }
      }
    }
  }

  const loadRecord = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    verificationRequestId.current += 1
    const verificationId = verificationRequestId.current
    const requestedTokenId = tokenId.trim()
    if (!/^\d+$/.test(requestedTokenId)) {
      setError('Enter a valid token ID.')
      setRecord(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    setHistoryError(null)
    setHistoryLoading(false)
    setRecord(null)
    historyRequestId.current += 1

    let lastError: unknown
    for (const provider of providers) {
      const contract = new Contract(contractAddress, contractAbi, provider)
      let readingOwner = true
      try {
        const currentOwner = await providerCall(
          'ownerOf(tokenId)',
          () => contract.ownerOf(BigInt(requestedTokenId)),
        )
        readingOwner = false
        const [asset, lifecycleStatus, expiry] = await Promise.all([
          providerCall('getAsset(tokenId)', () => contract.getAsset(BigInt(requestedTokenId))),
          providerCall('assetStatus(tokenId)', () => contract.assetStatus(BigInt(requestedTokenId))),
          providerCall('expiryOf(tokenId)', () => contract.expiryOf(BigInt(requestedTokenId))),
        ])
        if (verificationId !== verificationRequestId.current) return
        const expiryTimestamp = Number(expiry)
        const currentLifecycleStatus = certificateLifecycleStatus(
          Number(lifecycleStatus),
          expiryTimestamp,
        )
        const verifiedRecord: VerificationRecord = {
          name: asset.name,
          description: cleanAssetDescription(asset.description),
          tokenId: requestedTokenId,
          issuer: null,
          issuedAt: Number(asset.createdAt),
          owner: currentOwner,
          ownerDid: null,
          fingerprint: parseDocumentFingerprint(asset.description),
          lifecycleStatus: currentLifecycleStatus,
          expiresAt: expiryTimestamp > 0 ? expiryTimestamp : null,
          revokeReason: null,
          timeline: [],
        }
        setRecord(verifiedRecord)
        setLoading(false)
        void providerCall('getBlock(latest)', async () => {
          const block = await provider.getBlock('latest')
          if (!block) throw new Error('Could not load the latest block timestamp.')
          return block
        }).then((latestBlock) => {
          if (verificationId !== verificationRequestId.current) return
          const refinedStatus = certificateLifecycleStatus(
            Number(lifecycleStatus),
            expiryTimestamp,
            latestBlock.timestamp,
          )
          setRecord((current) => current?.tokenId === verifiedRecord.tokenId
            ? { ...current, lifecycleStatus: refinedStatus }
            : current)
        }).catch((blockError: unknown) => {
          logProviderFailure('getBlock(latest)', blockError)
        })
        void loadOwnerDid(verifiedRecord)
        void loadHistory(verifiedRecord)
        return
      } catch (loadError) {
        if (verificationId !== verificationRequestId.current) return
        lastError = loadError
        if (readingOwner && errorDetails(loadError).code === 'CALL_EXCEPTION') {
          logProviderFailure('state reads', loadError)
          setError('No such asset')
          setLoading(false)
          return
        }
        if (loadError instanceof ProviderCallError) {
          logProviderFailure('state reads', loadError)
        }
      }
    }

    if (lastError instanceof ProviderCallError) {
      setError(`Could not load verification data (${lastError.method}): ${lastError.message}`)
    } else {
      const message = lastError instanceof Error ? lastError.message : NODE_ERROR
      setError(message || NODE_ERROR)
    }
    setLoading(false)
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setFileName(file.name)
    setFileHash(null)
    setFileError(null)
    setHashingFile(true)
    try {
      setFileHash(await hashFile(file))
    } catch (hashError) {
      const message = hashError instanceof Error ? hashError.message : 'Could not hash the selected file.'
      setFileError(message)
    } finally {
      setHashingFile(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    void handleFile(event.dataTransfer.files[0])
  }

  const selectedFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    void handleFile(event.target.files?.[0])
  }

  return (
    <main className="app-shell verify-page">
      <header className="topbar">
        <a className="brand" href="/" aria-label="ChainID Vault home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M16 3.5 27 8v7.2c0 7.1-4.7 11.5-11 13.3C9.7 26.7 5 22.3 5 15.2V8l11-4.5Z" />
              <path d="m11.5 16 3 3 6-6" />
            </svg>
          </span>
          <span>ChainID Vault</span>
        </a>
        <nav className="verification-navigation" aria-label="Main navigation">
          <a className="button button-small button-quiet" href="/">Dashboard</a>
          <a className="button button-small button-primary" href="#/verify">Verify</a>
        </nav>
      </header>

      <section className="page-heading">
        <div>
          <p className="eyebrow">PUBLIC · READ-ONLY</p>
          <h1>Document authenticity verification</h1>
          <p className="heading-subtitle">Check an asset record and compare a certificate locally, without connecting a wallet.</p>
        </div>
        <div className="network-indicator"><span className="network-dot is-online" />{chainName}</div>
      </section>

      <section className="verification-card" aria-labelledby="verification-heading">
        <div className="verification-section-heading">
          <p className="eyebrow">ON-CHAIN RECORD</p>
          <h2 id="verification-heading">Verify an asset</h2>
          <p>Enter a token ID or open a shared verification link.</p>
        </div>
        <form className="verification-form" onSubmit={(event) => void loadRecord(event)}>
          <label className="form-field">
            <span>Token ID</span>
            <input
              inputMode="numeric"
              onChange={(event) => setTokenId(event.target.value)}
              placeholder="e.g. 1"
              value={tokenId}
            />
          </label>
          <button className="button button-primary" disabled={loading} type="submit">
            {loading ? 'Verifying…' : 'Verify'}
          </button>
        </form>

        <label
          className="document-drop-zone"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          <span className="drop-zone-icon" aria-hidden="true">⇧</span>
          <strong>Drop the certificate file here</strong>
          <span>or choose a file to hash it locally in your browser</span>
          <input accept="*/*" onChange={selectedFileInput} type="file" />
        </label>
        {fileName && (
          <div className="selected-document" aria-live="polite">
            <strong>{fileName}</strong>
            {hashingFile ? <span>Hashing file locally…</span> : fileHash && <code>{fileHash}</code>}
          </div>
        )}
        {fileError && <div className="notice notice-error" role="alert">{fileError}</div>}
      </section>

      {error && <div className="notice notice-error verify-error" role="alert">{error}</div>}
      {record && (
        <>
          {historyError && (
            <div className="notice notice-warning" role="status">
              <span>History is temporarily unavailable from Etherscan. {historyError}</span>
              <button
                className="button button-small button-quiet"
                disabled={historyLoading}
                onClick={() => {
                  clearLogCache()
                  void loadHistory(record)
                }}
                type="button"
              >
                {historyLoading ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          )}
          <section className={`lifecycle-banner lifecycle-${record.lifecycleStatus.toLowerCase().replaceAll(' ', '-')}`} aria-live="polite">
            <strong>Certificate status: {record.lifecycleStatus}</strong>
            {record.expiresAt ? (
              <>
                <span>Expiry date: {formatExpiryDate(record.expiresAt) ?? 'Date unavailable'}</span>
                <span>Exact expiry timestamp: {formatTime(record.expiresAt)}</span>
              </>
            ) : <span>No expiry set</span>}
            {record.lifecycleStatus === 'Revoked' && record.revokeReason && (
              <span>Revocation reason: {record.revokeReason}</span>
            )}
          </section>
          {record.fingerprint ? (
            fileHash && (
              <section
                className={`verification-result ${
                  fileHash === record.fingerprint &&
                  record.lifecycleStatus !== 'Revoked' &&
                  record.lifecycleStatus !== 'Expired'
                    ? 'is-authentic'
                    : 'is-tampered'
                }`}
                aria-live="polite"
              >
                <strong>
                  {fileHash === record.fingerprint
                    ? record.lifecycleStatus === 'Revoked'
                      ? 'File is authentic but this certificate is REVOKED'
                      : record.lifecycleStatus === 'Expired'
                        ? 'File is authentic but this certificate is EXPIRED'
                        : 'AUTHENTIC: file matches the on-chain record'
                    : 'TAMPERED: file does not match the on-chain record'}
                </strong>
                <div className="hash-comparison">
                  <span>File <code>{`${fileHash.slice(0, 12)}…${fileHash.slice(-8)}`}</code></span>
                  <span>On-chain <code>{`${record.fingerprint.slice(0, 12)}…${record.fingerprint.slice(-8)}`}</code></span>
                </div>
              </section>
            )
          ) : (
            <section className="verification-result is-unavailable" aria-live="polite">
              <strong>No document fingerprint on record</strong>
            </section>
          )}

          <section className="verification-record" aria-labelledby="record-heading">
            <div className="verification-section-heading">
              <p className="eyebrow">VERIFIED REGISTRY RECORD</p>
              <h2 id="record-heading">{record.name}</h2>
              <p>{record.description || 'No description provided.'}</p>
            </div>
            <dl className="record-details">
              <div><dt>Token ID</dt><dd>
                {tokenExplorerUrl(record.tokenId)
                  ? <a href={tokenExplorerUrl(record.tokenId) ?? undefined} target="_blank" rel="noreferrer">#{record.tokenId}</a>
                  : `#${record.tokenId}`}
              </dd></div>
              <div><dt>Issued by</dt><dd>{record.issuer ? displayAddress(record.issuer) : 'Issuer details unavailable'}</dd></div>
              <div><dt>Issued at (local time)</dt><dd>{formatTime(record.issuedAt)}</dd></div>
              <div><dt>Current owner</dt><dd>{displayAddress(record.owner)}</dd></div>
              <div className="record-owner-did"><dt>Owner DID</dt><dd>{record.ownerDid === null ? 'Owner DID unavailable' : record.ownerDid || 'No DID registered'}</dd></div>
              {record.fingerprint && (
                <div className="record-fingerprint"><dt>Document fingerprint</dt><dd><code>{record.fingerprint}</code></dd></div>
              )}
            </dl>
            <a className="button button-small button-quiet" href={`#/asset/${record.tokenId}`}>
              Open asset details
            </a>
            <section className="verification-timeline">
              <div className="audit-subheading">
                <div><p className="eyebrow">CUSTODY HISTORY</p><h3>Asset timeline</h3></div>
                <span className="count-label">{record.timeline.length} events</span>
              </div>
              {historyLoading ? (
                <div className="audit-empty">Loading custody history…</div>
              ) : record.timeline.length ? (
                <ol className="asset-timeline">
                  {record.timeline.map((entry) => (
                    <li className="timeline-item" key={`${entry.transactionHash}-${entry.logIndex}`}>
                      <span className="timeline-marker" />
                      <div>
                        <strong>
                          {entry.name === 'AssetMinted'
                            ? `Minted by ${displayAddress(entry.actor)} to ${displayAddress(entry.to)}`
                            : `Transferred from ${entry.from ? displayAddress(entry.from) : '—'} to ${displayAddress(entry.to)}`}
                        </strong>
                        <time>{formatTime(entry.timestamp)}</time>
                        {transactionExplorerUrl(entry.transactionHash) && (
                          <a
                            href={transactionExplorerUrl(entry.transactionHash) ?? undefined}
                            rel="noreferrer"
                            target="_blank"
                          >
                            View transaction
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : historyError ? (
                <div className="audit-empty">Custody history is unavailable.</div>
              ) : <div className="audit-empty">No custody events found.</div>}
            </section>
            <p className="verification-admin-note">Only an Admin can issue assets, enforced by the contract.</p>
          </section>
        </>
      )}

      <footer className="page-footer">
        <span>ChainID Vault</span>
        <span>
          {chainName} · Public, read-only verification · Contract{' '}
          {addressExplorerUrl(contractAddress)
            ? <a href={addressExplorerUrl(contractAddress) ?? undefined} target="_blank" rel="noreferrer">{contractAddress}</a>
            : contractAddress}
          {explorerUrl && <> · <a href={`${explorerUrl}/token/${deployment.address}`} target="_blank" rel="noreferrer">View tokens</a></>}
        </span>
      </footer>
    </main>
  )
}
