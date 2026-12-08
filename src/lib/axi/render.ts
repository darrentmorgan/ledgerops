import {encode} from '@toon-format/toon'

/** Structurally the column shape every list and get command already declares for its table. */
export interface Column {
  readonly key: string
  readonly header: string
  readonly format?: (value: unknown) => string
}

export interface NestedView {
  /** Field holding the child records, such as `lineItems`. */
  readonly key: string
  readonly columns: readonly Column[]
}

export interface PageInfo {
  readonly page?: number
  readonly pageSize?: number
  readonly pageCount?: number
  readonly itemCount?: number
}

export interface ListView {
  readonly name: string
  /** Plain words for the rows, such as `credit notes`, for the empty-state sentence. */
  readonly label?: string
  readonly rows: readonly Record<string, unknown>[]
  readonly columns: readonly Column[]
  readonly fields?: readonly string[]
  readonly nested?: NestedView
  /** Filters the caller applied, named as flags, so an empty answer says what it was empty for. */
  readonly filters?: readonly string[]
  readonly page?: PageInfo
  readonly help?: readonly string[]
}

export interface RecordView {
  readonly name: string
  readonly record: Record<string, unknown>
  readonly columns: readonly Column[]
  readonly fields?: readonly string[]
  readonly nested?: readonly NestedView[]
  readonly full?: boolean
  /** The complete command that repeats this read with --full, offered only when text was cut. */
  readonly fullCommand?: string
  readonly help?: readonly string[]
}

/** Characters of a long text field a detail view keeps before cutting it (AXI: 500-1500). */
export const TRUNCATE_AT = 500

type Json = string | number | boolean | null | Json[] | {[key: string]: Json}

const XERO_DATE = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/

function isoFromMillis(ms: number): string {
  const iso = new Date(ms).toISOString()
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso
}

/**
 * TOON prints control characters raw, unlike JSON, so text from Xero could otherwise drive the
 * reader's terminal. Tab, newline and carriage return stay: TOON escapes those.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips raw terminal control bytes from Xero text
const TERMINAL_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g

/**
 * JSON-safe plain value for TOON. Dates become ISO text (a bare date at UTC midnight, as Xero
 * sends calendar dates), Xero's `/Date(ms+zone)/` strings likewise, and values JSON cannot hold
 * become null - so what an agent reads is the value, never a JavaScript object's rendering.
 */
export function toonValue(value: unknown): Json {
  if (value === undefined || value === null) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : isoFromMillis(value.getTime())
  if (typeof value === 'string') {
    const match = XERO_DATE.exec(value)
    return match ? isoFromMillis(Number(match[1])) : value.replace(TERMINAL_CONTROL, '')
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  if (Array.isArray(value)) return value.map(toonValue)
  if (typeof value === 'object') {
    const out: {[key: string]: Json} = {}
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (child === undefined || typeof child === 'function') continue
      out[key] = toonValue(child)
    }
    return out
  }
  return null
}

export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object') return (current as Record<string, unknown>)[key]
    return undefined
  }, obj)
}

function camelCase(header: string): string {
  const words = header
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  if (words.length === 0) return ''
  return words
    .map((word, index) => {
      if (index > 0) return word.charAt(0).toUpperCase() + word.slice(1)
      // An all-capitals first word is an abbreviation (`ID`); otherwise keep the word's own
      // inner capitals (`invoiceID`, `Number`) and lower only its first letter.
      return word === word.toUpperCase() ? word.toLowerCase() : word.charAt(0).toLowerCase() + word.slice(1)
    })
    .join('')
}

/**
 * Output key for each column: the camel-cased table header (`Unit Price` -> `unitPrice`), which is
 * what a human sees for the same column. Two headers that fold to one key, or a header that
 * folds to nothing, keep the Xero field path instead, so no column overwrites another.
 */
export function columnKeys(columns: readonly Column[]): string[] {
  const proposed = columns.map(column => camelCase(column.header) || column.key)
  const counts = new Map<string, number>()
  for (const key of proposed) counts.set(key, (counts.get(key) ?? 0) + 1)
  return proposed.map((key, index) => ((counts.get(key) ?? 0) > 1 ? (columns[index]?.key ?? key) : key))
}

/** The row an agent sees: the command's default columns, then each `--fields` path verbatim. */
export function projectRow(
  row: Record<string, unknown>,
  columns: readonly Column[],
  fields: readonly string[] = [],
): {[key: string]: Json} {
  const keys = columnKeys(columns)
  const out: {[key: string]: Json} = {}
  columns.forEach((column, index) => {
    out[keys[index] ?? column.key] = toonValue(getPath(row, column.key))
  })
  for (const field of fields) {
    if (!(field in out)) out[field] = toonValue(getPath(row, field))
  }
  return out
}

