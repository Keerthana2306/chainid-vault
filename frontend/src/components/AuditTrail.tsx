import { useCallback, useEffect, useMemo, useState } from 'react'
import { ZeroAddress, type BrowserProvider, type Result } from 'ethers'
import { asAddress, displayAddress, eventDetails, queryAuditEvents, roleLabel } from '../lib/auditEvents'
import { getContract, roleName, type RoleName } from '../lib/contract'
import { RoleBadge } from './DashboardCard'
import { deployment, tokenExplorerUrl, transactionExplorerUrl } from '../lib/network'
import { clearLogCache } from '../lib/queryLogs'
import { formatLocalDateTime } from '../lib/certificateLifecycle'

interface AuditTrailProps {
  provider: BrowserProvider
  refreshSignal: number
}

interface AuditEntry {
  name: string
  blockNumber: number
  logIndex: number
  transactionHash: string
  args: Result
  actor: string | null
  subjectAddress: string | null
  tokenId: string | null
  details: string
  timestamp: number
}

interface IdentityEntry {
  address: string
  did: string
  active: boolean
  roles: RoleName[]
}

function formatTime(timestamp: number): string {
  return formatLocalDateTime(timestamp) ?? 'Date unavailable'
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 8)}...${hash.slice(-6)}`
}

function eventCategory(name: string, args: Result): string {
  if (name === 'IdentityRevoked') return 'revoke'
  if (name === 'IdentityRegistered') return 'identity'
  if (name === 'RoleRevoked') return 'revoke'
  if (name === 'RoleAssigned' || name === 'RoleGranted' || name === 'RoleAdminChanged') return 'role'
  if (name === 'AssetMinted') return 'asset-mint'
  if (name === 'AssetTransferred') return 'asset-transfer'
  if (name === 'AssetExpirySet') return 'asset-expiry'
  if (name === 'AssetRevoked') return 'asset-revoked'
  if (name === 'Transfer') return args.from === ZeroAddress ? 'asset-mint' : 'asset-transfer'
  return 'event'
}

export function AuditTrail({ provider, refreshSignal }: AuditTrailProps) {
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [identities, setIdentities] = useState<IdentityEntry[]>([])
  const [currentOwners, setCurrentOwners] = useState<Record<string, string>>({})
  const [eventFilter, setEventFilter] = useState('All events')
  const [addressFilter, setAddressFilter] = useState('')
  const [tokenFilter, setTokenFilter] = useState('')
  const [timelineTokenId, setTimelineTokenId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [loadedAt, setLoadedAt] = useState<string | null>(null)

  const loadEvents = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const contract = getContract(provider)
      const allLogs = await queryAuditEvents(contract)
      const blockNumbers = [...new Set(allLogs
        .filter(({ log }) => log.timeStamp === undefined)
        .map(({ log }) => log.blockNumber))]
      const blockTimestamps = new Map<number, number>()
      await Promise.all(blockNumbers.map(async (blockNumber) => {
        const block = await provider.getBlock(blockNumber)
        if (!block) throw new Error(`Could not load block ${blockNumber}`)
        blockTimestamps.set(blockNumber, block.timestamp)
      }))

      const nextEntries = allLogs.map(({ name, log, args }) => ({
        name,
        blockNumber: log.blockNumber,
        logIndex: log.index,
        transactionHash: log.transactionHash,
        args,
        ...eventDetails(name, args),
        timestamp: log.timeStamp ?? blockTimestamps.get(log.blockNumber) ?? 0,
      })).sort((left, right) =>
        left.blockNumber - right.blockNumber || left.logIndex - right.logIndex,
      )
      const registeredAddresses = [...new Set(nextEntries
        .filter((entry) => entry.name === 'IdentityRegistered')
        .map((entry) => entry.subjectAddress)
        .filter((address): address is string => address !== null))]
      const nextIdentities = await Promise.all(registeredAddresses.map(async (address) => {
        const [identity, roleHashes] = await Promise.all([
          contract.getIdentity(address),
          contract.getRoles(address),
        ])
        const roles = (roleHashes as string[]).flatMap((hash) => {
          try {
            return [roleName(hash)]
          } catch {
            return []
          }
        })
        return {
          address,
          did: identity.did,
          active: identity.active,
          roles,
        }
      }))

      const mintedTokenIds = [...new Set(nextEntries
        .filter((entry) => entry.name === 'AssetMinted' && entry.tokenId)
        .map((entry) => entry.tokenId as string))]
      const ownerEntries = await Promise.all(mintedTokenIds.map(async (tokenId) => {
        try {
          return [tokenId, await contract.ownerOf(tokenId)] as const
        } catch {
          return [tokenId, ''] as const
        }
      }))
      setEntries(nextEntries)
      setIdentities(nextIdentities)
      setCurrentOwners(Object.fromEntries(ownerEntries))
      setTimelineTokenId((selected) =>
        selected && mintedTokenIds.includes(selected) ? selected : mintedTokenIds[0] ?? '',
      )
      setLoadedAt(new Date().toLocaleTimeString())
      setError(null)
    } catch (loadError) {
      const details = typeof loadError === 'object' && loadError !== null
        ? loadError as { shortMessage?: string; message?: string }
        : {}
      setError(details.shortMessage ?? details.message ?? 'Could not load contract events.')
    } finally {
      setLoading(false)
    }
  }, [provider])

  useEffect(() => {
    void Promise.resolve().then(loadEvents)
  }, [loadEvents, refreshSignal])

  const refreshEvents = () => {
    clearLogCache()
    void loadEvents()
  }

  const visibleEntries = useMemo(() => {
    const normalizedAddress = addressFilter.trim().toLowerCase()
    const matching = entries.filter((entry) => {
      if (eventFilter !== 'All events' && entry.name !== eventFilter) return false
      if (normalizedAddress) {
        const relatedAddresses = [
          entry.actor,
          entry.subjectAddress,
          asAddress(entry.args.from),
          asAddress(entry.args.to),
          asAddress(entry.args.account),
          asAddress(entry.args.owner),
          asAddress(entry.args.operator),
        ].filter((address): address is string => address !== null)
        if (!relatedAddresses.some((address) => address.toLowerCase().includes(normalizedAddress))) {
          return false
        }
      }
      if (tokenFilter && entry.tokenId !== tokenFilter.trim()) return false
      return true
    })
    return [...matching].reverse()
  }, [addressFilter, entries, eventFilter, tokenFilter])

  const timelineEntries = useMemo(() => entries.filter((entry) =>
    entry.tokenId === timelineTokenId &&
    ['AssetMinted', 'AssetTransferred'].includes(entry.name),
  ).reverse(), [entries, timelineTokenId])

  const eventNames = [...new Set(entries.map((entry) => entry.name))].sort()

  return (
    <section className="audit-trail">
      <div className="audit-heading">
        <div>
          <p className="eyebrow">READ-ONLY · ON-CHAIN HISTORY</p>
          <h2>Audit Trail</h2>
          <p>Events from deployment block {deployment.deployBlock} are ordered by block and log position.</p>
        </div>
        <div className="audit-refresh">
          {loadedAt && <span className="count-label">Updated {loadedAt}</span>}
          <button className="button button-small button-quiet" disabled={loading} onClick={refreshEvents}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="notice notice-error" role="alert">{error}</div>}

      <section className="identity-directory">
        <div className="audit-subheading">
          <div>
            <p className="eyebrow">REGISTRY DIRECTORY</p>
            <h3>Identities</h3>
          </div>
          <span className="count-label">{identities.length} identities</span>
        </div>
        {identities.length ? (
          <div className="identity-table-wrap">
            <table className="audit-table identity-table">
              <thead>
                <tr><th>Account</th><th>DID</th><th>Roles</th><th>Status</th></tr>
              </thead>
              <tbody>
                {identities.map((identity) => (
                  <tr key={identity.address}>
                    <td>{displayAddress(identity.address)}</td>
                    <td><code>{identity.did}</code></td>
                    <td>
                      <span className="audit-role-list">
                        {identity.roles.map((role) => <RoleBadge key={role} role={role} />)}
                      </span>
                    </td>
                    <td>
                      <span className={`status-pill ${identity.active ? 'status-active' : 'status-revoked'}`}>
                        <span className="status-dot" />
                        {identity.active ? 'Active' : 'Revoked'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="audit-empty">
            {loading ? 'Loading identities…' : error ? 'Identity history is unavailable.' : 'No registered identities found.'}
          </div>
        )}
      </section>

      <section className="timeline-panel">
        <div className="audit-subheading">
          <div>
            <p className="eyebrow">TOKEN HISTORY</p>
            <h3>Asset timeline</h3>
          </div>
          <label className="timeline-select">
            <span>Token ID</span>
            <select onChange={(event) => setTimelineTokenId(event.target.value)} value={timelineTokenId}>
              {!entries.some((entry) => entry.name === 'AssetMinted') && (
                <option value="">
                  {loading ? 'Loading asset history…' : error ? 'Asset history unavailable' : 'No minted assets'}
                </option>
              )}
              {[...new Set(entries
                .filter((entry) => entry.name === 'AssetMinted')
                .map((entry) => entry.tokenId)
                .filter((tokenId): tokenId is string => tokenId !== null))].map((tokenId) => (
                  <option key={tokenId} value={tokenId}>#{tokenId}</option>
                ))}
            </select>
          </label>
        </div>
        {timelineTokenId && (
          <>
            <div className="current-owner">
              <span>Current owner</span>
              <strong>{displayAddress(currentOwners[timelineTokenId] || null)}</strong>
            </div>
            {timelineEntries.length ? (
              <ol className="asset-timeline">
                {timelineEntries.map((entry) => {
                  const from = asAddress(entry.args.from)
                  const to = asAddress(entry.args.to)
                  const receiver = entry.name === 'AssetMinted'
                    ? asAddress(entry.args.to)
                    : to
                  const sender = entry.name === 'AssetMinted'
                    ? null
                    : from
                  return (
                    <li className="timeline-item" key={`${entry.transactionHash}-${entry.logIndex}`}>
                      <span className="timeline-marker" />
                      <div>
                        <strong>
                          {entry.name === 'AssetMinted'
                            ? `Minted by ${displayAddress(entry.actor)} to ${displayAddress(receiver)}`
                            : `Transferred from ${displayAddress(sender)} to ${displayAddress(receiver)}`}
                        </strong>
                        <time>{formatTime(entry.timestamp)}</time>
                      </div>
                    </li>
                  )
                })}
              </ol>
            ) : <div className="audit-empty">No timeline events for this token.</div>}
          </>
        )}
        {!timelineTokenId && (
          <div className="audit-empty">
            {loading ? 'Loading asset history…' : error ? 'Asset timeline is unavailable.' : 'No minted assets found.'}
          </div>
        )}
      </section>

      <section className="event-history">
        <div className="audit-subheading">
          <div>
            <p className="eyebrow">CONTRACT EVENTS</p>
            <h3>All activity</h3>
          </div>
          <span className="count-label">{visibleEntries.length} events</span>
        </div>
        <div className="audit-filters">
          <label className="form-field">
            <span>Event type</span>
            <select onChange={(event) => setEventFilter(event.target.value)} value={eventFilter}>
              <option>All events</option>
              {eventNames.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label className="form-field">
            <span>Address</span>
            <input
              onChange={(event) => setAddressFilter(event.target.value)}
              placeholder="Filter by address"
              value={addressFilter}
            />
          </label>
          <label className="form-field">
            <span>Token ID</span>
            <input
              inputMode="numeric"
              onChange={(event) => setTokenFilter(event.target.value)}
              placeholder="Filter by token ID"
              value={tokenFilter}
            />
          </label>
        </div>
        <div className="audit-table-wrap">
          <table className="audit-table">
            <thead>
              <tr><th>Time</th><th>Event</th><th>Actor</th><th>Subject</th><th>Details</th><th>Transaction</th></tr>
            </thead>
            <tbody>
              {visibleEntries.map((entry) => (
                <tr key={`${entry.transactionHash}-${entry.logIndex}`}>
                  <td>{formatTime(entry.timestamp)}</td>
                  <td>
                    <span className={`event-chip event-${eventCategory(entry.name, entry.args)}`}>
                      {entry.name}
                    </span>
                  </td>
                  <td>{displayAddress(entry.actor)}</td>
                  <td>{entry.tokenId
                    ? tokenExplorerUrl(entry.tokenId)
                      ? <a href={tokenExplorerUrl(entry.tokenId) ?? undefined} target="_blank" rel="noreferrer">Token #{entry.tokenId}</a>
                      : `Token #${entry.tokenId}`
                    : ['RoleAssigned', 'RoleGranted', 'RoleRevoked'].includes(entry.name)
                      ? `${roleLabel(entry.args.role ?? entry.args[0])} · ${displayAddress(entry.subjectAddress ?? asAddress(entry.args[1]))}`
                      : displayAddress(entry.subjectAddress)}</td>
                  <td>{entry.details}</td>
                  <td>
                    {transactionExplorerUrl(entry.transactionHash)
                      ? <a href={transactionExplorerUrl(entry.transactionHash) ?? undefined} target="_blank" rel="noreferrer"><code title={entry.transactionHash}>{shortHash(entry.transactionHash)}</code></a>
                      : <code title={entry.transactionHash}>{shortHash(entry.transactionHash)}</code>}
                  </td>
                </tr>
              ))}
              {!visibleEntries.length && (
                <tr><td className="audit-empty-cell" colSpan={6}>
                  {loading ? 'Loading events…' : error ? 'Event history is unavailable.' : 'No matching events.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  )
}
