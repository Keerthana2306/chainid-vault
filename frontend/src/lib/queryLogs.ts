import {
  Contract,
  EventLog,
  JsonRpcProvider,
  Log,
  toBeHex,
  zeroPadValue,
  type DeferredTopicFilter,
  type EventFilter,
  type LogParams,
  type TopicFilter,
} from 'ethers'
import { chainId, deployment, isLocal, rpcUrls } from './network'

type EventQuery = string | DeferredTopicFilter | EventFilter | TopicFilter
type RawLog = ReturnType<Log['toJSON']>
export type TimestampedEventLog = EventLog & { timeStamp?: number }

interface EtherscanLog {
  address: string
  blockHash: string
  blockNumber: string
  data: string
  logIndex: string
  timeStamp: string
  topics: string[]
  transactionHash: string
  transactionIndex: string
}

interface EtherscanCache {
  expiresAt: number
  logs: EtherscanLog[]
}

const INITIAL_CHUNK_SIZE = 2000
const MIN_CHUNK_SIZE = 10
const MAX_CONCURRENCY = 3
const MAX_PROVIDER_ATTEMPTS = 3
const ETHERSCAN_PAGE_SIZE = 1000
const ETHERSCAN_PAGE_LIMIT = 20
const ETHERSCAN_CACHE_TTL = 60_000
const ETHERSCAN_CACHE_KEY = `chainid-vault:etherscan-logs:${chainId}:${deployment.address.toLowerCase()}`
const providerInstances = rpcUrls.map(
  (url) => new JsonRpcProvider(url, chainId, { staticNetwork: true, batchMaxCount: 1 }),
)
let lastWorkingProviderIndex = 0
let etherscanCache: EtherscanCache | null = null
let etherscanFetchPromise: Promise<EtherscanLog[]> | null = null
let cacheGeneration = 0

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function errorText(error: unknown): string {
  if (typeof error !== 'object' || error === null) {
    return String(error)
  }
  const details = error as {
    code?: unknown
    message?: unknown
    shortMessage?: unknown
    info?: { error?: { message?: unknown; code?: unknown } }
    error?: { message?: unknown; code?: unknown }
  }
  return [
    details.message,
    details.shortMessage,
    details.code,
    details.info?.error?.message,
    details.info?.error?.code,
    details.error?.message,
    details.error?.code,
  ].filter((value) => value !== undefined).join(' ')
}

function isRangeLimitError(error: unknown): boolean {
  const message = errorText(error)
  if (/rate limit|too many requests/i.test(message)) return false
  return /\brange\b|\blimit\b|too many blocks|exceed.{0,30}block/i.test(message)
}

function rangeLimit(error: unknown): number | null {
  const message = errorText(error)
  const match = message.match(/(\d+)\s*blocks?/i)
    ?? message.match(/(?:limit|maximum|max|range)[^\d]{0,20}(\d+)/i)
  if (!match) return null
  const limit = Number(match[1])
  return Number.isSafeInteger(limit) && limit >= MIN_CHUNK_SIZE ? limit : null
}

function isProviderFailure(error: unknown): boolean {
  return /pruned|unavailable|timeout|timed out|econn|network error|could not detect network|failed to fetch|connection refused|rate limit|too many requests|\b(?:400|404|429)\b|status code:?\s*5\d\d/i
    .test(errorText(error))
}

function cacheKey(filterKey: string, start: number, end: number): string {
  return `chainid-vault:logs:${chainId}:${deployment.address.toLowerCase()}:${filterKey}:${start}:${end}`
}

function readCachedLogs(
  key: string,
  provider: JsonRpcProvider,
): Log[] | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const stored = sessionStorage.getItem(key)
    if (!stored) return null
    const logs = JSON.parse(stored) as RawLog[]
    return logs.map((log) => new Log(log, provider))
  } catch {
    return null
  }
}

function cacheLogs(key: string, logs: Log[]): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.setItem(key, JSON.stringify(logs.map((log) => log.toJSON())))
  } catch {
    console.warn('Could not cache event logs in session storage.')
  }
}

