import * as sdk from 'xero-node'
import {editDistance} from './axi/errors.js'

/** The SDK record types a `--file` payload is sent as. */
export type FileRecordType =
  'Account' | 'BankTransaction' | 'Contact' | 'CreditNote' | 'Invoice' | 'Item' | 'ManualJournal' | 'Payment' | 'Quote'

interface SdkAttribute {
  readonly name: string
  readonly type: string
}

/** Everyday names people write, mapped to the names the SDK sends. Every one the record has is offered. */
const EVERYDAY_NAMES: Readonly<Record<string, readonly string[]>> = {
  account: ['accountCode', 'accountNumber'],
  accountno: ['accountCode', 'accountNumber'],
  amount: ['unitAmount', 'lineAmount'],
  contactno: ['contactNumber'],
  creditnoteno: ['creditNoteNumber'],
  categoryid: ['trackingCategoryID'],
  category: ['name', 'trackingCategoryID'],
  currencyname: ['currencyCode'],
  currency: ['currencyCode', 'defaultCurrency'],
  discount: ['discountRate', 'discountAmount'],
  discountvalue: ['discountAmount', 'discountRate'],
  email: ['emailAddress'],
  exchangerate: ['currencyRate'],
  fxrate: ['currencyRate'],
  invoiceno: ['invoiceNumber'],
  lines: ['lineItems', 'journalLines'],
  manualjournallines: ['journalLines'],
  memo: ['narration', 'reference'],
  mobile: ['phones'],
  netamount: ['unitAmount', 'lineAmount'],
  notes: ['reference', 'description'],
  number: ['invoiceNumber', 'creditNoteNumber', 'quoteNumber', 'phoneNumber'],
  optionid: ['trackingOptionID'],
  phone: ['phones'],
  postcode: ['postalCode'],
  price: ['unitAmount', 'unitPrice'],
  qty: ['quantity'],
  quoteno: ['quoteNumber'],
  rate: ['currencyRate'],
  state: ['region'],
  tax: ['taxType', 'taxAmount'],
  total: ['lineAmount'],
  trackingoption: ['option', 'trackingOptionID'],
  unitprice: ['unitAmount'],
  zip: ['postalCode'],
}

/** Extra words for a suggestion whose shape or meaning may differ from what was written. */
const SHAPES: Readonly<Record<string, string>> = {
  discountAmount: ' (an amount)',
  discountRate: ' (a percentage)',
  lineAmount: ' (the line total)',
  phones: ' (a list, such as [{"phoneNumber": "..."}])',
  taxAmount: ' (an amount)',
  taxType: ' (a code)',
  trackingCategoryID: ' (its ID)',
  trackingOptionID: ' (its ID)',
  unitAmount: ' (the price of one)',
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
  const use = (...meant: string[]) =>
    ` Did you mean ${meant.map(name => `"${name}"${SHAPES[name] ?? ''}`).join(' or ')}?`

  const sameLetters = names.find(name => name.toLowerCase() === plain)
  if (sameLetters) return use(sameLetters)

  // `Object.hasOwn`: a field called `constructor` must not find the one every object inherits.
  const meanings = Object.hasOwn(EVERYDAY_NAMES, plain) ? EVERYDAY_NAMES[plain] : undefined
  const everyday = (meanings ?? []).filter(name => names.includes(name))
  if (everyday.length > 0) return use(...everyday)

  // `contactId` beside `contact`: the shorthand is only read when the nested object is absent.
  const objects = attributes.filter(attribute => attributesOf(attribute.type)).map(attribute => attribute.name)
  const nested = plain.endsWith('id') ? objects.find(name => `${name.toLowerCase()}id` === plain) : undefined
  if (nested) {
    if (record[nested] !== undefined) return ` "${nested}" is already given; keep only one of them.`
    const spellings = Object.keys(record).filter(name => name.toLowerCase() === plain)
    if (spellings.length > 1) return ` ${spellings.join(' and ')} disagree; keep only one of them.`
    const id = nested === 'bankAccount' ? 'accountID' : `${nested}ID`
    return ` Did you mean "${nested}": {"${id}": "..."}?`
  }

  // Only a slip of the finger counts: one letter wrong, missing or extra, or letters swapped. Anything
  // looser offers a different field, such as a rate for a value, and that advice can change a total.
  const letters = (word: string) => [...word].sort().join('')
  // A wrong digit is not a slip: `addressLine5` is not `addressLine1`.
  const digits = (word: string) => word.replaceAll(/\D/g, '')
  const typo =
    plain.length < 5
      ? undefined
      : names.find(name => {
          if (digits(plain) !== digits(name)) return false
          const distance = editDistance(plain, name.toLowerCase())
          return distance === 1 || (distance === 2 && letters(plain) === letters(name.toLowerCase()))
        })
  return typo ? use(typo) : ''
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
