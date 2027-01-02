import {describe, expect, it} from 'vitest'
import {digestJson} from '../../../src/lib/ledgerops/canonical.js'
import {createTargetIdentity} from '../../../src/lib/ledgerops/identity.js'
import {createMutationPlan} from '../../../src/lib/ledgerops/plan.js'
import {classifyReadBack, createReadBackExpectation} from '../../../src/lib/ledgerops/readback.js'
import {holdsWhatWasSent} from '../../../src/lib/ledgerops/sent-match.js'

/**
 * After a write, what was sent is compared and what Xero adds is not. A sent
 * value that comes back different, missing or on another line still counts as
 * wrong.
 */

const SENT = {
  type: 'ACCREC',
  status: 'DRAFT',
  date: '2026-08-01',
  reference: '2026-08-01',
  contact: {name: 'Acme Ltd'},
  lineItems: [
    {description: 'Consulting', quantity: 2, unitAmount: 150.25, accountCode: '200'},
    {description: 'Travel', quantity: 1, unitAmount: 0.1, accountCode: '200'},
  ],
}
const [one, two] = SENT.lineItems as [(typeof SENT.lineItems)[number], (typeof SENT.lineItems)[number]]
const back = (changes: object = {}) => ({...structuredClone(SENT), ...changes})

describe('holds what was sent', () => {
  it.each<[string, unknown]>([
    ['the same', back()],
    [
      'names Xero adds at every depth',
      back({
        invoiceID: 'i',
        total: 300.6,
        contact: {name: 'Acme Ltd', contactID: 'c', phones: []},
        lineItems: [
          {...one, lineItemID: 'a', tracking: []},
          {...two, lineItemID: 'b', taxAmount: 0},
        ],
      }),
    ],
    ['numbers as text with zeros', back({lineItems: [{...one, quantity: '2.0000', unitAmount: '150.2500'}, two]})],
    ['a date as xero-node gives it', back({date: '2026-08-01T00:00:00.000Z'})],
    ['a date as Xero writes it', back({date: '/Date(1785542400000+0000)/'})],
    ['a date with no zone', back({date: '2026-08-01T00:00:00'})],
  ])('yes: %s', (_name, found) => expect(holdsWhatWasSent(SENT, found)).toBe(true))

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['a list', [SENT]],
    ['a changed contact', back({contact: {name: 'Acme Limited', contactID: 'c'}})],
    ['a contact in other letters', back({contact: {name: 'ACME LTD'}})],
    ['no contact', back({contact: undefined})],
    ['a null value', back({reference: null})],
    ['a missing value', (({type: _type, ...rest}) => rest)(SENT)],
    ['another day', back({date: '2026-08-02T00:00:00.000Z'})],
    ['the day before, late', back({date: '2026-07-31T23:00:00.000Z'})],
    ['a time on the same day', back({date: '2026-08-01T10:00:00.000Z'})],
    ['a time on the same day as Xero writes it', back({date: '/Date(1785578400000+0000)/'})],
    ['a date out of range', back({date: '/Date(99999999999999999+0000)/'})],
    ['a day where text was sent', back({reference: '2026-08-01T00:00:00'})],
    ['a rounded price', back({lineItems: [{...one, unitAmount: 150.3}, two]})],
    ['a price rounded as text', back({lineItems: [{...one, unitAmount: '150.3'}, two]})],
    ['a price a hair off', back({lineItems: [{...one, unitAmount: 150.2501}, two]})],
    ['a number in another notation', back({lineItems: [{...one, quantity: '0x2'}, two]})],
    ['blank text for a number', back({lineItems: [{...one, quantity: ''}, two]})],
    ['a number where text was sent', back({lineItems: [{...one, accountCode: 200}, two]})],
    ['swapped lines', back({lineItems: [two, one]})],
    [
      'a value on another line',
      back({
        lineItems: [
          {...one, description: 'Travel'},
          {...two, description: 'Consulting'},
        ],
      }),
    ],
    ['an extra line', back({lineItems: [one, two, one]})],
    ['a missing line', back({lineItems: [one]})],
    ['lines that are not a list', back({lineItems: {0: one, 1: two, length: 2}})],
  ])('no: %s', (_name, found) => expect(holdsWhatWasSent(SENT, found)).toBe(false))
})

const TARGET = createTargetIdentity({
  profileName: 'synthetic',
  tenantId: 'synthetic-tenant',
  resource: 'invoices',
  isDemoCompany: true,
  observedAt: 1_786_060_800_000,
  freshUntil: 1_786_064_400_000,
  capabilities: ['draft.create'],
  scopes: ['accounting.invoices'],
})
const expectation = (expected: unknown = SENT) =>
  createReadBackExpectation({resource: 'invoices', target: TARGET, expected, match: 'sent-fields'})
const found = (record: unknown) => ({status: 'found' as const, records: [record]})

