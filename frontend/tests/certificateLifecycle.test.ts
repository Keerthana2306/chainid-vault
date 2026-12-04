import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  certificateLifecycleStatus,
  formatExpiryDate,
  formatLocalDateTime,
  expiryTimestampForDateInput,
} from '../src/lib/certificateLifecycle.ts'

function inTimeZone<T>(timeZone: string, operation: () => T): T {
  const original = process.env.TZ
  process.env.TZ = timeZone
  try {
    return operation()
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
}

function localDateInput(date: Date): string {
  const year = date.getFullYear().toString().padStart(4, '0')
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  return `${year}-${month}-${day}`
}

test('a calendar date remains valid through that local day and expires at next midnight', () => {
  inTimeZone('UTC', () => {
    assert.equal(
      new Date(expiryTimestampForDateInput('2026-12-04')! * 1000).toISOString(),
      '2026-12-05T00:00:00.000Z',
    )
  })
})

test('today and future calendar dates use local calendar arithmetic', () => {
  inTimeZone('Asia/Kolkata', () => {
    const today = new Date()
    const todayExpiry = expiryTimestampForDateInput(localDateInput(today))
    const nextMidnight = new Date(today)
    nextMidnight.setDate(nextMidnight.getDate() + 1)
    nextMidnight.setHours(0, 0, 0, 0)
    assert.equal(todayExpiry, Math.floor(nextMidnight.getTime() / 1000))

    assert.equal(
      new Date(expiryTimestampForDateInput('2026-12-04')! * 1000).toISOString(),
      '2026-12-04T18:30:00.000Z',
    )
    assert.equal(
      formatExpiryDate(expiryTimestampForDateInput('2026-12-04')!),
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
        new Date('2026-12-04T12:00:00+05:30'),
      ),
    )
    assert.equal(
      formatExpiryDate(1796408999),
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
        new Date('2026-12-04T12:00:00+05:30'),
      ),
    )
    assert.match(formatLocalDateTime(1796408999) ?? '', /59:59/)
  })
})

test('calendar expiry handles local midnight across a daylight-saving transition', () => {
  inTimeZone('America/New_York', () => {
    assert.equal(
      new Date(expiryTimestampForDateInput('2026-03-08')! * 1000).toISOString(),
      '2026-03-09T04:00:00.000Z',
    )
  })

  inTimeZone('America/Sao_Paulo', () => {
    const expiry = expiryTimestampForDateInput('2018-11-03')!
    assert.equal(new Date(expiry * 1000).toISOString(), '2018-11-04T03:00:00.000Z')
    assert.equal(
      formatExpiryDate(expiry),
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
        new Date('2018-11-03T12:00:00-03:00'),
      ),
    )
  })
})

test('invalid date input has no expiry timestamp', () => {
  assert.equal(expiryTimestampForDateInput('2026-02-30'), null)
  assert.equal(expiryTimestampForDateInput(''), null)
})

test('lifecycle preserves no-expiry, exclusive expiry boundary and revoked priority', () => {
  const expiry = 1_800_000_000
  assert.equal(certificateLifecycleStatus(0, 0, expiry), 'Valid')
  assert.equal(certificateLifecycleStatus(0, expiry), 'Valid')
  assert.equal(certificateLifecycleStatus(0, expiry, expiry - 1), 'Expiring soon')
  assert.equal(certificateLifecycleStatus(0, expiry, expiry), 'Expired')
  assert.equal(certificateLifecycleStatus(1, expiry, expiry - 1), 'Expired')
  assert.equal(certificateLifecycleStatus(2, expiry, expiry + 1), 'Revoked')
})
