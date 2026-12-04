import type { VercelRequest, VercelResponse } from '@vercel/node'
import deployment from '../src/contract/deployment.json' with { type: 'json' }

const ETHERSCAN_API_URL = 'https://api.etherscan.io/v2/api'
const CACHE_CONTROL = 's-maxage=15, stale-while-revalidate=60'
const UINT_MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER

export interface LogsRequest {
  method?: string
  query: Record<string, unknown>
}

export interface LogsResponse {
  status(code: number): LogsResponse
  setHeader(name: string, value: string): void
  json(body: unknown): void
}

function sendJson(res: LogsResponse, status: number, body: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.status(status).json(body)
}

function redactApiKey(value: unknown, apiKey: string): unknown {
  if (typeof value === 'string') return value.replaceAll(apiKey, '[redacted]')
  if (Array.isArray(value)) return value.map((entry) => redactApiKey(entry, apiKey))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, redactApiKey(entry, apiKey)]),
    )
  }
  return value
}

function parseBlockParam(value: unknown, name: string, fallback: string): string {
  if (value === undefined) return fallback
  if (typeof value !== 'string') {
    throw new Error(`${name} must be a non-negative integer or "latest".`)
  }
  if (value === 'latest' || /^\d+$/.test(value)) {
    if (value === 'latest' || Number(value) <= UINT_MAX_SAFE_INTEGER) return value
  }
  throw new Error(`${name} must be a non-negative integer or "latest".`)
}

function parsePageParam(value: unknown): string {
  if (value === undefined) return '1'
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    if (Number(value) <= UINT_MAX_SAFE_INTEGER) return value
  }
  throw new Error('page must be a non-negative integer.')
}

export async function handleLogsRequest(
  req: LogsRequest,
  res: LogsResponse,
  apiKey: string | undefined = process.env.ETHERSCAN_API_KEY,
): Promise<void> {
  res.setHeader('Cache-Control', CACHE_CONTROL)

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    sendJson(res, 405, { error: 'Method not allowed. Use GET.' })
    return
  }
  const configuredApiKey = apiKey?.trim()
  if (!configuredApiKey) {
    sendJson(res, 500, { error: 'ETHERSCAN_API_KEY is not configured on the server.' })
    return
  }

  let fromBlock: string
  let toBlock: string
  let page: string
  try {
    fromBlock = parseBlockParam(
      req.query.fromBlock,
      'fromBlock',
      String(deployment.deployBlockNumber ?? 0),
    )
    toBlock = parseBlockParam(req.query.toBlock, 'toBlock', 'latest')
    page = parsePageParam(req.query.page)
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : 'Invalid log query.' })
    return
  }

  const search = new URLSearchParams({
    chainid: '11155111',
    module: 'logs',
    action: 'getLogs',
    address: deployment.address,
    fromBlock,
    toBlock,
    page,
    offset: '1000',
    apikey: configuredApiKey,
  })

  try {
    const upstream = await fetch(`${ETHERSCAN_API_URL}?${search.toString()}`)
    const body: unknown = await upstream.json()
    sendJson(res, upstream.status, redactApiKey(body, configuredApiKey))
  } catch {
    sendJson(res, 502, { error: 'Could not retrieve logs from Etherscan.' })
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  await handleLogsRequest(req, res)
}
