import {describe, it, expect} from 'vitest'
import {formatOutput, formatStatus, formatCurrency, formatDate, formatPrice} from '../../src/lib/formatters.js'

describe('formatOutput', () => {
  const data = [
    {name: 'Alice', age: 30, email: 'alice@example.com'},
    {name: 'Bob', age: 25, email: 'bob@example.com'},
  ]

  const columns = [
    {key: 'name', header: 'Name'},
    {key: 'age', header: 'Age'},
    {key: 'email', header: 'Email'},
  ]

  it('outputs JSON format', () => {
    const result = formatOutput(data, columns, 'json')
    const parsed = JSON.parse(result)
    expect(parsed).toHaveLength(2)
    expect(parsed[0].name).toBe('Alice')
  })

  it('projects nested CSV fields in order without applying table callbacks', () => {
    const columns = [
      {key: 'item.name', header: 'A,B', format: () => 'formatted'},
      {key: 'missing', header: ''},
      {key: 'count', header: 'Count'},
    ]
    const data = [
      {count: 0, item: {name: 'a"b\nc'}},
      {item: null, count: false},
    ]
    expect(formatOutput(data, columns, 'csv')).toBe('"A,B",,Count\n"a""b\nc",,0\n,,false')
    expect(formatOutput([], columns, 'csv')).toBe('"A,B",,Count')
  })

  it('quotes individual CSV delimiters and preserves bare carriage returns', () => {
    const data = ['a,b', 'a"b', 'a\nb', 'a\rb'].map(value => ({value}))
    expect(formatOutput(data, [{key: 'value', header: ''}], 'csv')).toBe('\n"a,b"\n"a""b"\n"a\nb"\na\rb')
  })

  it('converts each CSV cell before reading the next and retains sparse records', () => {
    let count = 0
    const data = [
      {
        first: {toString: () => String(count)},
        get second() {
          return ++count
        },
      },
    ]
    data.length = 2
    const columns = ['first', 'second'].map(key => ({key, header: key}))
    expect(formatOutput(data, columns, 'csv')).toBe('first,second\n0,1\n')
  })

  it('outputs CSV format with headers', () => {
    const result = formatOutput(data, columns, 'csv')
    const lines = result.split('\n')
    expect(lines[0]).toBe('Name,Age,Email')
    expect(lines[1]).toBe('Alice,30,alice@example.com')
    expect(lines[2]).toBe('Bob,25,bob@example.com')
  })

  it('escapes CSV values with commas', () => {
    const dataWithComma = [{name: 'Acme, Inc.', age: 10, email: 'a@b.com'}]
    const result = formatOutput(dataWithComma, columns, 'csv')
    expect(result).toContain('"Acme, Inc."')
  })

  it('gives CSV plain YYYY-MM-DD dates and raw amounts, and formats object/array cells as the table does', () => {
    const row = {
      date: new Date('2025-12-31'),
      xero: '/Date(1767139200000+0000)/',
      negOffset: '/Date(1735689600000-0500)/',
      preEpoch: '/Date(-86400000+0000)/',
      isoMidnight: '2025-06-15T00:00:00Z',
      note: 'due 2025-12-31',
      total: 15_000_000,
      lines: [{}, {}],
    }
    const count = {key: 'lines', header: 'Lines', format: (value: unknown) => String((value as unknown[]).length)}
    const cols = [
      ...['date', 'xero', 'negOffset', 'preEpoch', 'isoMidnight', 'note'].map(key => ({key, header: key})),
      {key: 'total', header: 'total', format: formatCurrency},
      count,
    ]
    expect(formatOutput([row], cols, 'csv').split('\n')[1]).toBe(
      '2025-12-31,2025-12-31,2025-01-01,1969-12-31,2025-06-15,due 2025-12-31,15000000,2',
    )
  })

  it('outputs table format', () => {
    const result = formatOutput(data, columns, 'table')
    expect(result).toContain('Alice')
    expect(result).toContain('Bob')
  })

  it('shows message for empty data in table format', () => {
    const result = formatOutput([], columns, 'table')
    expect(result).toContain('No results found')
  })

  it('outputs TOON format', () => {
    const result = formatOutput(data, columns, 'toon')
    expect(result).toBeTruthy()
    expect(result).toContain('Alice')
    expect(result).toContain('Bob')
  })
})

describe('formatPrice', () => {
  it('shows up to four decimals for unit prices, and blank for null/undefined/empty', () => {
    expect([0.1234, 0.125, 150, 1234.5, null, undefined, ''].map(price => formatPrice(price))).toEqual([
      '0.1234',
      '0.125',
      '150.00',
      '1,234.50',
      '',
      '',
      '',
    ])
  })
})

describe('formatCurrency', () => {
  it('formats numbers to 2 decimal places', () => {
    expect(formatCurrency(1234.5)).toBe('1,234.50')
    expect(formatCurrency(0)).toBe('0.00')
    expect(formatCurrency('0')).toBe('0.00')
    expect(formatCurrency(99.99)).toBe('99.99')
  })

  it('handles string numbers', () => {
    expect(formatCurrency('1234.5')).toBe('1,234.50')
  })

  it('returns empty string for null/undefined/blank', () => {
    expect(formatCurrency(null)).toBe('')
    expect(formatCurrency(undefined)).toBe('')
    expect(formatCurrency('')).toBe('')
    expect(formatCurrency('   ')).toBe('')
  })

  it('returns original value for NaN', () => {
    expect(formatCurrency('not-a-number')).toBe('not-a-number')
  })
})

describe('formatDate', () => {
  it('formats ISO date strings', () => {
    expect(formatDate('2025-06-15T00:00:00')).toBe('2025-06-15')
    expect(formatDate('2025-06-15')).toBe('2025-06-15')
  })

  it('formats Xero /Date()/ format', () => {
    // Jan 1, 2025 00:00:00 UTC = 1735689600000
    expect(formatDate('/Date(1735689600000+0000)/')).toBe('2025-01-01')
    expect(formatDate('/Date(1735689600000-0500)/')).toBe('2025-01-01')
    expect(formatDate('/Date(1735689600000)/')).toBe('2025-01-01')
    expect(formatDate('/Date(-86400000)/')).toBe('1969-12-31')
    expect(formatDate('/Date(-86400000+0000)/')).toBe('1969-12-31')
    expect(formatDate('/Date(-86400000-0500)/')).toBe('1969-12-31')
  })

  it('does not rewrite embedded /Date()/ text inside a larger string', () => {
    expect(formatDate('note /Date(1735689600000+0000)/')).toBe('note /Date(1735689600000+0000)/')
  })

  it('returns empty string for invalid Date objects instead of throwing', () => {
    expect(formatDate(new Date('nonsense'))).toBe('')
  })

  it('formats Date objects', () => {
    const date = new Date('2025-06-15')
    expect(formatDate(date)).toBe('2025-06-15')
  })

  it('returns empty string for falsy values', () => {
    expect(formatDate('')).toBe('')
    expect(formatDate(null)).toBe('')
    expect(formatDate(undefined)).toBe('')
  })
})

describe('formatStatus', () => {
  it('returns a string for known statuses', () => {
    // Just checking it doesn't throw and returns something
    expect(formatStatus('DRAFT')).toBeTruthy()
    expect(formatStatus('PAID')).toBeTruthy()
    expect(formatStatus('VOIDED')).toBeTruthy()
  })

  it('handles unknown statuses', () => {
    expect(formatStatus('UNKNOWN')).toBeTruthy()
  })
})
