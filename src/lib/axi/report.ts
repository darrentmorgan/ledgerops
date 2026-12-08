import {renderDocument} from './render.js'

/** One column of a Xero report row: its key in the TOON rows and whether its cells hold amounts. */
export interface ReportColumn {
  readonly key: string
  readonly amount?: boolean
}

// No leading zeros, so a reference such as 00123 is never turned into 123.
const AMOUNT = /^-?(0|[1-9]\d*)(\.\d+)?$/

function cellValue(value: unknown, amount: boolean): unknown {
  if (value === undefined || value === null || value === '') return null
  return amount && typeof value === 'string' && AMOUNT.test(value) ? Number(value) : value
}

/**
 * A Xero report's rows flattened for TOON: every row of every section with at least as many
 * cells as `columns`, each tagged with its section title so totals stay attributable.
 */
export function reportRows(
  report: Record<string, unknown>,
  columns: readonly ReportColumn[],
): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = []
  for (const section of (report.rows ?? []) as Record<string, unknown>[]) {
    const title = typeof section.title === 'string' ? section.title : ''
    for (const row of (section.rows ?? []) as Record<string, unknown>[]) {
      const cells = (row.cells ?? []) as Record<string, unknown>[]
      if (cells.length < columns.length) continue
      const out: Record<string, unknown> = {section: title}
      columns.forEach((column, index) => {
        out[column.key] = cellValue(cells[index]?.value, column.amount === true)
      })
      rows.push(out)
    }
  }
  return rows
}

/** The report's identity, its rows and a count, or a definitive empty state. */
export function renderReport(
  report: Record<string, unknown> | undefined,
  columns: readonly ReportColumn[],
  help: readonly string[] = [],
): string {
  if (!report) return renderDocument({report: 'no report data returned'}, help)
  const header = {
    name: report.reportName ?? null,
    titles: Array.isArray(report.reportTitles) ? report.reportTitles : [],
    date: report.reportDate ?? null,
  }
  const rows = reportRows(report, columns)
  return renderDocument(
    rows.length === 0 ? {report: header, rows: '0 rows in this report'} : {report: header, rows, count: rows.length},
    help,
  )
}
