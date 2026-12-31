import {describe, expect, it} from 'vitest'
import {unknownFileFields} from '../../src/lib/file-fields.js'

describe('names the SDK would drop from a file payload', () => {
  it.each([
    ['Invoice', {currency: 'USD'}, 'currency', 'currencyCode'],
    ['Invoice', {exchangeRate: 1.2}, 'exchangeRate', 'currencyRate'],
    ['Invoice', {CurrencyCode: 'USD'}, 'CurrencyCode', 'currencyCode'],
    ['Invoice', {refrence: 'x'}, 'refrence', 'reference'],
    ['Invoice', {lineItems: [{description: 'a'}, {taxtype: 'NONE'}]}, 'lineItems.1.taxtype', 'taxType'],
    ['Invoice', {contact: {email: 'a@example.invalid'}}, 'contact.email', 'emailAddress'],
    ['Contact', {email: 'a@example.invalid'}, 'email', 'emailAddress'],
    ['Contact', {phone: '123'}, 'phone', 'phones'],
    ['Item', {salesDetails: {price: 1}}, 'salesDetails.price', 'unitPrice'],
    ['ManualJournal', {journalLines: [{account: '200'}]}, 'journalLines.0.account', 'accountCode'],
    ['Account', {class: 'ASSET'}, 'class', '_class'],
  ] as const)('refuses a %s with %j and suggests the right name', (type, data, path, suggestion) => {
    const [line, ...rest] = unknownFileFields(data, type)
    expect(rest).toEqual([])
    expect(line).toContain(`${path}: unknown name, so it would not be sent.`)
    expect(line).toContain(`Did you mean "${suggestion}"`)
  })

  it.each([
    [
      'Invoice',
      {lineItems: [{quantity: 3, amount: 300}]},
      '"unitAmount" (the price of one) or "lineAmount" (the line total)?',
    ],
    ['Invoice', {lineItems: [{tax: 15}]}, '"taxType" (a code) or "taxAmount" (an amount)?'],
    [
      'Invoice',
      {lineItems: [{tracking: [{category: 'Region', option: 'East'}]}]},
      '"name" or "trackingCategoryID" (its ID)?',
    ],
    ['Invoice', {lineItems: [{netAmount: 300}]}, '"unitAmount" (the price of one) or "lineAmount" (the line total)?'],
    ['Invoice', {lineItems: [{accountNo: '200'}]}, '"accountCode"?'],
    ['Invoice', {lineItems: [{discountValue: 50}]}, '"discountAmount" (an amount) or "discountRate" (a percentage)?'],
    ['Invoice', {currencyName: 'USD'}, '"currencyCode"?'],
    ['Invoice', {refernece: 'x'}, '"reference"?'],
    ['Invoice', {lineItems: [{tracking: [{optionId: 'x'}]}]}, '"trackingOptionID" (its ID)?'],
    ['Invoice', {invoiceNo: 'x'}, '"invoiceNumber"?'],
    ['CreditNote', {creditNoteNo: 'x'}, '"creditNoteNumber"?'],
    ['Quote', {quoteNo: 'x'}, '"quoteNumber"?'],
    ['Contact', {contactNo: 'x'}, '"contactNumber"?'],
    ['Invoice', {lineItems: [{tracking: [{trackingOption: 'East'}]}]}, '"option" or "trackingOptionID" (its ID)?'],
    ['Payment', {creditNoteID: 'x'}, '"creditNote": {"creditNoteID": "..."}?'],
  ])('offers every meaning when a name could be more than one: %s %j', (type, data, answer) => {
    expect(unknownFileFields(data, type)[0]).toContain(`Did you mean ${answer}`)
  })

  it.each([
    {lineItems: [{grossAmount: 1}]},
    {lineItems: [{lineItemNo: 1}]},
    {lineItems: [{discountCode: 'x'}]},
    {bankAccountName: 'x'},
    {contact: {discountId: 'x'}},
  ])('does not guess for %j', data => {
    expect(unknownFileFields(data, 'Invoice')[0]).not.toContain('Did you mean')
  })

  it('names an unknown field without inventing a suggestion', () => {
    expect(unknownFileFields({zzzzzz: 1}, 'Invoice')).toEqual(['  zzzzzz: unknown name, so it would not be sent.'])
  })

  it.each([
    ['Account', {accountNo: '200'}],
    ['Payment', {accountNo: '200'}],
    ['Contact', {addresses: [{addressLine5: 'x'}]}],
    ['Invoice', {constructor: 'x'}],
    ['Invoice', JSON.parse('{"__proto__": "x"}')],
  ])('refuses without guessing, or failing, for a %s with %j', (type, data) => {
    const lines = unknownFileFields(data, type)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/: unknown name, so it would not be sent\.$/)
  })

  it('refuses a list or object written as something else, which would be sent empty', () => {
    expect(unknownFileFields({phones: '123'}, 'Contact')).toEqual(['  phones: must be a list'])
    expect(unknownFileFields({contact: 'Synthetic'}, 'Invoice')).toEqual(['  contact: must be an object'])
  })

  it('accepts names the SDK knows at every depth, nulls and plain values', () => {
    const data = {
      type: 'ACCREC',
      currencyCode: 'USD',
      dueDate: null,
      contact: {name: 'Synthetic', phones: [{phoneNumber: '1'}]},
      lineItems: [{description: 'a', tracking: [{name: 'Region', option: 'East'}]}],
    }
    expect(unknownFileFields(data, 'Invoice')).toEqual([])
  })
})
