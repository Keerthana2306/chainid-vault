import { EventLog, type Contract, type Log, type TopicFilter } from 'ethers'

export interface EtherscanLog {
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

interface EtherscanResponse {
  message?: unknown
  result?: unknown
  error?: unknown
}

export interface EtherscanFetchOptions {
  fetcher?: typeof fetch
  pageSize?: number
  pageLimit?: number
  timeoutMs?: number
  wait?: (milliseconds: number) => Promise<void>
}

export type TimestampedEventLog = EventLog & { timeStamp?: number }

const DEFAULT_PAGE_SIZE = 1000
const DEFAULT_PAGE_LIMIT = 20
const REQUEST_TIMEOUT_MS = 15_000
const MAX_ATTEMPTS = 3

function responseMessage(body: unknown): string {
  if (typeof body !== 'object' || body === null) return String(body)
  const details = body as EtherscanResponse
  return [
    details.message,
    typeof details.result === 'string' ? details.result : undefined,
    details.error,
  ]
    .filter((value) => value !== undefined)
    .map((value) => typeof value === 'string' ? value : JSON.stringify(value))
    .join(' ')
}

function isRateLimitMessage(message: string): boolean {
  return /rate.?limit|too many requests|maximum rate|try again later/i.test(message)
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function fetchPage(
  page: number,
  fromBlock: number,
  fetcher: typeof fetch,
  timeoutMs: number,
  waitBeforeRetry: (milliseconds: number) => Promise<void>,
): Promise<EtherscanLog[]> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    try {
      response = await fetcher(
        `/api/logs?fromBlock=${fromBlock}&toBlock=latest&page=${page}`,
        { signal: controller.signal },
      )
    } catch (error) {
      clearTimeout(timeout)
      if (controller.signal.aborted) {
        throw new Error('Etherscan logs request timed out.')
      }
      throw new Error('Could not reach the Etherscan logs proxy.', { cause: error })
    }

    let body: unknown
    try {
      body = await response.json() as unknown
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error('Etherscan logs request timed out.', { cause: error })
      }
      throw new Error('The Etherscan logs proxy returned invalid JSON.', { cause: error })
    } finally {
      clearTimeout(timeout)
    }

    const message = responseMessage(body)
    if (response.status === 429 || isRateLimitMessage(message)) {
      if (attempt < MAX_ATTEMPTS - 1) {
        await waitBeforeRetry(300 * 2 ** attempt)
        continue
      }
      throw new Error(`Etherscan rate limit exceeded${message ? `: ${message}` : '.'}`)
    }
    if (!response.ok) {
      throw new Error(`Etherscan logs request failed with HTTP ${response.status}${message ? `: ${message}` : '.'}`)
    }
    if (typeof body !== 'object' || body === null) {
      throw new Error('Etherscan returned an invalid logs response.')
    }
    const result = (body as EtherscanResponse).result
    if (typeof result === 'string' && /no records found/i.test(result)) return []
    if (Array.isArray(result)) return result as EtherscanLog[]
    throw new Error(message || 'Etherscan returned an invalid logs response.')
  }
  throw new Error('Etherscan rate limit exceeded.')
}

export async function fetchEtherscanLogs(
  fromBlock: number,
  options: EtherscanFetchOptions = {},
): Promise<EtherscanLog[]> {
  if (!Number.isSafeInteger(fromBlock) || fromBlock < 0) {
    throw new Error('The Etherscan history start block is invalid.')
  }
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const pageLimit = options.pageLimit ?? DEFAULT_PAGE_LIMIT
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 ||
      !Number.isSafeInteger(pageLimit) || pageLimit < 1) {
    throw new Error('The Etherscan pagination limits are invalid.')
  }
  const fetcher = options.fetcher ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const waitBeforeRetry = options.wait ?? wait
  const logs: EtherscanLog[] = []

  for (let page = 1; page <= pageLimit; page += 1) {
    const pageLogs = await fetchPage(page, fromBlock, fetcher, timeoutMs, waitBeforeRetry)
    logs.push(...pageLogs)
    if (pageLogs.length < pageSize) return logs
    if (page === pageLimit) {
      throw new Error(`Etherscan history exceeds the ${pageLimit}-page retrieval limit.`)
    }
  }
  return logs
}

export function parseEtherscanQuantity(
  value: string,
  field: string,
  emptyHexIsZero = false,
): number {
  if (emptyHexIsZero && /^0x$/i.test(value)) return 0
  if (!/^(?:\d+|0x[0-9a-f]+)$/i.test(value)) {
    throw new Error(`Etherscan returned an invalid ${field}.`)
  }
  const number = Number(BigInt(value))
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`Etherscan returned an invalid ${field}.`)
  }
  return number
}

export function matchesEtherscanTopics(log: EtherscanLog, topics: TopicFilter): boolean {
  return topics.every((expected, index) => {
    if (expected === null) return true
    const actual = log.topics[index]?.toLowerCase()
    if (!actual) return false
    const options = Array.isArray(expected) ? expected : [expected]
    return options.some((topic) => topic.toLowerCase() === actual)
  })
}

export function attachLogTimestamp(
  log: EventLog,
  timestamp: number,
): TimestampedEventLog {
  Object.defineProperty(log, 'timeStamp', { value: timestamp, enumerable: true })
  return log as TimestampedEventLog
}

export function decodeEventLogs(
  contract: Contract,
  logs: Log[],
): Array<TimestampedEventLog | Log> {
  return logs.map((log) => {
    if (log instanceof EventLog) return log as TimestampedEventLog
    const parsed = contract.interface.parseLog(log)
    return parsed ? new EventLog(log, contract.interface, parsed.fragment) : log
  })
}
