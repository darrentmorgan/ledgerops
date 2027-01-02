export const DATE_FORM = 'Date must be in YYYY-MM-DD format'
export const NOT_A_DATE = 'Date is not a real calendar date'

/** What is wrong with a date meant for Xero, or undefined when it is a real day written YYYY-MM-DD. */
export function dateProblem(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return DATE_FORM
  const time = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value) ? undefined : NOT_A_DATE
}