async function normalizedTopics(
  contract: Contract,
  filter: EventQuery,
): Promise<TopicFilter> {
  if (Array.isArray(filter)) return filter
  if (typeof filter !== 'string' && 'getTopicFilter' in filter) {
    return filter.getTopicFilter()
  }
  if (typeof filter === 'string') {
    if (filter.startsWith('0x')) return [filter]
    const fragment = contract.interface.getEvent(filter)
    if (!fragment) throw new Error(`Unknown contract event filter: ${filter}`)
    return [fragment.topicHash]
  }
  return filter.topics ?? []
}

function readEtherscanCache(): EtherscanCache | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const stored = sessionStorage.getItem(ETHERSCAN_CACHE_KEY)
    if (!stored) return null
    const cache = JSON.parse(stored) as EtherscanCache
    if (
      !Array.isArray(cache.logs) ||
      !Number.isFinite(cache.expiresAt) ||
      cache.expiresAt <= Date.now()
    ) {
      sessionStorage.removeItem(ETHERSCAN_CACHE_KEY)
      return null
    }
    return cache
  } catch {
    return null
  }
}

function storeEtherscanCache(cache: EtherscanCache): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.setItem(ETHERSCAN_CACHE_KEY, JSON.stringify(cache))
  } catch {
    console.warn('Could not cache Etherscan logs in session storage.')
  }
}

function responseMessage(body: unknown): string {
  if (typeof body !== 'object' || body === null) return String(body)
  const details = body as { message?: unknown; result?: unknown; error?: unknown }
  return [details.message, details.result, details.error]
    .filter((value) => value !== undefined)
    .map((value) => typeof value === 'string' ? value : JSON.stringify(value))
    .join(' ')
}

function isRateLimitMessage(message: string): boolean {
  return /rate.?limit|too many requests|maximum rate|try again later/i.test(message)
}

async function fetchEtherscanPage(page: number): Promise<EtherscanLog[]> {
  for (let attempt = 0; attempt < MAX_PROVIDER_ATTEMPTS; attempt += 1) {
    let response: Response
    let body: unknown
    try {
      response = await fetch(
        `/api/logs?fromBlock=${deployment.deployBlock}&toBlock=latest&page=${page}`,
      )
      body = await response.json() as unknown
    } catch {
      throw new Error('Could not reach the Etherscan logs proxy.')
    }

    const message = responseMessage(body)
    if (isRateLimitMessage(message) || response.status === 429) {
      if (attempt < MAX_PROVIDER_ATTEMPTS - 1) {
        await wait(300 * 2 ** attempt)
        continue
      }
      throw new Error('Etherscan rate limit exceeded.')
    }

    if (!response.ok) {
      throw new Error(`Etherscan logs request failed with HTTP ${response.status}.`)
    }

    if (typeof body !== 'object' || body === null) {
      throw new Error('Etherscan returned an invalid logs response.')
    }
    const result = (body as { result?: unknown }).result
    if (
      typeof result === 'string' &&
      /no records found/i.test(result)
    ) {
      return []
    }
    if (Array.isArray(result)) return result as EtherscanLog[]
    throw new Error(message || 'Etherscan returned an invalid logs response.')
  }
  throw new Error('Etherscan rate limit exceeded.')
}

async function fetchAllEtherscanLogs(): Promise<EtherscanLog[]> {
  const logs: EtherscanLog[] = []
  for (let page = 1; page <= ETHERSCAN_PAGE_LIMIT; page += 1) {
    const pageLogs = await fetchEtherscanPage(page)
    logs.push(...pageLogs)
    if (pageLogs.length < ETHERSCAN_PAGE_SIZE) break
  }
  return logs
}

async function getEtherscanLogs(): Promise<EtherscanLog[]> {
  if (etherscanCache && etherscanCache.expiresAt > Date.now()) {
    return etherscanCache.logs
  }
  const storedLogs = readEtherscanCache()
  if (storedLogs) {
    etherscanCache = storedLogs
    return storedLogs.logs
  }
  if (etherscanFetchPromise) return etherscanFetchPromise

  const generation = cacheGeneration
  const pending = fetchAllEtherscanLogs().then((logs) => {
    if (generation === cacheGeneration) {
      etherscanCache = { expiresAt: Date.now() + ETHERSCAN_CACHE_TTL, logs }
      storeEtherscanCache(etherscanCache)
    }
    return logs
  })
  etherscanFetchPromise = pending
  try {
    return await pending
  } finally {
    if (etherscanFetchPromise === pending) etherscanFetchPromise = null
  }
}

