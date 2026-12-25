import * as sdk from 'xero-node'
import {editDistance} from './axi/errors.js'

/** The SDK record types a `--file` payload is sent as. */
export type FileRecordType =
  'Account' | 'BankTransaction' | 'Contact' | 'CreditNote' | 'Invoice' | 'Item' | 'ManualJournal' | 'Payment' | 'Quote'

interface SdkAttribute {
  readonly name: string
  readonly type: string
}

/** Everyday names people write, mapped to the names the SDK sends. Used only if the record has them. */
const EVERYDAY_NAMES: Readonly<Record<string, readonly string[]>> = {
  account: ['accountCode'],
  amount: ['unitAmount', 'lineAmount'],
  category: ['trackingCategoryID', 'name'],
  currency: ['currencyCode', 'defaultCurrency'],
  email: ['emailAddress'],
  exchangerate: ['currencyRate'],
  fxrate: ['currencyRate'],
  lines: ['lineItems', 'journalLines'],
  manualjournallines: ['journalLines'],
  memo: ['narration', 'reference'],
  mobile: ['phones'],
  notes: ['reference', 'description'],
  number: ['invoiceNumber', 'creditNoteNumber', 'quoteNumber', 'phoneNumber'],
  phone: ['phones'],
  postcode: ['postalCode'],
  price: ['unitAmount', 'unitPrice'],
  qty: ['quantity'],
  rate: ['currencyRate'],
  state: ['region'],
  tax: ['taxType'],
  unitprice: ['unitAmount'],
  zip: ['postalCode'],
}

/** Extra words for a suggestion whose shape differs from what was written. */
const SHAPES: Readonly<Record<string, string>> = {
  phones: ' (a list, such as [{"phoneNumber": "..."}])',
}

/** The SDK's own list of what it sends for a type, or `undefined` when the type is a plain value. */
function attributesOf(type: string): readonly SdkAttribute[] | undefined {
  const model = (sdk as unknown as Record<string, {getAttributeTypeMap?: () => SdkAttribute[]} | undefined>)[type]
  return model?.getAttributeTypeMap?.()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The name most likely meant: same letters in another case, an everyday name, a nested ID, then a typo. */
function suggest(written: string, record: Record<string, unknown>, attributes: readonly SdkAttribute[]): string {
  const names = attributes.map(attribute => attribute.name)
  const plain = written.toLowerCase().replaceAll(/[^a-z0-9]/g, '')
  const use = (name: string) => ` Did you mean "${name}"${SHAPES[name] ?? ''}?`

  const sameLetters = names.find(name => name.toLowerCase() === plain)
  if (sameLetters) return use(sameLetters)

  const everyday = EVERYDAY_NAMES[plain]?.find(name => names.includes(name))
  if (everyday) return use(everyday)

  // `contactId` beside `contact`: the shorthand is only read when the nested object is absent.
  const nested = plain.endsWith('id') ? names.find(name => `${name.toLowerCase()}id` === plain) : undefined
  if (nested) {
    return record[nested] === undefined
      ? ` Did you mean "${nested}"?`
      : ` "${nested}" is already given; keep only one of them.`
  }

  const tolerance = Math.max(1, Math.floor(plain.length / 4))
  const closest = names
    .map(name => ({name, distance: editDistance(plain, name.toLowerCase())}))
    .filter(candidate => candidate.distance <= tolerance)
    .sort((a, b) => a.distance - b.distance)[0]
  return closest ? use(closest.name) : ''
}

/**
 * One line for every name in `data` the SDK would silently leave out of the request, at any depth,
 * and for a list or object written as something else, which the SDK would send empty. It reads the
 * SDK's own attribute lists, so a field Xero adds is accepted as soon as the SDK knows it.
 */
export function unknownFileFields(data: unknown, type: string, path = ''): string[] {
  const element = /^Array<(.+)>$/.exec(type)?.[1]
  if (element !== undefined) {
    if (data === undefined || data === null) return []
    if (!Array.isArray(data)) return [`  ${path}: must be a list`]
    return data.flatMap((entry, index) => unknownFileFields(entry, element, `${path}.${index}`))
  }

  const attributes = attributesOf(type)
  if (!attributes || data === undefined || data === null) return []
  if (!isRecord(data)) return [`  ${path || 'file'}: must be an object`]

  return Object.entries(data).flatMap(([name, value]) => {
    const at = path ? `${path}.${name}` : name
    const attribute = attributes.find(candidate => candidate.name === name)
    return attribute
      ? unknownFileFields(value, attribute.type, at)
      : [`  ${at}: unknown name, so it would not be sent.${suggest(name, data, attributes)}`]
  })
}
