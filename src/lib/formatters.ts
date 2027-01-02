import Table from 'cli-table3'
import chalk from 'chalk'
import {encode} from '@toon-format/toon'

export type OutputFormat = 'table' | 'json' | 'csv' | 'toon'

/** Xero rounds prices to two decimal places, saving and reading, unless asked for four with this `unitdp` value. */
export const UNIT_PRICE_DECIMALS = 4

export function formatOutput(
  data: Record<string, unknown>[],
  columns: {key: string; header: string; format?: (value: unknown) => string}[],
  format: OutputFormat,
): string {
  switch (format) {
    case 'json':
      return JSON.stringify(data, null, 2)
    case 'toon':
      return encode(JSON.parse(JSON.stringify(data)))
    case 'csv':
      return formatCsv(
        columns.map(col => col.header),
        data,
        (row, index) => csvValue(getNestedValue(row, columns[index].key), columns[index].format),
      )
    default:
      return formatTable(data, columns)
  }
}

function formatTable(
  data: Record<string, unknown>[],
  columns: {key: string; header: string; format?: (value: unknown) => string}[],
): string {
  if (data.length === 0) {
    return chalk.yellow('No results found.')
  }

  const table = new Table({
    head: columns.map(col => chalk.cyan(col.header)),
    style: {head: [], border: []},
    wordWrap: true,
  })

  for (const row of data) {
    table.push(
      columns.map(col => {
        const value = getNestedValue(row, col.key)
        if (col.format) return col.format(value)
        return String(value ?? '')
      }),
    )
  }

  return table.toString()
}

export function formatCsv<T>(headers: string[], rows: T[], cell: (row: T, index: number) => unknown): string {
  const header = headers.map(escapeCsv).join(',')
  const lines = rows.map(row => headers.map((_, index) => escapeCsv(cell(row, index))).join(','))
  return [header, ...lines].join('\n')
}

/** A value as Xero sent it, for a spreadsheet to work with: no thousands commas or colours, but dates as `YYYY-MM-DD`. */
function csvValue(value: unknown, format?: (value: unknown) => string): string {
  const date = calendarDate(value)
  if (date !== undefined) return date
  // A list or an object has no value of its own to print, so it reads as it does in the table.
  if (value !== null && typeof value === 'object' && format) return format(value)
  return String(value ?? '')
}

function escapeCsv(cell: unknown): string {
  const value = csvValue(cell)
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object') {
      return (current as Record<string, unknown>)[key]
    }
    return undefined
  }, obj)
}

export function formatStatus(status: string): string {
  const statusColors: Record<string, (text: string) => string> = {
    DRAFT: chalk.gray,
    SUBMITTED: chalk.blue,
    AUTHORISED: chalk.green,
    AUTHORIZED: chalk.green,
    PAID: chalk.green,
    VOIDED: chalk.red,
    DELETED: chalk.red,
    ARCHIVED: chalk.yellow,
    ACTIVE: chalk.green,
    SENT: chalk.blue,
    ACCEPTED: chalk.green,
    DECLINED: chalk.red,
    INVOICED: chalk.green,
  }

  const colorFn = statusColors[status] ?? chalk.white
  return colorFn(status)
}

/** A price for one unit, which unlike a total can have four decimal places. */
export function formatPrice(price: unknown): string {
  return formatCurrency(price, UNIT_PRICE_DECIMALS)
}

export function formatCurrency(amount: unknown, maximumFractionDigits = 2): string {
  if (amount === null || amount === undefined) return ''
  if (typeof amount === 'string' && amount.trim() === '') return ''
  const num = Number(amount)
  if (Number.isNaN(num)) return String(amount)
  return num.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits})
}

const XERO_DATE = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/
const MIDNIGHT = /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?Z?$/

/**
 * `YYYY-MM-DD` for a value that is a date: a `Date`, Xero's `/Date(ms)/` text or ISO text at midnight. Xero's dates are
 * midnight UTC, so they are read in UTC; in local time a reader west of London would see the day before.
 */
export function calendarDate(value: unknown): string | undefined {
  if (typeof value === 'string') {
    if (MIDNIGHT.test(value)) return value.slice(0, 10)
    const milliseconds = XERO_DATE.exec(value)?.[1]
    return milliseconds === undefined ? undefined : calendarDate(new Date(Number(milliseconds)))
  }
  if (!(value instanceof Date)) return undefined
  return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
}

export function formatDate(date: unknown): string {
  if (!date) return ''
  const day = calendarDate(date)
  if (day !== undefined) return day
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)) return date.slice(0, 10)
  return String(date)
}
