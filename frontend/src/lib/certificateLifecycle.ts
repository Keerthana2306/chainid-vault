export type CertificateLifecycleStatus = 'Valid' | 'Expiring soon' | 'Expired' | 'Revoked'

const EXPIRING_SOON_SECONDS = 30 * 24 * 60 * 60

export function expiryTimestampForDateInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const selectedDate = new Date(0)
  selectedDate.setFullYear(year, month - 1, day)
  selectedDate.setHours(0, 0, 0, 0)
  if (
    selectedDate.getFullYear() !== year ||
    selectedDate.getMonth() !== month - 1 ||
    selectedDate.getDate() !== day
  ) {
    return null
  }

  const expiry = new Date(selectedDate)
  expiry.setDate(expiry.getDate() + 1)
  expiry.setHours(0, 0, 0, 0)
  const timestamp = Math.floor(expiry.getTime() / 1000)
  return Number.isSafeInteger(timestamp) && timestamp > 0 ? timestamp : null
}

export function certificateLifecycleStatus(
  contractStatus: number,
  expiryTimestamp: number,
  chainTimestamp?: number,
): CertificateLifecycleStatus {
  if (contractStatus === 2) return 'Revoked'
  if (
    contractStatus === 1 ||
    (chainTimestamp !== undefined && expiryTimestamp > 0 && expiryTimestamp <= chainTimestamp)
  ) {
    return 'Expired'
  }
  if (
    chainTimestamp !== undefined &&
    expiryTimestamp > chainTimestamp &&
    expiryTimestamp - chainTimestamp < EXPIRING_SOON_SECONDS
  ) {
    return 'Expiring soon'
  }
  return 'Valid'
}

function validDate(timestamp: number): Date | null {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return null
  const date = new Date(timestamp * 1000)
  return Number.isFinite(date.getTime()) ? date : null
}

export function formatExpiryDate(timestamp: number): string | null {
  const date = validDate(timestamp)
  if (!date) return null
  const localDayStart = new Date(date)
  localDayStart.setHours(0, 0, 0, 0)
  if (localDayStart.getTime() === date.getTime()) {
    date.setDate(date.getDate() - 1)
  }
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

export function formatLocalDateTime(timestamp: number): string | null {
  const date = validDate(timestamp)
  return date
    ? new Intl.DateTimeFormat(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZoneName: 'short',
      }).format(date)
    : null
}

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}