function blockNumberFromEtherscan(value: string): number {
  const number = Number(BigInt(value))
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error('Etherscan returned an invalid block number.')
  }
  return number
}

function toEventLog(contract: Contract, raw: EtherscanLog): TimestampedEventLog | null {
  const log = new Log({
    address: raw.address,
    blockHash: raw.blockHash,
    blockNumber: blockNumberFromEtherscan(raw.blockNumber),
    data: raw.data,
    index: Number(BigInt(raw.logIndex)),
    removed: false,
    topics: raw.topics,
    transactionHash: raw.transactionHash,
    transactionIndex: Number(BigInt(raw.transactionIndex)),
  } satisfies LogParams, providerInstances[0])
  const parsed = contract.interface.parseLog(log)
  if (!parsed) return null
  const eventLog = new EventLog(log, contract.interface, parsed.fragment)
  Object.defineProperty(eventLog, 'timeStamp', {
    value: Number(BigInt(raw.timeStamp)),
    enumerable: true,
  })
  return eventLog as TimestampedEventLog
}

function matchesTopics(log: EtherscanLog, topics: TopicFilter): boolean {
  return topics.every((expected, index) => {
    if (expected === null) return true
    const actual = log.topics[index]?.toLowerCase()
    if (!actual) return false
    const options = Array.isArray(expected) ? expected : [expected]
    return options.some((topic) => topic.toLowerCase() === actual)
  })
}

async function getLatestBlock(): Promise<number> {
  let lastError: unknown
  for (let offset = 0; offset < providerInstances.length; offset += 1) {
    const index = (lastWorkingProviderIndex + offset) % providerInstances.length
    try {
      const latest = await providerInstances[index].getBlockNumber()
      lastWorkingProviderIndex = index
      return latest
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('No RPC providers are configured.')
}

async function fetchRange(
  contract: Contract,
  topics: TopicFilter,
  start: number,
  end: number,
  latestBlock: number,
): Promise<Log[]> {
  const key = cacheKey(JSON.stringify(topics), start, end)
  const firstProvider = providerInstances[lastWorkingProviderIndex]
  const cached = end < latestBlock ? readCachedLogs(key, firstProvider) : null
  if (cached) return cached

  let chunkSize = end - start + 1
  for (let attempt = 0; attempt < MAX_PROVIDER_ATTEMPTS; attempt += 1) {
    const startingProviderIndex = lastWorkingProviderIndex
    for (let offset = 0; offset < providerInstances.length; offset += 1) {
      const index = (startingProviderIndex + offset) % providerInstances.length
      const provider = providerInstances[index]
      try {
        const logs = await provider.getLogs({
          address: await contract.getAddress(),
          topics,
          fromBlock: start,
          toBlock: end,
        })
        lastWorkingProviderIndex = index
        if (end < latestBlock) cacheLogs(key, logs)
        return logs
      } catch (error) {
        if (isRangeLimitError(error)) {
          const parsedLimit = rangeLimit(error)
          if (end - start + 1 <= MIN_CHUNK_SIZE) {
            lastWorkingProviderIndex = (index + 1) % providerInstances.length
            continue
          }
          chunkSize = parsedLimit && parsedLimit < end - start + 1
            ? parsedLimit
            : Math.max(MIN_CHUNK_SIZE, Math.floor(chunkSize / 2))
          if (chunkSize >= end - start + 1) {
            chunkSize = Math.max(MIN_CHUNK_SIZE, Math.floor((end - start + 1) / 2))
          }
          const smallerRanges: Array<{ start: number; end: number }> = []
          for (let rangeStart = start; rangeStart <= end; rangeStart += chunkSize) {
            smallerRanges.push({
              start: rangeStart,
              end: Math.min(rangeStart + chunkSize - 1, end),
            })
          }
          return await fetchSplitRanges(contract, topics, smallerRanges, latestBlock)
        }
        if (!isProviderFailure(error)) throw error
        lastWorkingProviderIndex = (index + 1) % providerInstances.length
      }
    }
    await wait(250 * 2 ** attempt)
  }
  throw new Error(`Could not query event logs for blocks ${start}-${end} from configured RPC providers.`)
}

async function fetchSplitRanges(
  contract: Contract,
  topics: TopicFilter,
  ranges: Array<{ start: number; end: number }>,
  latestBlock: number,
): Promise<Log[]> {
  const results: Log[] = []
  for (const range of ranges) {
    results.push(...await fetchRange(contract, topics, range.start, range.end, latestBlock))
  }
  return results
}

async function queryRpcLogs(
  contract: Contract,
  filter: EventQuery,
  fromBlock = deployment.deployBlock,
): Promise<Log[]> {
  const topics = await normalizedTopics(contract, filter)
  const latestBlock = await getLatestBlock()
  if (fromBlock > latestBlock) return []

  const ranges: Array<{ start: number; end: number }> = []
  for (let start = fromBlock; start <= latestBlock; start += INITIAL_CHUNK_SIZE) {
    ranges.push({
      start,
      end: Math.min(start + INITIAL_CHUNK_SIZE - 1, latestBlock),
    })
  }

  const results: Log[][] = []
  let nextRange = 0
  const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, ranges.length) }, async () => {
    while (nextRange < ranges.length) {
      const range = ranges[nextRange]
      nextRange += 1
      results.push(await fetchRange(contract, topics, range.start, range.end, latestBlock))
    }
  })
  await Promise.all(workers)
  return results.flat().sort(
    (left, right) => left.blockNumber - right.blockNumber || left.index - right.index,
  )
}

