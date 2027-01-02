import type {JsonValue} from './canonical.js'

const XERO_DATE = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/
const MIDNIGHT = /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?Z?$/

/**
 * Whether a record read back from Xero still holds everything that was sent. Names Xero added are fine, at any depth. A
 * sent value that is missing or different is not, nor is a list with more, fewer or reordered entries.
 *
 * Only two differences of form count as the same value: a number written as text (`"2.0000"` for 2), and midnight on
 * the day that was sent in a field whose name ends in `date`. A rounded amount is a different amount.
 */
export function holdsWhatWasSent(sent: JsonValue, found: unknown, name = ''): boolean {
  if (Array.isArray(sent)) {
    return (
      Array.isArray(found) &&
      found.length === sent.length &&
      sent.every((item, index) => holdsWhatWasSent(item, found[index], name))
    )
  }
  if (sent !== null && typeof sent === 'object') {
    if (found === null || typeof found !== 'object' || Array.isArray(found)) return false
    return Object.entries(sent).every(
      ([key, value]) =>
        Object.hasOwn(found, key) && holdsWhatWasSent(value, (found as Record<string, unknown>)[key], key),
    )
  }
  if (sent === found) return true
  if (typeof sent === 'number')
    return typeof found === 'string' && /^-?\d+(\.\d+)?$/.test(found) && Number(found) === sent
  return typeof sent === 'string' && /date$/i.test(name) && sameDay(sent, found)
}

function sameDay(sent: string, found: unknown): boolean {
  if (typeof found !== 'string') return false
  const milliseconds = XERO_DATE.exec(found)?.[1]
  // As ISO text, so that a time of day in it still counts as a difference.
  const time = milliseconds === undefined ? undefined : new Date(Number(milliseconds))
  if (time && Number.isNaN(time.getTime())) return false
  const candidate = time ? time.toISOString() : found
  return MIDNIGHT.test(candidate) && candidate.slice(0, 10) === sent
}
