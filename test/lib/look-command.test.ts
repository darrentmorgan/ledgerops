import {describe, expect, it} from 'vitest'
import AccountsList from '../../src/commands/accounts/list.js'
import BankTransactionsList from '../../src/commands/bank-transactions/list.js'
import ContactsList from '../../src/commands/contacts/list.js'
import CreditNotesList from '../../src/commands/credit-notes/list.js'
import InvoicesList from '../../src/commands/invoices/list.js'
import ItemsList from '../../src/commands/items/list.js'
import ManualJournalsList from '../../src/commands/manual-journals/list.js'
import PaymentsList from '../../src/commands/payments/list.js'
import QuotesList from '../../src/commands/quotes/list.js'
import TrackingCategoriesList from '../../src/commands/tracking/categories/list.js'
import {listsInPages, lookStep} from '../../src/lib/look-command.js'

describe('the read that shows whether a write reached Xero', () => {
  it.each([
    ['invoices', {invoiceID: 'i', contact: {contactID: 'c'}}, 'invoices get --invoice-id i'],
    ['invoices', {contact: {contactID: 'c'}}, 'invoices list --contact-id c'],
    ['invoices', {contact: {name: 'Synthetic'}}, 'invoices list'],
    ['payments', {invoice: {invoiceID: 'i'}}, 'payments list --invoice-id i'],
    ['payments', {invoice: {invoiceNumber: 'n'}}, 'payments list'],
    ['bank-transactions', {bankAccount: {accountID: 'a'}}, 'bank-transactions list --bank-account-id a'],
    ['contacts', {name: 'Synthetic Co'}, "contacts list --search 'Synthetic Co'"],
    ['accounts', {accountID: 'a'}, 'accounts list'],
    ['tracking categories', {}, 'tracking categories list --include-archived'],
    ['tracking options', {}, 'tracking categories list --include-archived --json'],
  ])('%s %j', (topic, payload, expected) => {
    expect(lookStep(topic, payload)).toBe(expected)
  })
})

describe('whether the look may show only its first page', () => {
  // Read from the commands themselves, so a list that gains or loses --page cannot drift from the advice.
  const lists: Array<[topic: string, list: {flags: object}]> = [
    ['accounts', AccountsList],
    ['bank-transactions', BankTransactionsList],
    ['contacts', ContactsList],
    ['credit-notes', CreditNotesList],
    ['invoices', InvoicesList],
    ['items', ItemsList],
    ['manual-journals', ManualJournalsList],
    ['payments', PaymentsList],
    ['quotes', QuotesList],
    ['tracking categories', TrackingCategoriesList],
  ]
  it.each(lists)('%s', (topic, list) => {
    expect(listsInPages(lookStep(topic))).toBe('page' in list.flags)
  })

  it('is false for one record looked up by its ID', () => {
    expect(listsInPages(lookStep('invoices', {invoiceID: 'i'}))).toBe(false)
    expect(listsInPages(lookStep('manual-journals', {manualJournalID: 'm'}))).toBe(false)
  })
})