async function queryRawLogs(
  contract: Contract,
  filter: EventQuery,
  fromBlock = deployment.deployBlock,
): Promise<Log[]> {
  if (!isLocal) {
    try {
      const topics = await normalizedTopics(contract, filter)
      const allLogs = await getEtherscanLogs()
      return allLogs
        .filter((log) => blockNumberFromEtherscan(log.blockNumber) >= fromBlock)
        .filter((log) => matchesTopics(log, topics))
        .flatMap((log) => {
          const parsed = toEventLog(contract, log)
          return parsed ? [parsed] : []
        })
        .sort((left, right) => left.blockNumber - right.blockNumber || left.index - right.index)
    } catch {
      return queryRpcLogs(contract, filter, fromBlock)
    }
  }
  return queryRpcLogs(contract, filter, fromBlock)
}

function decodeLogs(contract: Contract, logs: Log[]): Array<TimestampedEventLog | Log> {
  return logs.map((log) => {
    const parsed = contract.interface.parseLog(log)
    return parsed ? new EventLog(log, contract.interface, parsed.fragment) : log
  })
}

export function clearLogCache(): void {
  cacheGeneration += 1
  etherscanCache = null
  etherscanFetchPromise = null
  if (typeof sessionStorage === 'undefined') return
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index)
      if (key?.startsWith('chainid-vault:logs:') || key === ETHERSCAN_CACHE_KEY) {
        sessionStorage.removeItem(key)
      }
    }
  } catch {
    console.warn('Could not clear the event log cache.')
  }
}

export async function queryFilterInChunks(
  contract: Contract,
  filter: EventQuery,
  fromBlock = deployment.deployBlock,
  wrapProviderError?: (method: string, error: unknown) => Error,
): Promise<(TimestampedEventLog | Log)[]> {
  try {
    return decodeLogs(contract, await queryRawLogs(contract, filter, fromBlock))
  } catch (error) {
    throw wrapProviderError?.('eth_getLogs (resilient chunk query)', error) ?? error
  }
}

export async function queryAssetHistory(
  contract: Contract,
  tokenId: string,
): Promise<TimestampedEventLog[]> {
  const topicHashes = ['AssetMinted', 'AssetTransferred', 'AssetRevoked'].map((name) => {
    const fragment = contract.interface.getEvent(name)
    if (!fragment) throw new Error(`The contract ABI is missing the ${name} event.`)
    return fragment.topicHash
  })
  const paddedTokenId = zeroPadValue(toBeHex(BigInt(tokenId)), 32)
  const logs = await queryRawLogs(contract, [topicHashes, paddedTokenId])
  return logs.flatMap((log) => {
    if ('args' in log) return [log as TimestampedEventLog]
    const parsed = contract.interface.parseLog(log)
    return parsed ? [new EventLog(log, contract.interface, parsed.fragment)] : []
  }).sort((left, right) => left.blockNumber - right.blockNumber || left.index - right.index)
}