function withNested(
  projected: {[key: string]: Json},
  row: Record<string, unknown>,
  nested: readonly NestedView[],
): {[key: string]: Json} {
  const out = {...projected}
  for (const view of nested) {
    const children = getPath(row, view.key)
    const list = Array.isArray(children) ? (children as Record<string, unknown>[]) : []
    out[view.key] = list.map(child => projectRow(child, view.columns))
  }
  return out
}

/** Comma-separated `--fields` value to paths; blanks and repeats dropped, order kept. */
export function parseFields(raw: string | readonly string[] | undefined): string[] {
  if (raw === undefined) return []
  const parts = (typeof raw === 'string' ? [raw] : raw).flatMap(value => value.split(','))
  return [...new Set(parts.map(part => part.trim()).filter(Boolean))]
}

function quoteHint(hint: string): string {
  // Reuse the encoder's own quoting so a hint holding `: `, a quote or a newline still decodes.
  return encode({h: toonValue(hint)}).slice('h: '.length)
}

/**
 * The next-step block, in TOON's list form so the whole of stdout stays one decodable document
 * while each suggestion reads on its own line.
 */
export function renderHelp(help: readonly string[]): string {
  if (help.length === 0) return ''
  return [`help[${help.length}]:`, ...help.map(hint => `  - ${quoteHint(hint)}`)].join('\n')
}

export function renderDocument(doc: Record<string, unknown>, help: readonly string[] = []): string {
  const body = encode(toonValue(doc) as {[key: string]: Json})
  const block = renderHelp(help)
  if (!body) return block
  return block ? `${body}\n${block}` : body
}

function countLine(shown: number, page: PageInfo | undefined): number | string {
  if (!page) return shown
  if (page.itemCount !== undefined) {
    const of = `${shown} of ${page.itemCount}`
    if (page.page !== undefined && page.pageCount !== undefined) return `${of} (page ${page.page} of ${page.pageCount})`
    return of
  }
  if (page.page !== undefined) {
    const full = page.pageSize !== undefined && shown >= page.pageSize
    return full ? `${shown} (page ${page.page}; a full page, so more may exist)` : `${shown} (page ${page.page})`
  }
  return shown
}

/** True when a later page may hold more rows than this one showed. */
export function hasMorePages(shown: number, page: PageInfo | undefined): boolean {
  if (!page || page.page === undefined) return false
  if (page.pageCount !== undefined) return page.page < page.pageCount
  return page.pageSize !== undefined && shown >= page.pageSize
}

export function renderList(view: ListView): string {
  const fields = view.fields ?? []
  if (view.rows.length === 0) {
    const scope = view.filters && view.filters.length > 0 ? ` matching ${view.filters.join(' ')}` : ''
    const page = view.page?.page !== undefined && view.page.page > 1 ? ` on page ${view.page.page}` : ''
    return renderDocument({[view.name]: `0 ${view.label ?? view.name} found${scope}${page}`}, view.help ?? [])
  }
  const rows = view.rows.map(row => {
    const projected = projectRow(row, view.columns, fields)
    return view.nested ? withNested(projected, row, [view.nested]) : projected
  })
  return renderDocument({[view.name]: rows, count: countLine(rows.length, view.page)}, view.help ?? [])
}

interface Truncation {
  value: Json
  truncated: boolean
}

export function truncateText(value: Json, limit: number = TRUNCATE_AT): Truncation {
  if (typeof value === 'string') {
    // Counted in code points so a cut never splits an emoji or other surrogate pair.
    const chars = Array.from(value)
    if (chars.length <= limit) return {value, truncated: false}
    return {value: `${chars.slice(0, limit).join('')}... (truncated, ${chars.length} chars total)`, truncated: true}
  }
  if (Array.isArray(value)) {
    let truncated = false
    const items = value.map(item => {
      const result = truncateText(item, limit)
      truncated ||= result.truncated
      return result.value
    })
    return {value: items, truncated}
  }
  if (value !== null && typeof value === 'object') {
    let truncated = false
    const out: {[key: string]: Json} = {}
    for (const [key, child] of Object.entries(value)) {
      const result = truncateText(child, limit)
      truncated ||= result.truncated
      out[key] = result.value
    }
    return {value: out, truncated}
  }
  return {value, truncated: false}
}

export function renderRecord(view: RecordView): string {
  const projected = withNested(projectRow(view.record, view.columns, view.fields ?? []), view.record, view.nested ?? [])
  const {value, truncated} = view.full ? {value: projected as Json, truncated: false} : truncateText(projected)
  const help = [...(view.help ?? [])]
  if (truncated) {
    help.unshift(
      view.fullCommand
        ? `Run \`${view.fullCommand}\` to see the complete text`
        : 'Re-run the same command with --full to see the complete text',
    )
  }
  return renderDocument({[view.name]: value}, help)
}
