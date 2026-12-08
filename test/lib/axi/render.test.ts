import {describe, expect, it} from 'vitest'
import {decode} from '@toon-format/toon'
import {renderDocument, renderList, renderRecord, TRUNCATE_AT, type Column} from '../../../src/lib/axi/render.js'

/**
 * Rule (README "Output formats"): whatever text, numbers, dates or empty values Xero records hold,
 * everything a list or detail view prints on stdout - rows, count and next steps - decodes as
 * one TOON document holding exactly the fields asked for: dates as ISO text, missing values as
 * null, terminal control characters dropped and every other character kept.
 *
 * Property test with a fixed seed: no prover or bounded enumeration reaches arbitrary strings
 * and numbers, so each case builds Xero-shaped invoices from tokens whose expected TOON value is
 * typed beside them, and the expected document is assembled from those, never by the renderer.
 */

const SEED = 20_261_206
const CASES = 500

function generator(seed: number) {
  let state = seed >>> 0
  const next = () => {
    // mulberry32
    state = (state + 0x6d_2b_79_f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T
  return {next, int, pick}
}

type Gen = ReturnType<typeof generator>
type Pair = readonly [raw: unknown, expected: unknown]

/** Text pieces seen in Xero names, references and descriptions, each with what TOON must give back. */
const TEXT_TOKENS: readonly Pair[] = [
  ['Acme', 'Acme'],
  ['Ltd', 'Ltd'],
  [' ', ' '],
  [',', ','],
  [':', ':'],
  [': ', ': '],
  ['"', '"'],
  ["'", "'"],
  ['\\', '\\'],
  ['-', '-'],
  ['#', '#'],
  ['[', '['],
  ['{', '{'],
  ['|', '|'],
  ['\n', '\n'],
  ['\t', '\t'],
  ['\r', '\r'],
  ['é', 'é'],
  ['Ōtautahi', 'Ōtautahi'],
  ['🧾', '🧾'],
  ['0', '0'],
  ['42', '42'],
  ['true', 'true'],
  ['null', 'null'],
  ['\u001B[31m', '[31m'],
  ['\u0007', ''],
  ['\u0000', ''],
  ['\u009B', ''],
  ['\u007F', ''],
]

/** Whole values whose quoting matters: ones that look like numbers, literals or nothing. */
const WHOLE_TEXT: readonly Pair[] = [
  ['', ''],
  ['00123', '00123'],
  ['-5', '-5'],
  ['1e3', '1e3'],
  ['true', 'true'],
  ['null', 'null'],
  [' padded ', ' padded '],
  ['- dash first', '- dash first'],
  ['INV-0001', 'INV-0001'],
]

function text(gen: Gen): Pair {
  if (gen.next() < 0.25) return gen.pick(WHOLE_TEXT)
  const tokens = Array.from({length: 1 + gen.int(6)}, () => gen.pick(TEXT_TOKENS))
  return [tokens.map(token => token[0]).join(''), tokens.map(token => token[1]).join('')]
}

const NUMBERS: readonly Pair[] = [
  [0, 0],
  [-0, 0],
  [1, 1],
  [150, 150],
  [99.95, 99.95],
  [-42.5, -42.5],
  [0.0001, 0.0001],
  [1_234_567.89, 1_234_567.89],
  [1e21, 1e21],
  [Number.NaN, null],
  [Number.POSITIVE_INFINITY, null],
]

const DATES: readonly Pair[] = [
  [new Date(Date.UTC(2026, 7, 1)), '2026-08-01'],
  [new Date(Date.UTC(2026, 7, 1, 13, 5, 9, 120)), '2026-08-01T13:05:09.120Z'],
  ['/Date(1785542400000+0000)/', '2026-08-01'],
  ['/Date(1785590709000)/', '2026-08-01T13:25:09.000Z'],
  ['2026-08-15', '2026-08-15'],
  [new Date(Number.NaN), null],
  [undefined, null],
]

function maybe(gen: Gen, pair: Pair): Pair {
  return gen.next() < 0.15 ? [undefined, null] : pair
}

function guid(gen: Gen): string {
  const hex = () => gen.int(16).toString(16)
  const run = (n: number) => Array.from({length: n}, hex).join('')
  return `${run(8)}-${run(4)}-${run(4)}-${run(4)}-${run(12)}`
}

const COLUMNS: readonly Column[] = [
  {key: 'invoiceID', header: 'ID'},
  {key: 'invoiceNumber', header: 'Number'},
  {key: 'contact.name', header: 'Contact'},
  {key: 'total', header: 'Total'},
  {key: 'date', header: 'Date'},
  {key: 'status', header: 'Status'},
]

const LINE_COLUMNS: readonly Column[] = [
  {key: 'description', header: 'Description'},
  {key: 'quantity', header: 'Qty'},
  {key: 'lineAmount', header: 'Amount'},
]

const HINTS: readonly string[] = [
  'Run `ledgerops invoices get --invoice-id <id> --profile acme` for one invoice with its line items',
  "Run `ledgerops invoices list --profile 'acme corp' --page 2` for the next page",
  'Re-run with --full: nothing was "cut", it said',
  '- leading dash, then a colon: here',
]

interface Case {
  rows: Record<string, unknown>[]
  expectedRows: Record<string, unknown>[]
  fields: string[]
  help: string[]
}

function invoice(
  gen: Gen,
  fields: readonly string[],
): {raw: Record<string, unknown>; expected: Record<string, unknown>} {
  const id = guid(gen)
  const [number, numberExpected] = maybe(gen, text(gen))
  const [contact, contactExpected] = maybe(gen, text(gen))
  const [total, totalExpected] = maybe(gen, gen.pick(NUMBERS))
  const [date, dateExpected] = gen.pick(DATES)
  const statusValue = gen.pick(['DRAFT', 'AUTHORISED', 'PAID'])
  const [status, statusExpected] = maybe(gen, [statusValue, statusValue])
  const [reference, referenceExpected] = maybe(gen, text(gen))
  const discounted = gen.next() < 0.5
  const lines = Array.from({length: gen.int(4)}, () => {
    const [description, descriptionExpected] = text(gen)
    const [quantity, quantityExpected] = gen.pick(NUMBERS)
    const [amount, amountExpected] = maybe(gen, gen.pick(NUMBERS))
    return {
      raw: {description, quantity, lineAmount: amount, taxType: 'OUTPUT2'},
      expected: {description: descriptionExpected, qty: quantityExpected, amount: amountExpected},
    }
  })
  const raw: Record<string, unknown> = {
    invoiceID: id,
    invoiceNumber: number,
    contact: contact === undefined ? undefined : {name: contact},
    total,
    date,
    status,
    reference,
    isDiscounted: discounted,
    lineItems: lines.map(line => line.raw),
  }
  const expected: Record<string, unknown> = {
    id,
    number: numberExpected,
    contact: contactExpected,
    total: totalExpected,
    date: dateExpected,
    status: statusExpected,
  }
  const extra: Record<string, unknown> = {reference: referenceExpected, isDiscounted: discounted}
  for (const field of fields) expected[field] = extra[field]
  expected.lineItems = lines.map(line => line.expected)
  return {raw, expected}
}

function listCase(gen: Gen): Case {
  const fields = (['reference', 'isDiscounted'] as const).filter(() => gen.next() < 0.5)
  const built = Array.from({length: gen.int(7)}, () => invoice(gen, fields))
  const help = HINTS.filter(() => gen.next() < 0.5)
  return {rows: built.map(row => row.raw), expectedRows: built.map(row => row.expected), fields: [...fields], help}
}

describe('TOON round trip (property, seed 20261206, 500 cases)', () => {
  it('decodes every list view to exactly the rows, count and next steps it was given', () => {
    const gen = generator(SEED)
    for (let index = 0; index < CASES; index++) {
      const {rows, expectedRows, fields, help} = listCase(gen)
      const printed = renderList({
        name: 'invoices',
        rows,
        columns: COLUMNS,
        fields,
        nested: {key: 'lineItems', columns: LINE_COLUMNS},
        help,
      })
      const expected: Record<string, unknown> =
        rows.length === 0 ? {invoices: '0 invoices found'} : {invoices: expectedRows, count: rows.length}
      if (help.length > 0) expected.help = help
      expect(decode(printed), `case ${index}`).toEqual(expected)
    }
  })

  it('decodes every full detail view to exactly the record it was given', () => {
    const gen = generator(SEED + 1)
    for (let index = 0; index < CASES; index++) {
      const fields = gen.next() < 0.5 ? ['reference'] : []
      const {raw, expected} = invoice(gen, fields)
      const printed = renderRecord({
        name: 'invoice',
        record: raw,
        columns: COLUMNS,
        fields,
        nested: [{key: 'lineItems', columns: LINE_COLUMNS}],
        full: true,
      })
      expect(decode(printed), `case ${index}`).toEqual({invoice: expected})
    }
  })
})

describe('list views', () => {
  const columns: readonly Column[] = [
    {key: 'invoiceID', header: 'ID'},
    {key: 'status', header: 'Status'},
  ]
  const rows = [
    {invoiceID: 'a1', status: 'DRAFT'},
    {invoiceID: 'b2', status: 'PAID'},
  ]

  it('says what an empty list was empty for, naming the filters and page', () => {
    const printed = renderList({
      name: 'creditNotes',
      label: 'credit notes',
      rows: [],
      columns,
      filters: ['--status DRAFT'],
      page: {page: 3},
      help: ['Run `ledgerops credit-notes create` to add one'],
    })
    expect(decode(printed)).toEqual({
      creditNotes: '0 credit notes found matching --status DRAFT on page 3',
      help: ['Run `ledgerops credit-notes create` to add one'],
    })
  })

  it('counts the rows against the total when Xero sends paging totals', () => {
    const printed = renderList({
      name: 'invoices',
      rows,
      columns,
      page: {page: 1, pageSize: 2, pageCount: 4, itemCount: 7},
    })
    expect((decode(printed) as {count: unknown}).count).toBe('2 of 7 (page 1 of 4)')
  })

  it('flags a full page as possibly having more when Xero sends no totals', () => {
    const printed = renderList({name: 'invoices', rows, columns, page: {page: 2, pageSize: 2}})
    expect((decode(printed) as {count: unknown}).count).toBe('2 (page 2; a full page, so more may exist)')
  })

  it('names the rows by column header in camelCase and falls back to the key when two headers collide', () => {
    const printed = renderList({
      name: 'items',
      rows: [{itemID: 'i1', purchaseDetails: {unitPrice: 5}, salesDetails: {unitPrice: 9}}],
      columns: [
        {key: 'itemID', header: 'Item ID'},
        {key: 'purchaseDetails.unitPrice', header: 'Price'},
        {key: 'salesDetails.unitPrice', header: 'Price'},
      ],
    })
    expect(decode(printed)).toEqual({
      items: [{itemID: 'i1', 'purchaseDetails.unitPrice': 5, 'salesDetails.unitPrice': 9}],
      count: 1,
    })
  })
})

describe('detail views', () => {
  const columns: readonly Column[] = [{key: 'description', header: 'Description'}]

  it(`keeps a ${TRUNCATE_AT}-character text whole`, () => {
    const exact = 'x'.repeat(TRUNCATE_AT)
    const printed = renderRecord({
      name: 'item',
      record: {description: exact},
      columns,
      fullCommand: 'ledgerops items list --full',
    })
    expect(decode(printed)).toEqual({item: {description: exact}})
  })

  it('cuts longer text, says how long it was and names the command that shows it all', () => {
    const long = `${'y'.repeat(TRUNCATE_AT)}tail`
    const printed = renderRecord({
      name: 'item',
      record: {description: long},
      columns,
      fullCommand: 'ledgerops invoices get --invoice-id a1 --profile acme --full',
    })
    expect(decode(printed)).toEqual({
      item: {description: `${'y'.repeat(TRUNCATE_AT)}... (truncated, ${TRUNCATE_AT + 4} chars total)`},
      help: ['Run `ledgerops invoices get --invoice-id a1 --profile acme --full` to see the complete text'],
    })
  })

  it('never splits an emoji when it cuts', () => {
    const long = '🧾'.repeat(TRUNCATE_AT + 1)
    const printed = renderRecord({name: 'item', record: {description: long}, columns})
    const {item} = decode(printed) as {item: {description: string}}
    expect(item.description).toBe(`${'🧾'.repeat(TRUNCATE_AT)}... (truncated, ${TRUNCATE_AT + 1} chars total)`)
  })

  it('shows the whole text with full', () => {
    const long = 'z'.repeat(TRUNCATE_AT * 3)
    const printed = renderRecord({name: 'item', record: {description: long}, columns, full: true})
    expect(decode(printed)).toEqual({item: {description: long}})
  })
})

describe('documents', () => {
  it('prints only the next steps when the document is empty', () => {
    expect(decode(renderDocument({}, ['Run `ledgerops schema`']))).toEqual({help: ['Run `ledgerops schema`']})
  })
})