describe('an expectation of the sent fields', () => {
  it('is verified by a record that holds them, and only against the payload it was sealed over', () => {
    const sealed = expectation()
    expect(sealed.expectedDigest).toBe(digestJson(SENT))
    expect(classifyReadBack(found(back({total: 1})) as never, sealed, SENT)).toBe('verified')
    expect(classifyReadBack(found(back({reference: 'R'})) as never, sealed, SENT)).toBe('mismatch')
    expect(classifyReadBack(found(back()) as never, sealed)).toBe('mismatch')
    expect(classifyReadBack(found({type: 'ACCREC'}) as never, sealed, {type: 'ACCREC'})).toBe('mismatch')
    expect(classifyReadBack({status: 'found', records: [back(), back()]} as never, sealed, SENT)).toBe('ambiguous')
    expect(classifyReadBack({status: 'missing'}, sealed, SENT)).toBe('missing')
  })

  it('is broken when the match is taken off or changed after sealing', () => {
    const {match: _match, ...rest} = expectation()
    expect(classifyReadBack(found(back()) as never, rest, SENT)).toBe('mismatch')
    expect(classifyReadBack(found(back()) as never, {...expectation(), match: 'any'} as never, SENT)).toBe('mismatch')
  })

  it('does not let a status appear that was not sent', () => {
    const sent = {reference: 'R'}
    expect(classifyReadBack(found({reference: 'R', total: 1}) as never, expectation(sent), sent)).toBe('verified')
    expect(classifyReadBack(found({reference: 'R', status: 'PAID'}) as never, expectation(sent), sent)).toBe('mismatch')
  })

  it('cannot be mixed with a projection, or sealed over anything but the payload', () => {
    expect(() =>
      createReadBackExpectation({
        resource: 'invoices',
        target: TARGET,
        expected: SENT,
        match: 'sent-fields',
        projection: ['type'],
      }),
    ).toThrow(/matchExcludesProjection/)
    const plan = (expected: unknown) =>
      createMutationPlan({
        profileName: 'synthetic',
        resource: 'invoices',
        operation: 'create',
        target: TARGET,
        payload: SENT,
        requiredCapabilities: ['draft.create'],
        requiredScopes: ['accounting.invoices'],
        readBack: {expected, match: 'sent-fields'},
      })
    expect(plan(SENT).readBackExpectation.match).toBe('sent-fields')
    expect(() => plan({type: 'ACCREC'})).toThrow(/readBackMatchesPlan/)
  })
})

/**
 * Seeded property checks for the sent-fields read-back contract.
 * Fixed seed keeps CI deterministic; widen with PROPERTY_CASES during verification.
 */
const PROPERTY_SEED = 0x20261231
const PROPERTY_CASES = Number(process.env.PROPERTY_CASES ?? '500')

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SAMPLE_DATES = ['1970-01-01', '2024-02-29', '2026-08-01', '2026-12-31', '2030-06-15']
const SAMPLE_CONTACTS = ['Acme Ltd', "O'Reilly & Co", 'Synthetic Pty Ltd', 'Beta  Spaces']
const SAMPLE_ACCOUNTS = ['200', '400', '429', '610']
const SAMPLE_TAX_TYPES = ['NONE', 'OUTPUT', 'EXEMPTOUTPUT', 'INPUT']

function randomDecimal(next: () => number, allowZero = false): number {
  const whole = allowZero && next() < 0.15 ? 0 : Math.floor(next() * 5000) + 1
  const decimals = Math.floor(next() * 5)
  const frac = decimals === 0 ? 0 : Math.floor(next() * 10 ** decimals) / 10 ** decimals
  return Number((whole + frac).toFixed(decimals))
}

