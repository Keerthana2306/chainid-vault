import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Contract, EventLog, Interface, Log } from 'ethers'
import {
  attachLogTimestamp,
  decodeEventLogs,
  fetchEtherscanLogs,
  matchesEtherscanTopics,
  parseEtherscanQuantity,
  type EtherscanLog,
} from '../src/lib/historyApi.ts'

const sampleLog: EtherscanLog = {
  address: '0x0000000000000000000000000000000000000001',
  blockHash: `0x${'1'.repeat(64)}`,
  blockNumber: '12133745',
  data: '0x',
  logIndex: '0x',
  timeStamp: '1796400000',
  topics: [`0x${'a'.repeat(64)}`, `0x${'b'.repeat(64)}`],
  transactionHash: `0x${'2'.repeat(64)}`,
  transactionIndex: '0x0',
}

test('Etherscan zero indexes encoded as empty hex are parsed safely', () => {
  assert.equal(parseEtherscanQuantity('0x', 'logIndex', true), 0)
  assert.equal(parseEtherscanQuantity('0x0', 'transactionIndex'), 0)
  assert.throws(() => parseEtherscanQuantity('0x', 'blockNumber'))
})

test('decoded Etherscan event logs retain their timestamp for consumers', () => {
  const iface = new Interface(['event History(uint256 indexed tokenId, uint256 timestamp)'])
  const fragment = iface.getEvent('History')
  assert.ok(fragment)
  const encoded = iface.encodeEventLog(fragment, [1n, 1796408999n])
  const rawLog = new Log({
    address: sampleLog.address,
    blockHash: sampleLog.blockHash,
    blockNumber: 12133745,
    data: encoded.data,
    index: 0,
    removed: false,
    topics: encoded.topics,
    transactionHash: sampleLog.transactionHash,
    transactionIndex: 0,
  }, null)
  const parsed = iface.parseLog(rawLog)
  assert.ok(parsed)
  const timestamped = attachLogTimestamp(
    new EventLog(rawLog, iface, parsed.fragment),
    1796408999,
  )
  const [decoded] = decodeEventLogs(new Contract(sampleLog.address, iface), [timestamped])
  assert.strictEqual(decoded, timestamped)
  assert.equal(decoded.timeStamp, 1796408999)
})

test('Etherscan history is retrieved across pages and topic OR filters match', async () => {
  const requestedPages: string[] = []
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    requestedPages.push(url)
    const page = new URL(url, 'http://localhost').searchParams.get('page')
    return new Response(JSON.stringify({
      status: '1',
      message: 'OK',
      result: page === '1' ? [sampleLog, sampleLog] : [sampleLog],
    }), { status: 200 })
  }
  const logs = await fetchEtherscanLogs(12133745, {
    fetcher,
    pageSize: 2,
    pageLimit: 3,
    wait: async () => undefined,
  })
  assert.equal(logs.length, 3)
  assert.deepEqual(requestedPages.map((url) => new URL(url, 'http://localhost').searchParams.get('page')), ['1', '2'])
  assert.equal(new URL(requestedPages[0], 'http://localhost').searchParams.get('fromBlock'), '12133745')
  assert.equal(matchesEtherscanTopics(sampleLog, [
    [`0x${'c'.repeat(64)}`, `0x${'a'.repeat(64)}`],
    null,
  ]), true)
})

test('an explicit Etherscan empty result is a successful empty history', async () => {
  const logs = await fetchEtherscanLogs(12133745, {
    fetcher: async () => new Response(JSON.stringify({
      status: '0',
      message: 'No records found',
      result: 'No records found',
    }), { status: 200 }),
  })
  assert.deepEqual(logs, [])
})

test('Etherscan failures and timeouts remain explicit', async () => {
  await assert.rejects(
    fetchEtherscanLogs(12133745, {
      fetcher: async () => new Response(JSON.stringify({
        message: 'NOTOK',
        result: 'Invalid API key',
      }), { status: 500 }),
    }),
    /HTTP 500.*Invalid API key/,
  )

  await assert.rejects(
    fetchEtherscanLogs(12133745, {
      timeoutMs: 1,
      fetcher: async (_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      }),
    }),
    /timed out/,
  )
})

test('rate limits use retry backoff before returning history', async () => {
  let calls = 0
  const logs = await fetchEtherscanLogs(12133745, {
    fetcher: async () => {
      calls += 1
      return calls === 1
        ? new Response(JSON.stringify({ result: 'rate limit exceeded' }), { status: 429 })
        : new Response(JSON.stringify({ result: [sampleLog] }), { status: 200 })
    },
    wait: async () => undefined,
  })
  assert.equal(calls, 2)
  assert.equal(logs.length, 1)
})
