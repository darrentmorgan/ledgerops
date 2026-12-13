import {encode} from '@toon-format/toon'
import {expect, it} from 'vitest'
import {formatReport} from '../../src/lib/report-rows.js'

const cells = (...values: unknown[]) => values.map(value => ({value}))

it('preserves every comparison column across ragged report shapes', () => {
  const fallback = ['Account', 'Amount']
  const widths = [0, 1, 2, 3, 4]
  const values = ['A,"B"\nC', 0, null, -7]
  const repeated = ['Label', '2025', '2024', '2023']
  for (const header of [[], [''], ['', 'Q', 'Q'], ['A,B', 'Q']]) {
    for (const n of widths) {
      for (const m of widths) {
        for (const nested of [false, true]) {
          const body = [
            {cells: cells(...values.slice(0, n))},
            {rowType: header.length ? 'Header' : 'Row', cells: cells(...repeated.slice(0, m))},
          ]
          const rows = [
            {rowType: 'Header', cells: cells(...header)},
            ...(nested ? [{title: 'Sales', rows: [{rows: body}]}] : body),
          ]
          const width = Math.max(header.length || 2, n, m)
          const columns = ['Account', 'Amount', 'Column 3', 'Column 4'].slice(0, width)
          columns.splice(0, header.length, ...header)
          const expected: unknown[][] = []
          if (nested) expected.push(['--- Sales ---'])
          if (n) expected.push([values[0], 0, '', -7].slice(0, n))
          if (m) expected.push(repeated.slice(0, m))
          for (const row of expected) {
            while (row.length < width) row.push('')
          }
          const csv = [columns, ...expected].map(row =>
            row.map(value => (value === values[0] ? '"A,""B""\nC"' : value === 'A,B' ? '"A,B"' : value)).join(','),
          )
          expect(formatReport({rows}, fallback, 'csv')).toBe(csv.join('\n'))
          expect(formatReport({rows}, fallback, 'toon')).toBe(encode({columns, rows: expected}))
        }
      }
    }
  }
})

it('formats dates, references and amounts only in table data rows', () => {
  const date = '2025-01-02T00:00:00'
  const rows = [
    {rowType: 'Header', cells: cells('Date', 'Ref', 'Due')},
    {cells: cells(date, '001', 1234.5)},
    {rowType: 'Header', cells: cells(date, '002', 2024)},
  ]
  const table = formatReport({rows}, ['Date', 'Reference', 'Due'], 'table')
  expect(table).toContain('│ 2025-01-02          │ 001 │ 1,234.50 │')
  expect(table).toContain('│ 2025-01-02T00:00:00 │ 002 │ 2024     │')
})