function formatXeroDate(day: string, mode: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`)
  if (mode === 0) return day
  if (mode === 1) return `${day}T00:00:00`
  if (mode === 2) return `${day}T00:00:00.000Z`
  return `/Date(${ms}+0000)/`
}

function formatDecimalString(value: number, zeros: number): string {
  const base = String(value)
  if (base.includes('.')) return `${base}${'0'.repeat(zeros)}`
  return zeros === 0 ? base : `${base}.${'0'.repeat(zeros)}`
}

describe('sent-fields property checks', () => {
  it(`preserves sent-fields match and fail-closed read-back across ${PROPERTY_CASES} seeded cases`, () => {
    const next = mulberry32(PROPERTY_SEED)
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T

    for (let i = 0; i < PROPERTY_CASES; i += 1) {
      const date = pick(SAMPLE_DATES)
      const lineCount = 1 + Math.floor(next() * 4)
      const lineItems = Array.from({length: lineCount}, (_, index) => ({
        description: `Item ${i}-${index}`,
        quantity: randomDecimal(next, false),
        unitAmount: randomDecimal(next, true),
        accountCode: pick(SAMPLE_ACCOUNTS),
        ...(next() < 0.5 ? {taxType: pick(SAMPLE_TAX_TYPES)} : {}),
      }))
      const sent = {
        type: next() < 0.7 ? 'ACCREC' : 'ACCPAY',
        status: 'DRAFT',
        date,
        reference: next() < 0.2 ? date : `REF-${i}-${Math.floor(next() * 999)}`,
        contact: {name: pick(SAMPLE_CONTACTS)},
        lineAmountTypes: next() < 0.8 ? 'NoTax' : 'Exclusive',
        lineItems,
      }

      // Build a valid Xero-like read-back with added fields, decimal strings and midnight dates.
      const xeroRecord = {
        ...structuredClone(sent),
        invoiceID: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
        invoiceNumber: `INV-${i}`,
        subTotal: 999.99,
        totalTax: 0,
        total: 999.99,
        currencyCode: 'AUD',
        updatedDateUTC: '/Date(1785628800123+0000)/',
        date: formatXeroDate(date, Math.floor(next() * 4)),
        contact: {
          ...sent.contact,
          contactID: `c0a8f3de-1111-4222-8333-${String(i + 1).padStart(12, '0')}`,
          addresses: [],
        },
        lineItems: sent.lineItems.map((line, index) => ({
          ...line,
          lineItemID: `11111111-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
          tracking: [],
          quantity: next() < 0.5 ? formatDecimalString(line.quantity, Math.floor(next() * 4)) : line.quantity,
          unitAmount: next() < 0.5 ? formatDecimalString(line.unitAmount, Math.floor(next() * 4)) : line.unitAmount,
        })),
      } as {
        date: string
        contact: {name?: string; contactID: string; addresses: unknown[]}
        lineItems: Array<{
          description: string
          quantity: number | string
          unitAmount: number | string
          accountCode: string
          taxType?: string
          lineItemID: string
          tracking: unknown[]
        }>
        [key: string]: unknown
      }

      expect(holdsWhatWasSent(sent, xeroRecord)).toBe(true)
      const sealed = expectation(sent)
      expect(classifyReadBack(found(xeroRecord) as never, sealed, sent)).toBe('verified')

      // Every single-point mutation must fail closed.
      const mutationKind = i % 7
      const broken = structuredClone(xeroRecord)
      if (mutationKind === 0) {
        // Non-midnight timestamp on the same day.
        const ms = Date.parse(`${date}T00:00:00Z`) + (1 + Math.floor(next() * 86399)) * 1000
        broken.date = next() < 0.5 ? new Date(ms).toISOString() : `/Date(${ms}+0000)/`
      } else if (mutationKind === 1) {
        // Rounded or shifted amount.
        broken.lineItems[0].unitAmount = Number((sent.lineItems[0].unitAmount + 0.0001).toFixed(4))
      } else if (mutationKind === 2) {
        // Missing nested sent key.
        delete broken.contact.name
      } else if (mutationKind === 3) {
        // Extra line item added by remote.
        broken.lineItems.push({...broken.lineItems[0], description: 'Unexpected fee'})
      } else if (mutationKind === 4) {
        // Reordered distinct lines.
        const pair = [
          {description: 'First', quantity: 1, unitAmount: 10, accountCode: '200'},
          {description: 'Second', quantity: 1, unitAmount: 20, accountCode: '200'},
        ]
        const swappedSent = {...sent, lineItems: pair}
        const swappedBack = {...xeroRecord, lineItems: [pair[1], pair[0]]}
        expect(holdsWhatWasSent(swappedSent, swappedBack)).toBe(false)
        expect(classifyReadBack(found(swappedBack) as never, expectation(swappedSent), swappedSent)).toBe('mismatch')
        continue
      } else if (mutationKind === 5) {
        // Unplanned authority key (`status`) added when omitted from sent payload.
        const {status: _status, ...withoutStatus} = sent
        const withUnexpectedStatus = {...xeroRecord, status: 'AUTHORISED'}
        expect(classifyReadBack(found(withUnexpectedStatus) as never, expectation(withoutStatus), withoutStatus)).toBe(
          'mismatch',
        )
        continue
      } else {
        // Tampered sent payload matching the tampered record still fails the sealed expectedDigest.
        const alteredSent = {...sent, reference: `${sent.reference}-tampered`}
        const alteredRecord = {...xeroRecord, reference: alteredSent.reference}
        expect(holdsWhatWasSent(alteredSent, alteredRecord)).toBe(true)
        expect(classifyReadBack(found(alteredRecord) as never, sealed, alteredSent)).toBe('mismatch')
        continue
      }

      expect(holdsWhatWasSent(sent, broken)).toBe(false)
      expect(classifyReadBack(found(broken) as never, sealed, sent)).toBe('mismatch')
    }
  })
})
